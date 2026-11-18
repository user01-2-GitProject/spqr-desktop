import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { PetOverlayStatePayload } from '@/store/pet-overlay'

const petSprite = vi.hoisted(() => vi.fn((_props: { stateOverride?: string }) => null))

vi.mock('@/components/pet/pet-sprite', () => ({ PetSprite: petSprite }))

import { PetOverlayApp } from './pet-overlay-app'

const initialHermesDesktop = window.hermesDesktop

describe('PetOverlayApp', () => {
  let pushState: ((payload: PetOverlayStatePayload) => void) | undefined

  beforeEach(() => {
    pushState = undefined
    window.hermesDesktop = {
      petOverlay: {
        control: vi.fn(),
        onState: vi.fn(callback => {
          pushState = callback

          return vi.fn()
        }),
        setBounds: vi.fn(),
        setFocusable: vi.fn(),
        setIgnoreMouse: vi.fn()
      }
    } as never
  })

  afterEach(() => {
    cleanup()
    window.hermesDesktop = initialHermesDesktop
    vi.restoreAllMocks()
  })

  it('keeps Albert in the idle animation', () => {
    render(<PetOverlayApp />)

    act(() => {
      pushState?.({
        activity: {},
        awaiting: false,
        busy: false,
        info: { enabled: true, slug: 'Albert', spritesheetBase64: 'stub' },
        reaction: null,
        unread: false
      })
    })

    expect(petSprite.mock.lastCall?.[0]).toEqual(expect.objectContaining({ stateOverride: 'idle' }))
  })
})
