import { describe, expect, it } from 'vitest'

import { parseLinks, resolveLinks } from './links'
import type { MemoryNote } from './types'

function note(id: string, title: string, content = ''): MemoryNote {
  return { id, title, content, updatedAt: '2026-10-21T00:00:00Z', revision: 'fixture-revision' }
}

describe('shared memory wiki links', () => {
  it('resolves aliases and headings to a unique title, preserving first spelling', () => {
    expect(parseLinks('[[Alpha#part|Display]] [[alpha]] [[ Beta ]] [[#local]] [[]]')).toEqual(['Alpha', 'Beta'])
    expect(resolveLinks([note('a', 'First', '[[beta#intro|Go]]'), note('b', 'Beta')]).edges).toEqual([
      { source: 'a', target: 'b' }
    ])
  })

  it('does not turn code examples or escaped links into relationships', () => {
    const markdown =
      '[[Yes]] `[[Inline]]` ``a ` [[Long inline]]``\n```md\n[[Fenced]]\n```\n~~~~\n[[Tilde]]\n~~~~\n\\[[Escaped]] [[After]]'

    expect(parseLinks(markdown)).toEqual(['Yes', 'After'])
  })

  it('keeps a short fence inside a longer fence opaque until its matching close', () => {
    expect(parseLinks('````\n```\n[[Hidden]]\n````\n[[Visible]]')).toEqual(['Visible'])
  })

  it('preserves missing and ambiguous titles as distinct unresolved nodes', () => {
    const graph = resolveLinks([note('a', 'First', '[[Unknown]] [[same]]'), note('b', 'Same'), note('c', 'same')])
    expect(graph.nodes.filter(node => node.missing).map(node => node.title)).toEqual(['Unknown', 'same'])
    expect(graph.edges).toHaveLength(2)
    expect(graph.edges.every(edge => graph.nodes.find(node => node.id === edge.target)?.missing)).toBe(true)
  })

  it('shares one unresolved target across sources without duplicate source edges', () => {
    const graph = resolveLinks([note('a', 'A', '[[Absent]] [[absent|twice]]'), note('b', 'B', '[[ABSENT]]')])
    const missing = graph.nodes.filter(node => node.missing)
    expect(missing).toHaveLength(1)
    expect(graph.edges).toEqual([
      { source: 'a', target: missing[0].id },
      { source: 'b', target: missing[0].id }
    ])
  })

  it('never confuses a missing-node ID with a real note, and permits self-links', () => {
    const graph = resolveLinks([note('missing:absent', 'Real', '[[Absent]] [[Real]]')])
    expect(new Set(graph.nodes.map(node => node.id)).size).toBe(2)
    expect(graph.edges).toContainEqual({ source: 'missing:absent', target: 'missing:absent' })
    expect(graph.nodes.find(node => node.missing)?.id).not.toBe('missing:absent')
    expect(resolveLinks([])).toEqual({ nodes: [], edges: [] })
  })
  it('resolves Obsidian path links to the note at that path in the Library folder', () => {
    const graph = resolveLinks([
      note('Bridge.md', 'Bridge', '[[meetings/Senate]] [[archive/Senate.md]]'),
      note('meetings/Senate.md', 'Senate', ''),
      note('archive/Senate.md', 'Senate', '')
    ])

    expect(graph.nodes.some(node => node.missing)).toBe(false)
    expect(graph.edges).toEqual([
      { source: 'Bridge.md', target: 'meetings/Senate.md' },
      { source: 'Bridge.md', target: 'archive/Senate.md' }
    ])
  })
  it('resolves a partial path to the one note whose path ends with it, and never guesses between two', () => {
    const graph = resolveLinks([
      note('index.md', 'index', '[[Noodles/toc]] [[Shared/toc]]'),
      note('Agents/Noodles/toc.md', 'toc', ''),
      note('A/Shared/toc.md', 'toc', ''),
      note('B/Shared/toc.md', 'toc', '')
    ])

    expect(graph.edges[0]).toEqual({ source: 'index.md', target: 'Agents/Noodles/toc.md' })
    expect(graph.nodes.find(node => node.id === graph.edges[1].target)?.missing).toBe(true)
  })
  it('does not draw unresolved attachment links as missing notes, but a real note always wins', () => {
    const graph = resolveLinks([
      note('a.md', 'a', '[[Estate Map.canvas]] [[photo.png]] [[Node.js]]'),
      note('Node.js.md', 'Node.js', '')
    ])

    expect(graph.nodes.some(node => node.missing)).toBe(false)
    expect(graph.edges).toEqual([{ source: 'a.md', target: 'Node.js.md' }])
  })
})
