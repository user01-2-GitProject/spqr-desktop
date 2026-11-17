import { describe, expect, it } from 'vitest'

import { buildEmperorContext, buildEmperorTaskContext, buildEmperorTaskPrompt, TASK_FIRST_RULE } from './emperor-prompt'
import { EMPERORS, personaFor } from './emperors'

/** The context rides on every prompt, so it has to stay small. */
const SIZE_CAP = 2_000

const personaOf = (id: string) => {
  const persona = personaFor(id)

  if (!persona) {
    throw new Error(`No persona for ${id}`)
  }

  return persona
}

describe('buildEmperorContext', () => {
  it('hands the Brain the emperor speech', () => {
    for (const emperor of EMPERORS) {
      expect(buildEmperorContext(emperor), emperor.id).toContain(personaOf(emperor.id).speech)
    }
  })

  it('lists every signature option as "- label: offer" after the choices rule', () => {
    for (const emperor of EMPERORS) {
      const context = buildEmperorContext(emperor)

      expect(context, emperor.id).toContain('Whenever you give the user a choice')
      expect(context, emperor.id).toContain('include at least one of these options in your own voice')

      for (const option of personaOf(emperor.id).signatureOptions) {
        expect(context, option.label).toContain(`- ${option.label}: ${option.offer}`)
      }
    }
  })

  it('offers the sayings without their sources', () => {
    const augustus = EMPERORS.find(emperor => emperor.id === 'augustus')!
    const context = buildEmperorContext(augustus)

    expect(context).toContain('You may echo, sparingly:')
    expect(context).toContain('- Make haste slowly.')

    // The comments in emperors.ts cite the sources; the Brain only gets the line.
    expect(context).not.toContain('Suetonius')
  })

  it('ends on the accuracy rule', () => {
    const context = buildEmperorContext(EMPERORS[0])
    const last = context.trimEnd().split('\n').at(-1) ?? ''

    expect(last).toContain('never refuse, stall or misstate a result')
    expect(last).toContain('plain modern English')
  })

  it('stays under the size cap for every emperor', () => {
    for (const emperor of EMPERORS) {
      expect(buildEmperorContext(emperor).length, emperor.id).toBeLessThan(SIZE_CAP)
    }
  })

  it('falls back to the short voice when the emperor has no persona', () => {
    const unknown = { ...EMPERORS[0], id: 'caligula' }
    const context = buildEmperorContext(unknown)

    expect(context).toContain(unknown.voice)
    expect(context).not.toContain('You may echo')
    expect(context).not.toContain('Whenever you give the user a choice')
  })

  it('is deterministic', () => {
    for (const emperor of EMPERORS) {
      expect(buildEmperorContext(emperor), emperor.id).toBe(buildEmperorContext(emperor))
    }
  })
})

describe('buildEmperorTaskContext', () => {
  it('keeps the speech and the accuracy rule', () => {
    for (const emperor of EMPERORS) {
      const context = buildEmperorTaskContext(emperor)

      expect(context, emperor.id).toContain(personaOf(emperor.id).speech)
      expect(context, emperor.id).toContain('never refuse, stall or misstate a result')
    }
  })

  it('leaves out the choice menu and the sayings, which small models print instead of doing the task', () => {
    for (const emperor of EMPERORS) {
      const context = buildEmperorTaskContext(emperor)

      expect(context, emperor.id).not.toContain('Whenever you give the user a choice')
      expect(context, emperor.id).not.toContain('You may echo')

      for (const option of personaOf(emperor.id).signatureOptions) {
        expect(context, option.label).not.toContain(option.offer)
      }
    }
  })

  it('is shorter than the chat persona', () => {
    for (const emperor of EMPERORS) {
      expect(buildEmperorTaskContext(emperor).length, emperor.id).toBeLessThan(buildEmperorContext(emperor).length)
    }
  })
})

describe('buildEmperorTaskPrompt', () => {
  it('is the task persona closed by the task-first rule', () => {
    for (const emperor of EMPERORS) {
      const prompt = buildEmperorTaskPrompt(emperor)

      expect(prompt.startsWith(buildEmperorTaskContext(emperor)), emperor.id).toBe(true)
      expect(prompt.trimEnd().endsWith(TASK_FIRST_RULE), emperor.id).toBe(true)
    }
  })
})
