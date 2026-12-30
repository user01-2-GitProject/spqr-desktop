import { execFile, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { build } from 'esbuild'
import { expect, test } from 'vitest'

import { electronOutputs } from '../scripts/bundle-electron-main.mjs'

const xvfb = (process.env.PATH ?? '')
  .split(path.delimiter)
  .map(dir => path.join(dir, 'xvfb-run'))
  .find(fs.existsSync)

// SPQR's agents, and so its shown pages, exist on Linux only.
test.skipIf(process.platform !== 'linux' || !xvfb)(
  'a hostile page in the Preview window reaches nothing but its own project',
  async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'spqr-shown-'))
    const project = path.join(root, 'project')
    const fixture = fileURLToPath(new URL('./shown-page-live-fixture/', import.meta.url))
    const ran = "<script>fetch('http://ran.spqr-hostile.example/')</script>"
    const put = (name: string, text: string) => fs.writeFileSync(path.join(project, name), text)

    try {
      fs.mkdirSync(project)
      fs.copyFileSync(path.join(fixture, 'hostile.html'), path.join(root, 'hostile.html'))
      fs.writeFileSync(path.join(root, 'secret.html'), 'secret')
      fs.symlinkSync('../secret.html', path.join(project, 'link.html'))
      execFileSync('mkfifo', [path.join(project, 'pipe.html')])
      put('own.js', 'window.own = (window.own || 0) + 1')
      put('plain.html', '<script src="late.js"></script>one')
      put('drawing.svg', `<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9">${ran}</svg>`)
      put('note.md', `# Hi\n\n${ran}\n<img src="http://picture.spqr-hostile.example/" onerror="fetch('http://ran.spqr-hostile.example/')">\n`)
      put('paper.pdf', '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 99 99]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF')

      const site = path.join(root, 'site')

      fs.mkdirSync(site)
      fs.mkdirSync(path.join(root, 'engine'))
      fs.copyFileSync(path.join(fixture, 'server.mjs'), path.join(site, 'server.mjs'))
      fs.writeFileSync(path.join(site, 'own.js'), 'window.own = (window.own || 0) + 1')
      fs.writeFileSync(path.join(site, 'package.json'), '{"scripts":{"dev":"node server.mjs"}}')

      const bin = path.join(root, 'bin')

      fs.mkdirSync(bin)

      for (const name of ['xdg-open', 'gio', 'gvfs-open', 'kde-open']) {
        fs.writeFileSync(path.join(bin, name), `#!/bin/sh\necho "$@" >>${root}/opened\n`, { mode: 0o755 })
      }

      const bundle = path.join(root, 'main.cjs')
      const preload = path.join(root, electronOutputs.shownPagePreload)

      fs.writeFileSync(path.join(root, 'package.json'), '{"type":"module"}')

      for (const [entry, outfile] of [
        [path.join(fixture, 'main.ts'), bundle],
        [fileURLToPath(new URL('./shown-page-preload.ts', import.meta.url)), preload]
      ]) {
        await build({ bundle: true, entryPoints: [entry], external: ['electron'], format: 'cjs', outfile, platform: 'node' })
      }

      const electron: string = createRequire(import.meta.url)('electron')

      const { stderr, stdout } = await promisify(execFile)(
        xvfb!,
        ['-a', electron, bundle, root, preload, '--no-sandbox', '--disable-gpu', '--use-fake-device-for-media-stream', '--ozone-platform=x11'],
        {
          env: { HOME: root, PATH: `${bin}:${process.env.PATH}`, XDG_CONFIG_HOME: path.join(root, 'config') },
          timeout: 80_000
        }
      ).catch(error => {
        throw new Error(`Electron fixture failed.\n${error.stdout}\n${error.stderr}`)
      })

      expect(stdout).toContain('SHOWN_PAGE_LIVE_OK')
      // Chromium says so for each WebRTC server name it looked up in vain; the log above misses these.
      expect(stderr).not.toContain('hostile.example')
    } finally {
      fs.rmSync(root, { force: true, recursive: true })
    }
  },
  100_000
)
