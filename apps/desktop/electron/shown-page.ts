/**
 * The page behind SPQR's Preview window: one file of a chat's project, written by an agent.
 *
 * Agents run in a sandbox that can not reach this computer or its network, and this process can. So
 * a shown page gets a session of its own that reads files of that one project folder and nothing
 * else, whatever the page or the app's window asks for:
 *
 *  - `spqr-show://<random id>/` is the only address that loads. `openInside` decides on every file.
 *  - `onBeforeRequest` refuses every other address. What does not pass there (preconnect,
 *    WebTransport) meets a proxy that can not be reached.
 *  - Two things look up names without either: DNS prefetch, which is switched off in the page's
 *    process, and WebRTC, which is taken out of the frames before a script of the page runs.
 *  - No Node, nothing from the app, no permissions, no popups, no downloads, no leaving the project.
 *  - The session is in memory, and each opened page is an origin of its own, cleared on close.
 *
 * A project that is running (`spqr-engine/running.mjs`) gets a second session with the same locks,
 * except that it loads `localhost`, and its proxy leads into the sandbox the project runs in. So
 * `localhost` is never this computer there, and every other address is refused as above.
 */

import { randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

import type { App, IpcMain, Session, WebContents } from 'electron'
import { marked } from 'marked'

import { MAX_FILE_BYTES, openInside, visualKind } from '../spqr-engine/shown.mjs'

export const SHOWN_SCHEME = 'spqr-show'
export const SHOWN_PARTITION = 'spqr-show'
export const RUNNING_PARTITION = 'spqr-run'
export const SHOWN_CHANNEL = 'spqr:shown:event'

export const SHOWN_PRIVILEGES = {
  scheme: SHOWN_SCHEME,
  privileges: { secure: true, standard: true, stream: true, supportFetchAPI: true }
}

const PDF_VIEWER = 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/'
const DEAD_PROXY = 'socks5://127.0.0.1:0'
const NO_DNS_PREFETCH = '--blink-settings=dnsPrefetchingEnabled=false'
const NO_WEBRTC = 'delete window.RTCPeerConnection; delete window.webkitRTCPeerConnection'
const WATCH_MS = 400
const MAX_WATCHED = 300

const TYPES: Record<string, string> = {
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.css': 'text/css; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.gif': 'image/gif',
  '.htm': 'text/html; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.ogg': 'audio/ogg',
  '.otf': 'font/otf',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.wav': 'audio/wav',
  '.webm': 'video/webm',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml; charset=utf-8'
}

// `sandbox` also takes away dialogs and printing, which would open windows over the user's work.
const PAGE_POLICY = "sandbox allow-scripts allow-same-origin allow-forms; form-action 'none'; base-uri 'self'"

const RUNNING_POLICY = 'sandbox allow-scripts allow-same-origin allow-forms'
const LOOPBACK = ['localhost', '127.0.0.1', '[::1]']

const FRAME_POLICY =
  "sandbox allow-same-origin; default-src 'none'; form-action 'none'; style-src 'unsafe-inline'; " +
  "img-src 'self' http: https: data:"

const FRAME_STYLE = `
:root { color-scheme: light dark; }
body { margin: 0; color: light-dark(#26221b, #e9e4d8); background: light-dark(#fbf9f4, #1b1916); }
.image { display: grid; box-sizing: border-box; height: 100vh; padding: 16px; place-items: center;
  background: repeating-conic-gradient(light-dark(#efebe1, #24211d) 0 25%, transparent 0 50%) 0 0 / 20px 20px; }
.image img { max-width: 100%; max-height: calc(100vh - 32px); object-fit: contain; }
article { max-width: 44rem; margin: 0 auto; padding: 2rem 1.75rem 3rem; font: 15px/1.65 system-ui, sans-serif;
  overflow-wrap: break-word; }
article > :first-child { margin-top: 0; }
h1, h2, h3, h4 { margin: 1.8em 0 0.6em; line-height: 1.25; }
h1 { font-size: 1.8rem; } h2 { font-size: 1.35rem; } h3 { font-size: 1.1rem; }
a { color: light-dark(#8a6314, #d7b46a); }
img { max-width: 100%; height: auto; border-radius: 6px; }
code { padding: 0.1em 0.35em; border-radius: 4px; background: light-dark(#eee9dd, #2a2721); font: 0.88em ui-monospace, monospace; }
pre { padding: 0.9rem 1rem; overflow-x: auto; border-radius: 8px; background: light-dark(#f1ede3, #24211d); }
pre code { padding: 0; background: none; }
blockquote { margin: 1em 0; padding-left: 1rem; border-left: 3px solid #d7b46a; opacity: 0.85; }
table { display: block; max-width: 100%; overflow-x: auto; border-collapse: collapse; }
th, td { padding: 0.4rem 0.75rem; border: 1px solid light-dark(#ddd6c6, #3a362e); text-align: left; }
hr { border: 0; border-top: 1px solid light-dark(#ddd6c6, #3a362e); }
`

export interface ShownPage {
  file: string
  id: string
  project: string
  /** Every file the page asked for, with its state when it was read, so a change reloads the page. */
  seen: Map<string, string>
}

type ShownEvent =
  | { host: string; id: string; type: 'blocked' | 'link' }
  | { id: string; type: 'crashed' | 'gone' | 'updated' }

const frame = (body: string) =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>${FRAME_STYLE}</style>${body}`

const respond = (body: BodyInit | null, type: string, policy: string, status = 200) =>
  new Response(body, {
    status,
    headers: {
      'cache-control': 'no-store',
      'content-security-policy': policy,
      'content-type': type,
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
      'x-dns-prefetch-control': 'off'
    }
  })

const mark = (stat: { ctimeMs: number; ino: number; size: number }) => `${stat.ino}:${stat.ctimeMs}:${stat.size}`

async function readShown(page: ShownPage, named: string) {
  const { file, path: real, stat } = await openInside(page.project, named)

  try {
    const bytes = Buffer.alloc(Math.min(stat.size, MAX_FILE_BYTES))
    const { bytesRead } = await file.read(bytes, 0, bytes.length, 0)

    if (page.seen.size < MAX_WATCHED) {
      page.seen.set(real, mark(stat))
    }

    return bytes.subarray(0, bytesRead)
  } finally {
    await file.close()
  }
}

/** Answer one request of a shown page from its project folder. */
export async function shownResponse(page: ShownPage, request: Pick<Request, 'method' | 'url'>): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return respond(null, 'text/plain', PAGE_POLICY, 405)
  }

  const url = new URL(request.url)
  let asked: string

  try {
    asked = decodeURIComponent(url.pathname).replace(/^\/+/, '')
  } catch {
    return respond(null, 'text/plain', PAGE_POLICY, 404)
  }

  const kind = visualKind(asked)

  if (url.search === '?view' && kind === 'image') {
    return respond(
      frame(`<div class="image"><img alt="" src="${url.pathname.replaceAll('"', '%22')}"></div>`),
      TYPES['.html'],
      FRAME_POLICY
    )
  }

  let missing = true

  // A built site asks for "/assets/…" and means the folder its page is in.
  for (const named of [asked, path.join(asked, 'index.html'), path.join(path.dirname(page.file), asked)]) {
    try {
      const bytes = await readShown(page, named || '.')

      if (url.search === '?view' && kind === 'markdown') {
        const html = await marked.parse(bytes.toString('utf8'))

        return respond(frame(`<article>${html}</article>`), TYPES['.html'], FRAME_POLICY)
      }

      const type = TYPES[path.extname(named).toLowerCase()] ?? 'application/octet-stream'

      return respond(new Uint8Array(bytes), type, type === TYPES['.pdf'] ? "form-action 'none'" : PAGE_POLICY)
    } catch (error) {
      missing = (error as { code?: string }).code === 'missing' && missing
    }
  }

  // The agent may still write it. A file that is there but refused would look changed forever.
  if (missing && page.seen.size < MAX_WATCHED) {
    page.seen.set(path.resolve(page.project, asked), '')
  }

  return respond(null, 'text/plain', PAGE_POLICY, 404)
}

