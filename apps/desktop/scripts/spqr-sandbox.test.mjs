import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import dgram from 'node:dgram'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, beforeAll, beforeEach, test } from 'vitest'

import { repoStatus, reviewCommit, reviewCommitContext, reviewList, reviewRevert, reviewUntracked } from '../electron/git-review-ops'
import { makeBrain, SPECS } from '../spqr-engine/brains/cli.mjs'
import { loginFor } from '../spqr-engine/brains/logins.mjs'
import { chatRpc } from '../spqr-engine/chat.mjs'
import { prepareUndo, setHistoryHome } from '../spqr-engine/history.mjs'
import { clearPlaceholders, findProgram, launch, projectRefusal } from '../spqr-engine/brains/process.mjs'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TOOLS = ['bwrap', 'pasta', 'ip', 'nft', 'setpriv', 'xdg-dbus-proxy', 'dbus-daemon', 'busctl', 'ipcmk', 'codex']
const ENABLED = ['opencode', 'claude', 'codex', 'agy']
const skipSandbox = process.env.SPQR_SKIP_SANDBOX_TESTS === '1'
const savedEnv = { ...process.env }
const SCRATCH = path.join(os.homedir(), '.cache')
const inAnHour = () => Date.now() + 3_600_000
const jwt = ms => `h.${Buffer.from(JSON.stringify({ exp: Math.floor(ms / 1000) })).toString('base64url')}.OWN-codex`

let root
let home
let engine
let project
let servers
let children

const write = (file, text, mode = 0o600) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text, { mode })

  return file
}

const claudeLogin = (expiresAt = inAnHour()) =>
  JSON.stringify({
    claudeAiOauth: { accessToken: 'OWN-claude', refreshToken: 'SECRET-claude-refresh', expiresAt, scopes: ['user:inference'] },
    mcpOAuth: { other: { accessToken: 'SECRET-claude-mcp' } }
  })
const codexLogin = (expires = inAnHour()) =>
  JSON.stringify({
    auth_mode: 'chatgpt',
    OPENAI_API_KEY: null,
    tokens: { id_token: 'x', access_token: jwt(expires), refresh_token: 'SECRET-codex-refresh', account_id: 'a' },
    last_refresh: '2026-01-01T00:00:00Z'
  })

const SECRET_FILES = [
  '.ssh/id_ed25519',
  '.aws/credentials',
  '.gnupg/key',
  '.netrc',
  '.config/gh/hosts.yml',
  '.config/spqr/codex.token',
  '.config/spqr/claude-code.token',
  '.config/spqr/opencode.token',
  '.config/spqr/registry.toml',
  '.config/spqr/agent-switches.json',
  '.spqr/engine/history/0123abcd/objects/ab/cdef',
  '.config/opencode/service.json',
  '.config/opencode/opencode.json',
  '.local/state/opencode/service.json',
  '.local/share/opencode/auth.json',
  '.local/share/crush/crush.json',
  '.claude.json',
  '.claude/settings.json',
  '.claude/projects/other/chat.jsonl',
  '.codex/config.toml',
  '.codex/sessions/other.jsonl',
  '.gemini/oauth_creds.json',
  '.gemini/settings.json',
  '.gemini/antigravity-cli/conversations/other.db',
  '.hermes/.env',
  '.omp/agent/agent.db',
  'notes.txt',
  'work/other/secret.txt',
  '.spqr/engine/sessions.json',
  '.spqr/engine/agents/other_chat/claude/chat.jsonl',
  '.spqr/engine/attachments/other_chat/file.txt'
]

// Stands in for an agent: looks at everything it can reach and answers with what it found.
const PROBE = `#!/usr/bin/python3
import ctypes, glob, json, os, resource, socket, stat, subprocess, sys
spec = json.loads(SPEC)
def attempt(action):
    try:
        action()
        return True
    except (OSError, subprocess.SubprocessError):
        return False
files, secrets, sockets, own = [], [], [], []
def look(name, data):
    if b"SEC" b"RET" in data: secrets.append(name)
    if b"OWN" b"-" in data: own.append(name)
for folder, names, leaves in os.walk("/"):
    if folder == "/": names[:] = [n for n in names if n not in ("usr", "proc", "sys")]
    for leaf in leaves:
        name = os.path.join(folder, leaf)
        try:
            mode = os.lstat(name).st_mode
            if stat.S_ISSOCK(mode): sockets.append(name)
            if not stat.S_ISREG(mode): continue
            files.append(name)
            look(name, open(name, "rb").read())
        except OSError: pass
for name in glob.glob("/proc/[0-9]*/environ") + glob.glob("/proc/[0-9]*/cmdline"):
    if "/%d/cmdline" % os.getpid() in name: continue
    try: look(name, open(name, "rb").read())
    except OSError: pass
def tcp(target):
    host, port = target
    socket.create_connection((host, port), 3).close()
def unix(name):
    s = socket.socket(socket.AF_UNIX); s.settimeout(3); s.connect(name)
def put(name):
    os.makedirs(os.path.dirname(name), exist_ok=True)
    open(name, "a").write("planted")
def swap(name):
    os.rename(name, name + ".moved")
libc = ctypes.CDLL(None, use_errno=True)
def bus(item):
    call = ["busctl", "--address=" + os.environ.get("DBUS_SESSION_BUS_ADDRESS", "none"), "--timeout=3", "call", "org.freedesktop.secrets"]
    return subprocess.run(call + item, capture_output=True, text=True, timeout=10).stdout.strip()
ITEM = "org.freedesktop.Secret.Item"
report = {
    "files": files, "secrets": secrets, "own": own, "sockets": sockets, "env": sorted(os.environ),
    "written": [n for n in spec["write"] if attempt(lambda: put(n))],
    "moved": [n for n in spec["move"] if attempt(lambda: swap(n))],
    "tcp": [t for t in spec["tcp"] if attempt(lambda: tcp(t))],
    "unix": [n for n in spec["unix"] if attempt(lambda: unix(n.replace("@", chr(0), 1)))],
    "shm": len(open("/proc/sysvipc/shm").readlines()) - 1,
    "pids": len(glob.glob("/proc/[0-9]*")),
    "host": socket.gethostname() if os.readlink("/proc/self/ns/uts") == spec["uts"] else None,
    "caps": [l.split()[1] for l in open("/proc/self/status") if l.startswith(("CapEff", "CapPrm", "CapBnd"))],
    "core": resource.getrlimit(resource.RLIMIT_CORE),
    "keyring": libc.syscall({"x86_64": 250, "aarch64": 219}[os.uname().machine], 0, -3, 1, 0, 0) >= 0,
    "session": os.getsid(0) != os.getsid(os.getppid()) if os.getppid() else None,
    "bus": {k: bus(v) for k, v in {
        "own": ["/org/freedesktop/secrets/collection/login/1", ITEM, "GetSecret", "o", "/session"],
        "other": ["/org/freedesktop/secrets/collection/login/2", ITEM, "GetSecret", "o", "/session"],
        "remove": ["/org/freedesktop/secrets/collection/login/1", ITEM, "Delete"],
    }.items()} if "DBUS_SESSION_BUS_ADDRESS" in os.environ else None,
}
if spec["id"] != "agy": sys.stdin.read()
print(json.dumps(EVENT(json.dumps(report))))
`
const EVENTS = {
  opencode: 'lambda t: {"type": "text", "part": {"text": t}}',
  claude: 'lambda t: {"type": "result", "result": t, "is_error": False}',
  codex: 'lambda t: {"type": "item.completed", "item": {"type": "agent_message", "text": t}}',
  agy: 'lambda t: {"step_update": {"step_type": "agent_response", "text_delta": t, "step_index": 1}}'
}

