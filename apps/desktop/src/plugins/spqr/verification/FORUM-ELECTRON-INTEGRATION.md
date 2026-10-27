# Forum and Bridge Electron integration

Run `npm run test:spqr:electron --workspace apps/desktop` from the repository root. The command
builds the desktop app, launches the real Electron shell, and exercises the SPQR plugin through its
renderer, preload, native IPC, and persistence layers.

The session backend and SPQR Bridge are isolated local fixtures. The Bridge fixture implements the
MCP protocol and records requests in a temporary sandbox; it verifies read-only task context,
result retrieval, and cancellation without contacting a real agent, provider, or daemon.

The journey covers:

- Home and Forum navigation, room occupancy guards, seals, and blocked-route recovery.
- Persistent prop edits with undo/redo, plus creating, routing to, sealing, and restoring a dynamic
  room after reload.
- Read-only task dispatch, result history after reload, cancellation, and renderer error checks.

The test sandbox is created under the system temporary directory. A failing run saves one renderer
screenshot beside this file for diagnosis; remove that generated screenshot after investigation.

## Live SPQR Bridge acceptance (2026-10-27)

The real Forum task dock dispatched one read-only task through the live SPQR Bridge using slot
`caesar` and agent `codex`. Job `t_10853256b9167f8a` succeeded in the unit's current room,
Emperor's Court; the result was restored after reload and the renderer reported no errors. The
result was exactly `forum-live-pong`. The task requested no file reads or changes, and the Codex
adapter's registered capability is read-only.

At the time of this live run, the dock silently passed its configured default workspace,
`/home/jimmy/Projects/SPQR/workspaces`, rather than the fresh subdirectory prepared by the
acceptance harness. No files under that root changed during the 15-minute verification window.
The dock now exposes the workspace directory, and the fixture verifies dispatch to a dedicated
child directory inside the configured root. A follow-up live run is still needed to verify that
exact child-directory flow against the running Bridge daemon.
