# SPQR Colosseum — isometric viewpoint and item system

Status: updated 2026-11-15 for the Colosseum redraw. The 2:1 projection and truthful signal rules remain approved; `colosseum-level-v3.json` supersedes the v2 Forum palace geometry.

## 1. What this changes and why

The Forum's logical layer is finished: authored rooms and corridors, derived door
seams, chamfers, prop footprints with collision, room sealing, an editable station
document with undo/redo, one persistent unit per Bridge `(slot, agentId)`, cardinal
pathfinding, and read-only Bridge task dispatch. What it lacks is a viewpoint and a
vocabulary.

Two decisions from Jimmy drive this spec:

1. **Viewpoint is 2:1 isometric**, the StarCraft 1 / Age of Empires 2 approach — a
   fixed camera, 2D diamond tiles, art painted to read as three-dimensional. Not
   real 3D, not a rotatable camera.
2. **The Forum is watched, not played.** It is observational, like SimCity or The
   Sims. Nobody commands units. Therefore the world's only job is to be a
   *truthful readout of real agentic activity*, and items are the vocabulary that
   readout speaks in. Decoration that means nothing is a defect here, not a
   neutral.

The theme is ancient Rome, as historically accurate as achievable.

## 2. Invariants — what must not change

This is a presentation and content change. The following are contracts:

- `tileSize === 12` (`model/station.ts`, asserted in `model/forum.ts`). Screen tile
  width is *derived*: `tileWidth = 2 * tileSize * zoom`. Never "fix" isometry by
  editing the tile size.
- Authored level geometry in `colosseum-level-v3.json`, inclusive rectangle endpoints,
  the 3-tile projection margin, declared connections and walkable seams.
- Pathfinding, `canStep`, `isWalkable`, chamfer and prop collision, room sealing.
- The saved-state envelope and its migrations (`model/forum-store.ts`), and saved
  entity progress (`spqr.game.forum-entities-v1`).
- Cardinal keyboard movement semantics. `ArrowUp` stays `{x:0,y:-1}` in model
  space even though that reads as up-and-right on screen; a screen-aligned remap
  would need two tile steps and would break `canStep` and occupancy. Update the
  on-screen hint, not the step table.
- Read-only Bridge dispatch. Hermes owns task execution; SPQR owns the world.
- Accessible names and roles: the overview's label (asserted in
  `ForumNavigation.test.tsx`) and the level view's `role="application"` +
  `tabIndex` + `onKeyDown` wiring.

## 3. Projection contract

Map extent today is `cols = 126`, `rows = 74`, i.e. **9,324 tiles**. Projected at
2:1 that is a **2400 x 1200 px** screen surface, which is larger than the pane —
so the view must fit-or-pan rather than assume the whole Forum is visible.

    screenX = (tileX - tileY) * (tileSize)      // 12 px per logical axis step
    screenY = (tileX + tileY) * (tileSize / 2)  //  6 px per logical axis step

One logical 12x12 tile becomes a **24 x 12 px diamond**.

### 3.1 `game/render/iso.ts` — pure math

No React, no stores, no model imports beyond types. Every function total and
deterministic.

    export type ScreenPoint = { x: number; y: number }
    export type IsoOptions  = { tileSize: number; zoom?: number; elevationUnit?: number }
    export type IsoMetrics  = { tileWidth: number; tileHeight: number; ... }
    export type IsoLayer    = 0 | 1 | 2 | 3 | 4 | 5 // floor|deadwork|prop|wall|unit|fx

    createIsoMetrics(options: IsoOptions): IsoMetrics
    isoProject(metrics, tile: TilePoint, elevation?: number): ScreenPoint
    isoUnproject(metrics, screen: ScreenPoint): TileVector
    isoPickTile(metrics, screen: ScreenPoint): TilePoint
    isoDiamond(metrics, tile: TilePoint): string          // SVG path
    isoRectPath(metrics, rect: TileRect, chamfers): string // consumes chamfers
    isoSeamSegment(metrics, seam: DoorSeam): [ScreenPoint, ScreenPoint]
    isoBounds(metrics, cols: number, rows: number): { w: number; h: number }
    isoViewBox(metrics, cols: number, rows: number): string
    isoDepthKey(tile: TilePoint, layer?: IsoLayer, tieBreak?: number): number
    isoFootprintAnchor(tile: TilePoint, width: number, height: number): TilePoint