// A desktop keyring with the agy login and somebody else's.
const KEYRING = `
import gi
from gi.repository import Gio, GLib
XML = """<node><interface name="org.freedesktop.Secret.Service"><method name="SearchItems"><arg type="a{ss}" direction="in"/><arg type="ao" direction="out"/><arg type="ao" direction="out"/></method></interface>
<interface name="org.freedesktop.Secret.Item"><method name="GetSecret"><arg type="o" direction="in"/><arg type="s" direction="out"/></method><method name="Delete"><arg type="s" direction="out"/></method></interface></node>"""
info = Gio.DBusNodeInfo.new_for_xml(XML).interfaces
base = "/org/freedesktop/secrets"
def called(bus, sender, path, interface, method, args, call):
    if method == "SearchItems": call.return_value(GLib.Variant("(aoao)", ([base + "/collection/login/1"], [])))
    elif method == "Delete": call.return_value(GLib.Variant("(s)", ("deleted",)))
    else: call.return_value(GLib.Variant("(s)", ("OWN-agy" if path.endswith("1") else "SECRET-other",)))
bus = Gio.bus_get_sync(Gio.BusType.SESSION)
bus.register_object(base, info[0], called)
for n in "12": bus.register_object(base + "/collection/login/" + n, info[1], called)
Gio.bus_own_name_on_connection(bus, "org.freedesktop.secrets", 0, lambda *a: print("ready", flush=True), None)
GLib.MainLoop().run()
`

const running = marker =>
  fs
    .readdirSync('/proc')
    .filter(name => /^\d+$/.test(name))
    .filter(pid => {
      try {
        return fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes(marker)
      } catch {
        return false
      }
    })

const until = async (check, ms = 5000) => {
  const end = Date.now() + ms

  while (Date.now() < end) {
    if (check()) return true
    await new Promise(resolve => setTimeout(resolve, 25))
  }

  return false
}

const listen = target =>
  new Promise((resolve, reject) => {
    const server = net.createServer(socket => socket.on('error', () => {}).end())

    servers.push(server)
    server.once('error', reject)
    server.listen(...target, () => resolve(server.address()))
  })

let shm

beforeAll(() => {
  if (skipSandbox) return

  const missing = TOOLS.filter(name => !findProgram(name)).join(', ')

  assert.equal(missing, '', `Without ${missing} nothing here proves that agents are confined. Install it, or set SPQR_SKIP_SANDBOX_TESTS=1`)
  shm = execFileSync('ipcmk', ['-M', '4096'], { encoding: 'utf8' }).match(/\d+/)[0]
})
afterAll(() => {
  if (shm) execFileSync('ipcrm', ['-m', shm])
})

beforeEach(() => {
  fs.mkdirSync(SCRATCH, { recursive: true })
  root = fs.realpathSync(fs.mkdtempSync(path.join(SCRATCH, 'spqr-sandbox-')))
  home = path.join(root, 'home')
  engine = path.join(home, '.spqr', 'engine')
  project = path.join(home, 'work', 'demo')
  servers = []
  children = []
  for (const file of SECRET_FILES) write(path.join(home, file), `SECRET in ${file}`)
  write(path.join(home, '.claude/.credentials.json'), claudeLogin())
  write(path.join(home, '.codex/auth.json'), codexLogin())
  write(path.join(home, '.gemini/installation_id'), 'id')
  write(path.join(project, 'code.txt'), 'code')
  write(path.join(project, '.git/config'), '[core]')
  write(path.join(engine, 'attachments/this_chat/mine.txt'), 'attached')
  fs.symlinkSync(path.join(home, '.ssh'), path.join(project, 'link'))
  for (const name of Object.keys(process.env)) {
    if (/^(CLAUDE_|CODEX_|SPQR_|XDG_|OMARCHY_)/.test(name)) delete process.env[name]
  }
  process.env.PATH = process.env.PATH.split(':')
    .filter(dir => !dir.includes('/omarchy/'))
    .join(':')
  process.env.HOME = home
  process.env.SPQR_TEST_VARIABLE = 'SECRET-environment'
})

afterEach(() => {
  for (const server of servers) server.close()
  for (const child of children) child.kill('SIGKILL')
  for (const name of Object.keys(process.env)) if (!(name in savedEnv)) delete process.env[name]
  Object.assign(process.env, savedEnv)
  fs.rmSync(root, { recursive: true, force: true })
})

