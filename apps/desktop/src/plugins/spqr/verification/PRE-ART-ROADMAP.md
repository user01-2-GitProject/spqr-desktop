# SPQR pre-art runtime gates

Updated 2026-10-27 from the `codex/forum-prop-collision` checkout. “Verified” below means the
specific evidence listed; it does not imply broader provider health or production readiness.

| Gate | State | Evidence and remaining limit |
|---|---|---|
| Preserve and inspect the checkout | Verified | Branch is `codex/forum-prop-collision`; work was kept local and no push or merge was performed. The active SPQR Bridge checkout at `/home/jimmy/Projects/SPQR/bridge` is separate, behind two commits, and contains untracked backups/scripts that were preserved. |
| Keep the duplicate Noodles gateway offline | Verified | Current user-service state: `hermes-gateway-3a9860e6.service` inactive and disabled; primary `hermes-gateway.service` active but disabled for automatic startup; `spqr-bridge.service` active and enabled. The startup/recovery behavior across login or reboot remains unverified. No service configuration was changed in this pass. |
| Discover separate, provider-agnostic units | Verified for discovery | The live Forum roster displayed distinct `(slot, agentId)` units. A read-only Bridge roster audit found six enabled agent IDs for its selected slot. That roster is configuration evidence, not a provider readiness probe. |
| Enforce Forum room team membership in the task dock | Verified in renderer and native service tests | Room teams persist in Electron's app data and allowlist full `(slot, agentId)` identities per room. The Forum-specific native dispatch checks that exact membership and forces `read_only`, even if a caller asks for write access. The generic Bridge view remains separate. This app-level rule does not constrain direct Bridge clients or replace adapter confinement; it is not an OS security boundary. |
| Live Forum-to-Bridge task path | Verified through the current native route | On 2026-10-27, the built SPQR app required explicit Emperor's Court team membership, then completed one `caesar → codex` task in `read_only` mode with result `forum-pong-1793133021408`. The harness exited successfully, asserted no renderer faults, and removed the fresh child workspace. The Bridge daemon and Codex adapter were real; the Electron session backend was a loopback fixture. This is one provider receipt, not general provider health. |
| Provider failures and cleanup | Partially verified | Bridge suite: `259 passed, 1 skipped`, covering timeout, cancellation, malformed/empty output, usage stops, and cleanup. Forum regression coverage confirms one failed unit retains its own failure state while another remains available. One successful task does not establish health for all registered providers. `read_only` is not OS-level filesystem confinement. |
| StarNet room/corridor/prop semantics | Decided for current scope | Forum rooms contain explicitly assigned `(slot, agentId)` teams; the task dock defaults to deny. Corridors route movement only; crossing them does not hand off jobs. Props remain physical/visual objects and grant no Bridge capability. Future handoffs or grants require explicit SPQR interactions and authorization contracts. This is a scoped SPQR model, not full StarNet parity. |
| Standalone SPQR identity and runtime-home lifecycle | Verified once in an isolated app run | SPQR has its own app ID, executable/artifact identity, `spqr://` protocol, user-data path, and default runtime home (`~/.spqr`, or `%LOCALAPPDATA%/spqr`). `SPQR_HOME` overlap with Noodles is rejected, including symlink aliases and Windows registry-configured Noodles homes. With a temporary `SPQR_HOME` and the Noodles `HERMES_HOME` override also set, SPQR created its runtime database, session store, and gateway files under the SPQR home. The app started a private local gateway (PID `3579493`); it remained available after the app window closed. After stopping only that temporary gateway, relaunch recovered with PID `3580905`. Noodles' gateway remained active as PID `3328177` and the separately supervised SPQR Bridge stayed active as PID `1172` before and after. No provider task was sent in that lifecycle smoke. This confirms a local start/reconnect/recovery path without another app UI open. A real conversation was not created, and login/reboot supervision remains untested. The SPQR Bridge daemon remains separately supervised; SPQR does not start a competing copy. |
| Forum dispatch policy boundary | App-level native enforcement verified in fixture and live run | Electron stores room teams in its SPQR app data directory. The Forum-only task route verifies the exact room/team pair and forces `read_only`; ordinary Bridge dispatch remains an independent manual surface. Direct Bridge clients are outside this app rule, and adapter-level filesystem confinement is not proven. The live run exercised the current native route with the real Bridge daemon and Codex adapter. |
| Local validation | Verified for current source slice | Prior pass: Bridge full suite `259 passed, 1 skipped`. Current slice: SPQR UI suite `140/140`, native Bridge service tests `7/7`, renderer and Electron TypeScript checks, SPQR production build, full Electron Forum fixture, and the isolated SPQR app lifecycle smoke all pass. The Electron Forum fixture uses a fake MCP agent and no provider task. |

## Next work

1. Verify creation and persistence of a real conversation in the isolated SPQR profile. The current
   lifecycle smoke created runtime state but not a conversation; the Forum live run used a loopback
   session backend and did not verify SPQR's own session store.
2. Keep room-team policy scoped as an SPQR app workflow rule, and establish adapter-specific
   read-only confinement before describing it as a filesystem security boundary.
3. Keep corridor job handoffs and prop capability grants deferred until they have explicit SPQR
   interaction and authorization contracts; current movement/physical semantics are documented.
4. Keep provider-specific failures distinct from the UI fixture and keep all `(slot, agentId)` units
   independent. The current live acceptance covers one Codex task only.
5. Verify login/reboot service supervision, then inspect the final diff and leave the branch review-ready locally. The active branch is based on
   `origin/codex/shared-memory-foundation`; the older `codex/spqr-home-screen` line is separate. Do
   not push or merge without a separate instruction.
