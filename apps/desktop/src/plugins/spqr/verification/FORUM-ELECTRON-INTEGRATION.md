# Forum and Bridge Electron integration

Run `npm run test:spqr:electron --workspace apps/desktop` from the repository root. The command
builds the desktop app, launches the real Electron shell, and exercises the SPQR plugin through its
renderer, preload, native IPC, and persistence layers.

The session backend and SPQR Bridge agent are isolated local fixtures by default. The Bridge fixture
records MCP requests in a temporary sandbox. Room teams persist through Electron's native app-data
store; the Forum-specific main-process route checks the exact room and `(slot, agentId)` before
dispatch and forces `read_only`. The fixture verifies deny-by-default membership, context, workspace,
result retrieval, and cancellation without contacting a real agent, provider, or daemon.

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
and the task instruction do not prove OS-level filesystem confinement. Room membership is enforced
on the SPQR app's Forum dispatch route; direct Bridge clients and the separate generic Bridge view
are outside that workflow rule. The room-team store is separate from station geometry. Corridor
handoffs and prop grants remain unimplemented. A later isolated app lifecycle smoke confirmed a
private gateway can start, survive app-window close, and recover after a deliberate stop/relaunch
while the Noodles gateway and SPQR Bridge PIDs stayed unchanged. That smoke created runtime state but
no real conversation or provider task; login/reboot supervision remains unverified. The SPQR Bridge
daemon remains an independently supervised service. The recorded live provider task predates the
main-process Forum room check; see the native-route acceptance below for the updated live result.

## Native Forum route acceptance (2026-10-27)

The current built SPQR app completed one live Forum task after the native main-process route accepted
the explicitly selected `(caesar, codex)` member for Emperor's Court. Here lowercase `caesar` is the
Noodles runtime profile/Bridge slot label used for routing, not SPQR's native Caesar emperor persona.
The SPQR delegator seat can be assigned to any registered compatible agent. The updated task included
the selected emperor voice; this fresh test home used the default Augustus persona. It ran in
`read_only` mode and returned `forum-pong-1793135584973` from the temporary workspace
`/home/jimmy/Projects/SPQR/workspaces/.forum-live-3661725-1793135582441`. The harness exited with
code 0, asserted there were no renderer faults, removed the child workspace, and left the separate
Noodles gateway and SPQR Bridge service unchanged. The session backend remained a loopback fixture;
the real SPQR Bridge daemon and Codex adapter handled the task. This verifies one provider path through
the current native Forum route. The Codex adapter's command uses its native `--sandbox read-only`
mode, as confirmed by the Bridge argv contract test. This does not prove general provider health or
equivalent confinement for other adapters, and it does not verify SPQR session-store persistence.
