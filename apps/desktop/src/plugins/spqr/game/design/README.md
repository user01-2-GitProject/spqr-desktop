# SPQR game art and level direction

This is the first level foundation for the game surface. It keeps the StarNet-style separation between a logical tile map and the renderer, while replacing its station fiction and art with SPQR's Roman civic world. Home displays an interactive, geometry-first Forum navigation slice. The concept image remains an art-direction reference; its detailed art is deferred until the level and runtime contracts are established. The Forum model and station adapter live in `game/model/forum.ts`; reusable tile projection lives in `game/model/station.ts`.

## Art target

![Forum level concept](assets/forum-concept-v1.png)

`assets/forum-concept-v1.png` is an original mood and composition concept, not a production tilesheet. It establishes the Forum as a civic command complex: pale travertine and marble, oxblood standards, bronze fittings, olive planting, warm torchlight, and cool readable shadows. The existing Colosseum image can inform atmosphere, but this art direction should not reproduce its photographic look.

**Superseded camera direction (2026-11-10).** This file previously said to keep the camera top-down, and `forum-map-v1.svg` / `forum-map-v2.svg` / the concept image are all plan views. The viewpoint is now **2:1 isometric** — the StarCraft 1 / Age of Empires 2 approach, with a fixed camera and art painted to read as three-dimensional. The plan-view maps remain valid as *geometry* references; they are no longer the camera. See [`ISOMETRIC-SPEC.md`](ISOMETRIC-SPEC.md) for the projection contract, the wall and occlusion rule, the item catalog, and the activity readout. Forms must still be legible at small scale.

The Forum is also **watched rather than played** — observational, like SimCity or The Sims. Items are the vocabulary the world uses to report real agentic activity, so a fixture that means nothing is a defect rather than neutral decoration.

The production art is built from the 12-pixel logical tile, projected to a 24x12 isometric diamond. Separate floor, wall, doorway, trim, lighting, and prop layers so material variants do not change pathing. Use small hue-shifted palettes per zone, with shared stone ramps to make the whole complex feel like one place. Avoid text baked into tiles; room names and UI belong to the app layer.

`assets/forum-travertine-floor-v1.png` was the first in-game material study: a stretched 1274x1234 whole-map texture, **retired** and no longer rendered. The production set lives in `assets/forum-v2/` as edge-matched 24x12 isometric diamonds with a `manifest.json` recording each file's pixel size, anchor, logical footprint, zone ramp and draw layer. Floor, wall, trim and doorway modules have landed; prop sprites are the remaining art work.

## Playable level: The Forum palace court

See the [current level map](forum-map-v2.svg) and [`forum-level-v2.json`](forum-level-v2.json) for the layout. It follows the supplied palace composition: a broad emperor's court, mirrored gardens, four palace wings, a north processional entry, and a south gallery. The marked north, west, and east approaches converge on the central court. The authored solid props occupy logical movement footprints; statues, columns, furniture, hedges, and fountains still need renderer sprites, while characters remain separate entities.

The earlier compact hub is retained as [`forum-level-v1.json`](forum-level-v1.json) and [its map](forum-map-v1.svg) as the first geometry prototype.

The rectangle coordinates are signed logical tile coordinates. Rooms and corridors are separate geometry records; the renderer adds the hull margin and projects them into its non-negative bake frame. Every room exceeds StarNet's 3-tile minimum, each connector exceeds its 2-tile minimum, and the complete plan is far inside the 240-tile per-axis span. The corridors touch adjoining room edges, keeping every palace wing and approach connected.

The JSON is SPQR's design format, not a StarNet save document or `StationBake` input. The adapter translates `[x, y, width, height]` into the model's inclusive rectangle endpoints (`x1=x`, `y1=y`, `x2=x+width-1`, `y2=y+height-1`), adds stable room IDs/order, then projects signed coordinates into a margin-padded local grid. The `connections` list documents the walkable graph; the world model derives doors from adjacent room/corridor boundaries. The adapter checks both directions of that contract: every declared edge has a doorway at least the minimum landing width, and every geometric doorway is declared. It also validates route links, corridor clearance, and room reachability. Do not pass the design file straight to the bake or shift its signed coordinates a second time.

The in-game layout editor supports persistent room and corridor creation, naming, movement, resizing, and removal, plus prop placement, removal, resizing, movement, and walkability toggles. Door seams derive from adjacent geometry. Every edit is validated for room and prop overlap, spawn clearance, connectivity, and the Forum's four-tile minimum corridor clearance. Saves use a versioned local station envelope with a 30-step undo/redo history; legacy raw v2 station documents are migrated on load. The authored JSON seeds the first station and remains the reset baseline, while the live station can be edited independently.

