/**
 * Resolves prop sprite files to bundled URLs.
 *
 * The item catalog names its sprite files as plain strings rather than
 * importing them, so art can land one file at a time without touching code and
 * without breaking the build while a file is still missing. This module is the
 * only place that turns a name into a URL; a name with no file yet simply
 * resolves to null and the renderer falls back to its placeholder block.
 */

const forumPropModules = import.meta.glob('../design/assets/forum-v2/props/*.png', {
  eager: true,
  import: 'default',
  query: '?url'
}) as Record<string, string>

const colosseumPropModules = import.meta.glob('../design/assets/colosseum-v3/props/*.png', {
  eager: true,
  import: 'default',
  query: '?url'
}) as Record<string, string>

const byFileName: Record<string, string> = {}

for (const [path, url] of Object.entries({ ...forumPropModules, ...colosseumPropModules })) {
  const name = path.split('/').pop()

  if (name) {byFileName[name] = url}
}

/** Bundled URL for a prop sprite file name, or null when the art has not landed. */
export function propSpriteUrl(file: string): string | null {
  return byFileName[file] ?? null
}

/** Every prop sprite that currently exists, for diagnostics and tests. */
export function availablePropSprites(): string[] {
  return Object.keys(byFileName).sort()
}
