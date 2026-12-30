// @vitest-environment node
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import { countLibraryNotes, listLibrary } from './library-reader'
import { parseBridgeAgents, parseRegistryPrincipals, type RunResult, SetupService } from './setup-service'
import { readSetupSettings } from './setup-settings'

const EXAMPLE = path.resolve(__dirname, '../../../../../../../bridge/config/bridge.example.toml')
const exampleText = existsSync(EXAMPLE)
  ? readFileSync(EXAMPLE, 'utf8')
  : [
      '[server]',
      'state_dir = "/ABSOLUTE/PATH/TO/SPQR/.state"',
      'allowed_roots = ["/ABSOLUTE/PATH/TO/SPQR"]',
      '',
      '[agents.claude]',
      'adapter = "claude"',
      'binary = "/ABSOLUTE/PATH/TO/claude"',
      '',
      '[agents.codex]',
      'adapter = "codex"',
      'binary = "/ABSOLUTE/PATH/TO/codex"',
      ''
    ].join('\n')

let root: string
let home: string
let userData: string
let repo: string
let runs: { command: string; args: string[]; cwd?: string }[]
let runResult: (command: string, args: string[]) => RunResult
let onPath: Record<string, string>

function makeRepo(at: string) {
  mkdirSync(path.join(at, 'scripts'), { recursive: true })
  mkdirSync(path.join(at, 'src', 'spqr_bridge'), { recursive: true })
  mkdirSync(path.join(at, 'config'), { recursive: true })
  writeFileSync(path.join(at, 'scripts', 'spqr-v2'), '#!/bin/sh\n')
  writeFileSync(path.join(at, 'config', 'bridge.example.toml'), exampleText)
}

function service(onRepoChanged = vi.fn()) {
  return new SetupService({
    userData,
    home,
    env: { HOME: home },
    now: () => new Date('2026-11-15T12:00:00Z'),
    onRepoChanged,
    which: async command => onPath[command] ?? null,
    run: async (command, args, options) => {
      runs.push({ command, args, cwd: options?.cwd })

      return runResult(command, args)
    }
  })
}

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'spqr-setup-test-'))
  home = path.join(root, 'home')
  userData = path.join(root, 'user-data')
  repo = path.join(home, 'Projects', 'SPQR', 'bridge')
  mkdirSync(home, { recursive: true })
  runs = []
  onPath = {}
  runResult = (command, args) =>
    command === 'systemctl' && args.includes('show') ? { code: 0, stdout: 'not-found\ninactive\n', stderr: '' } : { code: 0, stdout: '', stderr: '' }
})

describe('status on a fresh machine', () => {
  it('asks for everything and suggests nothing that is not there', async () => {
    const status = await service().status()

    expect(status.onboarded).toBe(false)
    expect(status.firstRun).toBe(true)
    expect(status.bridge).toMatchObject({ repo: null, suggestedRepo: null, repoState: 'action', registry: 'action', service: 'missing', uv: false })
    expect(status.library).toMatchObject({ path: null, suggestedPath: null, state: 'action' })
    expect(status.slots).toEqual([])
  })

  it('uses the conventional Bridge folder like the Bridge service does, and suggests the Library folder', async () => {
    makeRepo(repo)
    mkdirSync(path.join(home, 'Library of Alexandria'))

    const status = await service().status()

    expect(status.bridge).toMatchObject({ repo, repoState: 'ok' })
    expect(status.library.suggestedPath).toBe(path.join(home, 'Library of Alexandria'))
  })
})

describe('Bridge folder', () => {
  it('rejects a folder that is not the Bridge', async () => {
    mkdirSync(path.join(root, 'other'))

    const result = await service().setBridgeRepo(path.join(root, 'other'))

    expect(result.ok).toBe(false)
    expect(readSetupSettings(userData).bridgeRepo).toBeNull()
  })

  it('saves a valid folder and tells the live Bridge service', async () => {
    makeRepo(repo)
    const changed = vi.fn()

    const result = await service(changed).setBridgeRepo(repo)

    expect(result.ok).toBe(true)
    expect(readSetupSettings(userData).bridgeRepo).toBe(repo)
    expect(changed).toHaveBeenCalledWith(repo)
    expect(result.status.bridge).toMatchObject({ repo, repoState: 'ok', venv: 'action', config: 'action' })
  })
})