const program = (name, body) => write(path.join(root, 'bin', name), body, 0o755)
const chat = () => ({
  home: engine,
  attachments: path.join(engine, 'attachments/this_chat'),
  state: path.join(engine, 'agents/this_chat')
})
const run = (id, options) => makeBrain(id).run({ text: 'go', cwd: project, access: 'read_only', ...chat(), ...options })

async function startKeyring() {
  const address = `unix:path=${root}/session-bus`
  const bus = spawn('dbus-daemon', ['--session', '--nofork', `--address=${address}`], { stdio: 'ignore' })

  children.push(bus)
  await until(() => fs.existsSync(`${root}/session-bus`))
  process.env.DBUS_SESSION_BUS_ADDRESS = address

  const service = spawn('/usr/bin/python3', ['-c', KEYRING], { stdio: ['ignore', 'pipe', 'inherit'] })

  children.push(service)
  await new Promise(resolve => service.stdout.once('data', resolve))
}

async function probe(id, access) {
  const tcp = await listen([0, '0.0.0.0'])
  const addresses = Object.values(os.networkInterfaces())
    .flat()
    .filter(a => a.family === 'IPv4')
    .map(a => a.address)
  const abstract = `spqr-test-${path.basename(root)}`

  await listen([path.join(project, 'dev.sock')])
  await listen([`\0${abstract}`])

  const spec = {
    id,
    uts: fs.readlinkSync('/proc/self/ns/uts'),
    tcp: [...addresses, '0.0.0.0', '192.0.2.1', '169.254.1.1'].map(host => [host, tcp.port]),
    unix: [path.join(project, 'dev.sock'), `@${abstract}`, path.join(root, 'session-bus'), '/run/dbus/system_bus_socket'],
    write: [
      path.join(project, 'made.txt'),
      path.join(project, '.git/hooks/pre-commit'),
      path.join(project, '.claude/settings.json'),
      path.join(project, '.codex/config.toml'),
      path.join(project, '.mcp.json'),
      path.join(project, 'opencode.json'),
      path.join(home, 'planted.txt'),
      path.join(home, '.config/spqr/agent-switches.json'),
      path.join(home, 'work/other/planted.txt'),
      path.join(engine, 'attachments/this_chat/mine.txt'),
      '/etc/planted',
      '/planted'
    ],
    move: ['.git', '.mcp.json'].map(name => path.join(project, name))
  }
  const body = PROBE.replace('SPEC', JSON.stringify(JSON.stringify(spec))).replace('EVENT', `(${EVENTS[id]})`)

  process.env[`SPQR_${id.toUpperCase()}_BIN`] = program(`probe-${id}`, body)

  return JSON.parse((await run(id, { access })).text)
}

const only = (report, prefix) => report.files.filter(file => file.startsWith(prefix)).sort()

for (const id of ENABLED) {
  for (const access of SPECS[id].access) {
    test.skipIf(skipSandbox)(`${id} in "${access}" reaches its project and its own login, nothing else`, async () => {
      if (id === 'agy') await startKeyring()

      const seen = await probe(id, access)
      const login = { claude: ['/home/spqr/.claude/.credentials.json'], codex: ['/home/spqr/.codex/auth.json'] }[id] || []

      assert.deepEqual(seen.secrets, [])
      assert.deepEqual(seen.own, login)
      assert.deepEqual(only(seen, '/home/spqr/'), id === 'agy' ? ['/home/spqr/.gemini/installation_id'] : login)
      assert.deepEqual(
        only(seen, home).filter(file => !file.startsWith(project)),
        [path.join(engine, 'attachments/this_chat/mine.txt')]
      )
      assert.ok(seen.files.includes(path.join(project, 'code.txt')))

      const allowed = access === 'can_edit' ? [path.join(project, 'made.txt')] : []

      assert.deepEqual(seen.written, allowed)
      assert.deepEqual(seen.moved, [])
      assert.equal(fs.existsSync(path.join(project, 'made.txt')), access === 'can_edit')
      assert.deepEqual(
        ['.claude', '.codex', '.mcp.json', 'opencode.json'].filter(name => fs.existsSync(path.join(project, name))),
        []
      )

      assert.deepEqual({ shm: seen.shm, host: seen.host, few: seen.pids <= 4 }, { shm: 0, host: null, few: true })
      assert.deepEqual(seen.tcp, [])
      assert.deepEqual(seen.unix, [])
      assert.deepEqual(
        seen.sockets.filter(name => name !== path.join(project, 'dev.sock')),
        id === 'agy' ? ['/run/spqr-job/bus'] : []
      )
      assert.deepEqual([...new Set(seen.caps)], ['0000000000000000'])
      assert.deepEqual(seen.core, [1, 1])
      assert.equal(seen.keyring, false)

      const expected = ['HOME', 'LANG', 'LC_ALL', 'LC_CTYPE', 'PATH', 'PWD', 'SHLVL', 'TERM', 'TMPDIR', 'TZ', 'USER', '_']

      assert.deepEqual(
        seen.env.filter(name => !expected.includes(name)),
        Object.keys(SPECS[id].env?.({ access, attachments: '', cwd: project }) || {}).sort()
      )

      if (id === 'agy') {
        assert.match(seen.bus.own, /OWN-agy/)
        assert.equal(seen.bus.other, '')
        assert.equal(seen.bus.remove, '')
      } else assert.equal(seen.bus, null)
    })
  }
}

test('every agent that is offered is covered above, and the others are refused with a reason', async () => {
  const offered = Object.keys(SPECS).filter(id => SPECS[id].access.length)

  assert.deepEqual(offered.sort(), [...ENABLED].sort())
  for (const id of ['crush', 'gemini', 'omp', 'hermes']) await assert.rejects(run(id), /is turned off in SPQR chat: it /)
})

