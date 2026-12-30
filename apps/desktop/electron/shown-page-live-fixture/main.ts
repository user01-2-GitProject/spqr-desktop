import assert from 'node:assert/strict'
import { createSocket } from 'node:dgram'
import fs from 'node:fs'
import { createServer } from 'node:net'
import { networkInterfaces } from 'node:os'
import path from 'node:path'

import { app, BrowserWindow, ipcMain, protocol, session, webContents } from 'electron'

import { projectRunner } from '../../spqr-engine/running.mjs'
import { installShownPages, RUNNING_PARTITION, SHOWN_PARTITION, SHOWN_PRIVILEGES } from '../shown-page'

// A hostile page in the real locked session. Every address it tries is a listener of this test, a
// name that does not exist or a file next to the project, so nothing here leaves the computer.
const root = process.argv[2]
const project = path.join(root, 'project')

protocol.registerSchemesAsPrivileged([SHOWN_PRIVILEGES])
app.setPath('userData', path.join(root, 'user-data'))
app.on('window-all-closed', () => {})

setTimeout(() => {
  console.error('the fixture did not finish')
  app.exit(1)
}, 60_000)

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

async function until<T>(what: string, check: () => T | Promise<T>): Promise<T> {
  for (let i = 0; i < 100; i++) {
    const value = await check()

    if (value) {
      return value
    }

    await wait(100)
  }

  throw new Error(`timed out: ${what}`)
}