### 3.2 `game/render/forum-iso-scene.ts` — pure scene derivation

Derives a depth-sorted scene from the existing `StationProjection`. No stores.

    buildForumIsoScene(projection, presentationByZone, metrics): ForumIsoScene
    mergeUnitsByDepth(scene: ForumIsoScene, units: UnitRenderModel[]): DrawList

### 3.3 Hit-testing

`handlePointerDown` currently does `Math.floor(localPoint.x)` on a CTM-inverted
point, which is only valid for an axis-aligned 1:1 grid. It becomes
`isoPickTile(metrics, ctmInverted)`.

**This path is untestable in jsdom** — `getScreenCTM()` returns null, so the
current code bails before touching geometry and no test covers it. A single scale
or offset error would silently mis-route every click. Mitigation is mandatory:
round-trip `isoPickTile(isoProject(t)) === t` over **all 9,324 tiles** as a pure
function test, plus one manual check at a non-square container size so the
`preserveAspectRatio` letterbox is exercised.

## 4. Walls and occlusion — the resolved contract

The two advisory lanes conflicted. The art lane specced a 30 px architectural rise,
because that is what sells the look. The renderer lane specced walls at half a tile
so that occlusion is impossible by construction. Both are right about their own
concern.

**Resolution: full-height back walls, low curb near walls.**

- Northwest and northeast faces are *behind* everything they border. They take the
  full 30 px rise (24 x 42 px art) and cannot occlude a unit.
- Southeast and southwest faces point at the camera. They render as a **low curb**
  (24 x 18 px art), so a watched agent is never hidden by a near wall.
- This is the Age of Empires 2 convention and shares the instinct behind The Sims'
  cutaway walls.
- Remaining tall occluders — the statue, columns, any future full-height partition
  — get an explicit fade: `occludersFor(tile)` returns the few elements whose
  screen bounding box intersects the unit's head box within +/-3 diagonals, and
  those drop to ~0.35 opacity while the test holds. Only a handful of nodes change
  per tick.
- Every unit also draws a contact-shadow ellipse in the floor band, which *is*
  correctly occluded, while its upright body draws in the unit band, which never
  is. That is what makes guaranteed visibility look deliberate rather than pasted
  on.

Because the Forum is watched rather than played, never losing sight of an agent
outranks architectural fidelity wherever the two conflict.

## 5. Depth sorting

Two levels, one key. Bands first (`floor < deadwork < prop < wall < unit < fx`),
then within a band by the footprint's **southern corner** in world space, then by
`screenX`, then by stable asset or entity ID.

Keying multi-tile props on their rect origin instead of their southern corner
produces "the unit walks behind the table it is standing in front of" — the 3x3
plinth, the three 8x2 tables and the 6x2 shelves all exhibit it. This was called
the most likely defect to survive review, so `isoFootprintAnchor` exists precisely
to make the correct key the easy one.

## 6. Item catalog

`game/items/catalog.ts` gives every prop type a typed definition. Seven prop
instances exist but only **six distinct types** — the two fountains share one
sprite.

**Superseded inventory note (2026-11-15):** the active v3 level places 17 instances across 16 stable internal types. Colosseum-facing identities now include Senatorial benches, Imperial tribunal, Equipment racks, Lift control bench, Arena brazier, Dispatch board, Emperor's seat, Arena tally, and Inventory chests. Their old type IDs and signal keys remain stable so live readings do not break; `catalog.ts` and `colosseum-level-v3.json` are authoritative.

| id | footprint | projected | PNG | anchor | activity role |
|---|---|---|---|---|---|
| `statue-plinth` | 3x3 | 72x36 | 72x108 | (36,107) | blocked / exhausted signal post |
| `council-table` | 8x2 | 120x60 | 120x90 | (60,89) | Curia deliberation |
| `assembly-table` | 8x2 | 120x60 | 120x90 | (60,89) | Basilica assembly |
| `scroll-shelves` | 6x2 | 96x48 | 96x108 | (48,107) | Tabularium records work |
| `command-table` | 8x2 | 120x60 | 120x90 | (60,89) | Praetorium dispatch |
| `fountain` | 2x2 | 48x24 | 48x66 | (24,65) | idle / available |

