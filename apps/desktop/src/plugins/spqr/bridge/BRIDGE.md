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
# live, real Electron + running daemon; delegates one read-only "pong" task caesar -> claude:
node src/plugins/spqr/bridge/verification/electron-bridge.mjs   # from the repo root, after a build
```

## Last live run (2026-10-22)

Page, IPC and all five slots worked against the running daemon, and a caesar → claude read-only task
was delegated from the UI and polled to a final state (`verification/`). The job itself failed on the
agent side: the daemon's `claude` CLI reported "OAuth session expired and could not be refreshed"
(the bridge surfaces this as `exit 1: backend_error: success`). Re-login `claude` for the daemon's
user, then rerun the harness. Strings are English only for now; other locales fall back to English.
