// Command-line agents as SPQR Brains: opencode, Claude Code, Codex, agy, Gemini, omp and Hermes.
//
// Each agent is described by a small spec (how to call it, how to read its answer and its
// conversation id), and makeBrain() turns a spec into a Brain:
//   id, label, access, models(), run({ text, cwd, access, resume, onText, signal }) -> { text, resume, usage }
//
// `access` lists the modes SPQR can enforce for that agent; an empty list turns it off, and `off`
// says why. Every agent runs in the sandbox of process.mjs. A spec names what goes in with it:
//   state      the folder of its home that lasts between turns (its conversations, never settings)
//   login      its own login, from logins.mjs, and where the program looks for it
//   readable   other files of its own, as [name in the user's home, name in its sandbox home]

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { loginFor } from './logins.mjs'
import { SHOW_HINT } from '../shown.mjs'
import { spec as opencode } from './opencode.mjs'
import { abortError, AGENT_HOME, BRIDGE_COMMAND, findProgram, keyringItem, launch, projectRefusal } from './process.mjs'

const MISE = path.join(os.homedir(), '.local', 'share', 'mise', 'installs')

// The ~/.local/bin wrappers for mise-managed tools may try to update themselves first,
// which can hang without a terminal; call the installed program directly when we can find it.
function firstExisting(...candidates) {
  return candidates.find(c => c && fs.existsSync(c))
}

const json = line => {
  try {
    return JSON.parse(line)
  } catch {
    return null
  }
}

const emptyUsage = () => ({ input: 0, output: 0, reasoning: 0, total: 0, cost: 0 })

// Newest installed version of a mise tool whose binary sits in a nested folder.
function miseNewest(tool, name) {
  try {
    const root = path.join(MISE, tool)
    const versions = fs
      .readdirSync(root)
      .filter(v => /^\d/.test(v))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))

    for (const v of versions) {
      const dir = path.join(root, v)
      const direct = path.join(dir, name)

      if (fs.existsSync(direct)) {
        return direct
      }

      for (const sub of fs.readdirSync(dir)) {
        const nested = path.join(dir, sub, name)

        if (fs.existsSync(nested)) {
          return nested
        }
      }
    }
  } catch {
    // not installed through mise
  }

  return null
}

const inAgentHome = dir => path.join(AGENT_HOME, dir)
const bridgeServer = { command: BRIDGE_COMMAND[0], args: BRIDGE_COMMAND.slice(1) }
const loginOutOfReach =
  'keeps its login together with those of other services, so SPQR can not give it only its own. Pick another agent'

/** The bridge launcher for an agent's own slot, or null when this machine has no such slot. */
export function bridgeFor(slot, env) {
  const launcher =
    env.SPQR_BRIDGE_LAUNCHER || path.join(os.homedir(), 'Projects', 'SPQR', 'bridge', 'scripts', 'spqr-v2')
  const dir = env.SPQR_CONFIG_DIR || path.join(os.homedir(), '.config', 'spqr')
  const token = path.join(dir, `${slot}.token`)

  return slot && fs.existsSync(launcher) && fs.existsSync(token) ? { launcher, slot } : null
}

// Codex runs with --ignore-user-config so the user's own MCP servers and plugins, which work
// outside its sandbox, stay out of a read-only chat. The chosen model is carried over.
function codexModel() {
  try {
    const file = path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'config.toml')
    const top = fs.readFileSync(file, 'utf8').split(/^\[/m)[0]

    return ['model', 'model_reasoning_effort'].flatMap(key => {
      const value = top.match(new RegExp(`^${key}\\s*=\\s*"([^"]+)"`, 'm'))?.[1]

      return value ? ['-c', `${key}=${JSON.stringify(value)}`] : []
    })
  } catch {
    return []
  }
}

