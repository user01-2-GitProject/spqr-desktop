// Command-line agents as SPQR Brains: Claude Code, Codex, Gemini, omp and Hermes.
//
// Each agent is described by a small spec (how to call it, how to read its answer and its
// conversation id), and makeBrain() turns a spec into the same Brain shape opencode.mjs has:
//   id, label, models(), run({ text, cwd, resume, onText, signal }) -> { text, resume, usage }

import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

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

export const SPECS = {
  crush: {
    label: 'crush',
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
    // crush prints the plain answer; its session id comes from `crush session last` afterwards.
    plain: true,
    afterRun(cwd, bin) {
      try {
        const out = execFileSync(bin, ['session', 'last', '--json', '-c', cwd], {
          encoding: 'utf8',
          timeout: 15000,
          stdio: ['ignore', 'pipe', 'ignore']
        })

        return JSON.parse(out)?.meta?.id || null
      } catch {
        return null
      }
    }
  },

  claude: {
    label: 'Claude Code',
    bin: () => process.env.SPQR_CLAUDE_BIN || firstExisting(path.join(MISE, 'claude', 'latest', 'claude')) || 'claude',
    args: ({ resume }) => [
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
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
    bin: () =>
      process.env.SPQR_CODEX_BIN || firstExisting(path.join(MISE, 'codex', 'latest', 'bin', 'codex')) || 'codex',
    args: ({ resume }) =>
      resume
        ? ['exec', 'resume', resume, '--json', '--skip-git-repo-check', '-']
        : ['exec', '--json', '--skip-git-repo-check', '-'],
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

  gemini: {
    label: 'Gemini',
    bin: () =>
      process.env.SPQR_GEMINI_BIN ||
      firstExisting(path.join(MISE, 'gemini', 'latest', 'node_modules', '.bin', 'gemini')) ||
      'gemini',
    // Gemini's headless mode takes the prompt as an argument and resumes by session id.
    args: ({ text, resume }) => ['-p', text, '-o', 'stream-json', ...(resume ? ['--resume', resume] : [])],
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
    bin: () =>
      process.env.SPQR_HERMES_BIN ||
      firstExisting(path.join(os.homedir(), '.hermes', 'hermes-agent', '.hermes', 'bin', 'hermes')) ||
      'hermes',
    args: ({ text, resume }) => [
      'chat',
      '-q',
      text,
      '--oneshot',
      '--format',
      'stream-json',
      ...(resume ? ['--resume', resume] : [])
    ],
    stdin: false,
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

export function makeBrain(id) {
  const spec = SPECS[id]

  return {
    id,
    label: spec.label,
    models: () => [id],
    run({ text, cwd, resume, onText, signal, env = process.env }) {
      return new Promise((resolve, reject) => {
        const child = spawn(spec.bin(), spec.args({ text, resume }), {
          cwd: cwd || os.homedir(),
          env,
          stdio: [spec.stdin ? 'pipe' : 'ignore', 'pipe', 'pipe'],
          signal
        })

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
            reject(signal.reason || new Error(`${spec.label} was interrupted`))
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

          if (spec.plain && !turn.error && spec.afterRun) {
            turn.resume = spec.afterRun(cwd || os.homedir(), spec.bin()) || turn.resume
          }

          if (turn.error || code !== 0) {
            const lastLine = stderr.trim().split('\n').filter(Boolean).pop()

            reject(new Error(turn.error || lastLine || `${spec.label} exited with code ${code}`))
          } else {
            resolve({ text: turn.text, resume: turn.resume, usage: turn.usage })
          }
        })

        if (spec.stdin) {
          child.stdin.end(text)
        }
      })
    }
  }
}
