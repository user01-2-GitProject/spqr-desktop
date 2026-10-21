# Isolated Electron integration — 2026-10-21

Final functional run: **PASS**, process exit 0, seven completed behavior checks, no renderer page errors.
The raw run is `electron-integration.txt`; `electron-integration-result.json` records checks and the
temporary sandbox. `shared-memory-electron.png` shows graph-only mode;
`shared-memory-electron-split.png` shows the split editor;
`shared-memory-electron-split-scrolled.png` shows its graph reached by scrolling. These screenshots use the built app's CSS,
including the neutral `--ui-bg-editor` surface; no screenshot-only style injection was used.

Run `node apps/desktop/src/plugins/spqr/verification/electron-integration.mjs` from the repository
root after the renderer build and native bundler. The test launches the actual full Electron app,
production renderer, preload, registered SPQR plugin route, IPC handlers, and native MemoryStore.
The gateway is a temporary loopback HTTP/WebSocket test double; it supplies inert shell readiness
and empty session data, not memory persistence. This does not verify a real provider, installed
gateway, production packaging, profile switching, remote memory sync, or automatic context injection.

The harness allowlists inherited environment variables and supplies its own temporary HOME,
HERMES_HOME and Electron userData. It opens the shared-memory route through the real sidebar and:

- Confirms the real preload lists an empty native library under isolated userData.
- Creates three notes through UI and checks that IPC reads and UUID Markdown files agree.
- Verifies wikilinks, derived backlinks, Markdown preview and full-text search.
- Zooms and drags an actual SVG circle using pointer input, then waits for Refresh's loading-to-idle
  transition and checks that camera and arranged node positions survive the completed native refresh.
- Verifies the narrow split Markdown editor is at least 170 pixels high and 90% in the viewport,
  then scrolls to the graph and verifies it is at least 90% visible with all three nodes.
- Cancels deletion to retain the note, then confirms deletion and checks the native library count.
- Reloads the real renderer and checks persisted library contents remain.

The app and loopback test server are closed in cleanup. Test notes remain only in the recorded
temporary sandbox, never a user vault. The Electron executable comes from existing dependencies;
the app main, preload and renderer come from this durable checkout.

Harness repairs during setup: explicit Wayland ozone flag prevents the app entry launcher's
pre-main restart from disconnecting Playwright; OAuth test-ticket shape matches the app's credential
boundary; the terminal-backends fixture returns its required array; drag targets the circle center
rather than SVG text; refresh completion observes the button's loading cycle because Electron's
contextBridge API is frozen. These were harness issues, not feature fixes.

The compositor constrained the actual window to 941×620. The initial split layout squeezed the
editor; the parent repaired responsive row sizing. The final built app passed the editor-height
and graph-scroll visibility checks above, and all final screenshots show that repaired build.
Graph pointer gestures are tested in graph-only mode so the pointer targets are inside the viewport.
