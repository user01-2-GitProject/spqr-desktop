/**
 * First-launch setup: makes the SPQR Bridge work on a fresh machine and points
 * the Library of Alexandria at a folder. Main process only.
 *
 * Rules (DESIGN.md): never overwrite a file, never delete one the user owns,
 * back up before appending, every action idempotent, every action returns the
 * fresh status so the UI never assumes success. Grants are never touched.
 */
import { constants, existsSync, statSync } from 'node:fs'
import { access, appendFile, copyFile, mkdir, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import type { ActionResult, SetupStatus } from '../setup-api'

import { countLibraryNotes } from './library-reader'
import { readSetupSettings, writeSetupSettings } from './setup-settings'

export interface RunResult {
  code: number
  stdout: string
  stderr: string
}

export interface SetupDeps {
  userData: string
  env?: NodeJS.ProcessEnv
  home?: string
  /** Run a program without a shell. */
  run: (command: string, args: string[], options?: { cwd?: string; timeoutMs?: number }) => Promise<RunResult>
  /** Absolute path of a program on PATH, or null. */
  which: (command: string) => Promise<string | null>
  /** Called when the saved Bridge folder changes so the live Bridge service follows it. */
  onRepoChanged?: (repo: string) => void
  now?: () => Date
}

export const SERVICE_UNIT = 'spqr-bridge.service'
const SLOT_NAME = /^[a-z][a-z0-9_-]{0,31}$/
const PLACEHOLDER = '/ABSOLUTE/PATH/TO/SPQR'
const tail = (text: string, max = 4000) => (text.length > max ? `…${text.slice(-max)}` : text)

async function isDirectory(target: string) {
  try {
    return (await stat(target)).isDirectory()
  } catch {
    return false
  }
}

export async function isExecutable(target: string) {
  try {
    await access(target, constants.X_OK)

    return (await stat(target)).isFile()
  } catch {
    return false
  }
}

/** A Bridge folder has the launcher script and the Python package. */
export async function isBridgeRepo(repo: string) {
  return existsSync(path.join(repo, 'scripts', 'spqr-v2')) && (await isDirectory(path.join(repo, 'src', 'spqr_bridge')))
}

interface BridgeAgentConfig {
  id: string
  binary: string | null
  adapter: string | null
}

/** `[agents.<id>]` sections with their `binary` and `adapter`, from a Bridge config file. */
export function parseBridgeAgents(toml: string): BridgeAgentConfig[] {
  const agents: BridgeAgentConfig[] = []
  let current: BridgeAgentConfig | null = null

  for (const line of toml.split('\n')) {
    const section = /^\s*\[([^\]]+)\]\s*(#.*)?$/.exec(line)

    if (section) {
      const match = /^agents\.([a-z][a-z0-9_-]*)$/.exec(section[1].trim())
      current = match ? { id: match[1], binary: null, adapter: null } : null

      if (current) {
        agents.push(current)
      }

      continue
    }

    const setting = /^\s*(binary|adapter)\s*=\s*"([^"]*)"/.exec(line)

    if (current && setting) {
      current[setting[1] as 'adapter' | 'binary'] = setting[2]
    }
  }

  return agents
}

/** `[principals.<id>]` → its `agents = [...]` ceiling, from the Bridge registry. */
export function parseRegistryPrincipals(toml: string): Record<string, string[]> {
  const principals: Record<string, string[]> = {}
  let current: string | null = null

  for (const line of toml.split('\n')) {
    const section = /^\s*\[([^\]]+)\]\s*(#.*)?$/.exec(line)

    if (section) {
      const match = /^principals\.([a-z][a-z0-9_-]*)$/.exec(section[1].trim())
      current = match ? match[1] : null

      if (current) {
        principals[current] = []
      }

      continue
    }

    const agents = /^\s*agents\s*=\s*\[([^\]]*)\]/.exec(line)

    if (current && agents) {
      principals[current] = [...agents[1].matchAll(/"([^"]+)"/g)].map(match => match[1])
    }
  }

  return principals
}

export class SetupService {
  private readonly env: NodeJS.ProcessEnv
  private readonly home: string

