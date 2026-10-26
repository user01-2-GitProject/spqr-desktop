# Forum and Bridge Electron integration

Run `npm run test:spqr:electron --workspace apps/desktop` from the repository root. The command
builds the desktop app, launches the real Electron shell, and exercises the SPQR plugin through its
renderer, preload, native IPC, and persistence layers.

The Hermes gateway and SPQR Bridge are isolated local fixtures. The Bridge fixture implements the
MCP protocol and records requests in a temporary sandbox; it verifies read-only task context,
result retrieval, and cancellation without contacting a real agent, provider, or daemon.

The journey covers:

- Home and Forum navigation, room occupancy guards, seals, and blocked-route recovery.
- Persistent prop edits with undo/redo, plus creating, routing to, sealing, and restoring a dynamic
  room after reload.
- Read-only task dispatch, result history after reload, cancellation, and renderer error checks.

The test sandbox is created under the system temporary directory. A failing run saves one renderer
screenshot beside this file for diagnosis; remove that generated screenshot after investigation.
