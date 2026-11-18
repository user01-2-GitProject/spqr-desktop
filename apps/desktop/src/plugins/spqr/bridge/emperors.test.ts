import { describe, expect, it } from 'vitest'

import { EMPEROR_ACTIONS, EMPEROR_PERSONAS, EMPERORS, personaFor } from './emperors'

const personaOf = (id: string) => {
  const persona = personaFor(id)

  if (!persona) {
    throw new Error(`No persona for ${id}`)
  }

  return persona
}

describe('emperor personas', () => {
  it('gives every emperor a persona', () => {
    for (const emperor of EMPERORS) {
      expect(personaFor(emperor.id), emperor.id).not.toBeNull()
    }
  })

  it('keeps the persona set aligned with the emperor set', () => {
    expect(Object.keys(EMPEROR_PERSONAS).sort()).toEqual(EMPERORS.map(emperor => emperor.id).sort())

    for (const [key, persona] of Object.entries(EMPEROR_PERSONAS)) {
      expect(persona.id, key).toBe(key)
    }
  })

  it('keeps the short voice and title every other surface reads', () => {
    for (const emperor of EMPERORS) {
      expect(emperor.voice.length, emperor.id).toBeGreaterThan(0)
      expect(emperor.title.length, emperor.id).toBeGreaterThan(0)
    }
  })

  it('offers 3-4 signature options and 2-4 sayings each', () => {
    for (const emperor of EMPERORS) {
      const persona = personaOf(emperor.id)

      expect(persona.signatureOptions.length, emperor.id).toBeGreaterThanOrEqual(3)
      expect(persona.signatureOptions.length, emperor.id).toBeLessThanOrEqual(4)
      expect(persona.sayings.length, emperor.id).toBeGreaterThanOrEqual(2)
      expect(persona.sayings.length, emperor.id).toBeLessThanOrEqual(4)
    }
  })

  it('maps every option to a real action or to nothing', () => {
    for (const emperor of EMPERORS) {
      for (const option of personaOf(emperor.id).signatureOptions) {
        if (option.action !== null) {
          expect(EMPEROR_ACTIONS, option.label).toContain(option.action)
        }
      }
    }
  })

  it('makes every option sayable: a label, an offer and a reason', () => {
    for (const emperor of EMPERORS) {
      const persona = personaOf(emperor.id)
      const labels = persona.signatureOptions.map(option => option.label)

      for (const option of persona.signatureOptions) {
        expect(option.label.length, emperor.id).toBeGreaterThan(0)
        expect(option.offer.length, option.label).toBeGreaterThan(0)
        expect(option.why.length, option.label).toBeGreaterThan(0)
      }

      // Labels are what the prompt lists; two the same would read as one choice.
      expect(new Set(labels).size, emperor.id).toBe(labels.length)
    }
  })

  it('gives Marcus Aurelius the Library option', () => {
    expect(personaOf('marcus-aurelius').signatureOptions.map(option => option.action)).toContain('tend-library')
  })

  it('has no persona for an emperor who is not on the throne list', () => {
    expect(personaFor('caligula')).toBeNull()
  })
})