// The app's window starts a page as `about:blank#<id>`; the address itself is loaded from here.
const idOf = (src: string) => src.match(/^about:blank#([0-9a-f]{32})$/)?.[1] ?? ''

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname
  } catch {
    return ''
  }
}

// The preload takes WebRTC out of every frame that loads. An instant blank frame gets no preload, and
// its parent can reach into it at once; this covers those. A sandboxed frame has a process of its
// own, which waits until it is covered too.
async function withoutWebRtc({ debugger: inspector }: WebContents) {
  const cover = async (process?: string) => {
    await inspector.sendCommand('Page.enable', {}, process)
    await inspector.sendCommand(
      'Page.addScriptToEvaluateOnNewDocument',
      { runImmediately: true, source: NO_WEBRTC },
      process
    )
    await inspector.sendCommand(
      'Target.setAutoAttach',
      { autoAttach: true, filter: [{ type: 'iframe' }], flatten: true, waitForDebuggerOnStart: true },
      process
    )
  }

  inspector.attach('1.3')
  inspector.on('message', (_event, method, { sessionId }) => {
    if (method === 'Target.attachedToTarget') {
      // A frame that could not be covered, or is gone already, is never started.
      void cover(sessionId)
        .then(() => inspector.sendCommand('Runtime.runIfWaitingForDebugger', {}, sessionId))
        .catch(() => {})
    }
  })
  await cover()
}