This is a small SPQR-owned geometry slice that follows the relevant rules in StarNet's [world model](https://github.com/androoAGI/starnet/blob/feat/harness-backend/frontend/app/worldmodel.js) and [station bake](https://github.com/androoAGI/starnet/blob/feat/harness-backend/frontend/app/stationbake.js); it is not a port of the complete editor or renderer. The upstream model uses a 12px tile, inclusive rectangles, a 3-tile projection margin, automatic open seams between adjacent zones, and cardinal path search. This first implementation covers those level-geometry needs only.

### Translation notes

- Keep geometry projection deterministic and independent of canvas or art assets; inject `createdAt` when creating the station document.
- Treat zone palettes and decorative props as presentation metadata; they must not affect reachability.
- The palace map plans 4-tile minimum approach corridors and 4-tile entrance landings; preserve that clearance when props are added.
- Room seals now close every crossing at a room boundary and block both navigation and keyboard movement; the Atrium stays open as the trunk. Rendered airlocks, columns, furniture, and garden fixtures remain a later art/prop pass.
- The authored level loads through `game/model/forum.ts` and the reusable `game/model/station.ts` projection. `game/entities.ts` creates one persistent unit per enabled bridge agent, keyed by slot and agent ID; each unit owns a walkable position, route, destination, and current task state. Keyboard movement and room routing affect the selected unit and avoid occupied tiles. When station edits invalidate travel or block a unit, routes recover and units relocate to distinct walkable tiles.
- Selecting a unit and submitting a room task sends that unit's `(slot, agentId)` identity, current room, chosen existing workspace, and read-only access through the SPQR Bridge service. The dock shows the path; the Bridge rejects paths outside its configured allowed roots. SPQR owns the Forum unit, world, and task presentation; the Bridge service currently runs and records the task. The room task dock follows tasks, supports cancellation, and restores results after reload. Task history remains separate from the Forum movement model.
- `ForumEntityOverlay.tsx` is the art attachment point. It receives stable entity identity, map position, route, destination, selection, and task state through the game model; the current circles and route lines are temporary symbols. Replace that overlay with sprites without changing the authored level or movement rules.
- The current projection handles room/corridor geometry, static doorway seams, dynamic room sealing, cardinal pathfinding, room-corner chamfer blocking, and authored prop footprints. Corridor chamfers remain traversable to preserve narrow connectors. Prop sprites, wall art, and the full renderer bake remain art work. Agent units are explicitly moved by the player; bridge tasks receive their destination context but do not autonomously control game movement.

## Forum capability contract before art

### Delegator seat and emperor personas

SPQR's delegator seat is a role that any registered compatible agent can fill. It is independent of
Bridge runtime routing identifiers such as the lowercase Noodles profile/slot label `caesar` and the
selected `(slot, agentId)` pair. The emperor choice is SPQR-native persona configuration: Caesar,
Augustus, Marcus Aurelius, and other Roman emperors can each give the delegator a distinct voice and
behavioral quirks. The current Bridge throne exposes emperor choices and passes the selected voice as
task context. The Forum task dock uses that same selected persona alongside its room and unit context.
Never use a Noodles profile name to identify or constrain an SPQR persona.

StarNet describes rooms as capability-scoped teams, corridors as authorized handoff lanes, and
placed objects as capability grants. SPQR adopts room teams and explicit corridor handoffs as
product semantics because Forum locations organize real agent work. A room team will allowlist
full `(slot, agentId)` identities and set a maximum access level; moving a unit into a room alone
will not authorize a task. Crossing a corridor remains navigation-only unless an explicit directed
handoff rule authorizes the task transition.

SPQR does not infer authority from a prop's presence or type. Props stay geometry and presentation
until the Bridge has an explicit, auditable capability-grant operation for them. Room teams are
persisted separately from station geometry, start empty, and gate which enabled `(slot, agentId)`
identities the Forum task dock can dispatch for the current room. The task dock's only offered
access is `read_only`, so that is the current room ceiling. Electron persists this policy and checks
the exact `(room, slot, agentId)` on the Forum-specific dispatch route; the ordinary Bridge view
remains a separate manual-dispatch surface. This app-level check does not constrain direct Bridge
clients or replace adapter confinement, and it is not an OS security boundary. Corridor handoffs
and prop grants remain unimplemented.