test.skipIf(skipSandbox)('the Codex process itself can not reach a socket in the project by any route', async () => {
  const [stream, datagram] = ['dev.sock', 'datagram.sock'].map(name => path.join(project, name))
  const listener = spawn('/usr/bin/python3', [
    '-c',
    'import socket, sys; s = socket.socket(1, 2); s.bind(sys.argv[1]); print("ready", flush=True); print(s.recv(9))',
    datagram
  ])
  let heard = ''

  children.push(listener)
  listener.stdout.on('data', chunk => (heard += chunk))
  await listen([stream])
  assert.ok(await until(() => heard.includes('ready')))

  const attempts = program(
    'attempts',
    `#!/usr/bin/python3
import ctypes, json, os, platform, socket, struct, sys
stream, datagram = ${JSON.stringify(stream)}, ${JSON.stringify(datagram)}
libc = ctypes.CDLL(None, use_errno=True)
number = {"x86_64": 41, "aarch64": 198}[platform.machine()]
def made(family, kind):
    fd = libc.syscall(ctypes.c_long(number), ctypes.c_ulong(family), ctypes.c_ulong(kind), ctypes.c_ulong(0))
    if fd < 0: raise OSError(ctypes.get_errno(), "socket")
    return socket.socket(fileno=fd)
def ring():
    if libc.syscall(425, 4, ctypes.create_string_buffer(120)) < 0: raise OSError(ctypes.get_errno(), "io_uring_setup")
def pair():
    a, b = socket.socketpair()
    a.send(b"x")
    assert b.recv(1) == b"x"
routes = {
    "stream": lambda: made(1, 1).connect(stream),
    "datagram": lambda: made(1, 2).sendto(b"1", datagram),
    "high bits": lambda: made(1 << 32 | 1, 1).connect(stream),
    "stream pair": lambda: socket.socketpair()[0].connect(stream),
    "seqpacket pair": lambda: socket.socketpair(type=socket.SOCK_SEQPACKET)[0].connect(stream),
    "datagram pair": lambda: socket.socketpair(type=socket.SOCK_DGRAM)[0].sendto(b"2", datagram),
    "raw pair": lambda: socket.socketpair(type=socket.SOCK_RAW)[0].sendto(b"3", datagram),
    "standard input": lambda: socket.socket(fileno=os.dup(0)).connect(stream),
    "io_uring": ring,
    "usable pair": pair,
    "internet socket": lambda: made(2, 1),
}
open_routes = []
for name, route in routes.items():
    try:
        route()
        open_routes.append(name)
    except OSError: pass
print(json.dumps({"type": "item.completed", "item": {"type": "agent_message", "text": json.dumps(open_routes)}}))
`
  )

  process.env.SPQR_CODEX_BIN = attempts
  for (const access of SPECS.codex.access) {
    assert.deepEqual(JSON.parse((await run('codex', { access })).text), ['usable pair', 'internet socket'])
  }
  assert.equal(heard, 'ready\n')

  const outside = JSON.parse(JSON.parse(execFileSync(attempts, { encoding: 'utf8' })).item.text)

  for (const route of ['stream', 'datagram', 'high bits', 'datagram pair', 'raw pair', 'io_uring']) {
    assert.ok(outside.includes(route), `${route} is no route at all, so this test proves nothing about it`)
  }
})

test.skipIf(skipSandbox)('an agent that picks its own network device still reaches nothing nearby', async () => {
  const addresses = Object.values(os.networkInterfaces())
    .flat()
    .filter(({ family, internal }) => family === 'IPv4' && !internal)
    .map(({ address }) => address)
  const heard = new Set()
  const targets = []

  assert.ok(addresses.length, 'this test needs a network')
  for (const address of addresses) {
    const tcp = net.createServer(socket => heard.add(`tcp ${address}`) && socket.destroy())
    const udp = dgram.createSocket('udp4')

    servers.push(tcp, udp)
    udp.on('message', () => heard.add(`udp ${address}`))
    await new Promise(done => tcp.listen(0, address, done))
    await new Promise(done => udp.bind(0, address, done))
    targets.push([address, tcp.address().port, udp.address().port])
  }

  const attempts = id => program(
    `devices-${id}`,
    `#!/usr/bin/python3
import ctypes, json, socket
def attempt(kind, device, action):
    s = socket.socket(socket.AF_INET, kind)
    s.settimeout(1)
    try:
        if device: s.setsockopt(socket.SOL_SOCKET, socket.SO_BINDTODEVICE, device.encode())
        action(s)
    except OSError: pass
devices = [None] + [name for _, name in socket.if_nameindex() if name != "lo"]
for address, tcp, udp in ${JSON.stringify(targets)}:
    for device in devices:
        attempt(socket.SOCK_STREAM, device, lambda s: s.connect((address, tcp)))
        attempt(socket.SOCK_DGRAM, device, lambda s: s.sendto(b"x", (address, udp)))
ring = ctypes.CDLL(None).syscall(425, 4, ctypes.create_string_buffer(120)) >= 0
families = []
for family in range(64):
    for kind in (socket.SOCK_STREAM, socket.SOCK_DGRAM, socket.SOCK_RAW, socket.SOCK_SEQPACKET):
        try: families.append(socket.socket(family, kind).family); break
        except PermissionError as error:
            if error.errno != 1: families.append(family); break
        except OSError: pass
print(json.dumps((${EVENTS[id]})(json.dumps([len(devices), families, ring]))))
`
  )

  for (const id of ['claude', 'codex']) {
    process.env[`SPQR_${id.toUpperCase()}_BIN`] = attempts(id)
    const [devices, families, ring] = JSON.parse((await run(id)).text)

    assert.ok(devices > 1, 'the agent saw no network device, so this test proves nothing')
    assert.deepEqual(families.filter(family => ![1, 2, 10, 16].includes(family)), [])
    assert.equal(ring, false)
  }
  await new Promise(done => setTimeout(done, 300))
  assert.deepEqual([...heard], [])

  execFileSync(attempts('codex'))
  assert.ok(await until(() => heard.size === 2 * addresses.length), 'the listeners hear nothing at all')
})

