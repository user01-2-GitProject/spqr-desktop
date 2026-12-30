// Starting, stopping and confining agent programs. Every agent is started by launch(), in three
// layers: an outer process namespace that holds everything belonging to one turn, `pasta` with a
// network that reaches the internet but not this computer or its local networks, and an empty
// root folder that holds only what launch() puts there.

import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

export const AGENT_HOME = '/home/spqr'
const BRIDGE_PORT = '7777'

const SYSTEM_PATHS = [
  '/usr',
  '/bin',
  '/sbin',
  '/lib',
  '/lib64',
  '/etc/hosts',
  '/etc/nsswitch.conf',
  '/etc/passwd',
  '/etc/group',
  '/etc/ld.so.cache',
  '/etc/localtime',
  '/etc/ssl/certs',
  '/etc/ssl/cert.pem',
  '/etc/ssl/openssl.cnf',
  '/etc/ca-certificates',
  '/etc/pki'
]
const SYSTEM_ROOTS = ['/usr', '/bin', '/sbin', '/lib', '/lib64', '/etc', '/proc', '/dev', '/run', '/sys', '/boot']
const SERVICE_ROOTS = ['/var', '/opt', '/srv']
const DISK_ROOTS = ['/', '/mnt', '/media']
const LOGIN_PATHS = [
  '.aws',
  '.cache',
  '.claude',
  '.claude.json',
  '.codex',
  '.config',
  '.gemini',
  '.gnupg',
  '.hermes',
  '.local',
  '.netrc',
  '.npmrc',
  '.omp',
  '.pypirc',
  '.spqr',
  '.ssh'
]
const LOCAL_NETWORKS = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '100.64.0.0/10', '169.254.0.0/16']
// The rest of what never leaves this computer or its network: itself, multicast and reserved ranges.
const NOT_INTERNET = ['0.0.0.0/8', '127.0.0.0/8', '192.0.0.0/24', '198.18.0.0/15', '224.0.0.0/3']
const ENV_KEPT = ['LANG', 'LC_ALL', 'TERM', 'TZ', 'USER']

// Project files other programs load settings, plugins or hooks from. An editing agent may read
// them but not change or add them.
const GUARDED_DIRS = ['.git', '.aws', '.claude', '.codex', '.opencode', '.gemini', '.agents', '.hermes', '.omp']
export const GUARDED_FILES = ['.mcp.json', 'opencode.json', 'opencode.jsonc']
export const STAND_IN_TEXT = '{}\n'

export const isWithin = (dir, parent) => {
  const relative = path.relative(parent, dir)

  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}

export function abortError(signal) {
  const error = new Error('The operation was aborted', { cause: signal.reason })

  error.name = 'AbortError'

  return error
}

const realOr = file => {
  try {
    return fs.realpathSync(file)
  } catch {
    return path.resolve(file)
  }
}

const mountPoints = () =>
  fs
    .readFileSync('/proc/self/mountinfo', 'utf8')
    .trim()
    .split('\n')
    .map(line => line.split(' ')[4].replace(/\\(\d{3})/g, (_, code) => String.fromCharCode(parseInt(code, 8))))

// Too broad for an agent: the home folder or what holds it, anything that belongs to the system or
// its services, every folder directly under /, /mnt or /media, and a folder that is a mounted disk
// or has one inside. A home folder may itself be in /var (Fedora Atomic).
const isBroad = (folder, home) =>
  isWithin(home, folder) ||
  DISK_ROOTS.includes(path.dirname(folder)) ||
  SYSTEM_ROOTS.some(root => isWithin(folder, realOr(root))) ||
  (!isWithin(folder, home) && SERVICE_ROOTS.some(root => isWithin(folder, realOr(root)))) ||
  mountPoints().some(mount => isWithin(mount, folder))

/** Why agents may not work in this folder, in words for the user, or null when they may. */
export function projectRefusal(cwd, engineHome) {
  let folder

  try {
    folder = fs.realpathSync(cwd)
  } catch {
    return `The project folder ${cwd} is missing`
  }

  const home = realOr(os.homedir())
  const overlaps = other => isWithin(folder, other) || isWithin(other, folder)

  if (isBroad(folder, home)) {
    return 'Open a project folder first: an agent can not work in your whole home folder, disk or system folders'
  }

  const login = [...LOGIN_PATHS.map(name => realOr(path.join(home, name))), realOr(engineHome)].find(overlaps)

  return login ? `Pick another project folder: ${folder} overlaps ${login}, where logins and settings are kept` : null
}