  constructor(private readonly deps: SetupDeps) {
    this.env = deps.env ?? process.env
    this.home = deps.home ?? this.env.HOME ?? os.homedir()
  }

  get configDir() {
    return this.env.SPQR_CONFIG_DIR || path.join(this.home, '.config', 'spqr')
  }

  private get unitPath() {
    return path.join(this.env.XDG_CONFIG_HOME || path.join(this.home, '.config'), 'systemd', 'user', SERVICE_UNIT)
  }

  /** The Bridge folder in use — the same order the Bridge service uses
   *  (`defaultBridgePaths`): env override, the saved choice, then the
   *  conventional folder when it really is the Bridge. */
  repo(): string | null {
    const chosen = this.env.SPQR_REPO || readSetupSettings(this.deps.userData).bridgeRepo

    if (chosen) {return chosen}

    const conventional = this.conventionalRepo()

    return existsSync(path.join(conventional, 'scripts', 'spqr-v2')) ? conventional : null
  }

  private conventionalRepo() {
    return path.join(this.home, 'Projects', 'SPQR', 'bridge')
  }

  /** Only reached when nothing is chosen and the conventional folder is not the Bridge. */
  private async suggestedRepo(): Promise<string | null> {
    const candidate = this.conventionalRepo()

    return (await isBridgeRepo(candidate)) ? candidate : null
  }

  private async suggestedLibrary(): Promise<string | null> {
    const candidate = path.join(this.home, 'Library of Alexandria')

    return (await isDirectory(candidate)) ? candidate : null
  }

  private bridgeConfigPath(repo: string) {
    return path.join(repo, 'config', 'bridge.local.toml')
  }

  private async serviceState(): Promise<{ state: SetupStatus['bridge']['service']; message?: string }> {
    try {
      const shown = await this.deps.run('systemctl', ['--user', 'show', '-p', 'LoadState', '-p', 'ActiveState', '--value', SERVICE_UNIT], { timeoutMs: 5000 })

      if (shown.code !== 0) {
        return { state: 'unknown', message: tail(shown.stderr.trim() || 'systemctl failed', 400) }
      }

      const [load, active] = shown.stdout.trim().split('\n').map(value => value.trim())

      if (load === 'not-found') {return { state: 'missing' }}

      return active === 'active' ? { state: 'active' } : { state: 'inactive', message: active ? `Service is ${active}.` : undefined }
    } catch (error) {
      return { state: 'unknown', message: String((error as Error)?.message ?? error) }
    }
  }

  async status(): Promise<SetupStatus> {
    const settings = readSetupSettings(this.deps.userData)
    const repo = this.repo()
    const repoValid = repo ? await isBridgeRepo(repo) : false
    const configPath = repo ? this.bridgeConfigPath(repo) : null
    const [service, uv, suggestedRepo, suggestedPath] = await Promise.all([
      this.serviceState(),
      this.deps.which('uv'),
      repo ? Promise.resolve(null) : this.suggestedRepo(),
      settings.libraryPath ? Promise.resolve(null) : this.suggestedLibrary()
    ])

    let agents: SetupStatus['agents'] = []

    if (configPath && existsSync(configPath)) {
      try {
        const parsed = parseBridgeAgents(await readFile(configPath, 'utf8'))
        agents = await Promise.all(parsed.map(async agent => ({
          id: agent.id,
          cliFound: Boolean(agent.binary && path.isAbsolute(agent.binary) && (await isExecutable(agent.binary)))
        })))
      } catch {
        agents = []
      }
    }

    let slots: string[] = []

    try {
      slots = (await readdir(this.configDir))
        .filter(name => name.endsWith('.token'))
        .map(name => name.slice(0, -'.token'.length))
        .sort()
    } catch {
      slots = []
    }

    let slotAgents: Record<string, string[]> = {}

    try {
      const principals = parseRegistryPrincipals(await readFile(path.join(this.configDir, 'registry.toml'), 'utf8'))
      slotAgents = Object.fromEntries(slots.filter(slot => slot in principals).map(slot => [slot, principals[slot]]))
    } catch {
      slotAgents = {}
    }

    let library: SetupStatus['library'] = { path: settings.libraryPath, suggestedPath, state: 'action', noteCount: 0 }

    if (settings.libraryPath) {
      if (await isDirectory(settings.libraryPath)) {
        const { count, truncated } = await countLibraryNotes(settings.libraryPath)
        library = { ...library, state: 'ok', noteCount: count, message: truncated ? 'Only the first 5,000 notes are shown.' : undefined }
      } else {
        library = { ...library, state: 'error', message: 'The Library folder no longer exists.' }
      }
    }

    return {
      onboarded: settings.onboarded,
      firstRun: !settings.exists,
      bridge: {
        repo,
        suggestedRepo,
        repoState: !repo ? 'action' : repoValid ? 'ok' : 'error',
        repoMessage: repo && !repoValid ? 'This folder has no scripts/spqr-v2 and src/spqr_bridge; it is not the Rubicon folder.' : undefined,
        venv: !repoValid ? 'unknown' : existsSync(path.join(repo as string, '.venv', 'bin', 'python')) ? 'ok' : 'action',
        config: !repoValid ? 'unknown' : existsSync(configPath as string) ? 'ok' : 'action',
        registry: existsSync(path.join(this.configDir, 'registry.toml')) ? 'ok' : 'action',
        uv: Boolean(uv),
        service: service.state,
        serviceMessage: service.message
      },
      agents,
      slots,
      slotAgents,
      library
    }
  }

