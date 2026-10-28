---
name: spqr-shared-memory
description: Develop or verify SPQR Desktop shared memory, including native persistence, plugin integration, graph interactions, and isolated Electron checks.
---

Read `apps/desktop/src/plugins/spqr/HANDOFF-SHARED-MEMORY.md`, its review and
verification receipts, applicable AGENTS, and desktop DESIGN before changes.
The full Hermes fork is the target; the old small scaffold is not equivalent.

Use `apps/desktop/src/plugins/spqr/SHARED-MEMORY.md` for the CLI contract and
conflict/lock recovery. The store is Electron userData/shared-memory, shared
across profiles within one desktop installation. Never describe it as remote
sync or automatic agent context. Agent access requires a deliberately supplied
local directory; do not infer authorization from a gateway connection.

Keep renderer imports behind `@hermes/plugin-sdk`; use SDK localization and
controls. Native requests accept values/IDs, never renderer-chosen paths.
Preserve revision checks, snapshot-before-await validation, cooperating writer
locks, atomic writes, directory fsync, and temporary-file cleanup.

Verify changed behavior with the focused store/CLI, IPC, editor, links, and graph
tests. Use `HERMES_PYTHON=/usr/bin/python3` for the focused Vitest run when Python
provisioning is irrelevant. Full renderer typecheck needs sufficient Node heap
(the retained run used 8192 MB). Check renderer and Electron types, scoped lint,
renderer production build, and native bundle after integration changes.

For Electron verification, isolate HOME, HERMES_HOME and desktop userData, skip
protocol registration, and strip credentials using the repository e2e patterns.
Never attach to or restart the installed gateway. Exercise the registered route
and real preload/native store; a standalone Vite preview is narrower evidence.
Record whether boot/backend was simulated. Capture actual graph interactions
and a visible screenshot; a successful build alone proves neither.

Keep independent review receipts and distinguish scoped persistence/security
approval from complete app integration. Do not push, install, migrate a real
vault, or grant agents authority based on a local verification request.