const isSwitcher = file => file.includes('/omarchy/agent-accounts/')

const programs = name =>
  (process.env.PATH || '')
    .split(':')
    .filter(Boolean)
    .map(dir => path.join(dir, name))
    .filter(file => {
      try {
        fs.accessSync(file, fs.constants.X_OK)

        return fs.statSync(file).isFile()
      } catch {
        return false
      }
    })

/** The first program called `name` on PATH, skipping Omarchy's account switcher scripts. */
export const findProgram = name => programs(name).find(file => !isSwitcher(file))

/** Whether typing `name` in a terminal would go through Omarchy's account switcher. */
export const usesSwitcher = name => isSwitcher(programs(name)[0] || '')

function required(name) {
  const file = findProgram(name)

  if (!file) throw new Error(`"${name}" is not installed. SPQR needs it to keep agents inside the project folder`)

  return file
}

const inSystem = file => ['/usr', '/bin', '/lib', '/lib64'].some(root => isWithin(file, root))

// The agent's own program: its package folder when it has one, else the single file.
function programFiles(program) {
  const real = fs.realpathSync(program)
  const files = []
  const head = Buffer.alloc(128)
  const fd = fs.openSync(real)

  fs.readSync(fd, head)
  fs.closeSync(fd)

  const node = /^#!.*\bnode\b/.test(head.toString('latin1')) ? fs.realpathSync(required('node')) : null

  if (!inSystem(real)) {
    const root = [1, 2, 3]
      .map(up => path.resolve(real, '../'.repeat(up)))
      .find(dir => ['package.json', 'codex-package.json'].some(name => fs.existsSync(path.join(dir, name))))

    files.push(root && !isWithin(realOr(os.homedir()), root) ? root : real)
  }

  if (node && !inSystem(node)) files.push(node)

  return { real, files, path: node ? [path.dirname(node)] : [] }
}

// Each stand-in by its file name: how many turns need it, and what identifies it. The change time
// moves with every write, rename and permission change, so a stand-in the user touched or replaced
// no longer matches. The device number is left out because btrfs may number it anew after a restart.
const placeholders = new Map()
const placeholderList = home => path.join(home, 'placeholders.json')

function identity(file) {
  const stat = fs.lstatSync(file, { bigint: true, throwIfNoEntry: false })

  return stat && `${stat.ino}:${stat.ctimeNs}`
}

function removePlaceholder([file, id]) {
  try {
    if (identity(file) !== id) return
    if (fs.lstatSync(file).isDirectory()) fs.rmdirSync(file)
    else fs.unlinkSync(file)
  } catch {
    // It is gone already, or can not be removed.
  }
}

/** The stand-ins that are in project folders now. They are SPQR's, not the user's. */
export const standIns = () =>
  [...placeholders].filter(([file, { id }]) => identity(file) === id).map(([file]) => file)

/** Remove the stand-ins a crashed engine left in project folders. Without a readable list nothing is removed. */
export function clearPlaceholders(home) {
  try {
    JSON.parse(fs.readFileSync(placeholderList(home), 'utf8')).forEach(removePlaceholder)
  } catch {
    // There were none, or the list is damaged.
  }

  fs.rmSync(placeholderList(home), { force: true })
}