describe('install', () => {
  beforeEach(async () => {
    makeRepo(repo)
    await service().setBridgeRepo(repo)
  })

  it('says how to get uv when it is missing, and runs nothing', async () => {
    const result = await service().installBridge()

    expect(result).toMatchObject({ ok: false })
    expect((result as { error: string }).error).toMatch(/uv/)
    expect(runs.filter(run => run.args.includes('sync'))).toEqual([])
  })

  it('runs uv sync in the Bridge folder', async () => {
    onPath.uv = '/usr/bin/uv'

    await service().installBridge()

    expect(runs).toContainEqual({ command: '/usr/bin/uv', args: ['sync'], cwd: repo })
  })

  it('creates the config from the example with real paths and found CLIs, and an empty private registry', async () => {
    onPath.codex = '/opt/bin/codex'

    const result = await service().createBridgeConfig()
    const config = readFileSync(path.join(repo, 'config', 'bridge.local.toml'), 'utf8')
    const registry = path.join(home, '.config', 'spqr', 'registry.toml')

    expect(result.ok).toBe(true)
    expect(config).not.toContain('/ABSOLUTE/PATH/TO/SPQR')
    expect(config).toContain(`state_dir = "${path.join(repo, '.state')}"`)
    expect(config).toContain(`allowed_roots = ["${path.join(home, 'Projects', 'SPQR', 'workspaces')}"]`)
    expect(config).toContain('binary = "/opt/bin/codex"')
    expect(statSync(registry).mode & 0o777).toBe(0o600)
    expect(existsSync(path.join(home, 'Projects', 'SPQR', 'workspaces'))).toBe(true)
  })

  it('never overwrites an existing config or registry', async () => {
    writeFileSync(path.join(repo, 'config', 'bridge.local.toml'), 'MINE')
    mkdirSync(path.join(home, '.config', 'spqr'), { recursive: true })
    writeFileSync(path.join(home, '.config', 'spqr', 'registry.toml'), 'ALSO MINE')

    await service().createBridgeConfig()

    expect(readFileSync(path.join(repo, 'config', 'bridge.local.toml'), 'utf8')).toBe('MINE')
    expect(readFileSync(path.join(home, '.config', 'spqr', 'registry.toml'), 'utf8')).toBe('ALSO MINE')
  })
})

describe('service', () => {
  beforeEach(async () => {
    makeRepo(repo)
    await service().setBridgeRepo(repo)
    mkdirSync(path.join(repo, '.venv', 'bin'), { recursive: true })
    writeFileSync(path.join(repo, '.venv', 'bin', 'python'), '')
    await service().createBridgeConfig()
  })

  it('writes the user service with real paths, reloads systemd and enables it', async () => {
    const result = await service().installService()
    const unit = readFileSync(path.join(home, '.config', 'systemd', 'user', 'spqr-bridge.service'), 'utf8')

    expect(result.ok).toBe(true)
    expect(unit).toContain(`WorkingDirectory=${repo}`)
    expect(unit).toContain(`--registry "${path.join(home, '.config', 'spqr', 'registry.toml')}"`)
    expect(unit).not.toContain('/ABSOLUTE/')
    expect(runs.map(run => run.args.join(' '))).toEqual(expect.arrayContaining(['--user daemon-reload', '--user enable --now spqr-bridge.service']))
  })

  it('does not rewrite an installed service; only starts it', async () => {
    runResult = (command, args) =>
      command === 'systemctl' && args.includes('show') ? { code: 0, stdout: 'loaded\ninactive\n', stderr: '' } : { code: 0, stdout: '', stderr: '' }

    await service().installService()

    expect(existsSync(path.join(home, '.config', 'systemd', 'user', 'spqr-bridge.service'))).toBe(false)
    expect(runs.map(run => run.args.join(' '))).not.toContain('--user daemon-reload')
  })

  it('reports a failed start with the journal', async () => {
    runResult = (command, args) => {
      if (args.includes('show')) {return { code: 0, stdout: 'loaded\nfailed\n', stderr: '' }}

      if (args.includes('start')) {return { code: 1, stdout: '', stderr: 'Job failed' }}

      return { code: 0, stdout: 'journal line', stderr: '' }
    }

    const result = await service().startService()

    expect(result).toMatchObject({ ok: false, error: 'The Rubicon service did not start.' })
    expect((result as { log: string }).log).toContain('journal line')
  })
})

