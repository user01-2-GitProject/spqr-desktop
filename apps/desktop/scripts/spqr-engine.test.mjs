import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'vitest'

import { startSpqrEngine } from '../spqr-engine/server.mjs'

test('SPQR engine binds only to loopback, gates private routes, and closes cleanly', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'spqr-engine-test-'))
  const engine = await startSpqrEngine({
    home: path.join(root, 'runtime'),
    cwd: root,
    token: 'test-secret',
    logUnknown: false
  })

  try {
    assert.match(engine.baseUrl, /^http:\/\/127\.0\.0\.1:\d+$/)
    assert.match(engine.wsUrl, /^ws:\/\/127\.0\.0\.1:\d+\/api\/ws\?token=/)
    const health = await fetch(`${engine.baseUrl}/api/health`)
    assert.equal((await health.json()).engine, 'spqr')
    assert.equal((await fetch(`${engine.baseUrl}/api/profiles`)).status, 401)
    assert.equal(
      (await fetch(`${engine.baseUrl}/api/profiles`, { headers: { Authorization: 'Bearer wrong' } })).status,
      401
    )
    assert.equal(
      (await fetch(`${engine.baseUrl}/api/profiles`, { headers: { Authorization: 'Bearer test-secret' } })).status,
      200
    )

    await engine.close()
    await engine.close()
    await assert.rejects(fetch(`${engine.baseUrl}/api/health`))
  } finally {
    await engine.close()
    await rm(root, { recursive: true, force: true })
  }
})
