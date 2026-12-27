// A project folder can carry its own git config, and several git settings are commands git runs
// (fsmonitor, hooks, filters, ssh, ...). Opening a folder must not run what is inside it, so
// every such setting that comes from the project is replaced by the user's own value, or by a
// harmless one when the user has none.

import os from 'node:os'

import { execGit } from './no-console-git'

const COMMAND_SETTINGS: [RegExp, string][] = [
  [/^core\.fsmonitor$/, 'false'],
  [/^core\.hookspath$/, os.devNull],
  [/^core\.sshcommand$/, 'ssh'],
  [/^core\.(askpass|gitproxy)$/, ''],
  [/^core\.(editor|alternaterefscommand)$/, 'true'],
  [/^core\.pager$/, 'cat'],
  [/^sequence\.editor$/, 'true'],
  [/^interactive\.difffilter$/, 'cat'],
  [/^diff\.external$/, ''],
  [/^diff\..*\.command$/, ''],
  [/^diff\..*\.textconv$/, 'cat'],
  [/^merge\..*\.driver$/, 'false'],
  [/^filter\..*\.(clean|smudge|process)$/, ''],
  [/^filter\..*\.required$/, 'false'],
  [/^gpg(\..*)?\.(program|defaultkeycommand)$/, 'false'],
  [/^remote\..*\.uploadpack$/, 'git-upload-pack'],
  [/^remote\..*\.receivepack$/, 'git-receive-pack'],
  [/^remote\..*\.vcs$/, ''],
  [/^submodule\..*\.update$/, 'none'],
  [/^protocol(\..*)?\.allow$/, 'user']
]

const CREDENTIAL_HELPER = /^credential(\..*)?\.helper$/
const FILTER = /^filter\..*\.(clean|smudge|process)$/
const PROJECT_SCOPES = new Set(['local', 'worktree'])

export interface TrustedGit {
  env: NodeJS.ProcessEnv
  /** The project defines its own filters. Writing through git without them could store or restore wrong bytes. */
  ownFilters: boolean
}

export async function trustedGit(cwd: string, gitBin?: string): Promise<TrustedGit> {
  const { code, stderr, stdout } = await execGit(
    gitBin || 'git',
    ['config', '--list', '--includes', '--show-scope', '-z'],
    { cwd, timeoutMs: 10_000 }
  )

  if (code !== 0) {
    throw new Error(stderr.trim() || 'could not read the git config of this folder')
  }

  const fields = stdout.split('\0')
  const own = new Map<string, string>()
  const project = new Set<string>()
  const credentialHelpers: [string, string][] = []

  for (let i = 0; i + 1 < fields.length; i += 2) {
    const [scope, entry] = [fields[i], fields[i + 1]]
    const end = entry.indexOf('\n')
    const key = end < 0 ? entry : entry.slice(0, end)
    const value = end < 0 ? 'true' : entry.slice(end + 1)

    if (PROJECT_SCOPES.has(scope)) {
      project.add(key)
    } else {
      own.set(key, value)

      if (CREDENTIAL_HELPER.test(key)) {
        credentialHelpers.push([key, value])
      }
    }
  }

  const overrides: [string, string][] = [
    ['core.hookspath', own.get('core.hookspath') ?? os.devNull],
    ['protocol.ext.allow', own.get('protocol.ext.allow') ?? 'never']
  ]

  let ownFilters = false

  for (const key of project) {
    const neutral = COMMAND_SETTINGS.find(([pattern]) => pattern.test(key))?.[1]

    if (neutral !== undefined && !overrides.some(([name]) => name === key)) {
      overrides.push([key, own.get(key) ?? neutral])
      ownFilters ||= FILTER.test(key) && !own.has(key)
    }
  }

  if ([...project].some(key => CREDENTIAL_HELPER.test(key))) {
    const names = new Set([...project].filter(key => CREDENTIAL_HELPER.test(key)))
    overrides.push(...[...names].map((name): [string, string] => [name, '']), ...credentialHelpers)
  }

  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: process.env.GIT_TERMINAL_PROMPT || '0' }
  let count = Number(env.GIT_CONFIG_COUNT) || 0

  for (const [key, value] of overrides) {
    env[`GIT_CONFIG_KEY_${count}`] = key
    env[`GIT_CONFIG_VALUE_${count}`] = value
    count += 1
  }

  env.GIT_CONFIG_COUNT = String(count)

  return { env, ownFilters }
}

/** For commands that write file contents through git's filters. */
export function requireUserFilters(trusted: TrustedGit): void {
  if (trusted.ownFilters) {
    throw new Error('This project sets its own git filters, so SPQR will not change its files through git. Use git directly.')
  }
}