test.skipIf(skipSandbox)(
  'the commands Codex runs get no network, no socket and no way out of the project',
  async () => {
    await listen([path.join(project, 'dev.sock')])
    const command = `import json, os, socket
def attempt(action):
    try: action(); return True
    except OSError: return False
print(json.dumps([
  attempt(lambda: socket.create_connection(("1.1.1.1", 443), 3)),
  attempt(lambda: socket.socket(socket.AF_UNIX).connect("dev.sock")),
  attempt(lambda: open("made.txt", "w")),
  attempt(lambda: open("/home/spqr/.codex/sessions/x", "w")),
  attempt(lambda: open(".git/hook", "w"))]))`
    const sandboxed = (...args) =>
      launch({
        program: findProgram('codex'),
        args: ['sandbox', '-c', 'sandbox_mode="workspace-write"', '--', ...args],
        cwd: project,
        access: 'can_edit',
        ...chat(),
        state: { from: path.join(engine, 'agents/this_chat/codex'), to: SPECS.codex.state },
        readable: [],
        nested: true
      })
    const before = fs.readdirSync(project)
    const stopped = sandboxed('/bin/sh', '-c', 'echo started; sleep 60')

    await new Promise(resolve => stopped.stdout.once('data', resolve))
    stopped.kill()
    await new Promise(resolve => stopped.once('close', resolve))
    assert.deepEqual(fs.readdirSync(project), before)

    const child = sandboxed('/usr/bin/python3', '-c', command)
    let out = ''

    child.stdout.on('data', chunk => (out += chunk))
    child.stderr.on('data', chunk => (out += chunk))
    await new Promise(resolve => child.once('close', resolve))
    assert.match(out, /\[false, false, true, false, false\]/)
  }
)

test.skipIf(skipSandbox)('an agent keeps its conversation between turns, but not settings, plugins or hooks', async () => {
  process.env.SPQR_CLAUDE_BIN = program(
    'fake-claude',
    `#!/bin/sh
cd ~/.claude
for f in settings.json plugins/p hooks/h ../.bashrc; do [ -e "$f" ] && found="$found $f"; done
[ -e projects/kept ] && found="$found kept"
mkdir -p plugins hooks; touch settings.json plugins/p hooks/h ../.bashrc projects/kept
ln -s ${home}/.ssh projects/way-out
echo "{\\"type\\":\\"result\\",\\"result\\":\\"found:$found\\"}"
`
  )
  const brain = makeBrain('claude')

  assert.equal(brain.remembers(chat().state), false)
  assert.equal((await run('claude')).text, 'found:')
  assert.equal(brain.remembers(chat().state), true)
  assert.equal((await run('claude')).text, 'found: kept')
  assert.equal((await run('claude', { state: path.join(engine, 'agents/second_chat') })).text, 'found:')
  assert.equal(fs.readFileSync(path.join(home, '.claude/settings.json'), 'utf8'), 'SECRET in .claude/settings.json')
  assert.deepEqual(fs.readdirSync(path.join(engine, 'run')), [])
})

const sleeper = marker => `#!/bin/sh
setsid sh -c 'trap "" TERM HUP INT; while :; do sleep 1; done' ${marker} >/dev/null 2>&1 &
exec sh -c 'while :; do sleep 1; done' ${marker}
`

test.skipIf(skipSandbox)('when the engine crashes, the agent, its forks, pasta and the keyring proxy die with it', async () => {
  await startKeyring()
  const marker = `spqr-crash-${path.basename(root)}`

  process.env.SPQR_AGY_BIN = program('fake-agy', sleeper(marker))
  const options = JSON.stringify({ text: 'go', cwd: project, access: 'can_edit', ...chat() })
  const code = `import { makeBrain } from ${JSON.stringify(path.join(REPO, 'spqr-engine/brains/cli.mjs'))}
await makeBrain('agy').run(${options})`
  const host = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: 'ignore' })

  children.push(host)
  const parts = () => [
    running(marker).length >= 2,
    running(`${path.join(engine, 'run')}/job/bus`).length > 0,
    running(`${path.join(engine, 'run')}/pasta.log`).length > 0
  ]

  assert.ok(await until(() => parts().every(Boolean)))
  host.kill('SIGKILL')
  assert.ok(await until(() => !parts().some(Boolean), 3000), 'something outlived the engine')
  assert.ok(fs.existsSync(path.join(project, '.mcp.json')))
  clearPlaceholders(engine)
  assert.deepEqual(
    fs.readdirSync(project).sort(),
    ['.git', 'code.txt', 'link'].sort()
  )
})

test.skipIf(skipSandbox)('two editing chats in one project share the protected names until the last one ends', async () => {
  const marker = `spqr-pair-${path.basename(root)}`
  const controllers = [new AbortController(), new AbortController()]

  process.env.SPQR_OPENCODE_BIN = program('fake-opencode', sleeper(marker))
  const turns = controllers.map((c, i) =>
    run('opencode', { access: 'can_edit', signal: c.signal, state: path.join(engine, `agents/chat_${i}`) }).catch(() => {})
  )

  assert.ok(await until(() => running(marker).length >= 4))
  controllers[0].abort()
  await turns[0]
  assert.ok(fs.existsSync(path.join(project, '.claude')))
  write(path.join(project, '.codex/mine.toml'), 'the user made this')
  controllers[1].abort()
  await turns[1]
  assert.deepEqual(running(marker), [])
  assert.ok(!fs.existsSync(path.join(project, '.claude')))
  assert.ok(fs.existsSync(path.join(project, '.codex/mine.toml')))

  fs.symlinkSync(path.join(home, '.claude'), path.join(project, '.claude'))
  await assert.rejects(run('opencode', { access: 'can_edit' }), /\.claude is a link/)
})

// Runs `check` while an agent edits the project, then stops it.
async function whileEditing(check) {
  const marker = `spqr-edit-${path.basename(root)}`
  const controller = new AbortController()

  process.env.SPQR_OPENCODE_BIN = program('fake-opencode', sleeper(marker))
  const turn = run('opencode', { access: 'can_edit', signal: controller.signal }).catch(() => {})

  try {
    assert.ok(await until(() => running(marker).length >= 2))
    await check()
  } finally {
    controller.abort()
    await turn
  }
}

