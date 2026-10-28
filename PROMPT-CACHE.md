# SPQR Prompt Cache

Use this as the short continuity prompt when continuing SPQR work. Recheck all branch, service,
provider, and job state before acting; those facts change.

## Product language

- The product and app are **SPQR**. Do not describe SPQR as Hermes Desktop or as a Hermes Desktop fork.
- **Noodles** means Jimmy's own Hermes installation or agent runtime.
- **Hermes** means the Hermes agent/provider when that identity is specifically intended.
- **Hermes Desktop** means the separate standalone Hermes Desktop app, only when that app is the topic.
- SPQR adapts useful ideas and components from multiple open-source projects. Name the upstream project
  only when explaining a specific source component or compatibility contract.

## Runtime boundaries

- SPQR owns its app lifecycle, profiles, conversations, tools, computer access, Forum world, and UI.
  If a capability runs in a separate service, SPQR must present and manage it through SPQR's own
  interface and lifecycle.
- Keep each enabled Bridge `(slot, agentId)` as a distinct Forum unit. Do not require an agent named
  Hermes; discover and dispatch to registered agent identities.
- Forum room tasks pass the selected unit and current room with `read_only` access. Check the selected
  adapter's actual enforcement before treating read-only as a security boundary.
- Fixture success proves fixture behavior. A real provider result requires a specific user-approved
  task and a live result receipt.
- Finish runtime, service, failure-isolation, and recovery gates before calling SPQR ready for art.
  Do not claim full StarNet parity without implementing and validating its authorization semantics.

## Continuation checklist

Read the Library handoff and the relevant SPQR docs. Resolve the actual checkout, branch, worktree
status, upstream relationship, local instructions, and service state. Preserve user changes. Use the
existing pre-art roadmap and update the evidence in `apps/desktop/src/plugins/spqr/verification/`.

## Forum progress (2026-10-27)

- The Forum task dock shows its workspace directory. The Bridge checks that it exists and is inside
  configured allowed roots. Both the Electron fixture and the 2026-10-27 live acceptance select a
  dedicated child directory; the live harness removed its child after the task completed.
- SPQR's Forum policy: room teams allowlist full `(slot, agentId)` identities and cap access;
  unit movement alone does not authorize tasks. The Room Task dock now stores per-room membership,
  denies dispatch until an identity is explicitly assigned, and only offers `read_only`. This is
  an SPQR UI gate, not Bridge-side authorization or adapter confinement. Corridors remain
  navigation-only until an explicit directed task-handoff rule exists. Props never grant authority
  by type or presence; capability grants require an explicit auditable Bridge operation.
- Live Forum acceptance now passed one `caesar → codex` task through the real SPQR Bridge from the
  Forum task dock. Job `t_faa7dc01b5772dd9` returned `forum-pong-1793130216122` in a fresh child
  workspace, which the harness removed. The loopback session backend remained a fixture. This proves
  one successful path only; it does not prove general provider health, OS-enforced read-only mode,
  or SPQR's standalone-app lifecycle.
- A Forum Electron fixture initially found the map sizing and viewer footer covering editor controls.
  The fix is in place and the fixture passes with ordinary pointer clicks.
