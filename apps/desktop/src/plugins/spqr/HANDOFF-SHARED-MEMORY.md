# Shared memory handoff — 2026-10-21

## Continuation verification — 2026-10-21

The lint blocker below is resolved without rule suppression. UI imports now use
the plugin SDK; localization uses ctx.i18n's registered lifecycle. The only new
SDK export is CompactMarkdown. Named type imports, title character validation,
stable notes and refresh cleanup pass scoped lint with zero warnings/errors.

Independent final review found and then verified fixes for two additional P2
issues: polling/refocus discarded graph arrangement, and confirmations bypassed
the shell's shared dialog. Graph state now survives unchanged topology across
cloned/reordered/revision-only refreshes. Discard/delete use SDK ConfirmDialog;
Escape retains drafts and delete failures remain visible. Initial findings and
resolution PASS remain in REVIEW-SHARED-MEMORY-FINAL.md.

Final focused suite: 5 files /32 tests PASS, including CLI subprocesses outside
the sandbox. Original sandbox run's CLI failure is retained separately rather
than hidden. Renderer and Electron tsc PASS, renderer production build PASS,
native main/preload bundling PASS, scoped eslint PASS. Updated receipts use
verification/resume-*. Graph-refresh red/green evidence is retained separately.
Native bundling must run AFTER Vite build because Vite clears dist.

SHARED-MEMORY.md documents local-agent onboarding, CAS conflicts and deliberate
lock recovery. A validated reusable skill lives at
.agents/skills/spqr-shared-memory/SKILL.md. No push, installation, real-library
migration or automatic authority grant was performed. Installed gateway left
alone. Full isolated Electron integration passed: registered sidebar route,
actual preload/native store, UI-created notes matching disk, search, links and
backlinks, Markdown preview, graph zoom and pointer drag, completed refresh
preserving arrangement, shared delete confirmation cancel/confirm, and renderer
reload persistence. Zero renderer pageerrors. The loopback HTTP/WebSocket
gateway is a test double; no real provider/gateway behavior is claimed.
See verification/ELECTRON-INTEGRATION.md, electron-integration-result.json, retained executable harness,
and shared-memory-electron*.png. Window-manager-limited 941x620 split mode
revealed compressed editor height; minimum stacked row heights and outer
scrolling repair it. The final narrow-window rerun passed all seven checks with
zero renderer errors, including editor height/visibility and graph scroll access.

The durable checkout reuses ignored node_modules symlinks to the previous /tmp
checkout for these checks. Source remains durable; reinstall dependencies at the
root if that temporary dependency tree is removed.

Jimmy requested pausing for chat compaction/new thread. This is WORK IN PROGRESS, not a release.

## User intent and canonical target

Build our OWN Obsidian-style feature inside SPQR, including the graph.
One shared library for ALL SPQR agent profiles, not separate project/profile vaults and not a dependency
on Library of Alexandria or a running Obsidian. Claude is concurrently establishing the fork.
Canonical GitHub base: user01-2-GitProject/spqr-desktop, branch foundation,
commit 6bc52f8464fa9eff768b6c837424346519ecc63e. Earlier small SPQR scaffold is NOT the target.
The work started in a temporary shared-memory worktree on codex/shared-memory-foundation; a durable
checkout under SPQR/shared-memory-work is being saved for continuation. No push authorized for this
new feature, no changes to Noodles' runtime/gateway or real user memory.

## Implemented

Renderer and store live under apps/desktop/src/plugins/spqr/{memory,native}; existing SPQR plugin
registers /shared-memory and sidebar entry, preserving Claude's marker/default-enabled plugin.
Markdown note creation/edit/preview/delete, search, [[wikilinks]], derived backlinks, interactive SVG
graph (fitted camera, pan/zoom, drag, neighbor filtering, unresolved targets become unsaved drafts).
No fake seed notes in the product. Nine feature-local language catalogs supplied.

Store: UUID.md files, # title + body, strict limits/UTF-8, sha256 revisions, compare-and-swap,
cooperating cross-process lock, atomic write+fsync+rename, delete directory fsync, temporary cleanup.
Native API: list/save/delete only, no renderer paths. Store is machine-local Electron userData/shared-memory,
independent of selected agent profile/connection. Main permits only its top frame and exact app URL.
Agent CLI: node --experimental-strip-types apps/desktop/src/plugins/spqr/native/memory-cli.mjs
--directory /absolute/library list|read|search|save|delete (write JSON on stdin; revision required to update/delete).
This makes shared data available to cooperating local agents; no remote sync or automatic agent grants.

Upstream app seams touched because its SDK lacks revision-safe local persistence: Electron main/preload,
src/global.d.ts and tsconfig.electron.json. Keep this footprint narrow. Read SPQR.md and all
root/apps/desktop/src AGENTS + DESIGN before continuing. Adapted source code originated in the
Hermes Desktop codebase, not the old Zustand scaffold.

## Evidence and current limitations

