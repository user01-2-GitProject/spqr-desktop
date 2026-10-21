// Dev loop: Vite (renderer, with HMR) + esbuild (main/preload) + Electron.
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { createServer } from 'vite'

await import('./build-electron.mjs')

const server = await createServer({ configFile: 'vite.config.ts' })
await server.listen()
const url = server.resolvedUrls.local[0]

const electronBin = createRequire(import.meta.url)('electron')
const app = spawn(electronBin, ['.'], { stdio: 'inherit', env: { ...process.env, HERMES_BASE_DEV_URL: url } })
app.on('exit', code => { server.close(); process.exit(code ?? 0) })