describe('connect a slot', () => {
  const block = (name: string) => `[principals.${name}]\nenabled = true\ntoken_sha256 = ["abc"]\n`

  beforeEach(async () => {
    makeRepo(repo)
    await service().setBridgeRepo(repo)
    mkdirSync(path.join(repo, '.venv', 'bin'), { recursive: true })
    writeFileSync(path.join(repo, '.venv', 'bin', 'python'), '')
    await service().createBridgeConfig()
    runResult = (command, args) => {
      if (args.includes('show')) {return { code: 0, stdout: 'loaded\nactive\n', stderr: '' }}

      if (args.includes('spqr_bridge.slot')) {
        writeFileSync(path.join(home, '.config', 'spqr', `${args[3]}.token`), 'secret', { mode: 0o600 })

        return { code: 0, stdout: block(args[3]), stderr: '' }
      }

      return { code: 0, stdout: '', stderr: '' }
    }
  })

  it('rejects a bad name and agents the Bridge does not define', async () => {
    expect((await service().connectSlot({ name: 'Bad Name', agents: [] })).ok).toBe(false)
    expect((await service().connectSlot({ name: 'spqr-desktop', agents: ['nope'] })).ok).toBe(false)
    expect(runs.some(run => run.args.includes('spqr_bridge.slot'))).toBe(false)
  })

  it('creates the token with the Bridge tool, backs up the registry and appends one principal', async () => {
    const registry = path.join(home, '.config', 'spqr', 'registry.toml')
    const before = readFileSync(registry, 'utf8')

    const result = await service().connectSlot({ name: 'spqr-desktop', agents: ['codex'] })

    expect(result.ok).toBe(true)
    expect(runs).toContainEqual({
      command: path.join(repo, '.venv', 'bin', 'python'),
      args: ['-m', 'spqr_bridge.slot', 'new', 'spqr-desktop', '--dir', path.join(home, '.config', 'spqr'), '--agents', 'codex', '--roots', path.join(home, 'Projects', 'SPQR', 'workspaces')],
      cwd: repo
    })
    expect(readFileSync(registry, 'utf8')).toBe(`${before}\n# Added by SPQR setup 2026-11-15T12-00-00-000Z\n${block('spqr-desktop').trim()}\n`)
    expect(readFileSync(`${registry}.bak-2026-11-15T12-00-00-000Z`, 'utf8')).toBe(before)
    expect(result.status.slots).toEqual(['spqr-desktop'])
    expect(result.status.slotAgents).toEqual({ 'spqr-desktop': [] })
  })

  it('refuses a name that already exists, without touching anything', async () => {
    await service().connectSlot({ name: 'spqr-desktop', agents: ['codex'] })
    const registry = readFileSync(path.join(home, '.config', 'spqr', 'registry.toml'), 'utf8')

    const again = await service().connectSlot({ name: 'spqr-desktop', agents: ['codex'] })

    expect(again.ok).toBe(false)
    expect(readFileSync(path.join(home, '.config', 'spqr', 'registry.toml'), 'utf8')).toBe(registry)
  })
})

describe('Library folder (read-only)', () => {
  it('saves the folder and counts its notes', async () => {
    const library = path.join(home, 'Library of Alexandria')
    mkdirSync(path.join(library, 'meetings'), { recursive: true })
    writeFileSync(path.join(library, 'a.md'), '# A [[b]]')
    writeFileSync(path.join(library, 'meetings', 'b.md'), '# B')

    const result = await service().setLibraryPath(library)

    expect(result.ok).toBe(true)
    expect(result.status.library).toMatchObject({ path: library, state: 'ok', noteCount: 2 })
  })

  it('lists notes but skips dot folders, non-markdown files and symlinks out of the folder', async () => {
    const library = path.join(root, 'lib')
    const outside = path.join(root, 'outside')
    mkdirSync(path.join(library, '.obsidian'), { recursive: true })
    mkdirSync(outside)
    writeFileSync(path.join(outside, 'secret.md'), 'secret')
    writeFileSync(path.join(library, '.obsidian', 'x.md'), 'x')
    writeFileSync(path.join(library, 'note.md'), 'hello [[other]]')
    writeFileSync(path.join(library, 'image.png'), 'png')
    symlinkSync(outside, path.join(library, 'escape'))
    symlinkSync(path.join(outside, 'secret.md'), path.join(library, 'linked.md'))

    const listing = await listLibrary(library)

    expect(listing.notes.map(note => note.id)).toEqual(['note.md'])
    expect(listing.notes[0]).toMatchObject({ title: 'note', content: 'hello [[other]]' })
    expect(listing.notes[0].revision).toMatch(/^[0-9a-f]{64}$/)
    expect(await countLibraryNotes(library)).toEqual({ count: 1, truncated: false })
  })

  it('an unset Library is empty, not an error', async () => {
    expect(await listLibrary(null)).toEqual({ directory: null, notes: [], truncated: false })
  })
})

describe('onboarded flag', () => {
  it('complete and reset flip it, and after any save it is no longer a first run', async () => {
    const completed = await service().complete()
    const reset = await service().reset()

    expect(completed).toMatchObject({ onboarded: true, firstRun: false })
    expect(reset).toMatchObject({ onboarded: false, firstRun: false })
  })
})

it('reads each slot\'s agent ceiling from the registry', () => {
  expect(parseRegistryPrincipals('[principals.caesar]\nenabled = true\nagents = ["codex", "omp"]    # ceiling\n[grants.x]\nagents = ["no"]\n[principals.iggy]\n')).toEqual({
    caesar: ['codex', 'omp'],
    iggy: []
  })
})

it('parses agent sections and binaries from a Bridge config', () => {
  expect(parseBridgeAgents('[server]\nx=1\n[agents.codex]\nbinary = "/a/codex"\n[agents.omp-fast]\nadapter="omp"\n')).toEqual([
    { id: 'codex', binary: '/a/codex', adapter: null },
    { id: 'omp-fast', binary: null, adapter: 'omp' }
  ])
})
