---
name: spqr-desktop-runtime
description: Continue and verify the SPQR Forum desktop runtime before art work. Use when wiring Forum navigation, station editing or persistence, collision, Hermes room tasks, or Electron integration.
---

# SPQR Desktop Runtime

## Instructions

1. Read `/home/jimmy/Library of Alexandria/SPQR/SPQR.md` and the current desktop game design README before changing runtime scope.
2. Resolve the active component checkout, branch, and dirty state. Preserve existing changes and commits. The `/home/jimmy/Projects/SPQR` directory is a project container; work in the actual desktop checkout.
3. Keep ownership boundaries clear: SPQR owns station geometry, world projection, navigation, local game persistence, and task presentation. Hermes Bridge owns agent task execution. Do not dispatch real agent work during fixture verification.
4. Preserve the station geometry contract: signed rectangles use inclusive endpoints; projected walkability governs props, chamfers, movement, route restoration, and spawn recovery. Dynamic station edits must maintain valid spawn, door seams, minimum corridor width, and connectivity.
5. Validate the actual affected behavior with Forum UI tests, desktop typecheck, production build, and the isolated Electron/Hermes fixture (`npm run test:spqr:electron --workspace apps/desktop`). Review `git diff --check` and inspect the final diff.
6. Clearly separate mocked Electron/Bridge coverage from a real provider task. A real-provider verification requires explicit authorization and must not be inferred from a fake MCP fixture.
7. Before calling the non-art runtime ready, report remaining scope honestly. StarNet harness features outside the SPQR game/Bridge contract are not implied by Forum coverage.
