import type { MemoryNote } from './types'

export interface MemoryGraphNode {
  id: string
  title: string
  missing?: boolean
}
export interface MemoryGraphEdge {
  source: string
  target: string
}
export interface MemoryGraphModel {
  nodes: MemoryGraphNode[]
  edges: MemoryGraphEdge[]
}

/** Wiki links in prose. Code fences and matching inline backtick spans are opaque. */
export function parseLinks(content: string): string[] {
  const prose: string[] = []
  let fence: { char: string; count: number } | null = null

  for (const line of content.split('\n')) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)

    if (fence) {
      if (marker && marker[1][0] === fence.char && marker[1].length >= fence.count && !marker[2].trim()) {fence = null}

      continue
    }

    if (marker) {
      fence = { char: marker[1][0], count: marker[1].length }

      continue
    }

    prose.push(line)
  }

  const text = prose.join('\n')
  let plain = ''

  for (let i = 0; i < text.length;) {
    if (text[i] !== '`') {
      plain += text[i++]

      continue
    }

    let end = i

    while (text[end] === '`') {end++}
    const ticks = text.slice(i, end)
    let close = text.indexOf(ticks, end)

    while (close >= 0 && (text[close - 1] === '`' || text[close + ticks.length] === '`'))
      {close = text.indexOf(ticks, close + ticks.length)}

    if (close < 0) {
      plain += ticks
      i = end
    } else {
      plain += ' '
      i = close + ticks.length
    }
  }

  const seen = new Set<string>()
  const result: string[] = []

  for (const match of plain.matchAll(/\[\[([^\]\n]+)\]\]/g)) {
    // Escaped link openers remain literal text.
    let slashes = 0

    for (let i = (match.index ?? 0) - 1; i >= 0 && plain[i] === '\\'; i--) {slashes++}

    if (slashes % 2) {continue}
    const title = match[1].split('|', 1)[0].split('#', 1)[0].trim()
    const key = title.toLocaleLowerCase()

    if (title && !seen.has(key)) {
      seen.add(key)
      result.push(title)
    }
  }

  return result
}

const ATTACHMENT = /\.(png|jpe?g|gif|svg|webp|bmp|pdf|canvas|base|py|js|ts|json|csv|mp3|mp4|mov|webm|wav|zip)$/i

export function resolveLinks(notes: MemoryNote[]): MemoryGraphModel {
  const nodes: MemoryGraphNode[] = notes.map(({ id, title }) => ({ id, title }))
  const byTitle = new Map<string, MemoryNote[]>()

  for (const note of notes) {
    const key = note.title.trim().toLocaleLowerCase()
    byTitle.set(key, [...(byTitle.get(key) ?? []), note])
  }

  // Obsidian also links by path inside the vault (`[[meetings/Senate]]`).
  // Library-folder notes use their relative path as id; built-in notes use
  // UUIDs, which never look like a path, so this only adds matches.
  const byPath = new Map<string, MemoryNote>()

  for (const note of notes) {
    byPath.set(note.id.toLocaleLowerCase().replace(/\.md$/, ''), note)
  }

  // Exact path, else Obsidian's shortest-path form: the ONE note whose path
  // ends with the link (`[[Noodles/toc]]` → `Agents/Noodles/toc.md`).
  // Two candidates stay unresolved rather than guessing.
  const pathMatch = (linkPath: string): MemoryNote | undefined => {
    const exact = byPath.get(linkPath)

    if (exact) {return exact}

    const candidates = [...byPath.entries()].filter(([path]) => path.endsWith(`/${linkPath}`))

    return candidates.length === 1 ? candidates[0][1] : undefined
  }

  const usedIds = new Set(notes.map(note => note.id))
  const missing = new Map<string, string>()
  const edges: MemoryGraphEdge[] = []

  for (const note of notes) {
    const targets = new Set<string>()

    for (const title of parseLinks(note.content)) {
      const key = title.toLocaleLowerCase()
      const matches = byTitle.get(key)
      const byPathMatch = key.includes('/') ? pathMatch(key.replace(/\.md$/, '')) : undefined
      let target = byPathMatch?.id ?? (matches?.length === 1 ? matches[0].id : missing.get(key))

      // Like Obsidian's graph, an unresolved link to an attachment (image,
      // canvas, base, script…) is not drawn as a missing note.
      if (!target && ATTACHMENT.test(title)) {continue}

      if (!target) {
        target = `missing:${key}`

        while (usedIds.has(target)) {target = `missing:${target}`}
        usedIds.add(target)
        missing.set(key, target)
        nodes.push({ id: target, title, missing: true })
      }

      if (!targets.has(target)) {
        targets.add(target)
        edges.push({ source: note.id, target })
      }
    }
  }

  return { nodes, edges }
}