const isLoopback = (url: string) => /^(https?|wss?):/.test(url) && LOOPBACK.includes(hostOf(url))

interface OpenPage {
  guest?: WebContents
  id: string
  owner: WebContents
  /** Whether the page, or a frame in it, may go to this address. */
  owns: (url: string, isMainFrame: boolean) => boolean
  password?: string
  shown?: ShownPage
  timer?: ReturnType<typeof setTimeout>
  url: string
}

export interface ShownPagesDependencies {
  app: App
  ipcMain: IpcMain
  /** The built `shown-page-preload.ts`. */
  preload: string
  /** The project that is running, and the session its pages get. */
  running: { page: (id: string) => { password: string; proxyPort: number; url: string } | null; session: Session }
  session: Session
  webContentsFromId: (id: number) => WebContents | undefined
}

/** Wire the locked session, its pages and the three doors the app's own window has to them. */
export function installShownPages({
  app,
  ipcMain,
  preload,
  running,
  session,
  webContentsFromId
}: ShownPagesDependencies) {
  const pages = new Map<string, OpenPage>()
  const idsOfGuests = new WeakMap<WebContents, string>()
  const idOfGuest = (contents?: WebContents) => (contents && idsOfGuests.get(contents)) ?? ''

  const tell = (event: ShownEvent) => {
    const owner = pages.get(event.id)?.owner

    if (owner && !owner.isDestroyed()) {
      owner.send(SHOWN_CHANNEL, event)
    }
  }

  const close = (id: string) => {
    const page = pages.get(id)

    clearTimeout(page?.timer)
    pages.delete(id)

    if (page?.shown) {
      void session.clearStorageData({ origin: `${SHOWN_SCHEME}://${id}` })
    }
  }

  session.protocol.handle(SHOWN_SCHEME, async request => {
    const page = pages.get(hostOf(request.url))?.shown

    return page ? shownResponse(page, request) : respond(null, 'text/plain', PAGE_POLICY, 404)
  })

  const lock = (locked: Session, loads: (url: string) => boolean) => {
    locked.webRequest.onBeforeRequest((details, callback) => {
      const allowed = loads(details.url) || /^(data|blob):/.test(details.url)

      callback({ cancel: !allowed })

      if (!allowed && details.webContentsId !== undefined) {
        tell({ host: hostOf(details.url), id: idOfGuest(webContentsFromId(details.webContentsId)), type: 'blocked' })
      }
    })

    locked.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    locked.setPermissionCheckHandler(() => false)
    locked.setDevicePermissionHandler(() => false)
    locked.setSpellCheckerEnabled(false)
    locked.on('will-download', event => event.preventDefault())
  }

  lock(session, url => [`${SHOWN_SCHEME}://`, PDF_VIEWER].some(start => url.startsWith(start)))
  lock(running.session, isLoopback)

  running.session.webRequest.onHeadersReceived((details, callback) => {
    const isPage = ['mainFrame', 'subFrame'].includes(details.resourceType)

    callback({
      responseHeaders: {
        ...details.responseHeaders,
        ...(isPage && {
          'content-security-policy': [
            ...Object.entries(details.responseHeaders ?? {}).flatMap(([name, values]) =>
              name.toLowerCase() === 'content-security-policy' ? values : []
            ),
            RUNNING_POLICY
          ]
        })
      }
    })
  })

  const owners = new WeakSet<WebContents>()
  const offline = Promise.all(
    [session, running.session].map(locked => locked.setProxy({ proxyBypassRules: '<-loopback>', proxyRules: DEAD_PROXY }))
  )

  app.on('web-contents-created', (_event, contents) => {
    if (contents.getType() === 'window') {
      contents.on('will-attach-webview', (event, webPreferences, params) => {
        if (params.partition !== SHOWN_PARTITION && params.partition !== RUNNING_PARTITION) {
          return
        }

        const page = pages.get(idOf(params.src))

        if (page?.owner !== contents || Boolean(page.shown) !== (params.partition === SHOWN_PARTITION)) {
          event.preventDefault()
        }

        Object.assign(webPreferences, {
          autoplayPolicy: 'document-user-activation-required',
          additionalArguments: [NO_DNS_PREFETCH],
          contextIsolation: true,
          devTools: false,
          disableDialogs: true,
          nodeIntegration: false,
          // Without Node this only means that the preload runs in frames too.
          nodeIntegrationInSubFrames: true,
          nodeIntegrationInWorker: false,
          plugins: true,
          preload,
          sandbox: true,
          webSecurity: true,
          webviewTag: false
        })
      })

      return
    }

    if (contents.session !== session && contents.session !== running.session) {
      return
    }

    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
    contents.on('will-prevent-unload', event => event.preventDefault())

    contents.on('will-frame-navigate', event => {
      const id = idOfGuest(contents)
      const inFrame = !event.isMainFrame && /^(about|blob|data):/.test(event.url)

      if (pages.get(id)?.owns(event.url, event.isMainFrame) || inFrame) {
        return
      }

      event.preventDefault()

      if (event.isMainFrame) {
        tell({ host: hostOf(event.url), id, type: 'link' })
      }
    })

    contents.on('login', (event, _details, { isProxy }, callback) => {
      const password = isProxy && pages.get(idOfGuest(contents))?.password

      event.preventDefault()

      if (password) {
        callback('spqr', password)
      } else {
        callback()
      }
    })

    contents.once('did-finish-load', async () => {
      const page = pages.get(idOf(contents.getURL()))

      if (!page) {
        return
      }

      page.guest = contents
      idsOfGuests.set(contents, page.id)

      try {
        await withoutWebRtc(contents)
      } catch {
        return tell({ id: page.id, type: 'crashed' })
      }

      // Without the debugger the page would get WebRTC back, so it ends with it.
      contents.debugger.once('detach', () => contents.isDestroyed() || contents.close())
      void contents.loadURL(page.url).catch(() => {})
    })

    contents.on('render-process-gone', () => tell({ id: idOfGuest(contents), type: 'crashed' }))
  })

  // Waits until the files are quiet for one round, so a half-written page is not shown.
  const watch = (id: string, changing = '') => {
    const page = pages.get(id)
    const shown = page?.shown

    if (!shown) {
      return
    }

    page.timer = setTimeout(async () => {
      const now = await Promise.all(
        [...shown.seen].map(async ([file, before]) => {
          const state = await fs.stat(file).then(mark, () => '')

          return state === before ? '' : `${file}:${state}`
        })
      )

      const changed = now.join('')

      if (changed && changed === changing && page.guest && !page.guest.isDestroyed()) {
        shown.seen.clear()

        const gone = await fs.stat(path.join(shown.project, shown.file)).then(() => false, () => true)

        if (gone) {
          shown.seen.set(path.join(shown.project, shown.file), '')
        } else {
          page.guest.reloadIgnoringCache()
        }

        tell({ id, type: gone ? 'gone' : 'updated' })
        watch(id)
      } else {
        watch(id, changed)
      }
    }, WATCH_MS)
  }

  const add = (page: OpenPage) => {
    const { id, owner } = page

    pages.set(id, page)

    if (!owners.has(owner)) {
      owners.add(owner)
      owner.once('destroyed', () => [...pages.values()].filter(open => open.owner === owner).forEach(open => close(open.id)))
    }

    return `about:blank#${id}`
  }

  ipcMain.handle('spqr:shown:open', async (event, project: unknown, named: unknown) => {
    const kind = visualKind(String(named))

    if (!kind) {
      return { error: 'missing' }
    }

    await offline

    const root = await fs.realpath(String(project)).catch(() => null)

    if (!root) {
      return { error: 'missing' }
    }

    try {
      const { file } = await openInside(root, String(named))

      await file.close()
    } catch (error) {
      return { error: (error as { code?: string }).code ?? 'missing' }
    }

    const id = randomBytes(16).toString('hex')
    const file = path.relative(root, path.resolve(root, String(named)))
    const address = file.split(path.sep).map(encodeURIComponent).join('/')
    const view = kind === 'image' || kind === 'markdown' ? '?view' : ''

    const src = add({
      id,
      owner: event.sender,
      owns: url => url.startsWith(`${SHOWN_SCHEME}://${id}/`),
      shown: { file, id, project: root, seen: new Map() },
      url: `${SHOWN_SCHEME}://${id}/${address}${view}`
    })

    watch(id)

    return { id, kind, src }
  })

  let lastRun = ''

  ipcMain.handle('spqr:shown:open-running', async (event, run: unknown) => {
    await offline

    const page = running.page(String(run))

    if (!page) {
      return { error: 'missing' }
    }

    // One project runs at a time, and what the one before it kept is not for this one.
    if (lastRun !== run) {
      lastRun = String(run)
      await running.session.clearStorageData()
      await running.session.clearAuthCache()
      await running.session.setProxy({
        proxyBypassRules: '<-loopback>',
        proxyRules: `http://127.0.0.1:${page.proxyPort}`
      })
      await running.session.closeAllConnections()
    }

    const id = randomBytes(16).toString('hex')
    const { port } = new URL(page.url)

    return {
      id,
      src: add({
        id,
        owner: event.sender,
        // Only the page itself is kept on its own port: a frame from another one is the project's too.
        owns: (url, isMainFrame) => isLoopback(url) && (!isMainFrame || new URL(url).port === port),
        password: page.password,
        url: page.url
      })
    }
  })
  ipcMain.handle('spqr:shown:close', (event, id: unknown) => {
    if (pages.get(String(id))?.owner === event.sender) {
      close(String(id))
    }
  })
}
