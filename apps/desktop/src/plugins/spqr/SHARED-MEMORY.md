# Shared memory

Open **Shared memory** from the desktop sidebar. Create Markdown notes, connect
them with `[[Note title]]`, and use the graph to navigate, drag nodes, pan, zoom,
or filter to a selected note's neighbors. An unresolved link opens an unsaved
draft; it does not create a file until Save. Duplicate titles make a link ambiguous.

The library belongs to this desktop installation: Electron's `userData` folder
plus `shared-memory`. Its exact absolute directory appears in the page. Selecting
another agent profile or gateway connection does not change this directory.
Separate desktop user-data directories are separate libraries. This feature
provides no remote sync or automatic context injection. A remote agent cannot
access the desktop filesystem merely because the desktop connects to it.

## Local agent access

Give a cooperating local agent the explicit directory shown in the page and the
CLI path below. This is deliberate filesystem access, not an automatic grant to
every agent. Use Node supporting TypeScript stripping (the desktop's supported
Node versions do). From the repository root:

```bash
node --experimental-strip-types apps/desktop/src/plugins/spqr/native/memory-cli.mjs --directory /absolute/library list
node --experimental-strip-types apps/desktop/src/plugins/spqr/native/memory-cli.mjs --directory /absolute/library read UUID
node --experimental-strip-types apps/desktop/src/plugins/spqr/native/memory-cli.mjs --directory /absolute/library search words
```

`save` and `delete` accept one JSON object on standard input. New notes take
`{"title":"Example","content":"Links to [[Another note]]"}`. Updates also require
`id` and `expectedRevision` from the last read. Deletes take `id` and
`expectedRevision`. Commands return JSON; failure returns a JSON error and a
nonzero status. Avoid including private note contents in shared terminal logs.

The files are UTF-8 `UUID.md`, containing `# Title`, a blank line, and the body.
Titles are limited to 200 characters, bodies to 1,000,000 UTF-8 bytes. IDs remain
stable when titles change. Backlinks and graph edges are derived from note text.
Use the CLI for agent writes so the app and agent cooperate on locking and
revision checks. Ordinary editors bypass those guarantees.

## Conflicts and recovery

On `conflict`, retain your proposed text, read the current note, and reconcile
the two versions before saving with the new revision. Do not blindly retry with
a fresh revision or discard another writer's work.

`library_busy` can mean another operation is running. If it persists after a
crash, stop the desktop instance and every CLI/editor writer using this library.
Back up the directory. Only then inspect and deliberately remove the empty
`.mutation.lock` directory with `rmdir`; never remove a lock while writers run.
Reopen the library and inspect its contents before resuming edits.

A malformed UUID-named Markdown file makes library loading fail visibly. Back
up and repair that file rather than deleting library data. Non-UUID filenames
are outside the note index. Disk-sync failures can happen after a write or
delete has already occurred: inspect the library before retrying, especially
before creating another new note. Success does not promise protection against
noncooperating external writers. There is no aggregate library-size cap; search
and graph load the complete library.