// Only something that exists can be mounted read-only, so names that are missing get an empty
// stand-in for the length of the turn.
function guardProject(cwd, home) {
  const files = [...GUARDED_DIRS, ...GUARDED_FILES].map(name => path.join(cwd, name))
  const saveList = () => fs.writeFileSync(placeholderList(home), JSON.stringify([...placeholders].map(([file, { id }]) => [file, id])))
  const link = files.find(file => fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink())

  if (link) {
    throw new Error(`"Can edit" is not possible here: ${link} is a link, so SPQR can not protect what it points to`)
  }

  const held = files.filter(file => placeholders.has(file) || !fs.existsSync(file))

  for (const file of held) {
    const entry = placeholders.get(file) || { turns: 0 }

    entry.turns += 1
    placeholders.set(file, entry)
  }

  const guard = {
    files,
    release() {
      for (const file of held.splice(0)) {
        const entry = placeholders.get(file)

        entry.turns -= 1
        if (!entry.turns) {
          placeholders.delete(file)
          removePlaceholder([file, entry.id])
        }
      }

      if (placeholders.size) saveList()
      else fs.rmSync(placeholderList(home), { force: true })
    }
  }

  try {
    for (const file of held.filter(name => !fs.existsSync(name))) {
      if (GUARDED_DIRS.includes(path.basename(file))) fs.mkdirSync(file)
      else fs.writeFileSync(file, STAND_IN_TEXT, { flag: 'wx' })
      placeholders.get(file).id = identity(file)
    }
    if (held.length) saveList()
  } catch (error) {
    guard.release()
    throw error
  }

  return guard
}

/** The keyring entry that holds agy's own login. */
export async function keyringItem() {
  const search = ['call', 'org.freedesktop.secrets', '/org/freedesktop/secrets', 'org.freedesktop.Secret.Service']
  let items

  try {
    const { stdout } = await promisify(execFile)(
      'busctl',
      [`--address=${sessionBus()}`, '--json=short', ...search, 'SearchItems', 'a{ss}', '2'].concat([
        'service',
        'gemini',
        'username',
        'antigravity'
      ]),
      { timeout: 10_000 }
    )

    items = JSON.parse(stdout).data.flat()
  } catch {
    throw new Error('SPQR could not search the desktop keyring for the agy login')
  }

  if (items.length !== 1 || !/^\/org\/freedesktop\/secrets\/[\w/]+$/.test(items[0])) {
    throw new Error(`Expected one agy login in the desktop keyring and found ${items.length}. Sign in with agy first`)
  }

  return items[0]
}

const sessionBus = () => process.env.DBUS_SESSION_BUS_ADDRESS || `unix:path=/run/user/${process.getuid()}/bus`

// Starts a program of its own for each connection to a socket file, or to a port of the turn's own
// network. Two of them, outside the agent's sandbox, let the agent use the bridge without holding
// its token or any Unix socket: port -> socket file -> bridge launcher on the computer's network.
const BRIDGE_RELAY = `
import os, socket, subprocess, sys
address = sys.argv[1]
server = socket.create_server(("127.0.0.1", int(address))) if address.isdigit() else socket.socket(socket.AF_UNIX)
if not address.isdigit():
    server.bind(address)
    server.listen()
if os.fork():
    os._exit(0)
quiet = os.open(os.devnull, os.O_RDWR)
for fd in (0, 1, 2):
    os.dup2(quiet, fd)
children = []
while True:
    peer, _ = server.accept()
    children = [child for child in children if child.poll() is None]
    children.append(subprocess.Popen(sys.argv[2:], stdin=peer, stdout=peer, stderr=quiet))
    peer.close()
`

const BRIDGE_CLIENT = `
import os, socket, sys, threading
address = sys.argv[1]
if address.isdigit():
    bridge = socket.create_connection(("127.0.0.1", int(address)))
else:
    bridge = socket.socket(socket.AF_UNIX)
    bridge.connect(address)
def send():
    while data := os.read(0, 65536):
        bridge.sendall(data)
    bridge.shutdown(socket.SHUT_WR)
threading.Thread(target=send, daemon=True).start()
while data := bridge.recv(65536):
    while data:
        data = data[os.write(1, data):]
`

// Runs in the network of a started project, once for each connection from the Preview window. The
// first line says which port of that network it is for.
const PAGE_CLIENT = `
import os, socket, threading
port = b""
while (byte := os.read(0, 1)) not in (b"", b"\\n"):
    port += byte
page = socket.create_connection(("localhost", int(port)))
def send():
    while data := os.read(0, 65536):
        page.sendall(data)
    page.shutdown(socket.SHUT_WR)
threading.Thread(target=send, daemon=True).start()
while data := page.recv(65536):
    while data:
        data = data[os.write(1, data):]
`

/** The MCP command an agent runs to reach the relay above. */
export const BRIDGE_COMMAND = ['/usr/bin/python3', '-I', '-S', '-c', BRIDGE_CLIENT, BRIDGE_PORT]

