/** Shared-library CLI: node --experimental-strip-types apps/desktop/src/plugins/spqr/native/memory-cli.mjs
 * --directory /absolute/library list|read|search|save|delete [id|query]
 * save/delete accept one bounded JSON object on stdin; save existing notes and
 * delete require expectedRevision from a prior read. Never chooses a library implicitly.
 */
import { MemoryStore } from './memory-store.ts'

async function input() {
  const chunks = []
  let size = 0
  for await (const chunk of process.stdin) {
    size += chunk.length
    if (size > 6_100_000) throw new Error('input_too_large')
    chunks.push(Buffer.from(chunk))
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}
async function main() {
  const args = process.argv.slice(2)
  if (args[0] !== '--directory' || !args[1] || !['list', 'read', 'search', 'save', 'delete'].includes(args[2])) {
    throw new Error('usage: --directory /absolute/library list|read|search|save|delete [id|query]')
  }
  const store = new MemoryStore(args[1])
  const command = args[2]
  if (command === 'save') return store.save(await input())
  if (command === 'delete') {
    await store.delete(await input())
    return { deleted: true }
  }
  const library = await store.list()
  if (command === 'list') return library
  if (command === 'read') {
    const note = library.notes.find(n => n.id === args[3])
    if (!note) throw new Error('note_not_found')
    return note
  }
  const query = args.slice(3).join(' ').toLocaleLowerCase()
  if (!query || query.length > 1000) throw new Error('invalid_query')
  return {
    directory: library.directory,
    notes: library.notes.filter(n => `${n.title}\n${n.content}`.toLocaleLowerCase().includes(query))
  }
}
main()
  .then(result => console.log(JSON.stringify(result)))
  .catch(error => {
    // Do not echo raw JSON, note contents or Node filesystem errors into agent logs.
    const known =
      /^(invalid_|revision_required|conflict|library_busy|unsafe_|content_too_large|note_not_found|input_too_large|usage:)/
    const message = error instanceof Error && known.test(error.message) ? error.message : 'shared_memory_failed'
    console.error(JSON.stringify({ error: message }))
    process.exitCode = 1
  })
