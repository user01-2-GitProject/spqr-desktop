---
name: spqr-desktop-layout
description: Modify the SPQR Electron desktop pane layout, docking, product-specific chrome, or Forum/Party/Workflow surfaces without changing normal Hermes Desktop.
---

# SPQR Desktop Layout

Use the existing pane contribution and tree system; do not build a second layout layer.

- Gate SPQR-only core behavior with `window.hermesDesktop.deepLinkSchemes.includes('spqr')`. Do not use connection state: it changes after first paint and describes the backend, not the packaged product.
- Plugin pane IDs are namespaced (`everyone` becomes `spqr:everyone`). Core IDs such as `sessions`, `workspace`, and `files` are not. Use the resolved ID when docking across plugin boundaries.
- Put the stable skeleton in `app/contrib/layout-presets.ts`; use enforced plugin docks for plugin-owned columns. Dynamic preview panes belong in `app/chat/preview-tile.tsx`.
- Preserve normal Hermes registrations and presets. An SPQR pane removal should normally be an SPQR product gate, not a global deletion.
- Check persisted-layout behavior. A new default does not replace an existing saved tree; tell the user when Reset Layout or a migration is needed.
- Reuse existing feature components. In particular, reuse `WorkflowBotCreator`, `BotsPane`, `FilesPane`, and preview tiles instead of copying their state or lifecycle.

Validate the smallest affected contracts: pane registration/dock metadata, SPQR product gating, dynamic preview placement, renderer typecheck, and a production desktop build. A visual Electron check is still required when exact geometry or persisted adoption matters.