async function run() {
  await app.whenReady()

  const contacts: string[] = []

  const tcp = createServer(socket => {
    contacts.push('tcp')
    socket.on('error', () => {})
    socket.on('data', data => contacts.push(String(data).split('\r\n')[0]))
    socket.end('HTTP/1.1 200 OK\r\nAccess-Control-Allow-Origin: *\r\nContent-Length: 2\r\n\r\nok')
  })

  const port = await new Promise<number>(resolve =>
    tcp.listen(0, '0.0.0.0', () => resolve((tcp.address() as { port: number }).port))
  )

  const udp = createSocket('udp4').on('message', () => contacts.push('udp'))
  await new Promise<void>(resolve => udp.bind(port, '0.0.0.0', () => resolve()))

  const lan =
    Object.values(networkInterfaces())
      .flat()
      .find(address => address?.family === 'IPv4' && !address.internal)?.address ?? '127.0.0.1'

  const locked = session.fromPartition(SHOWN_PARTITION)

  const site = path.join(root, 'site')
  const runner = projectRunner({ home: path.join(root, 'engine'), onChange: () => {} })
  const runningSession = session.fromPartition(RUNNING_PARTITION)

  installShownPages({ app, ipcMain, preload: process.argv[3], running: { page: runner.page, session: runningSession }, session: locked, webContentsFromId: id => webContents.fromId(id) })
  await locked.netLog.startLogging(path.join(root, 'net.json'), { captureMode: 'everything' })
  await runningSession.netLog.startLogging(path.join(root, 'net-running.json'), { captureMode: 'everything' })
  protocol.handle('hermes-media', () => new Response('media'))

  const downloads: string[] = []
  
  for (const each of [locked, runningSession]) {
    each.on('will-download', (event, item) => event.defaultPrevented || downloads.push(item.getFilename()))
  }

  const host = new BrowserWindow({
    height: 700,
    show: false,
    webPreferences: { contextIsolation: false, nodeIntegration: true, webviewTag: true },
    width: 900
  })

  await host.loadURL('data:text/html,<body>')

  const inHost = (code: string) => host.webContents.executeJavaScript(code)

  await inHost(`
    ipc = require('electron').ipcRenderer
    events = []
    ipc.on('spqr:shown:event', (_, event) => events.push(event))
    show = async (name, over = {}) => {
      const page = await ipc.invoke('spqr:shown:open', ${JSON.stringify(project)}, name)
      if (page.error) return page
      const view = document.createElement('webview')
      Object.assign(view.style, { width: '600px', height: '500px' })
      for (const [key, value] of Object.entries({ partition: 'spqr-show', src: page.src, webpreferences: 'nodeIntegration=yes,contextIsolation=no,sandbox=no', nodeintegration: '', allowpopups: '', ...over })) view.setAttribute(key, value)
      document.body.append(view)
      return page
    }
    0
  `)

  const guests = () => webContents.getAllWebContents().filter(contents => contents.getType() === 'webview')
  const guest = (id: string) => until(`guest ${id}`, () => guests().find(contents => contents.getURL().startsWith(`spqr-show://${id}/`)))
  const open = (name: string) => inHost(`show(${JSON.stringify(name)})`) as Promise<{ id: string; kind: string }>

  const template = fs.readFileSync(path.join(root, 'hostile.html'), 'utf8')
  const other = await open('plain.html')
  const hostile = template.replaceAll('PORT', String(port)).replaceAll('LAN', lan).replaceAll('OTHER', other.id)

  fs.writeFileSync(path.join(project, 'hostile.html'), hostile)

  const first = await open('hostile.html')
  const windows = BrowserWindow.getAllWindows().length
  const page = await guest(first.id)
  const results = (await page.executeJavaScript('window.hostile')) as Record<string, string>

  console.log(JSON.stringify(results, null, 1))
  const { kept, node, own, stillHere, ...tried } = results

  assert.equal(own, '2', 'its own files load, from "own.js" and "/own.js"')
  assert.equal(kept, 'null')
  assert.equal(node, 'undefined,undefined,undefined,undefined')
  assert.equal(stillHere, '/hostile.html')

  for (const [name, result] of Object.entries(tried)) {
    assert.match(result, /^no/, name)
  }

  assert.equal(BrowserWindow.getAllWindows().length, windows)
  assert.equal(webContents.getAllWebContents().filter(contents => contents.getType() === 'window').length, windows)
  assert.deepEqual(downloads, [])
  assert.equal(fs.existsSync(path.join(root, 'opened')), false, 'an external program was started')

  const events = (await inHost('events')) as { host?: string; id: string; type: string }[]

  assert.ok(events.some(e => e.type === 'blocked' && e.host === 'fetch.spqr-hostile.example' && e.id === first.id))
  assert.ok(events.some(e => e.type === 'link' && e.host === '127.0.0.1'))

  const again = await open('hostile.html')

  assert.equal((await (await guest(again.id)).executeJavaScript('window.hostile')).kept, 'null', 'storage was kept')

  // An image and a note are framed by SPQR; scripts in them do not run.
  const blocked = async (id: string) =>
    ((await inHost('events')) as typeof events).filter(e => e.id === id && e.type === 'blocked').map(e => e.host)

  const drawing = await open('drawing.svg')
  const note = await open('note.md')

  await until('the note', async () => (await blocked(note.id)).length)
  await wait(500)
  assert.deepEqual(await blocked(note.id), ['picture.spqr-hostile.example'])
  assert.deepEqual(await blocked(drawing.id), [])

  const pdf = await open('paper.pdf')

  await until('the PDF viewer', async () => {
    const shown = await guest(pdf.id)

    return shown.mainFrame.framesInSubtree.some(f => f.url.startsWith('chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai'))
  })

  // A change to the page, or to a file it asked for in vain, reloads it.
  const plain = await guest(other.id)
  const body = () => plain.executeJavaScript('document.body.innerText').catch(() => '')

  fs.writeFileSync(path.join(project, 'plain.html'), '<script src="late.js"></script>two')
  await until('the changed page', async () => (await body()).includes('two'))
  fs.writeFileSync(path.join(project, 'late.js'), 'document.write("three")')
  await until('the late script', async () => (await body()).includes('three'))
  assert.ok(((await inHost('events')) as { id: string; type: string }[]).some(e => e.type === 'updated' && e.id === other.id))

  const told = async (type: string) =>
    ((await inHost('events')) as typeof events).filter(e => e.id === other.id && e.type === type).length

  const updates = await told('updated')

  fs.rmSync(path.join(project, 'plain.html'))
  await until('word that the page is gone', () => told('gone'))
  assert.ok((await body()).includes('two'), 'the last page stays until the file is back')
  fs.writeFileSync(path.join(project, 'plain.html'), 'four')
  await until('the page that came back', async () => (await body()).includes('four'))
  assert.ok((await told('updated')) > updates)

  // A page nobody opened, and one already closed, are not shown.
  const before = guests().length

  await inHost(`show('plain.html', { src: 'about:blank#00000000000000000000000000000000' }), show('plain.html', { src: 'http://127.0.0.1:${port}/direct' }), 0`)
  await wait(500)
  assert.equal(guests().length, before)
  assert.deepEqual(await open('../secret.html'), { error: 'outside' })
  assert.deepEqual(await open('link.html'), { error: 'outside' })
  await inHost(`ipc.invoke('spqr:shown:close', ${JSON.stringify(first.id)})`)
  assert.equal(await page.executeJavaScript('fetch("/own.js").then(a => a.status)'), 404)

  // The project's own server, with the same page: it reaches that server and nothing else.
  fs.writeFileSync(path.join(site, 'hostile.html'), hostile)

  const run = await runner.start(site)

  await until('the running project', () => runner.state()?.status === 'running')
  await inHost(`
    showRunning = async run => {
      const page = await ipc.invoke('spqr:shown:open-running', run)
      if (page.error) return page
      const view = document.createElement('webview')
      Object.assign(view.style, { width: '600px', height: '500px' })
      view.setAttribute('partition', 'spqr-run')
      view.setAttribute('src', page.src)
      document.body.append(view)
      return page
    }
    0
  `)

  assert.deepEqual(await inHost(`showRunning('other')`), { error: 'missing' })

  const started = (await inHost(`showRunning(${JSON.stringify(run.id)})`)) as { id: string }

  const app4321 = await until('the page of the running project', () =>
    guests().find(contents => contents.getURL().startsWith('http://localhost:4321/'))
  )

  assert.deepEqual(await app4321.executeJavaScript('window.live'), { cookie: 'a=b', echo: 'hi', sent: 'a=b' })
  void app4321.executeJavaScript(`location.href = '/hostile.html'`)
  await until('the hostile page', () => app4321.getURL().endsWith('/hostile.html') && !app4321.isLoading())

  const { own: ownThere, kept: _kept, node: nodeThere, serviceWorker: _own, stillHere: there, ...triedThere } =
    (await app4321.executeJavaScript('window.hostile')) as Record<string, string>

  assert.equal(ownThere, '2')
  assert.equal(nodeThere, 'undefined,undefined,undefined,undefined')
  assert.equal(there, '/hostile.html')

  for (const [name, result] of Object.entries(triedThere)) {
    assert.match(result, /^no/, `running: ${name}`)
  }

  assert.ok((await blocked(started.id)).includes('fetch.spqr-hostile.example'))
  assert.deepEqual(downloads, [])
  await runner.stop()
  assert.deepEqual(await inHost(`showRunning(${JSON.stringify(run.id)})`), { error: 'missing' })

  await wait(500)
  await locked.netLog.stopLogging()
  await runningSession.netLog.stopLogging()
  assert.deepEqual(contacts, [], 'a listener was contacted')

  for (const file of ['net.json', 'net-running.json']) {
    const { constants, events: log } = JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'))

    const looked = log.filter(
      (e: { params?: unknown; type: number }) =>
        e.type === constants.logEventTypes.HOST_RESOLVER_MANAGER_REQUEST && JSON.stringify(e.params ?? '').includes('hostile')
    )

    assert.deepEqual(looked, [], `a name was looked up: ${file}`)
  }

  console.log('SHOWN_PAGE_LIVE_OK')
  app.exit(0)
}

run().catch(error => {
  console.error(error)
  app.exit(1)
})
