---
name: spqr-single-bridge-identity
description: Preserve and verify SPQR Desktop's single Bridge slot and shared agent roster. Use when changing Bridge-backed Party, room teams, Workflow discovery, Everyone Chat, or Forum entities.
---

# SPQR Single Bridge Identity

1. Treat `bridge/roster.ts` as the only UI roster loader. Do not add component-level `status()` plus per-slot `agents()` loops.
2. Keep slot precedence stable: saved `spqr:slot:v1`, Brain/setup `sourceSlotHint`, `spqr-desktop`, then the first Bridge slot.
3. Key agent identity by agent ID within the selected slot. Rehome persisted Workflow occupants and saved Bridge bots when the SPQR slot changes so old credential-slot duplicates do not reappear.
4. Update every roster consumer together: Bridge, Party, room team, Workflow/discovery, Everyone Chat, and Forum entities.
5. Verify with the focused tests, desktop typecheck, and `node apps/desktop/src/plugins/spqr/bridge/verification/electron-bridge.mjs`. For connection-pressure regressions, run three copies concurrently and require all three to finish without busy/authentication errors.
6. Inspect `apps/desktop/src/plugins/spqr/bridge/verification/spqr-single-roster-proof.png`; assertions alone do not prove that all five agents are visible.
