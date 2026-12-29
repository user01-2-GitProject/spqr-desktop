// opencode as an SPQR Brain, described by the same kind of spec as the agents in cli.mjs.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { AGENT_HOME, BRIDGE_COMMAND } from './process.mjs'

// ~/.local/bin/opencode is a mise wrapper that may try to update itself first, which can
// hang without a terminal. Prefer the installed binary directly.
function findBinary() {
  if (process.env.SPQR_OPENCODE_BIN) {
    return process.env.SPQR_OPENCODE_BIN
  }

  const root = path.join(os.homedir(), '.local', 'share', 'mise', 'installs', 'opencode')

  try {
    const versions = fs
      .readdirSync(root)
      .filter(v => /^\d/.test(v))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))

    for (const v of versions) {
      const bin = path.join(root, v, 'opencode')

      if (fs.existsSync(bin)) {
        return bin
      }
    }
  } catch {
    // fall through
  }

  return 'opencode'
}

// opencode's built-in default model has been retired; use a free one unless told otherwise.
export const DEFAULT_MODEL = process.env.SPQR_OPENCODE_MODEL || 'opencode/deepseek-v4.1-flash-free'

export const spec = {
  label: 'opencode',
  models: [DEFAULT_MODEL],
  access: ['read_only', 'can_edit'],
  slot: 'opencode',
  bin: findBinary,
  // It gets no login: the free model needs none, and its login file holds those of other services.
  state: `${AGENT_HOME}/.opencode`,
  // --standalone: the shared background server would run the tools outside the sandbox.
  args: ({ text, model, resume }) => [
    'run',
    '--standalone',
    '--format',
    'json',
    '-m',
    model || DEFAULT_MODEL,
    ...(resume ? ['-s', resume] : []),
    '--',
    text
  ],
  env: ({ access, attachments, bridge }) => {
    const change = access === 'can_edit' ? 'allow' : 'deny'

    return {
      OPENCODE_DISABLE_AUTOUPDATE: '1',
      OPENCODE_DB: `${AGENT_HOME}/.opencode/opencode.db`,
      OPENCODE_CONFIG_CONTENT: JSON.stringify({
        permission: {
          '*': 'deny',
          read: { '*': 'allow', '*.env': 'deny', '*.env.*': 'deny', '*.env.example': 'allow' },
          grep: 'allow',
          glob: 'allow',
          list: 'allow',
          'spqr_*': 'allow',
          edit: change,
          bash: change,
          external_directory: { '*': 'deny', [`${attachments}/*`]: 'allow' }
        },
        ...(bridge ? { mcp: { spqr: { type: 'local', command: BRIDGE_COMMAND, enabled: true } } } : {})
      })
    }
  },
  onEvent(e, turn) {
    turn.resume = e.sessionID || turn.resume

    if (e.type === 'text' && e.part?.text) {
      turn.emit(e.part.text)
    } else if (e.type === 'step_finish' && e.part?.tokens) {
      const t = e.part.tokens

      turn.usage.input += t.input || 0
      turn.usage.output += t.output || 0
      turn.usage.reasoning += t.reasoning || 0
      turn.usage.total += t.total || 0
      turn.usage.cost += e.part.cost || 0
    } else if (e.type === 'error') {
      turn.error = e.error?.data?.message || e.error?.name || 'opencode reported an error'
    }
  }
}
