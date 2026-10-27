# SPQR pre-art runtime gates

Updated 2026-10-27 from the `codex/forum-prop-collision` checkout. “Verified” below means the
specific evidence listed; it does not imply broader provider health or production readiness.

| Gate | State | Evidence and remaining limit |
|---|---|---|
| Preserve and inspect the checkout | Verified | Branch is `codex/forum-prop-collision`; work was kept local and no push or merge was performed. The active SPQR Bridge checkout at `/home/jimmy/Projects/SPQR/bridge` is separate, behind two commits, and contains untracked backups/scripts that were preserved. |
| Keep the duplicate Noodles gateway offline | Verified | Current user-service state: `hermes-gateway-3a9860e6.service` inactive and disabled; primary `hermes-gateway.service` active but disabled for automatic startup; `spqr-bridge.service` active and enabled. The startup/recovery behavior across login or reboot remains unverified. No service configuration was changed in this pass. |
| Discover separate, provider-agnostic units | Verified for discovery | The live Forum roster displayed distinct `(slot, agentId)` units. A read-only Bridge roster audit found six enabled agent IDs for its selected slot. That roster is configuration evidence, not a provider readiness probe. |
| Enforce Forum room team membership in the task dock | Verified at the SPQR UI | Room teams persist separately from station geometry, start empty, and allowlist full `(slot, agentId)` identities. An unassigned identity cannot dispatch. The dock only sends `read_only`. This is a renderer/UI policy gate; the Bridge does not receive or enforce the room policy. |
| Live Forum-to-Bridge task path | Verified once | Job `t_faa7dc01b5772dd9` completed `caesar → codex` from Emperor's Court, with `read_only`, a fresh child workspace under the configured workspaces root, and result `forum-pong-1793130216122`. The child was removed. The Electron session backend was a loopback fixture; the Bridge daemon and Codex adapter were real. |
| Provider failures and cleanup | Partially verified | Bridge suite: `259 passed, 1 skipped`, covering timeout, cancellation, malformed/empty output, usage stops, and cleanup. Forum regression coverage confirms one failed unit retains its own failure state while another remains available. One successful task does not establish health for all registered providers. `read_only` is not OS-level filesystem confinement. |
| StarNet room/corridor/prop semantics | Partially implemented | Forum room teams have an SPQR UI gate and read-only ceiling. Corridors still only route movement; directed task handoffs are not implemented. Props still do not grant capabilities. This is not full StarNet semantic parity. |
| Standalone SPQR lifecycle | Unresolved | The current SPQR-enabled build inherits the upstream Electron shell and still packages with the upstream product identity `Hermes`; SPQR is registered as a plugin rather than a separate app artifact. Local profiles and conversations route through Noodles’ shared `~/.hermes` runtime home. `hermes gateway ensure` attaches to a multiplexed owner instead of transferring ownership to SPQR, and the Forum Bridge daemon is a separate systemd service. Startup/recovery of an independently named SPQR app and runtime is not established. Do not call SPQR standalone-ready or art-ready. |
| Local validation | Verified | SPQR UI suite: `140 passed` across 20 files; TypeScript typecheck passed with a 4 GB Node heap; fake-Electron Forum integration passed after the room-team gate; Bridge full suite passed. |

## Next work

1. Choose the product/runtime architecture that lets SPQR own its app shell, profiles, conversations,
   tools, computer access, and startup/recovery lifecycle without requiring the separate desktop app.
2. Move room-team authorization to a trusted SPQR runtime boundary and establish adapter-specific
   read-only confinement before describing room policy as security.
3. Decide and implement directed corridor handoffs and any explicit Bridge capability-grant operation
   for props, or formally defer those features without claiming full StarNet parity.
4. Expand live provider acceptance only with a new bounded user-approved task; record provider-specific
   failures separately from the UI fixture and keep all `(slot, agentId)` units independent.
5. Resolve review branch ancestry/workflow, inspect the final diff, and leave the branch review-ready
   locally. Do not push or merge without a separate instruction.
