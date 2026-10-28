---
name: spqr-forum-game-wiring
description: Build or review the SPQR Forum game in Hermes Desktop, including authored levels, per-bot units, saved movement, room tasks, art boundaries, and branch integration. Use for SPQR game or Forum wiring work.
---

# SPQR Forum Game Wiring

## Orient first

1. Read the current SPQR Library handoff and the applicable repository and desktop `AGENTS.md` files.
2. Inspect the active branch, remote refs, dirty worktree, and current Forum code before editing. Preserve unrelated existing work.
3. Read `apps/desktop/src/plugins/spqr/game/design/README.md`, `forum-level-v2.json`, and the current SPQR Bridge contract. Treat live code and the v2 Bridge docs as authoritative.

## Keep ownership clear

- SPQR owns the world, authored levels, in-world bot units, movement, and saved game progress.
- Hermes Desktop and SPQR Bridge own profiles, conversations, tools, task execution, and task results.
- Open canonical bot conversations through `host.revealPane('hermes-bots:pane')`; do not copy Hermes chat or profile state into the game.
- Submit game-directed work through the existing Bridge API with `access: 'read_only'`, selected slot/bot identity, and room context. Never imply that task execution moves the game unit.

## Preserve game-state contracts

- Load authored room geometry through `game/forum.ts` and `game/model/station.ts`. Translate `[x, y, width, height]` into inclusive rectangle endpoints before projection; preserve declared connections and walkable seams.
- Keep one persistent unit per enabled Bridge `(slot, agentId)`. Use that pair for stable identity so same-named bots in different slots remain distinct.
- Persist position, route, destination, selection, and task badge state. On startup, wait for the live Bridge roster before making saved units playable. Disabled or missing bots keep saved progress but are hidden and do not occupy tiles or remain selected.
- Route and move only the selected unit for player input. Other units keep independent state. Avoid occupied tiles and re-route or stop safely if another unit blocks a step.
- Keep the local preview fallback usable when no Bridge bot is available.
- Treat `ForumEntityOverlay.tsx` as the renderer/art seam. Pass it stable identity, position, route, destination, selection, and task state; keep art out of the logical navigation model.

## Verify

Run from `apps/desktop`:

```bash
../../node_modules/.bin/vitest --configLoader runner run src/plugins/spqr
../../node_modules/.bin/eslint <changed SPQR source and test files>
NODE_OPTIONS=--max-old-space-size=4096 npm run typecheck
NODE_OPTIONS=--max-old-space-size=4096 npm run build
```

Use focused tests for movement isolation, roster changes, save/restore, room routing, and explicit read-only task dispatch. Record the exact commands and results. A typecheck or build does not prove visible Electron behavior; say so unless a live render was inspected.

## Integrate safely

Before publishing, inspect open PRs and compare the source branch against the intended integration branch. Do not assume GitHub's default branch and `origin/HEAD` are the same; if they differ, verify a common ancestor and use the project's active integration branch. Never merge unrelated histories to make a PR possible. Commit only the scoped SPQR work and leave unrelated dirty files untouched.