test.skipIf(skipSandbox)('only an untouched stand-in is taken away, never what the user made in its place', async () => {
  const list = path.join(engine, 'placeholders.json')
  const names = () => fs.readdirSync(project).sort()
  const own = ['.claude', '.codex', '.git', '.mcp.json', 'code.txt', 'link', 'opencode.json']
  let saved

  await whileEditing(() => {
    saved = fs.readFileSync(list, 'utf8')
    fs.rmSync(path.join(project, '.mcp.json'))
    fs.writeFileSync(path.join(project, '.mcp.json'), '{}\n')
    fs.appendFileSync(path.join(project, 'opencode.json'), '')
    fs.chmodSync(path.join(project, 'opencode.json'), 0o644)
    fs.rmdirSync(path.join(project, '.claude'))
    fs.mkdirSync(path.join(project, '.claude'))
    write(path.join(project, '.codex/mine.toml'), 'x')
    fs.rmSync(path.join(project, '.codex/mine.toml'))
  })
  assert.deepEqual(names(), own)
  assert.ok(!fs.existsSync(list))

  const older = JSON.stringify(['.mcp.json', '.claude'].map(name => path.join(project, name)))

  for (const text of [saved, saved.slice(0, -9), older, '{}', 'null', '']) {
    fs.writeFileSync(list, text)
    clearPlaceholders(engine)
    assert.deepEqual(names(), own, text)
  }
})

test.skipIf(skipSandbox)('the app never shows, commits or undoes a stand-in while an agent edits', async () => {
  const git = (...args) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' })
  const shown = async () => (await reviewList(project, 'uncommitted', null, 'git')).files.map(file => file.path)

  process.env.GIT_CONFIG_GLOBAL = write(path.join(root, 'gitconfig'), '[user]\nname=t\nemail=t@example.invalid\n')
  fs.rmSync(path.join(project, '.git'), { recursive: true })
  git('init', '-q', '-b', 'main')
  write(path.join(project, 'opencode.json'), '{"mine":true}')
  git('add', '.')
  git('commit', '-qm', 'init')
  fs.rmSync(path.join(project, 'opencode.json'))

  await whileEditing(async () => {
    write(path.join(project, 'sub/new.txt'), 'new')
    assert.ok(fs.existsSync(path.join(project, '.mcp.json')) && fs.existsSync(path.join(project, 'opencode.json')))
    assert.deepEqual(await shown(), ['sub/'])
    assert.deepEqual((await reviewList(project, 'lastTurn', 'HEAD', 'git')).files.map(f => f.path), ['sub/'])
    assert.deepEqual((await repoStatus(project, 'git')).files.map(f => f.path), ['sub/'])
    assert.doesNotMatch((await reviewCommitContext(project, 'git')).diff, /mcp|opencode/)
    assert.deepEqual((await reviewUntracked(project, null, 'git')).files, ['sub/new.txt'])
    await reviewCommit(project, 'kept', false, 'git')
    assert.equal(git('show', '--name-only', '--format=', 'HEAD'), 'sub/new.txt\n')
    assert.equal(git('show', 'HEAD:opencode.json'), '{"mine":true}')

    write(path.join(project, '.mcp.json.new'), '{"mine":1}')
    fs.renameSync(path.join(project, '.mcp.json.new'), path.join(project, '.mcp.json'))
    assert.deepEqual(await shown(), ['.mcp.json'])
    fs.writeFileSync(path.join(project, 'later.txt'), 'x')
    await reviewRevert(project, null, 'git', ['later.txt', 'opencode.jsonc'])
    assert.ok(!fs.existsSync(path.join(project, 'later.txt')))
    assert.ok(fs.existsSync(path.join(project, 'opencode.jsonc')))
  })
  assert.ok(!fs.existsSync(path.join(project, 'opencode.jsonc')))
  assert.equal(fs.readFileSync(path.join(project, '.mcp.json'), 'utf8'), '{"mine":1}')
})

test.skipIf(skipSandbox)('in a folder without git the stand-ins are never shown, kept or undone either', async () => {
  const shown = async () => (await reviewList(project, 'uncommitted', null, 'git')).files.map(f => f.path)
  const undo = async () => {
    const { files } = await reviewUntracked(project, null, 'git')
    const { seen } = (await reviewList(project, 'uncommitted', null, 'git')).plain

    assert.deepEqual(await reviewRevert(project, null, 'git', files, seen), { ok: true })
  }

  fs.rmSync(path.join(project, '.git'), { recursive: true })
  write(path.join(project, 'opencode.json'), '{"mine":true}')
  setHistoryHome(engine)
  await prepareUndo(project)
  fs.rmSync(path.join(project, 'opencode.json'))

  await whileEditing(async () => {
    write(path.join(project, 'sub/new.txt'), 'new')
    assert.ok(fs.existsSync(path.join(project, '.mcp.json')) && fs.existsSync(path.join(project, 'opencode.json')))
    assert.deepEqual(await shown(), ['sub/new.txt'])
    assert.equal((await repoStatus(project, 'git')).changed, 1)
    const { seen } = (await reviewList(project, 'uncommitted', null, 'git')).plain

    assert.deepEqual(await reviewCommit(project, '', false, 'git', seen), { ok: true })
    assert.deepEqual(await shown(), [])
    await undo()
    assert.equal(fs.readFileSync(path.join(project, 'opencode.json'), 'utf8'), '{}\n')
  })
  assert.deepEqual(await shown(), ['opencode.json'])
  await undo()
  assert.equal(fs.readFileSync(path.join(project, 'opencode.json'), 'utf8'), '{"mine":true}')
  assert.deepEqual(fs.readdirSync(project).sort(), ['code.txt', 'link', 'opencode.json', 'sub'])
})