export const SPECS = {
  opencode,

  crush: {
    label: 'crush',
    access: [],
    off: loginOutOfReach,
    bin: () => process.env.SPQR_CRUSH_BIN || miseNewest('crush', 'crush') || 'crush',
    // Defaults to the local llama 3.2 (free, runs on this machine); SPQR_CRUSH_MODEL picks another.
    // The prompt goes after `--` so text starting with "-" is never read as a flag. (crush reads a
    // piped stdin only if it is already there when it starts, so stdin is not used.)
    args: ({ text, resume }) => [
      'run',
      '-q',
      '-m',
      process.env.SPQR_CRUSH_MODEL || 'ollama/llama3.2:latest',
      ...(resume ? ['-s', resume] : []),
      '--',
      text
    ],
    stdin: false,
    plain: true
  },

  claude: {
    label: 'Claude Code',
    access: ['read_only', 'can_edit'],
    slot: 'claude-code',
    state: inAgentHome('.claude/projects'),
    login: inAgentHome('.claude/.credentials.json'),
    bin: () => process.env.SPQR_CLAUDE_BIN || firstExisting(path.join(MISE, 'claude', 'latest', 'claude')) || 'claude',
    env: () => ({ CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', DISABLE_AUTOUPDATER: '1' }),
    args: ({ resume, access, attachments, bridge }) => [
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      '--restricted',
      ...['--permission-prompts', 'none'],
      ...(access === 'can_edit'
        ? ['--permission-mode', 'acceptEdits', '--tools', 'Read,Glob,Grep,Edit,Write,NotebookEdit']
        : ['--permission-mode', 'dontAsk', '--tools', 'Read,Glob,Grep']),
      ...['--allowedTools', 'mcp__spqr'],
      ...['--add-dir', attachments],
      ...['--settings', JSON.stringify({ permissions: { deny: [`Edit(/${attachments}/**)`] } })],
      '--strict-mcp-config',
      ...['--mcp-config', JSON.stringify({ mcpServers: bridge ? { spqr: bridgeServer } : {} })],
      ...(resume ? ['--resume', resume] : [])
    ],
    stdin: true,
    // stream-json: assistant messages arrive as they finish; the final `result` line has the answer.
    onEvent(e, turn) {
      if (e.type === 'system' && e.session_id) {
        turn.resume = e.session_id
      } else if (e.type === 'assistant') {
        for (const part of e.message?.content || []) {
          if (part.type === 'text' && part.text) {
            turn.emit(part.text)
          }
        }
      } else if (e.type === 'result') {
        turn.resume = e.session_id || turn.resume
        turn.usage.input = e.usage?.input_tokens || 0
        turn.usage.output = e.usage?.output_tokens || 0
        turn.usage.cost = e.total_cost_usd || 0

        if (e.is_error) {
          turn.error = String(e.result || e.subtype || 'Claude Code reported an error').split('\n')[0]
        } else if (!turn.text && e.result) {
          turn.emit(e.result)
        }
      }
    }
  },

  codex: {
    label: 'Codex',
    access: ['read_only', 'can_edit'],
    slot: 'codex',
    state: inAgentHome('.codex/sessions'),
    login: inAgentHome('.codex/auth.json'),
    nested: true,
    bin: () =>
      process.env.SPQR_CODEX_BIN || firstExisting(path.join(MISE, 'codex', 'latest', 'bin', 'codex')) || 'codex',
    args: ({ resume, access, bridge }) => [
      'exec',
      '--json',
      '--skip-git-repo-check',
      '--ignore-user-config',
      ...['--sandbox', access === 'can_edit' ? 'workspace-write' : 'read-only'],
      ...codexModel(),
      ...['-c', 'approval_policy="never"'],
      ...['-c', 'sandbox_workspace_write.exclude_slash_tmp=true'],
      ...['-c', 'sandbox_workspace_write.exclude_tmpdir_env_var=true'],
      ...(bridge
        ? [
            ...['-c', `mcp_servers.spqr.command=${JSON.stringify(bridgeServer.command)}`],
            ...['-c', `mcp_servers.spqr.args=${JSON.stringify(bridgeServer.args)}`],
            ...['-c', 'mcp_servers.spqr.default_tools_approval_mode="approve"']
          ]
        : []),
      ...(resume ? ['resume', resume] : []),
      '-'
    ],
    stdin: true,
    onEvent(e, turn) {
      if (e.type === 'thread.started') {
        turn.resume = e.thread_id || turn.resume
      } else if (e.type === 'item.completed' && e.item?.type === 'agent_message' && e.item.text) {
        turn.emit(e.item.text)
      } else if (e.type === 'turn.completed') {
        turn.usage.input = e.usage?.input_tokens || 0
        turn.usage.output = e.usage?.output_tokens || 0
      } else if (e.type === 'turn.failed' || e.type === 'error') {
        turn.error = e.error?.message || e.message || 'Codex reported an error'
      }
    }
  },

  agy: {
    label: 'agy',
    access: ['read_only', 'can_edit'],
    bin: () => process.env.SPQR_AGY_BIN || 'agy',
    state: inAgentHome('.gemini/antigravity-cli/conversations'),
    readable: ['.gemini/installation_id', '.gemini/trustedFolders.json'].map(file => [file, inAgentHome(file)]),
    keyring: keyringItem,
    env: () => ({ DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/spqr-job/bus' }),
    // --no-server: the shared agy server would run the tools outside the sandbox.
    args: ({ text, resume, access, cwd, attachments }) => [
      '--no-server',
      '--sandbox',
      '--disable-slash-commands',
      ...['--output-format', 'stream-json'],
      ...(access === 'can_edit' ? ['--mode', 'accept-edits'] : []),
      ...[
        '--settings',
        JSON.stringify({
          permissions:
            access === 'can_edit'
              ? { allow: ['read_file(*)', 'write_file(*)'], deny: ['command(*)'] }
              : { allow: ['read_file(*)'], deny: ['command(*)', 'write_file(*)'] }
        })
      ],
      ...['--add-dir', cwd, '--add-dir', attachments],
      ...(resume ? ['--conversation', resume] : []),
      `--print=${text}`
    ],
    stdin: false,
    onEvent(e, turn) {
      const step = e.step_update

      if (step?.step_type === 'agent_response' && step.text_delta) {
        turn.emit(step.text_delta, { delta: turn.step === step.step_index })
        turn.step = step.step_index
      } else if (e.event === 'result' && e.result) {
        turn.resume = e.result.conversation_id || turn.resume
        turn.usage.input = e.result.usage?.input_tokens || 0
        turn.usage.output = e.result.usage?.output_tokens || 0
        turn.usage.reasoning = e.result.usage?.thinking_tokens || 0
        turn.usage.total = e.result.usage?.total_tokens || 0

        if (e.result.status !== 'SUCCESS') {
          turn.error = e.result.error || e.result.response || `agy ended with ${e.result.status}`
        }
      }
    }
  },

  gemini: {
    label: 'Gemini',
    access: [],
    off: 'is not set up to run inside SPQR\'s sandbox. Pick another agent',
    bin: () =>
      process.env.SPQR_GEMINI_BIN ||
      firstExisting(path.join(MISE, 'gemini', 'latest', 'node_modules', '.bin', 'gemini')) ||
      'gemini',
    // Gemini's headless mode takes the prompt as an argument and resumes by session id.
    args: ({ text, resume }) => [`--prompt=${text}`, '-o', 'stream-json', ...(resume ? ['--resume', resume] : [])],
    stdin: false,
    onEvent(e, turn) {
      if (e.session_id) {
        turn.resume = e.session_id
      }

      if (e.type === 'message' && e.role === 'assistant' && e.content) {
        turn.emit(e.content, { delta: Boolean(e.delta) })
      } else if (e.type === 'result' && e.stats) {
        turn.usage.input = e.stats.input_tokens || 0
        turn.usage.output = e.stats.output_tokens || 0
      } else if (e.type === 'error' || e.error) {
        turn.error = e.error?.message || e.message || 'Gemini reported an error'
      }
    }
  },

  omp: {
    label: 'omp',
    access: [],
    off: loginOutOfReach,
    bin: () => process.env.SPQR_OMP_BIN || 'omp',
    args: ({ resume }) => ['-p', '--mode', 'json', ...(resume ? ['--resume', resume] : [])],
    stdin: true,
    onEvent(e, turn) {
      if (e.type === 'session' && e.id) {
        turn.resume = e.id
      } else if (e.type === 'message_end' && e.message?.role === 'assistant') {
        const text = (e.message.content || [])
          .filter(p => p.type === 'text' && typeof p.text === 'string')
          .map(p => p.text)
          .join('')

        if (text.trim()) {
          turn.emit(text)
        }
      } else if (e.type === 'error') {
        turn.error = e.message || 'omp reported an error'
      }
    }
  },

  hermes: {
    label: 'Hermes',
    // Hermes hands its tools to the running Hermes gateway, outside any sandbox SPQR starts, so
    // neither mode can be enforced. An empty list makes the chat refuse it.
    access: [],
    off: 'runs its tools outside SPQR\'s control, so neither "Read only" nor "Can edit" can be enforced. Pick another agent',
    bin: () =>
      process.env.SPQR_HERMES_BIN ||
      firstExisting(path.join(os.homedir(), '.hermes', 'hermes-agent', '.hermes', 'bin', 'hermes')) ||
      'hermes',
    args: ({ resume }) => [
      'chat',
      '--query-file',
      '-',
      '--oneshot',
      '--format',
      'stream-json',
      ...(resume ? ['--resume', resume] : [])
    ],
    stdin: true,
    onEvent(e, turn) {
      if (e.type === 'text' && e.text) {
        turn.emit(e.text, { delta: true })
      } else if (e.type === 'result') {
        turn.resume = e.session_id || turn.resume
        turn.usage.input = e.tokens?.input || 0
        turn.usage.output = e.tokens?.output || 0
        turn.usage.total = e.tokens?.total || 0

        if (e.exit_code) {
          turn.error = e.error || `Hermes exited with code ${e.exit_code}`
        }
      }
    }
  }
}

/** Why SPQR does not offer an access mode for an agent, in words for the user. */
export function accessRefusal({ label, access, off }, wanted) {
  if (!access.length) return `${label} is turned off in SPQR chat: it ${off}`

  return `${label} can not be used with "${wanted === 'can_edit' ? 'Can edit' : 'Read only'}" in SPQR`
}

export function makeBrain(id) {
  const spec = SPECS[id]

  return {
    id,
    label: spec.label,
    access: spec.access,
    off: spec.off,
    /** Whether the agent still has its own memory of a chat, given the chat's state folder. */
    remembers: state => fs.existsSync(path.join(state, id)),
    models: () => spec.models || [id],
    async run({
      text: request,
      cwd = os.homedir(),
      access = 'read_only',
      model,
      resume,
      onStart,
      onText,
      signal,
      env = process.env,
      home = path.join(os.tmpdir(), 'spqr-engine'),
      attachments = path.join(home, 'attachments'),
      state = path.join(home, 'agents', 'unsaved')
    }) {
      if (!spec.access.includes(access)) throw new Error(accessRefusal(spec, access))

      const refusal = projectRefusal(cwd, home)

      if (refusal) throw new Error(refusal)

      const text = `${request}\n\n(${SHOW_HINT})`
      const folder = fs.realpathSync(cwd)
      const named = spec.bin()
      const program = path.isAbsolute(named) ? named : findProgram(named)

      if (!program) throw new Error(`${spec.label} is not installed`)

      const login = spec.login && { to: spec.login, text: await loginFor(id, program) }
      const keyring = await spec.keyring?.()

      if (signal?.aborted) throw abortError(signal)

      const bridge = bridgeFor(spec.slot, env)
      const options = { text, cwd: folder, access, model, resume, home, attachments, bridge }

      return new Promise((resolve, reject) => {
        const child = launch({
          program,
          args: spec.args(options),
          cwd: folder,
          access,
          home,
          attachments,
          state: { from: path.join(state, id), to: spec.state },
          login,
          readable: (spec.readable || []).map(([from, to]) => [path.join(os.homedir(), from), to]),
          keyring,
          bridge,
          nested: spec.nested,
          env,
          agentEnv: spec.env?.(options),
          stdin: spec.stdin,
          signal
        })

        onStart?.()

        const turn = {
          text: '',
          resume: resume || null,
          error: null,
          usage: emptyUsage(),
          // Whole messages are separated by a blank line; streamed deltas join directly.
          emit(piece, { delta = false } = {}) {
            const out = !delta && turn.text ? `\n\n${piece}` : piece

            turn.text += out
            onText?.(out)
          }
        }

        let buffer = ''
        let stderr = ''

        child.stdout.on('data', chunk => {
          if (spec.plain) {
            turn.emit(String(chunk), { delta: true })

            return
          }

          buffer += chunk
          let nl

          while ((nl = buffer.indexOf('\n')) >= 0) {
            const event = json(buffer.slice(0, nl).trim())

            buffer = buffer.slice(nl + 1)

            if (event) {
              spec.onEvent(event, turn)
            }
          }
        })
        child.stderr.on('data', chunk => {
          stderr = (stderr + chunk).slice(-4000)
        })
        child.on('error', reject)
        child.on('close', code => {
          if (signal?.aborted) {
            reject(abortError(signal))
            return
          }

          const tail = buffer.trim() && json(buffer.trim())

          if (tail) {
            spec.onEvent(tail, turn)
          }

          if (spec.plain && code !== 0) {
            const lines = `${stderr}\n${turn.text}`
              .split('\n')
              .map(l => l.trim())
              .filter(Boolean)

            const meaningful = lines.filter(l => l !== 'ERROR')

            turn.error = meaningful.find(l => /failed|error/i.test(l)) || meaningful[0] || null
          }

          if (turn.error || code !== 0) {
            // pasta says this whenever it starts without administrator rights; it does no harm.
            const lines = stderr.split('\n').filter(line => line.trim() && !line.includes('ping_group_range'))
            const lastLine = lines.pop()

            reject(new Error(turn.error || lastLine || `${spec.label} exited with code ${code}`))
          } else {
            resolve({ text: turn.text, resume: turn.resume, usage: turn.usage })
          }
        })

        if (spec.stdin) {
          child.stdin.on('error', () => {})
          child.stdin.end(text)
        }
      })
    }
  }
}
