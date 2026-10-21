# SPQR Desktop

An unstyled, feature-first desktop client for [Hermes Agent](https://github.com/NousResearch/hermes-agent).
It talks to the same backend as the official Hermes Desktop app, so you get the same sessions,
skills, memory, and config, but the UI is a blank slate for your own design.

It's a standalone repo. The SPQR agent bridge (`~/Projects (jimmy's)/SPQR`, Python) is a separate
project; nothing here depends on it.

## Run it

```bash
npm install
npm run dev      # Vite + Electron with hot reload
npm run build    # production bundle → dist/ + dist-electron/
npm start        # run the built app
```

Requires the `hermes` CLI on `PATH` (or set `HERMES_BIN`). On launch the app runs
`hermes serve --host 127.0.0.1 --port 0` and shuts it down on quit.

| Env var | Effect |
| --- | --- |
| `HERMES_BIN` | Path to the hermes executable |
| `HERMES_PROFILE` | Start the backend pinned to a profile (e.g. `caesar`) |
| `HERMES_REMOTE_URL` + `HERMES_REMOTE_TOKEN` | Connect to an existing `hermes serve` instead of spawning one |
| `VITE_HERMES_URL` + `VITE_HERMES_TOKEN` | Run the renderer in a plain browser (`npx vite`) against a running backend |

> **Electron binary.** Newer npm blocks install scripts, so Electron can install without its
> binary. `package.json` pre-approves `electron` and `esbuild` under `allowScripts`. If
> `npx electron --version` still fails, unpack the cached zip by hand:
>
> ```bash
> Z=$(ls ~/.cache/electron/*/electron-v37*linux-x64.zip | head -1)
> rm -rf node_modules/electron/dist && mkdir node_modules/electron/dist
> unzip -q "$Z" -d node_modules/electron/dist && printf electron > node_modules/electron/path.txt
> ```

## What's in it

| Area | Features | Gateway methods |
| --- | --- | --- |
| **Chat** | Streaming replies, live reasoning, tool-call cards (args/result/diff/duration), todos, status line, token/context usage, stop, retry, undo, branch | `prompt.submit`, `session.interrupt`, `session.undo`, `session.branch` + events |
| **Agent prompts** | Approval (once/session/always/deny), clarify questions, sudo/secret password prompts | server requests `approval`, `clarify`, `sudo`, `secret` (+ canonical `approval.request` / `clarify.request` events) |
| **Composer** | Slash commands with live autocomplete, image attachments, per-chat drafts | `complete.slash`, `slash.exec`, `image.attach` |
| **Sessions** | List, search, open (full transcript), new, rename, delete, running indicator | `session.list/create/resume/title/delete` |
| **Model** | Per-chat provider/model picker with filter and the expensive-model confirmation | `model.options`, `config.set key=model` |
| **Skills** | Installed skills by category, Skills Hub search, inspect, install | `skills.manage` |
| **Tools & MCP** | Enable/disable toolsets; list, test, add, and remove MCP servers | `toolsets.list`, `tools.configure`, `mcp.servers.*` |
| **Scheduled** | Cron jobs: list, add, pause/resume, delete | `cron.manage` |
| **Profiles** | List and switch profiles (every call is profile-scoped) | `profiles.list` |
| **Settings** | Reasoning, YOLO, fast mode, personality, system prompt, working directory, 30-day insights, backend status/log/restart | `config.set`, `insights.get`, `GET /api/status` |
| **Preview pane** | Opens when the agent calls its preview tool; tabs, sandboxed iframe | `preview.open` / `preview.close` events |
| **Command palette** | Ctrl+K: navigation, new chat, jump to any session | none (client only) |

Shortcuts: `Ctrl+K` palette · `Ctrl+N` new chat · `Ctrl+1…6` switch views · `Enter` send · `Shift+Enter` newline · `Tab`/`Enter` accept completion.

### Not built yet (present in the official app)

Embedded terminal (xterm), file browser, voice (`voice.*`), projects/workspaces (`projects.*`),
messaging platforms and bot relay, webhooks, connectors/accounts, onboarding wizard, pets,
learning journey/starmap, group chats, billing/free tier, remote OAuth connections, auto-update,
packaging/installers (no electron-builder config yet).

## Layout

```
electron/
  main.ts          spawns/locates the backend, IPC (connection, file pickers, open-external)
  preload.ts       the only renderer↔Node bridge → window.hermesDesktop
src/
  lib/gateway.ts   JSON-RPC 2.0 WebSocket client (requests, events, server requests, reconnect)
  lib/desktop.ts   typed preload bridge, with a browser fallback
  lib/types.ts     subset of the gateway contract types
  state/store.ts   zustand store: chats, sessions, prompts, previews, toasts
  state/events.ts  every gateway event → store (start here to add live features)
  state/actions.ts every user action → gateway calls
  state/client.ts  boot, gateway singleton, profile-scoped rpc(), rest()
  state/nav.ts     left-rail entries
  features/*       one folder per view
  styles/base.css  layout only
```

## Styling

`base.css` handles layout only: grid, flex, overflow. Colors come from system defaults and three
tokens on `:root`. Every element has a hook you can target:

- `[data-part="…"]` names what the element is: `rail`, `sessions`, `timeline`, `msg`, `tool`, `reasoning`, `composer`, `completions`, `prompt`, `model-picker`, `palette`, `toast`, `preview`, `page`, …
- State attributes: `data-role` (user/assistant), `data-status` (running/done), `data-level` (info/warn/error), `data-running`, `data-streaming`, `data-kind` (approval/clarify/…), `aria-current`, `aria-selected`.

Nothing depends on class names, so Tailwind, CSS modules, or a component library all drop in.

## Extending it

The backend exposes 257 JSON-RPC methods. The source of truth is in your local agent checkout:

- `~/.hermes/hermes-agent/apps/shared/src/gateway-contract.openrpc.json`: every method with param/result schemas
- `~/.hermes/hermes-agent/apps/shared/src/gateway-contract.generated.ts`: TypeScript types, the event map (`BackendGatewayEventMap`), and server requests (`ServerRequestMap`)
- `~/.hermes/hermes-agent/apps/desktop/`: the official app's source, for reference behaviour

To add a feature: call `rpc('method.name', params)` from an action, handle any new events in
`state/events.ts`, and add a view under `features/`. Answer any new server request types in
`handleServerRequest`. Requests you don't handle are rejected automatically, so the agent never hangs.

### Wire protocol

1. Spawn `hermes serve --host 127.0.0.1 --port 0` with `HERMES_DASHBOARD_SESSION_TOKEN=<token>`.
2. Read `HERMES_BACKEND_READY port=N` from stdout.
3. Get the served token from `GET /`, where it is injected as `window.__HERMES_SESSION_TOKEN__`.
4. REST: `X-Hermes-Session-Token: <token>`. WebSocket: `ws://127.0.0.1:N/api/ws?token=<token>`.
5. The first frame is the `gateway.ready` event. Events arrive as `{"method":"event","params":{type, session_id, payload}}`.
6. `prompt.submit` only acknowledges the turn. Completion comes from `message.complete`.
7. Sessions have two ids. `session.list` returns stored ids. `session.create` and `session.resume` return a runtime `session_id`, which live events and `prompt.submit` use.
8. `complete.slash` items are tails: the accepted text is `input.slice(0, replace_from) + item.text`.
9. `config.set key=model` takes `"<model> --provider <slug>"` and needs a live `session_id`.