const OUTER = `
set -e
umask 077
mkdir "$SPQR_RUN/job"
[ -z "$SPQR_LOGIN" ] || cat <&4 >"$SPQR_RUN/login"
exec 3>&- 4<&-
echo 'nameserver 169.254.1.1' >"$SPQR_RUN/resolv.conf"
if [ -n "$SPQR_KEYRING_ITEM" ]; then
  mkfifo "$SPQR_RUN/ready"
  root=/org/freedesktop/secrets
  call=--call=org.freedesktop.secrets=org.freedesktop
  xdg-dbus-proxy --fd=9 "$SPQR_BUS" "$SPQR_RUN/job/bus" --filter --see=org.freedesktop.secrets \\
    "$call.DBus.Properties.Get@$root" \\
    "$call.Secret.Service.OpenSession@$root" \\
    "$call.Secret.Service.Unlock@$root" \\
    "$call.Secret.Collection.SearchItems@$root/aliases/default" \\
    "$call.Secret.Item.GetSecret@$SPQR_KEYRING_ITEM" \\
    9<>"$SPQR_RUN/ready" </dev/null >/dev/null 2>&1 &
  timeout 5 head -c1 "$SPQR_RUN/ready" >/dev/null || { echo 'SPQR could not reach the desktop keyring' >&2; exit 1; }
fi
[ -z "$SPQR_BRIDGE" ] || /usr/bin/python3 -I -S -c "$SPQR_RELAY" "$SPQR_RUN/bridge" "$SPQR_BRIDGE" "$SPQR_SLOT"
exec pasta --quiet --log-file "$SPQR_RUN/pasta.log" --netns-only -4 --config-net \\
  -a 192.0.2.2 -n 24 -g 192.0.2.1 --no-map-gw --dns-forward 169.254.1.1 \\
  -t none -u none -T none -U none -- /bin/sh -c "$SPQR_NETWORK" sh "$@"
`

// The routes give a quick, clear error. A program can step around a route by naming the network
// device itself, so the packet filter is what stops it. Its rules belong to the outer namespace,
// where nothing in the sandbox holds a privilege.
const packetFilter = networks => `table inet spqr {
  chain output {
    type filter hook output priority 0; policy drop;
    oifname "lo" accept
    ip daddr 169.254.1.1 meta l4proto { tcp, udp } th dport 53 accept
${networks.map(network => `    ip daddr ${network} drop`).join('\n')}
    meta nfproto ipv4 accept
  }
}
`

const NETWORK = `
set -e
printf %s "$SPQR_FILTER" | nft -f -
for network in $SPQR_BLOCKED; do ip route add unreachable "$network"; done
ip route add 169.254.1.1 via 192.0.2.1
plain='/usr/bin/setpriv --ambient-caps=-all --inh-caps=-all'
python='/usr/bin/python3 -I -S -c'
[ -z "$SPQR_BRIDGE" ] || $plain $python "$SPQR_RELAY" ${BRIDGE_PORT} $python "$SPQR_CLIENT" "$SPQR_RUN/bridge"
[ -z "$SPQR_PAGE" ] || $plain $python "$SPQR_RELAY" "$SPQR_PAGE" $python "$SPQR_PAGE_CLIENT"
exec $plain "$@"
`