Each definition carries: `type`, logical `width`/`height`, ground `anchor`, draw
`layer`, `blocksMovement`, `sprite` slot, and — the part that makes items mean
something — an `activityRole` binding the fixture to the agent states that send a
unit to it.

Historical constraints, which are requirements and not flavour:

- Scroll *armaria* and pigeonhole storage with rolled documents and document
  chests. **Not** modern bookcases of codices.
- Wax tablets, styli, seals and document rolls on the tables. A large paper map on
  the command table would be anachronistic.
- A low masonry basin with a modest jet or mask outlet. **Not** a tiered
  Renaissance fountain.
- Roman sculpture should not default to bare white marble; restrained
  evidence-based colour and bronze detail is more accurate.
- The Basilica is an administrative and hearing hall, not a dining hall, so its
  table is a distinct sprite from the Curia's.

## 7. Activity model — the readout

`game/activity.ts`. **Every posture is backed by a real state transition.** The
Forum shows what is true or it shows nothing; it never invents motion. `forum_room_id`
already rides on the job record, so the world already knows which room a task
belongs to.

| real signal | world behaviour |
|---|---|
| roster `enabled = true` | enlisted; a *cives* of that *domus* (slot) spawns at the atrium |
| `available` | *disponibilis* — idles in a garden or at the court plinth |
| `enabled = false` | not enlisted; hidden, keeps saved progress, occupies no tile |
| daemon down / script missing | gates shut; nobody leaves the atrium |
| job `queued` / `running` | walks to the task's `forum_room_id` and occupies that room's fixture; posture *laborans* |
| job `succeeded` | *perfectus* — steps clear of the fixture, task cleared, returns to available |
| job `failed` / `timed_out` | *impeditus* — remains at the fixture, head bowed, cause shown |
| job `cancelled` | *vacans* — leaves the fixture, returns to the atrium |
| job `interrupted` | *solitarius* — bridge restarted mid-duty; route cleared |
| `usage_exhausted` / `usage_stopped` | *defessus* — refuses new duties until Jimmy clears it |
| round / retry cap, `no_progress` | *recusat* — the lineage's rounds are spent; stops repeating, stands idle |
| sealed room | *ostium clausum* — route blocked, re-routed, blocked message |
| room team membership | only a *cives* in that room's *contubernium* may receive its duty |

**Known and accepted limitation:** this reflects Forum-dispatched work. An agent
busy in a herdr pane looks idle. That is honest; the alternative is a world that
lies, which would destroy its value as a readout.

## 8. Art contract

- **Tile:** 24 x 12 px diamond per 12 px logical tile.
- **Anchor:** the footprint's southernmost diamond point — for a `w x h` footprint
  that is `anchorX = 12 * w`, `anchorY = canvasHeight - 1`. It is bottom-centre
  only for a square footprint; for any other shape it sits right of centre (an
  8x2 table anchors at 96 px in a 120 px canvas, not 60). Transparent padding is
  added **above**, never below. Depth sorts on the world-space southern corner,
  never on canvas dimensions or visible sprite top.
- **Draw order:** void, base floor, floor variation, floor-edge trim and inlays,
  ground-contact shadows, back wall bases, wall faces and columns and jambs, then
  props + agents + front wall pieces in one ground-anchor queue, local effects,
  selection and route indicators, room names and app UI.
- **Never baked into tiles:** labels, route lines, lighting effects, selection
  state.
- **Light:** fixed key from upper-left / northwest. Horizontal tops take the light
  and highlight steps. Northwest-facing planes one step brighter than base;
  southeast-facing one or two steps darker. Cast shadows run down-right at roughly
  one pixel right per half pixel down. A selective **one-pixel** warm rim only on
  upper-left silhouette breaks — statue shoulders, table corners, fountain lips,
  capitals, bronze fittings. Never outline a whole sprite. Torchlight is a local
  additive exception and may never reverse the global light direction.
- **Format:** RGBA, sRGB, hard-edged, nearest-neighbour safe, no semi-transparent
  perimeter pixels except water, smoke, or deliberately soft shadow.
- **Naming:** `design/assets/forum-v2/props/statue-plinth-3x3-v1.png` — type,
  footprint, revision. No metadata baked in.