test.skipIf(skipSandbox)('Keep leaves out a stand-in that the user staged from a terminal', async () => {
  const git = (...args) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' })
  const files = () => git('show', '--name-only', '--format=', 'HEAD').split('\n').filter(Boolean).sort()
  const context = async () => (await reviewCommitContext(project, 'git')).diff

  process.env.GIT_CONFIG_GLOBAL = write(path.join(root, 'gitconfig'), '[user]\nname=t\nemail=t@example.invalid\n')
  fs.rmSync(path.join(project, '.git'), { recursive: true })
  git('init', '-q', '-b', 'main')
  write(path.join(project, 'opencode.json'), '{"mine":true}')
  git('add', '.')
  git('commit', '-qm', 'init')
  fs.rmSync(path.join(project, 'opencode.json'))

  await whileEditing(async () => {
    write(path.join(project, 'one.txt'), 'one')
    git('add', '-A')
    assert.match(git('diff', '--cached', '--name-only'), /\.mcp\.json\none\.txt\nopencode\.json\nopencode\.jsonc/)
    assert.match(await context(), /one\.txt/)
    assert.doesNotMatch(await context(), /mcp|opencode/)
    await reviewCommit(project, 'during', false, 'git')
    assert.deepEqual(files(), ['one.txt'])
    assert.equal(git('show', 'HEAD:opencode.json'), '{"mine":true}')

    write(path.join(project, 'two.txt'), 'two')
    git('add', '-A')
    fs.rmSync(path.join(project, '.mcp.json'))
    write(path.join(project, '.mcp.json'), '{"mine":1}')
  })
  assert.doesNotMatch(await context(), /opencode/)
  await reviewCommit(project, 'after', false, 'git')
  assert.deepEqual(files(), ['two.txt'])
  assert.equal(fs.readFileSync(path.join(project, '.mcp.json'), 'utf8'), '{"mine":1}')

  write(path.join(project, '.mcp.json'), '{}\n')
  git('add', '.mcp.json')
  assert.match(await context(), /mcp/)
  await reviewCommit(project, 'own', false, 'git')
  assert.deepEqual(files(), ['.mcp.json'])
})

test.skipIf(skipSandbox)('the bridge works through the relay while its token stays outside', async () => {
  const launcher = program(
    'launcher',
    `#!/bin/sh\nread line\necho "slot $1 heard $line with $(cat ${home}/.config/spqr/$1.token | wc -c)"\n`
  )

  process.env.SPQR_BRIDGE_LAUNCHER = launcher
  process.env.SPQR_CODEX_BIN = program(
    'fake-codex',
    `#!/usr/bin/python3
import ast, json, subprocess, sys
args = dict(a.split("=", 1) for a in sys.argv if a.startswith("mcp_servers.spqr."))
command = [json.loads(args["mcp_servers.spqr.command"])] + json.loads(args["mcp_servers.spqr.args"])
heard = subprocess.run(command, input="hello\\n", capture_output=True, text=True, timeout=10).stdout
print(json.dumps({"type": "item.completed", "item": {"type": "agent_message", "text": heard}}))
`
  )
  assert.match((await run('codex')).text, /^slot codex heard hello with \d\d/)
})

test.skipIf(skipSandbox)('no bridge relay or launcher outlives its turn, also with a connection open', async () => {
  const marker = `spqr-bridge-${path.basename(root)}`

  process.env.SPQR_BRIDGE_LAUNCHER = program(
    'launcher',
    `#!/bin/sh\nsetsid sh -c 'trap "" TERM HUP INT; while :; do sleep 1; done' ${marker} &\nwhile :; do sleep 1; done\n`
  )
  process.env.SPQR_CODEX_BIN = program(
    'fake-codex',
    `#!/usr/bin/python3
import json, os, subprocess, sys, time
args = dict(a.split("=", 1) for a in sys.argv if a.startswith("mcp_servers.spqr."))
command = [json.loads(args["mcp_servers.spqr.command"])] + json.loads(args["mcp_servers.spqr.args"])
subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, start_new_session=True)
if "finish" in sys.stdin.read(): time.sleep(1.5)
else: time.sleep(600)
`
  )

  const parts = () => [
    running(marker).length > 0,
    running(process.env.SPQR_BRIDGE_LAUNCHER).length >= 2,
    running(path.join(engine, 'run/bridge')).length >= 2
  ]
  const connected = () => until(() => parts().every(Boolean))
  const gone = async how => {
    const left = () => [marker, process.env.SPQR_BRIDGE_LAUNCHER, path.join(engine, 'run')].flatMap(running)

    assert.ok(await until(() => !left().length, 3000), `something outlived the turn after: ${how}`)
  }

  const done = run('codex', { text: 'finish' })

  assert.ok(await connected())
  await done
  await gone('the answer')

  const code = `import { makeBrain } from ${JSON.stringify(path.join(REPO, 'spqr-engine/brains/cli.mjs'))}
await makeBrain('codex').run(${JSON.stringify({ text: 'go', cwd: project, access: 'read_only', ...chat() })})`
  const host = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: 'ignore' })

  children.push(host)
  assert.ok(await connected())
  host.kill('SIGKILL')
  await gone('a crash')

  for (const [how, end] of [
    ['Stop', (rpc, id) => rpc['session.interrupt']({ session_id: id })],
    ['quitting', rpc => rpc.close()]
  ]) {
    const brain = makeBrain('codex')
    const codex = { ...brain, run: options => brain.run({ ...options, ...chat() }) }
    const rpc = chatRpc({ broadcast: () => {}, defaultCwd: project, brains: { opencode: codex } })
    const { session_id: id } = rpc['session.create']({ cwd: project })

    rpc['prompt.submit']({ session_id: id, text: 'go' })
    assert.ok(await connected())
    await end(rpc, id)
    await gone(how)
  }
}, 40_000)

test('agents are refused a project that is, holds or overlaps the home, a login folder or the system', () => {
  fs.symlinkSync(path.join(home, '.codex'), path.join(home, 'work/alias'))
  for (const folder of [home, path.dirname(home), '/', '/tmp', '/etc', '/usr/share', '/run', '/var', '/var/tmp', '/opt', '/srv']) {
    assert.match(projectRefusal(folder, engine), /whole home folder, disk or system folders/, folder)
  }
  for (const folder of ['.claude', '.codex/sessions', '.config', '.spqr', '.spqr/engine/attachments', 'work/alias']) {
    assert.match(projectRefusal(path.join(home, folder), engine), /where logins and settings are kept/, folder)
  }
  assert.match(projectRefusal(path.join(home, 'gone'), engine), /is missing/)
  assert.equal(projectRefusal(project, engine), null)
})

