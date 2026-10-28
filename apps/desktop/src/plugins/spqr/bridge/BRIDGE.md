# Bridge page

`/bridge` in SPQR. One page for the shared SPQR bridge (the `spqr-bridge` daemon):

One window shows the hierarchy:

- **Brain** (the bust, top): a pull-down of every slot in `~/.config/spqr` (caesar, claude-code,
  codex, gemini, opencode, …). The Brain is who delegates.
- **Body** (underneath): one pull-down per member, offering the agents the Brain may task (its
  registry ceiling). Swap, add or remove members as needed; the layout is remembered per window.
- **Give task** on a member opens the task form for Brain → that member. Read-only unless you enter a
  grant id and tick write.
- **Jobs**: tasks started from this page, polled until they finish. Click one for its result.

The header's **Turn bridge off** control stops the shared `spqr-bridge.service` for the user. This
interrupts active SPQR jobs. **Turn bridge on** starts that same user service again. The control is
available only on Linux systems with systemd; the bridge status reflects the service and socket.

## How it connects

Electron main runs `scripts/spqr-v2 SLOT` once per slot, the same command every agent uses, and talks
MCP over stdio. It only does this when `~/.config/spqr/bridge.sock` exists, so the desktop never takes
the bridge lock in standalone mode. The desktop never reads token contents; the launcher does.

Settings (environment, both optional):

- `SPQR_CONFIG_DIR`: default `~/.config/spqr`
- `SPQR_REPO`: the SPQR folder holding `scripts/spqr-v2`, default `~/Projects/SPQR/bridge`

The bridge has no "list jobs" tool, so the page remembers the jobs it started in
`<userData>/spqr-bridge/jobs.json` (mode 0600, last 200). Agent output is shown as plain text.

## Files

- `native/mcp-stdio.ts`: minimal MCP stdio client
- `native/bridge-service.ts`: slots, validation, per-slot connections, job list
- `native/bridge-ipc.ts`: `spqr:bridge:*` IPC, trusted shell frame only
- `bridge/`: the page, strings, styles, tests
- Upstream Electron integration seams (kept small): `electron/main.ts`, `electron/preload.ts`, `src/global.d.ts`

## Check it

```sh
cd apps/desktop
npx vitest run electron/spqr-bridge-service.test.ts src/plugins/spqr/
# live, real Electron + running daemon; delegates one read-only "pong" task (see below):
node src/plugins/spqr/bridge/verification/electron-bridge.mjs   # from the repo root, after a build
```

## Last live run (2026-10-22)

Real Electron against the running daemon (`verification/`):

- Brain codex → Body omp: delegated from the hierarchy window, **succeeded** (`bridge-electron-codex-omp.png`).
- caesar → claude: delegated and tracked, but the agent **failed**: the daemon's `claude` login expired
  ("OAuth session expired and could not be refreshed"). Re-login `claude`, then rerun the harness.

Rerun: `SPQR_TEST_SLOT=codex SPQR_TEST_AGENT=omp node .../electron-bridge.mjs` (defaults caesar → omp).
The scratch workspace defaults to the sibling `SPQR/workspaces` worker root; override with
`SPQR_TEST_WORKSPACE_ROOT` when the daemon config uses a different allowed worker root.
Strings are English only for now; other locales fall back to English.

## Live verification (2026-10-26)

Updated `electron-bridge.mjs` to follow the current Throne controls and place its temporary
workspace under an allowed worker root. This passed in live Electron:

```sh
SPQR_TEST_SLOT=caesar SPQR_TEST_AGENT=omp node apps/desktop/src/plugins/spqr/bridge/verification/electron-bridge.mjs
```

The preload connected to the running daemon, the Brain listed Body agents, and a read-only task
returned the exact `pong` response with no renderer errors. The harness uses a loopback session
backend fixture; the SPQR daemon and OMP agent are real.

At Jimmy's request, stopped the stuck Noodles gateway unit `hermes-gateway-3a9860e6.service`. The
primary Noodles gateway `hermes-gateway.service` and `spqr-bridge.service` remained active. The
separate `hermes --profile caesar mcp test spqr-bridge` check returned `Connection closed`; the
caesar profile registration is disabled and launches the standalone server command, so that path is
not verified by the live Electron smoke. No Noodles profile configuration was changed.

On 2026-10-27, disabled and stopped the duplicate `hermes-gateway-3a9860e6.service` after
confirming it was inactive with `203/EXEC`, still enabled, and had 19,793 recorded restarts.
The primary Noodles gateway `hermes-gateway.service` and `spqr-bridge.service` remained active; the
Bridge unit is enabled with `Restart=on-failure`. A final systemd snapshot showed the duplicate
inactive and disabled with its restart counter reset, and both healthy units active. No provider job
was started as part of this service cleanup.
