import assert from 'node:assert/strict'

import { test } from 'vitest'

import { appProtocolConfig } from './app-protocol'

test('SPQR registers and accepts only its own protocol in packaged launches', (): void => {
  assert.deepEqual(appProtocolConfig(true, false), { protocol: 'spqr', acceptedSchemes: ['spqr'] })
})

test('SPQR development accepts its dev protocol and packaged protocol', (): void => {
  assert.deepEqual(appProtocolConfig(true, true), { protocol: 'spqr-dev', acceptedSchemes: ['spqr-dev', 'spqr'] })
})

test('the existing app protocol remains unchanged', (): void => {
  assert.deepEqual(appProtocolConfig(false, false), { protocol: 'hermes', acceptedSchemes: ['hermes'] })
  assert.deepEqual(appProtocolConfig(false, true), { protocol: 'hermes-dev', acceptedSchemes: ['hermes-dev', 'hermes'] })
})
