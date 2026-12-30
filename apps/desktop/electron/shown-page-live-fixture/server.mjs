import { createHash } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'

const PAGE = `<!doctype html><script>
window.live = new Promise(resolve => {
  const socket = new WebSocket('ws://' + location.host + '/live')
  socket.onopen = () => socket.send('hi')
  socket.onmessage = async ({ data }) => resolve({ cookie: document.cookie, echo: data, sent: await (await fetch('/cookie')).text() })
})
</script>`

const server = http.createServer((req, res) => {
  if (req.url === '/') return res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'a=b' }).end(PAGE)
  if (req.url === '/cookie') return res.end(req.headers.cookie)

  const file = { '/hostile.html': 'text/html', '/own.js': 'text/javascript' }[req.url]

  if (!file || req.method !== 'GET') return res.writeHead(404).end()
  res.writeHead(200, { 'content-type': file }).end(fs.readFileSync(`.${req.url}`))
})

server.on('upgrade', (req, socket) => {
  const key = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')

  socket.write(`HTTP/1.1 101 Yes\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${key}\r\n\r\n`)
  socket.once('data', frame => {
    const text = Buffer.from(frame.subarray(6).map((byte, i) => byte ^ frame[2 + (i % 4)]))

    socket.write(Buffer.concat([Buffer.from([0x81, text.length]), text]))
  })
})

server.listen(4321, () => console.log('Local: http://localhost:4321/'))