  private async fail(error: string, log?: string): Promise<ActionResult> {
    return { ok: false, error, log: log ? tail(log) : undefined, status: await this.status() }
  }

  private async done(): Promise<ActionResult> {
    return { ok: true, status: await this.status() }
  }

  private async validRepo(): Promise<string | null> {
    const repo = this.repo()

    return repo && (await isBridgeRepo(repo)) ? repo : null
  }

  async setBridgeRepo(input: unknown): Promise<ActionResult> {
    if (typeof input !== 'string' || !path.isAbsolute(input)) {
      return this.fail('Choose a folder with an absolute path.')
    }

    let repo: string

    try {
      repo = await realpath(input)
    } catch {
      return this.fail('That folder does not exist.')
    }

    if (!(await isBridgeRepo(repo))) {
      return this.fail('That folder is not the Rubicon folder: it needs scripts/spqr-v2 and src/spqr_bridge.')
    }

    writeSetupSettings(this.deps.userData, { bridgeRepo: repo })
    this.deps.onRepoChanged?.(repo)

    return this.done()
  }

  async installBridge(): Promise<ActionResult> {
    const repo = await this.validRepo()

    if (!repo) {return this.fail('Choose the Rubicon folder first.')}

    const uv = await this.deps.which('uv')

    if (!uv) {
      return this.fail('The Python tool "uv" is not installed. Install it (https://docs.astral.sh/uv/), then press Install again.')
    }

    const result = await this.deps.run(uv, ['sync'], { cwd: repo, timeoutMs: 10 * 60_000 })

    return result.code === 0 ? this.done() : this.fail('Installing Rubicon failed.', `${result.stdout}\n${result.stderr}`)
  }

  async createBridgeConfig(): Promise<ActionResult> {
    const repo = await this.validRepo()

    if (!repo) {return this.fail('Choose the Rubicon folder first.')}

    const spqrRoot = path.dirname(repo)
    const configPath = this.bridgeConfigPath(repo)

    try {
      if (!existsSync(configPath)) {
        const example = await readFile(path.join(repo, 'config', 'bridge.example.toml'), 'utf8')
        const filled = await this.fillExampleConfig(example, repo, spqrRoot)

        await mkdir(path.join(spqrRoot, 'workspaces'), { recursive: true })
        // `wx`: never overwrite a config that appeared meanwhile.
        await writeFile(configPath, filled, { flag: 'wx', mode: 0o600 })
      }

      const registry = path.join(this.configDir, 'registry.toml')

      if (!existsSync(registry)) {
        await mkdir(this.configDir, { recursive: true, mode: 0o700 })
        await writeFile(
          registry,
          '# SPQR Bridge v2 principal registry, created by SPQR setup.\n' +
            '# Re-read on every call; any error fails closed. See the Bridge docs/DESIGN-V2.md.\n',
          { flag: 'wx', mode: 0o600 }
        )
      }
    } catch (error) {
      return this.fail('Creating the Rubicon configuration failed.', String((error as Error)?.message ?? error))
    }

    return this.done()
  }

