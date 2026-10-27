# Forum and Bridge Electron integration

Run `npm run test:spqr:electron --workspace apps/desktop` from the repository root. The command
builds the desktop app, launches the real Electron shell, and exercises the SPQR plugin through its
renderer, preload, native IPC, and persistence layers.

The session backend and SPQR Bridge are isolated local fixtures by default. The Bridge fixture
implements the MCP protocol and records requests in a temporary sandbox; it verifies deny-by-default
room membership, read-only task context, exact workspace selection, result retrieval, and
cancellation without contacting a real agent, provider, or daemon.

The journey covers:

- Home and Forum navigation, room occupancy guards, seals, and blocked-route recovery.
- Persistent prop edits with undo/redo, plus creating, routing to, sealing, and restoring a dynamic
  room after reload.
- Read-only task dispatch, result history after reload, cancellation, and renderer error checks.

To opt in to the one-task live acceptance path after building, set `SPQR_FORUM_LIVE=1` and run
`node apps/desktop/src/plugins/spqr/verification/electron-forum-integration.mjs` from the repo root.
It uses the real SPQR Bridge daemon and selected provider, creates one fresh child workspace under
`~/Projects/SPQR/workspaces`, sends one bounded read-only task through the Forum dock, and removes
that child workspace when it exits. The session backend remains a loopback fixture.

The test sandbox is created under the system temporary directory. A failing run saves one renderer
screenshot beside this file for diagnosis; remove that generated screenshot after investigation.

## Live Forum Bridge acceptance (2026-10-27)

The real Forum task dock dispatched one bounded task through the live SPQR Bridge using slot
`caesar` and agent `codex`. Job `t_faa7dc01b5772dd9` succeeded in Emperor's Court with Bridge access
`read_only`, the exact child workspace
`/home/jimmy/Projects/SPQR/workspaces/.forum-live-3445625-1793130213732`, and result
`forum-pong-1793130216122`. The task dock first denied dispatch, then allowed it after the user-visible
room team explicitly included `(caesar, codex)`. The child workspace was removed after the run.

The live test used a loopback session-backend fixture; the SPQR Bridge daemon and Codex adapter were
real. This is one successful provider receipt, not general provider health. Bridge `read_only` mode
and the task instruction do not prove OS-level filesystem confinement. Room membership is currently
enforced in the SPQR task dock, not as a Bridge security boundary. The room-team store is separate
from station geometry. Corridor handoffs and prop grants remain unimplemented. Current systemd
state was separately checked: `spqr-bridge.service` and the primary Noodles gateway were active, and
the duplicate gateway was inactive and disabled. This does not establish SPQR's full standalone
app lifecycle. A separate SPQR app identity, runtime home, and isolated-gateway selection are now
implemented and packaged locally, but a real SPQR launch/reconnect and coexistence check are still
pending. The SPQR Bridge daemon remains an independently supervised service.
