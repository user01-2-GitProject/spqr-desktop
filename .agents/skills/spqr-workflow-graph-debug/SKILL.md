---
name: spqr-workflow-graph-debug
description: Diagnose or change the SPQR Workflow node graph, including agent discovery, persisted positions, grapevine ports, dragging, and graph validation.
---

# SPQR Workflow Graph Debug

Work in `apps/desktop/src/plugins/spqr/` and preserve unrelated dirty changes.

## Trace the shared graph

- Treat `workflow/layout.ts` and `workflow/store.ts` as the authority for stable position IDs, occupants, coordinates, vines, persistence, and same-window synchronization.
- Treat `workflow/discovery.ts` as the authority for provider-neutral discovery. Identity is the opaque pair `{slot, agentId}`; never infer a provider from a slot name or adapter.
- `workflow/WorkflowPane.tsx` is the compact editor. `bridge/Throne.tsx` is the ComfyUI-like canvas. `bridge/BridgeView.tsx` owns dispatch and wires canvas callbacks into the shared store.
- Before editing a shared function, search every caller and re-read each target file immediately because this checkout is commonly edited by multiple agents.

## Preserve these invariants

- Internal IDs and storage keys stay stable. Presentation names must not become routing keys.
- Any Bridge slot returned by `status()` can contribute agents. One failed slot must not hide healthy slots, and saved missing identities remain visible until explicitly removed.
- Node movement changes only that node's `at`; it must not reorder positions, reassign occupants, or snap to another position.
- Render every saved vine from the visible output-port center to the visible input-port center. Accept drops on input ports, not the whole node body.
- Replacing an occupied target is transactional: validate the candidate graph before losing the previous edge. Invalid self-links or cycles preserve the original graph.
- Keep the single structural delegator node immutable; additional subordinate nodes may be added and removed.

## Verification

Run the smallest affected tests first:

```bash
npm --workspace apps/desktop test -- --run \
  src/plugins/spqr/bridge/Throne.test.tsx \
  src/plugins/spqr/bridge/BridgeView.test.tsx \
  src/plugins/spqr/workflow/WorkflowPane.test.tsx \
  src/plugins/spqr/workflow/layout.test.ts \
  src/plugins/spqr/workflow/discovery.test.ts
```

Then run typecheck with the larger heap because the default Node heap may fail before reporting code errors:

```bash
env NODE_OPTIONS=--max-old-space-size=8192 npm --workspace apps/desktop run typecheck
```

For a release candidate, build with `SPQR_DESKTOP=1`. Report renderer/unit proof separately from live Electron pointer and persistence acceptance.