  /** The example config with real paths; each agent's CLI filled in when it is on PATH. */
  private async fillExampleConfig(example: string, repo: string, spqrRoot: string) {
    const workspaces = path.join(spqrRoot, 'workspaces')
    let text = example
      .replace(`state_dir = "${PLACEHOLDER}/.state"`, `state_dir = "${path.join(repo, '.state')}"`)
      .replace(`allowed_roots = ["${PLACEHOLDER}"]`, `allowed_roots = ["${workspaces}"]`)

    for (const agent of parseBridgeAgents(example)) {
      const placeholder = /^\/ABSOLUTE\/PATH\/TO\/(.+)$/.exec(agent.binary ?? '')

      if (!placeholder) {continue}

      const found = await this.deps.which(placeholder[1])

      if (found) {
        text = text.replace(`binary = "${agent.binary}"`, `binary = "${found}"`)
      }
    }

    return `# Created by SPQR setup from bridge.example.toml. Agents stay read-only (allow_write = false)\n# until you verify them; enable/disable each agent below.\n${text}`
  }

  async installService(): Promise<ActionResult> {
    const repo = await this.validRepo()

    if (!repo) {return this.fail('Choose the Rubicon folder first.')}

    const python = path.join(repo, '.venv', 'bin', 'python')

    if (!existsSync(python)) {return this.fail('Install Rubicon first.')}

    if (!existsSync(this.bridgeConfigPath(repo))) {return this.fail('Create the Rubicon configuration first.')}

    const current = await this.serviceState()

    if (current.state === 'missing') {
      const unit = [
        '[Unit]',
        'Description=SPQR shared agent bridge (local IPC) — created by SPQR setup',
        '',
        '[Service]',
        'Type=exec',
        `WorkingDirectory=${repo}`,
        `ExecStart="${python}" -m spqr_bridge.daemon --config "${this.bridgeConfigPath(repo)}" --registry "${path.join(this.configDir, 'registry.toml')}" --socket "${path.join(this.configDir, 'bridge.sock')}" --service-unit ${SERVICE_UNIT}`,
        `EnvironmentFile=-${path.join(this.configDir, 'keys.env')}`,
        'UMask=0077',
        'KillMode=control-group',
        'SendSIGKILL=yes',
        'TimeoutStopSec=15',
        'Restart=on-failure',
        'RestartSec=5',
        'RestartPreventExitStatus=2',
        'NoNewPrivileges=yes',
        '',
        '[Install]',
        'WantedBy=default.target',
        ''
      ].join('\n')

      try {
        await mkdir(path.dirname(this.unitPath), { recursive: true })
        await writeFile(this.unitPath, unit, { flag: 'wx', mode: 0o644 })
      } catch (error) {
        return this.fail('Writing the Rubicon service failed.', String((error as Error)?.message ?? error))
      }

      const reload = await this.deps.run('systemctl', ['--user', 'daemon-reload'], { timeoutMs: 15_000 })

      if (reload.code !== 0) {return this.fail('systemd could not load the Rubicon service.', reload.stderr)}
    }

    const enable = await this.deps.run('systemctl', ['--user', 'enable', '--now', SERVICE_UNIT], { timeoutMs: 30_000 })

    if (enable.code !== 0) {
      return this.fail('The Rubicon service did not start.', await this.journalTail(enable.stderr))
    }

    return this.done()
  }

  async startService(): Promise<ActionResult> {
    const started = await this.deps.run('systemctl', ['--user', 'start', SERVICE_UNIT], { timeoutMs: 30_000 })

    if (started.code !== 0) {
      return this.fail('The Rubicon service did not start.', await this.journalTail(started.stderr))
    }

    return this.done()
  }

