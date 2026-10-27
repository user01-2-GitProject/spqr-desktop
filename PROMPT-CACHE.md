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