// Runs inside the sandbox just before the agent: no inherited files, no Unix sockets but the ones
// in /run/spqr-job, no signals out, no kernel keyring, no core dumps. Landlock forbids mounting
// once it restricts files, so for an agent that brings its own bubblewrap (Codex) it keeps only its
// abstract socket and signal scopes, and the system call filter refuses Unix sockets altogether: new
// ones, pairs that could still connect elsewhere (datagram and raw), and io_uring, which would make
// them past the filter. The kernel reads the family as 32 bits and the type as 4, and so do the rules.
// Of the other families only the internet and netlink ones are left: some, like VSOCK, lead out of
// the network namespace.
const BOOTSTRAP = `
import ctypes, errno, os, platform, resource, sys
os.closerange(3, 65536)
libc = ctypes.CDLL(None, use_errno=True)
def checked(result):
    if result < 0:
        raise SystemExit("SPQR sandbox: " + os.strerror(ctypes.get_errno()))
    return result
if platform.machine() not in ("x86_64", "aarch64") or libc.syscall(444, 0, 0, 1) < 9:
    raise SystemExit("SPQR needs a newer Linux kernel (Landlock 9) to keep agents inside the project folder")
resolve_unix = 0 if sys.argv[1] == "nested" else 1 << 16
rules = (ctypes.c_uint64 * 3)(resolve_unix, 0, 3)
ruleset = checked(libc.syscall(444, ctypes.byref(rules), ctypes.sizeof(rules), 0))
if resolve_unix:
    job = os.open("/run/spqr-job", os.O_PATH | os.O_DIRECTORY)
    rule = resolve_unix.to_bytes(8, sys.byteorder) + job.to_bytes(4, sys.byteorder)
    checked(libc.syscall(445, ruleset, 1, rule, 0))
    os.close(job)
checked(libc.prctl(38, 1, 0, 0, 0))
checked(libc.syscall(446, ruleset, 0))
os.close(ruleset)
seccomp = ctypes.CDLL("libseccomp.so.2")
seccomp.seccomp_init.restype = ctypes.c_void_p
context = ctypes.c_void_p(seccomp.seccomp_init(0x7FFF0000))
class Match(ctypes.Structure):
    _fields_ = [("arg", ctypes.c_uint), ("op", ctypes.c_int), ("mask", ctypes.c_uint64), ("value", ctypes.c_uint64)]
def refuse(name, *matches):
    number = seccomp.seccomp_syscall_resolve_name(name)
    rules = (Match * len(matches))(*matches)
    if number < 0 or seccomp.seccomp_rule_add_array(context, 0x00050000 | errno.EPERM, number, len(matches), rules):
        raise SystemExit("SPQR sandbox: could not refuse the system call " + name.decode())
for name in (b"keyctl", b"add_key", b"request_key"):
    refuse(name)
for family in set(range(32)) - {1, 2, 10, 16}:
    refuse(b"socket", Match(0, 7, 0xFFFFFFFF, family))
for bit in range(5, 32):
    refuse(b"socket", Match(0, 7, 1 << bit, 1 << bit))
refuse(b"io_uring_setup")
if not resolve_unix:
    refuse(b"socket", Match(0, 7, 0xFFFFFFFF, 1))
    refuse(b"socketpair", Match(1, 7, 15, 2))
    refuse(b"socketpair", Match(1, 7, 15, 3))
if seccomp.seccomp_load(context):
    raise SystemExit("SPQR sandbox: could not load the system call filter")
resource.setrlimit(resource.RLIMIT_CORE, (1, 1))
os.umask(0o077)
os.execv(sys.argv[2], sys.argv[2:])
`

function innerArgs({ program, args, cwd, access, state, login, readable, attachments, env, nested, run, guarded }) {
  const ro = (from, to = from) => ['--ro-bind', from, to]
  const system = SYSTEM_PATHS.filter(file => fs.existsSync(file)).flatMap(file =>
    fs.lstatSync(file).isSymbolicLink() && /^\/(s?bin|lib(64)?)$/.test(file)
      ? ['--symlink', fs.readlinkSync(file), file]
      : ro(file)
  )
  const own = programFiles(program)
  const variables = {
    ...Object.fromEntries(ENV_KEPT.filter(name => process.env[name]).map(name => [name, process.env[name]])),
    HOME: AGENT_HOME,
    PATH: ['/usr/bin', '/bin', ...own.path].join(':'),
    TMPDIR: '/tmp',
    ...env
  }

  return [
    ...['/usr/bin/bwrap', '--die-with-parent', '--new-session', '--unshare-user'],
    ...['--unshare-pid', '--unshare-ipc', '--unshare-uts', '--cap-drop', 'ALL', '--clearenv'],
    ...['--tmpfs', '/', '--dev', '/dev', '--proc', '/proc', '--tmpfs', '/tmp', '--tmpfs', AGENT_HOME],
    ...system,
    ...ro(`${run}/resolv.conf`, '/etc/resolv.conf'),
    ...ro(`${run}/job`, '/run/spqr-job'),
    ...own.files.flatMap(file => ro(file)),
    ...['--bind', state.from, state.to],
    ...(login ? ro(`${run}/login`, login.to) : []),
    ...readable.filter(([from]) => fs.existsSync(from)).flatMap(([from, to]) => ro(from, to)),
    ...(fs.existsSync(attachments) ? ro(attachments) : []),
    ...[access === 'can_edit' ? '--bind' : '--ro-bind', cwd, cwd],
    ...guarded.flatMap(file => ro(file)),
    ...Object.entries(variables).flatMap(([name, value]) => ['--setenv', name, value]),
    ...['--remount-ro', '/', '--chdir', cwd, '--'],
    ...['/usr/bin/python3', '-I', '-S', '-c', BOOTSTRAP, nested ? 'nested' : 'plain', own.real, ...args]
  ]
}