  private async journalTail(prefix: string) {
    try {
      const journal = await this.deps.run('journalctl', ['--user', '-u', SERVICE_UNIT, '-n', '30', '--no-pager'], { timeoutMs: 5000 })

      return `${prefix}\n${journal.stdout}`
    } catch {
      return prefix
    }
  }

  async connectSlot(input: unknown): Promise<ActionResult> {
    const { name, agents } = (input ?? {}) as { name?: unknown; agents?: unknown }

    if (typeof name !== 'string' || !SLOT_NAME.test(name)) {
      return this.fail('A connection name must start with a letter and use a-z, 0-9, _ or - (max 32).')
    }

    if (!Array.isArray(agents) || agents.some(agent => typeof agent !== 'string')) {
      return this.fail('Choose which agents this connection may task.')
    }

    const repo = await this.validRepo()

    if (!repo) {return this.fail('Choose the Rubicon folder first.')}

    const python = path.join(repo, '.venv', 'bin', 'python')
    const registry = path.join(this.configDir, 'registry.toml')
    const configPath = this.bridgeConfigPath(repo)

    if (!existsSync(python)) {return this.fail('Install Rubicon first.')}

    if (!existsSync(registry) || !existsSync(configPath)) {return this.fail('Create the Rubicon configuration first.')}

    const known = new Set(parseBridgeAgents(await readFile(configPath, 'utf8')).map(agent => agent.id))
    const unknown = (agents as string[]).filter(agent => !known.has(agent))

    if (unknown.length) {return this.fail(`Not defined in the Rubicon configuration: ${unknown.join(', ')}.`)}

    const registryText = await readFile(registry, 'utf8')

    if (new RegExp(`^\\s*\\[principals\\.${name}\\]`, 'm').test(registryText) || existsSync(path.join(this.configDir, `${name}.token`))) {
      return this.fail(`A connection named "${name}" already exists. Choose another name.`)
    }

    const workspaces = path.join(path.dirname(repo), 'workspaces')

    await mkdir(workspaces, { recursive: true })

    const created = await this.deps.run(
      python,
      ['-m', 'spqr_bridge.slot', 'new', name, '--dir', this.configDir, '--agents', (agents as string[]).join(','), '--roots', workspaces],
      { cwd: repo, timeoutMs: 30_000 }
    )

    if (created.code !== 0 || !created.stdout.includes(`[principals.${name}]`)) {
      return this.fail('Creating the connection failed.', `${created.stdout}\n${created.stderr}`)
    }

    const stamp = (this.deps.now?.() ?? new Date()).toISOString().replace(/[:.]/g, '-')

    try {
      await copyFile(registry, `${registry}.bak-${stamp}`, constants.COPYFILE_EXCL)
      await appendFile(registry, `\n# Added by SPQR setup ${stamp}\n${created.stdout.trim()}\n`)
    } catch (error) {
      // Only the token file this action just created is removed; nothing else.
      await rm(path.join(this.configDir, `${name}.token`), { force: true }).catch(() => undefined)

      return this.fail('Adding the connection to the Rubicon registry failed.', String((error as Error)?.message ?? error))
    }

    return this.done()
  }

  async setLibraryPath(input: unknown): Promise<ActionResult> {
    if (typeof input !== 'string' || !path.isAbsolute(input)) {
      return this.fail('Choose a folder with an absolute path.')
    }

    let folder: string

    try {
      folder = await realpath(input)
    } catch {
      return this.fail('That folder does not exist.')
    }

    if (!statSync(folder).isDirectory()) {return this.fail('Choose a folder, not a file.')}

    writeSetupSettings(this.deps.userData, { libraryPath: folder })

    return this.done()
  }

  libraryPath(): string | null {
    return readSetupSettings(this.deps.userData).libraryPath
  }

  async complete(): Promise<SetupStatus> {
    writeSetupSettings(this.deps.userData, { onboarded: true })

    return this.status()
  }

  async reset(): Promise<SetupStatus> {
    writeSetupSettings(this.deps.userData, { onboarded: false })

    return this.status()
  }
}
