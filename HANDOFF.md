# Handoff — 2026-10-21 — SPQR Desktop (Hermes client), new repo

> Generated with `/zsl:handoff`. Kept in the repo instead of `$TMPDIR` because `/tmp` is tmpfs on this machine. Read this once, then start work. Delete it when it stops being useful.

## Summary

A previous session studied the installed Hermes Desktop app and its open source (`~/.hermes/hermes-agent/apps/desktop`). It then built **SPQR Desktop**: an unstyled Electron + React + TypeScript client with the official app's core features, talking to the same `hermes serve` backend over JSON-RPC/WebSocket. Jimmy will design the visual style himself; the code deliberately ships layout-only CSS with `data-part` hooks. It was scaffolded in a scratch folder, briefly placed inside the SPQR bridge repo, then given its own standalone repo so it can't collide with the bridge's Python code or Codex's v2 branch. It now sits at `~/Projects (jimmy's)/SPQR/spqr-desktop`: physically inside the SPQR folder so all SPQR work is in one place, but still its own git repo.

## State at handoff

- Repo: `~/Projects (jimmy's)/SPQR/spqr-desktop`, branch `main`. Pushed to the private GitHub repo https://github.com/user01-2-GitProject/spqr-desktop (`origin`, tracking `main`).
- Folder layout: `~/Projects (jimmy's)/SPQR` is the bridge's dev repo. Inside it are two nested, independent repos: `spqr-desktop/` (this one) and `SPQR-bridge/` (the published bridge, `user01-2-GitProject/SPQR-bridge`, moved from `~/SPQR-bridge`). Both are listed in SPQR's local `.git/info/exclude`, not its tracked `.gitignore`, so the bridge repo ignores them. Caesar's Hermes config runs `SPQR/.venv/bin/spqr-bridge`, so don't rename or move the SPQR folder.
- The SPQR bridge dev repo was left as found: Codex's 43 staged files on `codex/principal-v2-design`, plus the unstaged `README.md` edit. Don't touch it from here.
- `node_modules` is installed. The Electron v37.10.3 binary was unpacked by hand from `~/.cache/electron` (see the `README.md` note). `npm run typecheck` and `npm run build` pass.
- `gh` note: `~/.local/bin/gh` is a broken mise shim (points at a missing 2.102.0 install). Use `/usr/bin/gh`, which is logged in and is also git's credential helper.
- Worktrees: none. Open PRs: none. Nothing is running.

## Done — don't redo

- Protocol research. Endpoint, token, events, and session-id semantics are written up in `README.md` → "Wire protocol". Don't re-derive them from the minified bundle; the real source and the OpenRPC contract are local (pointers below).
- Verified live against Jimmy's real backend (Hermes 0.22.2):
  - Electron spawns and cleans up its own backend.
  - Session list and resume of a 58-message transcript with 27 tool cards.
  - Slash autocomplete and `/help` via `slash.exec`.
  - One full streamed turn: reasoning + text + `message.complete`, then Undo.
  - Skills, Tools/MCP, Scheduled, Profiles, and Settings all load real data.
  - Command palette.
- Fixed bugs (don't reintroduce):
  - Selectors must return stable values. A new `Set` in a zustand selector caused an infinite render loop (`SessionSidebar.tsx`).
  - Slash completions must honour `replace_from`. Otherwise `/he` becomes `help` and gets sent to the model as a prompt.
  - `Enter` with completions open accepts the completion instead of submitting.
- **Not exercised live:** approval, clarify, sudo, and secret cards (they need an agent to trigger them), image attach, the model switch, cron add, MCP add/test, toolset toggles, the preview pane, profile switching, and remote mode. The code follows the contract schemas, but treat these as unverified.

## Open questions / pending decisions

- **What is SPQR Desktop for?** Options:
  - A: a general Hermes client (today's scope).
  - B: SPQR's control surface. Task Caesar (`HERMES_PROFILE=caesar`), and show bridge jobs (`list_agents`, `get_task`, `cancel_task`), per-job scope (Decision 4), and usage stops (Decision 5) from `docs/DECISIONS-V2-JIMMY.md`.

  The repo's `Roman AI Senate Workflow Dashboard.png` hints at B. Ask before building any of it.
- **Styling approach** is Jimmy's call: Tailwind, CSS modules, or a component library. `src/styles/base.css` is layout only. Don't add visual design unless asked.
- **Electron version.** The scaffold uses ^37. The official app runs 40.10.2. Upgrade only if a needed API demands it.
- **Packaging.** There's no electron-builder config. Add it only when Jimmy wants an installable app.

## Suggested skills for the next session

In order:

1. `/zsl:grill-me` on what SPQR Desktop is for (the open question above), before writing features.
2. `/zsl:git-branch` for each feature, branching off `main`.
3. `/zsl:to-prd`, then `/zsl:to-issues`, if Jimmy picks the control-surface direction.
4. `/zsl:tdd` for new gateway features. Add vitest first; there are no tests yet.

## Pointers

- App docs, features table, wire protocol, extension guide: `README.md`
- Backend contract (257 methods, schemas): `~/.hermes/hermes-agent/apps/shared/src/gateway-contract.openrpc.json`
- Generated TS types, event map, server requests: `~/.hermes/hermes-agent/apps/shared/src/gateway-contract.generated.ts`
- Official app source, for behaviour reference: `~/.hermes/hermes-agent/apps/desktop/` (start with `ENGINEERING.md`, `src/api/client.ts`)
- Gateway method implementations: `~/.hermes/hermes-agent/tui_gateway/methods_*.py`
- Files most likely to need attention:
  - `src/state/events.ts`: event → timeline mapping
  - `src/state/actions.ts`: all backend calls
  - `electron/main.ts`: backend spawn and lifecycle
- SPQR bridge context (parent folder `..`, separate repo): `README.md`, `PLAN.md`, `docs/DESIGN-V2.md`, `docs/DECISIONS-V2-JIMMY.md`
