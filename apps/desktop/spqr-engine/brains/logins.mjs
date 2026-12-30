// The login each agent takes into its sandbox: a copy of its own login without the refresh token.
// Claude Code and Codex replace the refresh token each time they use it. A replacement made inside
// a sandbox would be thrown away and leave the user signed out, so only the user's own copy of the
// program, outside the sandbox, ever renews a login.

import { execFile, execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { usesSwitcher } from './process.mjs'

const SOON_MS = 5 * 60 * 1000
const RENEW_MS = 60_000
const renewals = new Map()

const readJson = file => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

// The settings folder of the account the user would get in a terminal, or '' for the usual one.
function accountHome(provider, variable) {
  if (process.env[variable]) return process.env[variable]
  if (!usesSwitcher(provider)) return ''

  try {
    return execFileSync('omarchy-agent-account-home', [provider], { encoding: 'utf8', timeout: 5000 }).trim()
  } catch {
    return ''
  }
}

const pick = (from, keys) => Object.fromEntries(keys.filter(key => key in from).map(key => [key, from[key]]))

function tokenExpiry(token) {
  try {
    return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).exp * 1000
  } catch {
    return Infinity
  }
}

// Claude Code renews an expiring login when it answers a prompt, not on `auth status`.
function renewClaude(program, env) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spqr-login-'))
  const args = ['-p', '--restricted', '--tools', '', '--strict-mcp-config', '--no-session-persistence', '--model', 'haiku', 'Reply OK']

  return new Promise(resolve => {
    execFile(program, args, { cwd: dir, env, timeout: RENEW_MS }, () => {
      fs.rmSync(dir, { recursive: true, force: true })
      resolve()
    }).stdin.end()
  })
}

// Codex renews an expiring login when its app server is asked who is signed in.
function renewCodex(program, env) {
  return new Promise(resolve => {
    const child = spawn(program, ['app-server'], { env, stdio: ['pipe', 'pipe', 'ignore'], timeout: RENEW_MS })
    let out = ''

    child.stdin.on('error', () => {})
    child.stdout.on('data', chunk => {
      out += chunk
      if (/"id":2\b/.test(out)) child.stdin.end()
    })
    child.once('error', resolve).once('close', resolve)
    child.stdin.write(
      [
        { id: 1, method: 'initialize', params: { clientInfo: { name: 'spqr', version: '1' } } },
        { method: 'initialized' },
        { id: 2, method: 'account/read', params: { refreshToken: false } }
      ]
        .map(message => `${JSON.stringify(message)}\n`)
        .join('')
    )
  })
}

const LOGINS = {
  claude: {
    label: 'Claude Code',
    variable: 'CLAUDE_CONFIG_DIR',
    folder: '.claude',
    file: '.credentials.json',
    read: file => file?.claudeAiOauth?.accessToken && file.claudeAiOauth,
    expires: login => login.expiresAt || Infinity,
    copy: login => ({
      claudeAiOauth: pick(login, ['accessToken', 'expiresAt', 'scopes', 'subscriptionType', 'rateLimitTier'])
    }),
    renew: renewClaude
  },
  codex: {
    label: 'Codex',
    variable: 'CODEX_HOME',
    folder: '.codex',
    file: 'auth.json',
    read: file => (file?.OPENAI_API_KEY || file?.tokens?.access_token) && file,
    expires: login => (login.tokens ? tokenExpiry(login.tokens.access_token) : Infinity),
    copy: login => ({
      ...pick(login, ['auth_mode', 'OPENAI_API_KEY']),
      ...(login.tokens && {
        tokens: { ...pick(login.tokens, ['id_token', 'access_token', 'account_id']), refresh_token: '' },
        last_refresh: new Date().toISOString()
      })
    }),
    renew: renewCodex
  }
}

/** The text of the login file an agent gets in its sandbox, renewed first when it is about to end. */
export async function loginFor(id, program) {
  const { label, variable, folder, file, read, expires, copy, renew } = LOGINS[id]
  const account = accountHome(id, variable)
  const env = account ? { ...process.env, [variable]: account } : process.env
  const current = () => read(readJson(path.join(account || path.join(os.homedir(), folder), file)))
  const usable = login => login && expires(login) - Date.now() > SOON_MS

  if (!current()) throw new Error(`${label} is not signed in. Sign in with ${label} first, then send the message again`)

  if (!usable(current())) {
    if (!renewals.has(id)) renewals.set(id, renew(program, env).finally(() => renewals.delete(id)))
    await renewals.get(id)
  }

  if (!usable(current())) throw new Error(`The ${label} login has ended and could not be renewed. Sign in with ${label} again`)

  return JSON.stringify(copy(current()))
}
