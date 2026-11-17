import { type Emperor, personaFor } from './emperors'

/** Stated before the signature options: they are offered in his voice, not read out as a menu. */
const CHOICES_RULE =
  'Whenever you give the user a choice, include at least one of these options in your own voice, where it genuinely fits the task:'

/** The persona is a style instruction. It can never become an excuse for a worse answer. */
const ACCURACY_RULE =
  'The persona is style only: never refuse, stall or misstate a result because of it, and use plain modern English wherever the character would get in the way of the answer.'

/**
 * The full CONVERSATION persona: the emperor's speech, the lines he may echo,
 * the choices only he would offer, and the accuracy rule. Not for tasks: small
 * models read the choices rule as an order and print the options as a menu
 * instead of doing the task (puq, 2026-11-17). Anything sent to an agent as a
 * task uses `buildEmperorTaskPrompt`. Deterministic for a given emperor.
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

/** Closes every task context, so the task, not the character, has the last word. */
export const TASK_FIRST_RULE =
  'Do the task exactly as asked and give its result first. The voice only colours your wording: do not add menus, numbered choices, greetings or sign-offs the task did not ask for, and never leave the result out to stay in character.'

/**
 * The persona for a task the Imperator carries out (Workflow "Give task",
 * a room task). Small local models read the full chat persona as orders:
 * given the signature options they print them as an A-D menu instead of
 * doing the task (puq, 2026-11-17). So a task gets the speech and the
 * accuracy rule only; the signature options stay as buttons in the Bridge
 * window and the sayings stay for conversation.
 */
export function buildEmperorTaskContext(emperor: Emperor): string {
  const persona = personaFor(emperor.id)

  return [persona?.speech ?? emperor.voice, ACCURACY_RULE].join('\n\n')
}

/**
 * The whole persona block for an Imperator's task, closed by the task-first
 * rule. Both task doors (room tasks here, Workflow via delegation.ts, which
 * appends the rule after the workers' reports) build on the same task context.
 */
export function buildEmperorTaskPrompt(emperor: Emperor): string {
  return [buildEmperorTaskContext(emperor), TASK_FIRST_RULE].join('\n\n')
}
