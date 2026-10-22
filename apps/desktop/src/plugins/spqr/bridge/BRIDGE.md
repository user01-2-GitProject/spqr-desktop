# Bridge page

`/bridge` in SPQR Desktop. One page for the shared SPQR bridge (the `spqr-bridge` daemon):

- **Slots**: every `*.token` in `~/.config/spqr` (caesar, claude-code, codex, gemini, opencode, …),
  each with the agents it may task and whether they are ready.
- **Delegate**: pick a slot and one of its agents, write a bounded task, start it. Read-only unless
  you enter a grant id and tick write.
- **Jobs**: tasks started from this page, polled until they finish. Click one for its result.

## How it connects

Electron main runs `scripts/spqr-v2 SLOT` once per slot, the same command every agent uses, and talks
MCP over stdio. It only does this when `~/.config/spqr/bridge.sock` exists, so the desktop never takes
the bridge lock in standalone mode. The desktop never reads token contents; the launcher does.

Settings (environment, both optional):

- `SPQR_CONFIG_DIR`: default `~/.config/spqr`
- `SPQR_REPO`: the SPQR folder holding `scripts/spqr-v2`, default `~/Projects (jimmy's)/SPQR`

The bridge has no "list jobs" tool, so the page remembers the jobs it started in
`<userData>/spqr-bridge/jobs.json` (mode 0600, last 200). Agent output is shown as plain text.

## Files

- `native/mcp-stdio.ts`: minimal MCP stdio client
- `native/bridge-service.ts`: slots, validation, per-slot connections, job list
- `native/bridge-ipc.ts`: `spqr:bridge:*` IPC, trusted shell frame only
- `bridge/`: the page, strings, styles, tests
- Hermes seams (kept small): `electron/main.ts`, `electron/preload.ts`, `src/global.d.ts`

## Check it

```sh
cd apps/desktop
npx vitest run electron/spqr-bridge-service.test.ts src/plugins/spqr/
# live, real Electron + running daemon; delegates one read-only "pong" task (see below):
node src/plugins/spqr/bridge/verification/electron-bridge.mjs   # from the repo root, after a build
```

## Last live run (2026-10-22)

Real Electron against the running daemon (`verification/`):

- codex → omp: delegated from the UI, **succeeded**, result `pong` (`bridge-electron-codex-omp.png`).
- caesar → claude: delegated and tracked, but the agent **failed**: the daemon's `claude` login expired
  ("OAuth session expired and could not be refreshed"). Re-login `claude`, then rerun the harness.

Rerun: `SPQR_TEST_SLOT=codex SPQR_TEST_AGENT=omp node .../electron-bridge.mjs` (defaults caesar → claude).
Strings are English only for now; other locales fall back to English.
