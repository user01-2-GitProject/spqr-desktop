# ADR-001: Lightweight Workflow Companion Column

**Status:** Accepted
**Date:** 2026-10-28
**Deciders:** Jimmy; SPQR implementation agents

## Context

Moving Library/Feynman to the furthest-right column created a dedicated column between the center
StarNet/SPQR workspace and Library/Feynman. That column must show the operational workflow without
starving the center viewer, duplicating background polling, or creating a second source of truth.
Positions belong to SPQR and may be occupied by any full `(slot, agentId)` identity. The far-right
Library/Feynman column is not being redesigned; Feynman must retain its live PTY across pane changes.

## Decision

Use the vacated column as a lightweight Workflow companion view backed by one reactive v2 workflow
controller. The center workflow route, task dispatch, Forum/bust annotations, and companion column
will subscribe to the same controller. Bridge discovery is cached and failure-isolated per slot.
Bot creation reuses the existing dialog through a lazy adapter that loads only when opened.

The existing pane placement is preserved:

`workspace -> workflow`, with `Library/Feynman` retaining its established furthest-right anchor beyond
the core Files/SPQR pane.

Workflow is parkable and bounded in width. Library/Feynman remains keep-alive because Feynman owns a
PTY. Legacy v1 layout is read-only migration input; v2 is the sole writer.

## Options Considered

### Option A: Independent self-contained Workflow pane

| Dimension | Assessment |
|-----------|------------|
| Complexity | Low |
| Runtime cost | High: duplicate discovery and Bots polling |
| Consistency | Poor: sidebar and dispatch can diverge |
| Fit to drawing | Good |

**Pros:** Small local change.
**Cons:** Two workflow authorities, provider failure coupling, hidden background work.

### Option B: Embed the complete legacy Bots pane

| Dimension | Assessment |
|-----------|------------|
| Complexity | Medium |
| Runtime cost | Highest |
| Consistency | Mixed |
| Fit to drawing | Poor |

**Pros:** Maximum direct reuse.
**Cons:** Pulls group chat, routines, drag ownership, filters, and center-workspace behavior into a
narrow companion column.

### Option C: Shared workflow controller with lazy bot adapter

| Dimension | Assessment |
|-----------|------------|
| Complexity | Medium |
| Runtime cost | Low and bounded |
| Consistency | One authority |
| Fit to drawing | Best |

**Pros:** Preserves existing bot lifecycle, isolates failures, keeps both simultaneous columns.
**Cons:** Requires deliberate adapters for dispatch, busts, and legacy migration.

## Trade-off Analysis

Option C adds controller/adaptor code but removes the larger long-term cost of reconciling independent
workflow models. Lazy creation retains the mature bot system without paying its five-second roster
poll or bundle/mount cost while the button is closed. A parkable Workflow pane can reconstruct its UI
from the controller; Feynman alone needs keep-alive.

## Consequences

- Workflow assignments and vines become immediately consistent across views.
- One failed provider no longer hides healthy providers.
- Hidden Workflow performs no roster polling and can unmount safely.
- Bot creation remains implemented by the old system, not copied.
- Legacy v1 layouts remain available for rollback but are never dual-written.
- Forum art and navigation geometry remain independent from workflow presentation.

## Action Items

1. [x] Add provider-neutral v2 positions and stable grapevines.
2. [x] Add one reactive controller and cached all-slot discovery.
3. [x] Make the companion pane parkable and lazy-load bot creation.
4. [ ] Make center dispatch and task snapshots consume v2.
5. [x] Make the existing bust overview consume v2 positions and grapevines.
6. [x] Assert the established pane anchors, width bounds, and position behavior.
