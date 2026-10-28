// opencode as an SPQR Brain.
//
// Every Brain adapter has the same shape, so the engine can route chat to any agent:
//   id, label, models()                       -> what the model picker shows
//   run({ text, cwd, model, resume, onText, signal }) -> { text, resume, usage }
// `resume` is the agent's own conversation id, handed back on the next turn so the
// agent keeps its context.

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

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

const BIN = findBinary()

// opencode's built-in default model has been retired; use a free one unless told otherwise.
export const DEFAULT_MODEL = process.env.SPQR_OPENCODE_MODEL || 'opencode/deepseek-v4.1-flash-free'

export const id = 'opencode'
export const label = 'opencode'

export function models() {
  return [DEFAULT_MODEL]
}

export function run({ text, cwd, model, resume, onText, signal, env = process.env }) {
  const args = ['run', '--format', 'json', '-m', model || DEFAULT_MODEL]

  if (resume) {
    args.push('-s', resume)
  }

  args.push(text)

  return new Promise((resolve, reject) => {
    const child = spawn(BIN, args, { cwd: cwd || os.homedir(), env, stdio: ['ignore', 'pipe', 'pipe'], signal })
    let buffer = ''
    let stderr = ''
    let answer = ''
    let sessionId = resume || null
    let error = null
    const usage = { input: 0, output: 0, reasoning: 0, total: 0, cost: 0 }

    child.stdout.on('data', chunk => {
      buffer += chunk
      let nl

      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).trim()

        buffer = buffer.slice(nl + 1)

        if (!line) {
          continue
        }

        let event

        try {
          event = JSON.parse(line)
        } catch {
          continue
        }

        sessionId = event.sessionID || sessionId

        if (event.type === 'text' && event.part?.text) {
          const piece = (answer ? '\n\n' : '') + event.part.text

          answer += piece
          onText?.(piece)
        } else if (event.type === 'step_finish' && event.part?.tokens) {
          const t = event.part.tokens

          usage.input += t.input || 0
          usage.output += t.output || 0
          usage.reasoning += t.reasoning || 0
          usage.total += t.total || 0
          usage.cost += event.part.cost || 0
        } else if (event.type === 'error') {
          error = event.error?.data?.message || event.error?.name || 'opencode reported an error'
        }
      }
    })

    child.stderr.on('data', chunk => {
      stderr = (stderr + chunk).slice(-4000)
    })

    child.on('error', reject)
    child.on('close', code => {
      if (signal?.aborted) {
        reject(signal.reason || new Error('opencode was interrupted'))
        return
      }

      if (error || code !== 0) {
        reject(new Error(error || stderr.trim().split('\n').pop() || `opencode exited with code ${code}`))
      } else {
        resolve({ text: answer, resume: sessionId, usage })
      }
    })
  })
}