REA 6.7.0 actually analyzed installed /usr/lib/obsidian/{app.asar,obsidian.asar}; not merely searched source.
Retained complete raw Evidence is under outer SPQR/.verification/obsidian-rea (ignored, proprietary bundled
code may be embedded; do NOT publish raw files). Launcher ev_0eb2e1dffac3aa1e557e753102808204c47bc4796e93992f7238d4dcc29e8910;
app ev_db5e459a1e5e606287130b0861ec84b1c47193d8a30dad1860ee840b9215b894;
workers ev_602a237b09d982c831ca401db7ff8e5ed610388189e8881f65aa648470e822aa.
Static evidence identified Metadata Cache Worker and Graph Worker; app.js1:1749199 and1:2388922 respectively.
App analysis visited1123389 AST nodes,195 modules; worker analysis visited81965,166 modules.
Caller-selected files and bounded semantic graph leave unknown coverage. No runtime Obsidian behavior
was proved. Product implementation is original, not copied bundle source.

Last combined suite: 5 files /29 tests PASS3.14sec. Subsequently graph/link suite gained fitted-camera
case: 12 tests PASS (was11). Combined suite has NOT been rerun after this last test+format/lint pass.
Store/CLI11, IPC2, editor5, links6, graph6 expected total30; verify actual count next session.
Full renderer tsc PASS (empty captured output). Full Electron tsc PASS after removing stale local
build/electron-types/desktop/tsconfig.electron.tsbuildinfo from earlier sparse missing-fixture failure.
Vite full renderer production build PASS22.08sec (known upstream chunk/plugin warnings).
Native main/preload bundler PASS. Logs are in verification/ (timestamps reflect when run).

Independent security review PASS after fixing initial mutable-input validation bypass, deletion
fsync and temporary-write cleanup failures. Full verdict in REVIEW-SHARED-MEMORY.md. It is scoped
local persistence/IPC, NOT packaging or publication approval.

IMPORTANT REMAINING BLOCKER: eslint last pass reports11 errors+2warnings; full log retained.
Plugin imports must use @hermes/plugin-sdk/react only. Current UI imports Button/Input/Textarea/
CompactMarkdown and i18n internals directly; port them to SDK exported equivalents or add the
smallest justified SDK export, without disabling the plugin rule. Remove import() type annotations
in global.d.ts/store test; replace control-regex validation with explicit character-code logic.
Fix notes-array memo and refresh-generation cleanup warnings. Avoid reformatting huge upstream
main.ts; parent reverted incidental formatting there, retaining only import+registration.

Visual verification used actual MemoryView + actual MemoryStore behind a TEMPORARY loopback-only
Vite preview API (not fake localStorage, not production Electron). Created3 notes through UI,
confirmed links/backlinks, saved Markdown, reopened same library in Chrome, exercised drag/reset.
Native IPC itself separately tested. Screenshot in verification/shared-memory-preview.png.
Preview at http://127.0.0.1:5188/memory-preview.html uses /tmp/spqr-visible-memory-ABshQS.
Three temporary preview harness files remain UNTRACKED in /tmp checkout; excluded from feature commit.
App theme provider now used in preview. Full actual Electron app launch/navigation has NOT been
verified; do this with isolated HERMES_HOME/userData, never the live gateway. No actual shared-library
folder created for the user. Narrow IAB pane originally cramped; responsive CSS updated, needs recheck.

Operational limits: no remote/multi-machine sync; no auto context injection; profile switch never
changes shared store. Lock only coordinates cooperating writers; crash leaves .mutation.lock
(fail-closed; stop all writers before deliberate removal). External editors ignoring lock can race
CAS. Malformed UUID Markdown causes visible library load failure. Directory-sync failure after
rename/unlink is ambiguous commit (don't promise automatic retry/exactly-once). No aggregate size cap.

## Next steps

1. Work from durable shared-memory-work checkout/branch; verify foundation hasn't changed before merge.
2. Fix SDK-boundary lint and remaining lint warnings. Don't disable rules or weaken tests.
3. Run focused suite + renderer/electron tsc + lint; broaden only if actual changes justify.
   Use HERMES_PYTHON=/usr/bin/python3 for Vitest to skip unrelated Python provisioning.
   NODE_OPTIONS=--max-old-space-size=8192 needed for full renderer tsc (default2GB OOM).
   Vitest subprocess/stdin tests and REA JS workers can fail inside sandbox but pass outside;
   use explicit normal escalation for relevant read-only/temp tests, no production workaround.
4. Add plugin route-registration test if needed; confirm full Electron integration in isolated runtime.
5. Document agent onboarding/CLI and safe conflict/lock recovery, add a focused reusable skill.
6. Independent final review of repaired integration, preserve all verdicts. No push or deployment
   unless Jimmy requests. Keep Claude's foundation work intact.

Earlier aborted scaffold implementation consists only of our untracked files in outer
SPQR/spqr-desktop: electron/memory.ts, tests/memory.test.ts, src/lib/memory.ts,
src/features/memory/{MemoryGraph.tsx,links.ts}. They are ported here; clean ONLY these known
agent-created files after confirming no concurrent user/Claude changes. Do not delete his scaffold.

## Durable-checkout note

The saved checkout is SPQR/shared-memory-work, branch codex/shared-memory-foundation.
Code commit:7b849ffab3. A fully dissociated clone hit an unavailable blob in the installed
Hermes partial history; the saved local clone instead copies its own new objects and borrows
base objects directly from /home/jimmy/.hermes/hermes-agent/.git/objects (NO /tmp dependency).
Do not remove that installed repository before fetching/repacking the base independently.
Backup complete feature patch: outer SPQR/docs/shared-memory-WIP.patch; it can be applied to
Claude's real foundation checkout even if the local alternate disappears. No network push made.
