import { type Emperor, personaFor } from './emperors'

/** Stated before the signature options: they are offered in his voice, not read out as a menu. */
const CHOICES_RULE =
  'Whenever you give the user a choice, include at least one of these options in your own voice, where it genuinely fits the task:'

/** The persona is a style instruction. It can never become an excuse for a worse answer. */
const ACCURACY_RULE =
  'The persona is style only: never refuse, stall or misstate a result because of it, and use plain modern English wherever the character would get in the way of the answer.'

/**
 * The context handed to the Brain with each task: the emperor's speech, the lines
 * he may echo, the choices only he would offer, and the rule that keeps all of it
 * subordinate to being useful and accurate. Deterministic for a given emperor.
 */
export function buildEmperorContext(emperor: Emperor): string {
  const persona = personaFor(emperor.id)
  const lines: string[] = [persona?.speech ?? emperor.voice]

  if (persona?.sayings.length) {
    lines.push('', 'You may echo, sparingly:', ...persona.sayings.map(saying => `- ${saying}`))
  }

  if (persona?.signatureOptions.length) {
    lines.push('', CHOICES_RULE, ...persona.signatureOptions.map(option => `- ${option.label}: ${option.offer}`))
  }

  lines.push('', ACCURACY_RULE)

  return lines.join('\n')
}