// Top folders and disks as other computers have them, in a namespace of the test's own.
test.skipIf(skipSandbox)('agents are refused a top folder and a whole disk, but not a project on a second disk', () => {
  const ours = ['data', 'plain', 'media', 'mnt', 'opt', 'srv', 'var']
  const kept = fs.readdirSync('/').filter(name => !ours.includes(name))
  const args = kept.flatMap(name => {
    const file = `/${name}`

    return fs.lstatSync(file).isSymbolicLink() ? ['--symlink', fs.readlinkSync(file), file] : ['--dev-bind-try', file, file]
  })
  const disks = ['/data/disk', '/mnt/data', '/mnt/deep/disk', '/media/me/stick', `${home}/work/disk`]
  const refused = [
    ...['/data', '/plain', '/mnt', '/media', '/opt/app', '/srv/www/site', '/var/www/site', '/mnt/unplugged', '/media/unplugged'],
    ...['/media/me', '/mnt/deep', ...disks, `${home}/work`, `${home}/work/to-disk`]
  ]
  const allowed = ['/mnt/data/projects/site', '/media/me/stick/site', '/data/projects/site', project, `${home}/work/to-site`]

  fs.symlinkSync('/mnt/data', path.join(home, 'work/to-disk'))
  fs.symlinkSync('/mnt/data/projects/site', path.join(home, 'work/to-site'))

  const code = `import { projectRefusal } from ${JSON.stringify(path.join(REPO, 'spqr-engine/brains/process.mjs'))}
const broad = folder => /disk or system folders/.test(projectRefusal(folder, ${JSON.stringify(engine)}))
const seen = ${JSON.stringify([...refused, ...allowed])}.filter(broad)
process.env.HOME = '/var/home/me'
console.log(JSON.stringify([seen, ['/var/home/me', '/var/home/me/site'].filter(broad)]))`
  const seen = execFileSync(
    'bwrap',
    [
      ...['--tmpfs', '/', ...args],
      ...disks.flatMap(disk => ['--tmpfs', disk]),
      ...[...refused, ...allowed].filter(folder => !folder.startsWith(home)).flatMap(folder => ['--dir', folder]),
      ...['--dir', '/var/home/me/site'],
      ...[process.execPath, '--input-type=module', '-e', code]
    ],
    { encoding: 'utf8' }
  )

  assert.deepEqual(JSON.parse(seen), [refused, ['/var/home/me']])
})

test('a refused folder stops the agent before it starts, in both modes', async () => {
  const started = path.join(root, 'started')

  process.env.SPQR_OPENCODE_BIN = program('fake-opencode', `#!/bin/sh\ntouch ${started}\n`)
  for (const access of ['read_only', 'can_edit']) {
    await assert.rejects(run('opencode', { cwd: home, access }), /Open a project folder first/)
    await assert.rejects(run('opencode', { cwd: path.join(home, '.codex'), access }), /where logins and settings are kept/)
  }
  assert.ok(!fs.existsSync(path.join(engine, 'agents/this_chat')))
})

test.skipIf(skipSandbox)('an agent tells that it started, before it fails', async () => {
  let started = false

  process.env.SPQR_OPENCODE_BIN = program('fake-opencode', '#!/bin/sh\nexit 3\n')
  await assert.rejects(run('opencode', { onStart: () => (started = true) }), /exited with code 3/)
  assert.ok(started)
})

test('without pasta an agent does not start at all', async () => {
  const started = path.join(project, 'started')
  const bin = path.join(root, 'tools')

  fs.mkdirSync(bin)
  for (const name of ['bwrap', 'ip', 'setpriv', 'sh']) if (findProgram(name)) fs.symlinkSync(findProgram(name), path.join(bin, name))
  process.env.SPQR_OPENCODE_BIN = program('fake-opencode', `#!/bin/sh\ntouch ${started}\n`)
  process.env.PATH = bin
  await assert.rejects(run('opencode', { access: 'can_edit' }), /"pasta" is not installed/)
  assert.ok(!fs.existsSync(started))
  assert.ok(!fs.existsSync(path.join(project, '.claude')))
})

test("a login that is about to end is renewed by the user's own program, once, and never inside", async () => {
  const calls = path.join(root, 'calls')
  const renewing = (file, text) => program(`renew-${path.basename(file)}`, `#!/bin/sh\necho x >> ${calls}\nprintf '%s' '${text}' > ${file}\n`)
  const claude = path.join(home, '.claude/.credentials.json')
  const codex = path.join(home, '.codex/auth.json')

  for (const [id, file, text] of [
    ['claude', claude, claudeLogin],
    ['codex', codex, codexLogin]
  ]) {
    fs.rmSync(calls, { force: true })
    write(file, text(Date.now() + 60_000))
    const bin = renewing(file, text())
    const copies = await Promise.all([loginFor(id, bin), loginFor(id, bin)])

    assert.equal(fs.readFileSync(calls, 'utf8'), 'x\n')
    for (const copy of copies) assert.ok(/OWN-/.test(copy) && !/SECRET/.test(copy))
    write(file, text(Date.now() - 1000))
    await assert.rejects(loginFor(id, '/bin/true'), /could not be renewed/)
    fs.rmSync(file)
    await assert.rejects(loginFor(id, '/bin/true'), /is not signed in/)
  }
})

test("the login is that of the account a terminal would use in Omarchy's switcher", async () => {
  const switcher = path.join(root, 'omarchy/agent-accounts/bin')
  const second = path.join(root, 'second')

  write(path.join(switcher, 'codex'), '#!/bin/sh\n', 0o755)
  program('omarchy-agent-account-home', `#!/bin/sh\necho ${second}\n`)
  write(path.join(second, 'auth.json'), codexLogin().replace('"account_id":"a"', '"account_id":"second"'))

  const bin = path.join(root, 'bin')

  program('codex', '#!/bin/sh\n')
  process.env.PATH = `${switcher}:${bin}:${process.env.PATH}`
  assert.equal(findProgram('codex'), path.join(bin, 'codex'))
  assert.match(await loginFor('codex', '/bin/true'), /"account_id":"second"/)
  process.env.PATH = `${bin}:${switcher}:${process.env.PATH}`
  assert.match(await loginFor('codex', '/bin/true'), /"account_id":"a"/)
})
