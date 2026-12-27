// Files a chat was given. Copies live under the engine home, readable by this user only, so an
// agent can open them in either access mode without touching the original.

import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024

const tooBig = name => new Error(`${name} is larger than ${MAX_ATTACHMENT_BYTES / 1024 / 1024} MB`)

function safeName(name) {
  const base = String(name || '')
    .split(/[\\/]/)
    .pop()
    .replace(/[^\p{L}\p{N}._-]+/gu, '-')
    .replace(/^[.-]+/, '')

  return Buffer.from(base).subarray(-120).toString('utf8').replaceAll('\uFFFD', '') || 'file'
}

function store(dir, name, bytes) {
  const file = path.join(dir, `${randomBytes(4).toString('hex')}-${safeName(name)}`)

  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  fs.writeFileSync(file, bytes, { mode: 0o600, flag: 'wx' })

  return file
}

export function storeBase64(dir, name, base64) {
  const encoded = String(base64 || '').replace(/^data:[^,]*,/, '')

  if (encoded.length > (MAX_ATTACHMENT_BYTES * 4) / 3 + 4) throw tooBig(safeName(name))

  const bytes = Buffer.from(encoded, 'base64')

  if (!bytes.length) throw new Error(`${safeName(name)} is empty`)

  return store(dir, name, bytes)
}

export function storeCopy(dir, name, source) {
  const stat = fs.statSync(source, { throwIfNoEntry: false })

  if (!stat?.isFile()) throw new Error(`${safeName(name)} is not a file SPQR can read`)
  if (stat.size > MAX_ATTACHMENT_BYTES) throw tooBig(safeName(name))

  return store(dir, name, fs.readFileSync(source))
}
