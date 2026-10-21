# Independent security and persistence review

2026-10-21. Reviewer: security_review subagent; wrote none of the implementation.

**Verdict: PASS for the reviewed shared-memory implementation's stated local capability boundary.** No new release-blocking defect found in this read-only review. This is not approval of packaging, production installation, real-memory migration, remote synchronization, or agent authorization. The parent remains responsible for the build, test and visible-UI evidence.

Scope inspected: `native/memory-store.ts`, `memory-ipc.ts`, `memory-cli.mjs`; `memory/MemoryView.tsx`; Electron main registration at lines 17319–17322 and preload exposure at lines 29–33; store regression tests and MemoryView tests. No real memory was accessed. No tests were executed by this reviewer. Only this review receipt was written.

## Prior findings resolved

- Mutable-input validation bypass: save now snapshots primitive fields before queueing (`memory-store.ts:108–117`); delete does the same (`143–147`). Subsequent awaits use the private snapshot. Added tests mutate caller IDs, content and expected revisions immediately after invocation and verify the intended operation remains fixed.
- Delete durability: unlink is followed by directory synchronization (`152–153`), using the same helper as save. The test checks directory sync before successful resolution.
- Temporary-file cleanup: the outer finally spans open, write, sync, close, rename and directory sync (`127–135`). Fault-injection tests cover writeFile, sync and close failures, cleanup and subsequent recovery.

## Boundary assessment

The native layer owns the directory; renderer requests supply note values/IDs, never paths or profile grants. UUID and revision validation precede queued mutation. Disk reads reject nonregular files and final-component symlinks, enforce byte bounds and strict UTF-8, and calculate revision from actual bytes. Cooperating stores share the mutation-directory lock; update/delete compare the observed revision under that lock. Save writes a unique exclusive temporary file, syncs it, atomically renames, then syncs the directory.

Electron main checks the exact sender main frame and normalized shell-document URL before dispatch. URL comparison ignores hash and query only; it does not reduce trust to origin or an arbitrary file prefix. The narrow preload methods expose list/save/delete without allowing caller-selected storage. This is a capability for trusted local app-shell code, not an OS sandbox against that machine's owner or every plugin running inside the trusted shell.

MemoryView uses the last observed revision, retains drafts on conflicts, disables editor/navigation while a mutation is busy, and invalidates earlier refresh generations when a mutation starts. Timed/focus refresh avoids starting while busy. CLI requires an explicit absolute directory and uses the same store/CAS rules; it does not infer remote authority or elevate an agent. CLI error output suppresses arbitrary filesystem errors and raw JSON contents.

## Explicit limits and follow-ups

- The lock coordinates cooperating writers only. External editors that ignore it can race compare-and-replace. Same-UID adversaries able to replace ancestors remain outside the documented boundary; do not describe this as hostile-user filesystem isolation.
- A process crash can leave `.mutation.lock` and block reads and writes. Recovery must remain deliberate: stop all writers before removing it. Document the exact shared-library location and safe recovery procedure for users/agents.
- One malformed UUID-named note makes list fail; do not silently omit it. A future per-file diagnostic/recovery UI would improve availability. Existing error display at least keeps the failure visible and preserves the current draft.
- A directory-sync error after rename/unlink is an ambiguous commit: disk contents may already have changed even though the API rejects. Retrying a new-note creation may produce a duplicate. Before promising exactly-once writes or fault-transparent retries, add an operation identifier/reconciliation contract. The present API should report failure rather than claim durable success.
- There is no aggregate library-size bound; all notes are loaded for search/graph. This is a scaling limit for an operator-controlled local library, not evidence of cross-principal authorization bypass.
- Session-storage draft persistence is best effort. It does not promise draft survival across a renderer/process crash or guarantee recovery when browser storage is unavailable.

The recorded regressions address the concrete earlier blockers. Retain independent runtime evidence for cross-process CAS, CLI interoperability, UI pending-operation behavior, build/typecheck and the visible app before calling the complete integration finished.