/**
 * Start an agent program in the sandbox described at the top of this file.
 *
 * `cwd` must be a real path that projectRefusal() accepts. `state` is the one folder that lasts
 * between turns, `login` the text of the agent's own login file, `readable` extra files, `nested`
 * is for an agent that brings its own bubblewrap, and `page` is a socket file to make, through which
 * SPQR reaches the ports the program opens. Aborting `signal` ends every process of the turn
 * by killing the first process of its namespace; the child closes when they are all gone.
 */
export function launch(options) {
  const { cwd, access, state, login, home, bridge, keyring, page, signal, stdin, env: hostEnv = process.env } = options
  const run = path.join(home, 'run')

  for (const name of ['pasta', 'ip', 'nft', 'setpriv']) required(name)
  if (keyring) required('xdg-dbus-proxy')
  for (const dir of [run, state.from]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 })

  const guard = access === 'can_edit' ? guardProject(cwd, home) : { files: [], release() {} }
  let child

  try {
    const own = Object.values(os.networkInterfaces())
      .flat()
      .filter(address => address.family === 'IPv4' && !address.internal)
      .map(address => `${address.address}/32`)
    const blocked = [...new Set([...LOCAL_NETWORKS, ...own])]

    child = spawn(
      required('bwrap'),
      [
        ...['--die-with-parent', '--unshare-user', '--unshare-pid', '--info-fd', '3'],
        ...['--cap-drop', 'ALL', '--cap-add', 'CAP_NET_ADMIN', '--cap-add', 'CAP_SYS_ADMIN'],
        ...['--dev-bind', '/', '/', '--proc', '/proc', '--perms', '0700', '--tmpfs', run],
        ...['--', '/bin/sh', '-c', OUTER, 'sh'],
        ...innerArgs({ ...options, run, guarded: guard.files, env: options.agentEnv })
      ],
      {
        stdio: [stdin ? 'pipe' : 'ignore', 'pipe', 'pipe', 'pipe', 'pipe'],
        env: {
          ...hostEnv,
          SPQR_RUN: run,
          SPQR_LOGIN: login ? '1' : '',
          SPQR_KEYRING_ITEM: keyring || '',
          SPQR_BUS: sessionBus(),
          SPQR_BRIDGE: bridge?.launcher || '',
          SPQR_SLOT: bridge?.slot || '',
          SPQR_RELAY: BRIDGE_RELAY,
          SPQR_CLIENT: BRIDGE_CLIENT,
          SPQR_PAGE: page || '',
          SPQR_PAGE_CLIENT: PAGE_CLIENT,
          SPQR_NETWORK: NETWORK,
          SPQR_BLOCKED: blocked.join(' '),
          SPQR_FILTER: packetFilter([...blocked, ...NOT_INTERNET])
        }
      }
    )
  } catch (error) {
    guard.release()
    throw error
  }

  let info = ''
  const stop = () => {
    const first = Number(info.match(/"child-pid":\s*(\d+)/)?.[1])

    if (first && signal?.aborted && child.exitCode === null && child.signalCode === null) process.kill(first, 'SIGKILL')
  }

  child.stdio[3].on('data', chunk => {
    info += chunk
    stop()
  })
  child.stdio[4].on('error', () => {})
  child.stdio[4].end(login?.text || '')
  signal?.addEventListener('abort', stop, { once: true })

  const done = () => {
    signal?.removeEventListener('abort', stop)
    guard.release()
  }

  child.once('close', done).once('error', done)

  return child
}
