# Independent integration review — 2026-10-21

Reviewer: `final_review` subagent, independent of implementation and lint repair.
Baseline: `6bc52f8464fa9eff768b6c837424346519ecc63e`; reviewed committed feature
and current working-tree repairs. Read root/desktop/src AGENTS, desktop DESIGN,
SPQR.md, handoff, and prior persistence/security receipt. This reviewer ran no
heavy checks and accessed no real memory or installed gateway.

## Initial verdict: changes requested

1. **P2: preserve graph interaction state across unchanged refreshes.**
   `memory/MemoryGraph.tsx:160–163` resets positions and camera whenever the
   derived initial positions change. `MemoryView.tsx:56` always accepts a fresh
   library response; lines 70–78 request it on focus and every ten seconds.
   Native list produces new arrays, so even unchanged notes force a new layout.
   Repro: zoom/pan or drag a note, then click Refresh, refocus the app, or wait
   ten seconds: the graph jumps back to its fitted layout. Preserve presentation
   state for identical graph content and add a cloned-notes refresh regression.
   Parent notified; repair pending independent reread.

2. **P2: use the app confirmation contract.**
   `memory/MemoryView.tsx:114` uses blocking `window.confirm` to discard a draft,
   while deletion uses a custom inline confirmation. Desktop DESIGN explicitly
   requires `ConfirmDialog` / the shared `confirm()` and forbids window.confirm.
   This matters for consistent focus, Escape cancellation, and pending/error
   behavior. Use the existing SDK confirmation capability and retain draft
   protection and explicit destructive confirmation. Parent notified.

## Repaired seams assessed

SDK imports now consume its existing controls, with a narrow CompactMarkdown
export rather than private plugin imports. Localization uses plugin id `spqr`,
registers all nine bundles through ctx.i18n, and observes locale changes through
the SDK. Its register/onLocaleChange functions track their own disposers, so
discarding their returned function does not leak across plugin unload. Sidebar
registration reuses the same contribution id for locale-label replacement.

Refresh generations reject stale responses begun before mutations; mutation
handlers hold a busy ref synchronously and keep expected revisions with drafts.
Store mutations snapshot fields before waiting. The main/preload integration
still exposes only list/save/delete for the native-owned directory and checks
the exact top frame plus shell document URL. No profile-bound path or remote
authority was introduced by the lint repair. Earlier persistence limits remain
as recorded in REVIEW-SHARED-MEMORY.md.

## Evidence limits

Parent reports 30 focused tests, renderer/Electron typechecks, lint, renderer
production build and native bundle passed. These were not independently rerun
by this reviewer. Isolated Electron route/graph verification is in progress and
is not established by this receipt. No packaging, deployment, migration, remote
sync, automatic context injection, or agent-authority approval is implied.

## Resolution rereview

Both initial findings are resolved in the reread working tree. The graph now
compares a normalized set of node IDs and edge endpoints before resetting its
arrangement; new note-object identities, order, and revisions alone preserve
camera and dragged positions. The added regression exercises a real pointer
drag and zoom followed by refreshed note objects. Explicit Reset remains
available and actual topology changes still fit the new graph.

Both discard and delete now render the SDK ConfirmDialog. Cancelling discard
leaves the draft intact; confirming applies the selected destination. Delete
errors are rethrown to the dialog's error handling while the draft is retained.
The editor tests use the actual confirmation primitive and cover Escape and
confirmed navigation. No window.confirm remains in MemoryView.

**Final verdict: PASS for the reviewed code and local capability scope.** No
remaining actionable correctness/security finding identified in this rereview.
The retained resume-tests-unsandboxed.txt now records 5 files / 32 tests passing;
this reviewer inspected that receipt without rerunning the suite. Full current
typecheck/build and isolated Electron evidence remain the parent's responsibility.
This verdict does not broaden the evidence or authorization limits above.

Final visual-only reread: memory.css changes the page background from
`--ui-bg-primary` to the existing shell editor-surface token `--ui-bg-editor`.
The token is defined in styles.css and used for shell surfaces. This changes
only surface paint, introduces no behavior or capability change, and leaves
the PASS verdict unchanged. Parent reports renderer/native rebuilds passed.

Responsive-layout reread: below 1000px, split mode now gives the stacked
editor and graph explicit minimum row heights (360px and 340px) within the
existing scrollable panes. This addresses a compressed editor without changing
notes-only or graph-only behavior or adding a native capability. Code verdict
remains PASS; the new narrow-window runtime check is pending at this reread.

Read the retained Electron harness and its current result JSON. It launches
the real Electron main/preload and registered sidebar route with isolated HOME,
HERMES_HOME and userData, stripped environment, and a loopback gateway test
double. The result records native/UI CRUD, links/backlinks, preview/search,
actual pointer drag, camera preservation after refresh, and reload persistence,
with no recorded renderer faults. This supports local shell/store integration;
it does not verify a real backend, profile-switch UI, packaging, or remote sync.
The responsive-layout rerun will be separate evidence once it finishes.