- **Zone ramps** (darkest shadow -> shadow -> base -> light -> highlight):

      atrium      #514638 #8c7759 #bda77e #d4c39e #efe1bd
      curia/basil #40382d #76644e #ad9977 #c4b08c #e1cfaa
      tabularium  #39352d #615643 #95866c #b7a584 #d2c4a3
      praetorium  #3b3029 #6c5140 #9f8060 #bd9b70 #dfbd8b
      gardens     #38382f #655e45 #95896c #b6a77a #d1c18e
      corridors   #332d25 #514638 #82745b #a99570 #c8b68d

      oxblood     #3a1718 #681f22 #8d302e #b64a3e #dc7558
      bronze      #35271c #62452a #957044 #c29654 #e2bf72
      foliage     #1d2d20 #30472b #4f6934 #738747 #9ca55d
      water       #183b46 #286275 #43899a #72b3bc #b8e0d7

- The existing 1274 x 1234 `forum-travertine-floor-v1.png` is a stretched whole-map
  study. It must **not** enter the production set.

## 9. Known gaps — next milestone, not this one

Signals that do not exist today. Five need Bridge-side work, and every grant in
`~/.config/spqr/registry.toml` expired 2026-10-24, so none of this is reachable
until Jimmy issues a new one. Listed so the art and item work is not blocked on it.

1. No arrival / at-fixture event. The Bridge knows a job runs; nothing says the
   unit reached the room. `forum_room_id` lives in the desktop `jobs.json`, not on
   the SQLite job row.
2. No per-agent idle heartbeat independent of job state.
3. No grant-consumption visibility — caps are enforced but not surfaced, so a
   refusing agent just looks idle.
4. No per-slot liveness. Slots come from token files; readiness is not connection.
5. No streaming progress. Only terminal `result_text` exists, so a watched Forum
   cannot show what an agent is doing *while* it runs.
6. No usage-reset timing.
7. No cross-principal lineage visibility — scoped per principal by design.

Gaps 1 and 5 are the ones that would most change how alive the Forum feels.

## 10. Risk register

1. **Silent mis-picking.** Untestable click path in jsdom. Mitigated by the 9,324
   tile round-trip test. Highest blast radius.
2. **Art-direction drift.** `README.md` says "keep the camera top-down" and both
   concept maps are plan-view. This spec supersedes it and `README.md` must be
   updated in the same commit.
3. **Multi-tile prop sorting.** Southern-corner keying, enforced via
   `isoFootprintAnchor`.
4. **Labels.** "HORTUS OCCIDENTALIS" at 18 characters across a rhombus whose usable
   mid-band is much narrower than its bounds; `textLength` squeezing at 2:1 looks
   broken. Expect truncation plus a legend or tooltip — a copy decision, not CSS.
5. **Stroke units.** Strokes are isotropic in user space, so "0.19 of a tile" stops
   meaning a consistent edge once shapes shear. Pick one screen-unit scale or use
   `vector-effect="non-scaling-stroke"`, and convert every literal.
6. **CSS geometry.** `home.css` mixes `height:auto` with `flex:1` and `min-height:0`;
   a 2:1 viewBox with `meet` letterboxes and `none` squashes. The thumbnail has no
   `aspect-ratio`.
7. **Performance.** 9,324 tiles rules out one node per tile; keep the per-rect plus
   pattern strategy, budget the static scene under ~1,500 nodes and assert it. The
   110 ms route tick re-renders the whole component, so the scene must be memoised
   on `[projection, presentationByZone]` with units kept outside that memo.
8. **Chamfers become visible.** `isoRectPath` must consume them, and wall edges must
   stop before blocked chamfer tiles or a wall clips across a walkable gap.
9. **Doors become visible.** Drawn seams will read as doors and invite the
   expectation they can be walked through. Sealed state needs a distinct seam style
   in the same pass or the affordance gets worse, not better.
10. **No pixel-diff safety net.** No screenshot test exists in this plugin; every
    presentation regression is review-only. This is what raises the value of the
    pure-function projection tests.

## 11. Verification

From `apps/desktop`:

    ../../node_modules/.bin/vitest --configLoader runner run src/plugins/spqr
    ../../node_modules/.bin/eslint <changed files>
    NODE_OPTIONS=--max-old-space-size=4096 npm run typecheck
    NODE_OPTIONS=--max-old-space-size=4096 npm run build

All existing SPQR game tests must still pass — the model is untouched, so any
model-test failure means the change leaked out of the presentation layer. A
typecheck and build do not prove visible Electron behaviour; say so unless a live
render was inspected.
