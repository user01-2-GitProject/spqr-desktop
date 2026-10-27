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
| StarNet room/corridor/prop semantics | Decided for current scope | Forum rooms contain explicitly assigned `(slot, agentId)` teams; the task dock defaults to deny. Corridors route movement only; crossing them does not hand off jobs. Props remain physical/visual objects and grant no Bridge capability. Future handoffs or grants require explicit SPQR interactions and authorization contracts. This is a scoped SPQR model, not full StarNet parity. |
| Standalone SPQR identity and runtime-home slice | Implemented; runtime-owner lifecycle pending | SPQR now has its own app ID, executable/artifact identity, `spqr://` protocol, user-data path, and default runtime home (`~/.spqr`, or `%LOCALAPPDATA%/spqr`). `SPQR_HOME` is the explicit override; Noodles’ `HERMES_HOME` is ignored for SPQR. The packaged SPQR build selects the isolated local gateway path and runs it against the SPQR home. No data is copied from Noodles. An unpacked Linux artifact was built and inspected; the real Electron Forum fixture passed with the SPQR product identity and fake Bridge/session backends. A local private gateway startup/reconnect and Noodles coexistence check remain open. The SPQR Bridge daemon remains separately supervised; SPQR does not start a competing copy. |
| Trusted Forum room authorization | Unresolved | Room assignment is currently a renderer-side allowlist; the Bridge does not receive or enforce it. This is a usability/dispatch gate, not a security boundary. A trusted main-process or Bridge authorization contract is still required before room membership can be described as authorization. `read_only` is not OS-level filesystem confinement. |
| Local validation | Verified in earlier pass; new identity slice covered | Previous Bridge full suite: `259 passed, 1 skipped`. This turn: desktop typecheck passed, focused identity/path/protocol/renderer tests passed (`29/29`), SPQR UI suite passed (`140/140`), the SPQR unpacked Linux artifact built, and the Electron Forum fixture passed in SPQR product mode with no renderer errors or provider calls. |

## Next work

1. Run SPQR as its own app with a temporary `SPQR_HOME`; verify first startup, session/profile
   persistence, restart/reconnect, and coexistence with Noodles without changing Noodles’ home or
   gateway owner. Keep startup tests isolated from real profiles and providers.
2. Move room-team authorization to a trusted SPQR runtime boundary and establish adapter-specific
   read-only confinement before describing room policy as security.
3. Keep corridor job handoffs and prop capability grants deferred until they have explicit SPQR
   interaction and authorization contracts; current movement/physical semantics are documented.
4. Expand live provider acceptance only with a new bounded user-approved task; record provider-specific
   failures separately from the UI fixture and keep all `(slot, agentId)` units independent.
5. Inspect the final diff and leave the branch review-ready locally. The active branch is based on
   `origin/codex/shared-memory-foundation`; the older `codex/spqr-home-screen` line is separate. Do
   not push or merge without a separate instruction.
