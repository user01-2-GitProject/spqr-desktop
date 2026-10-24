# SPQR game art and level direction

This is the first level foundation for the game surface. It keeps the StarNet-style separation between a logical tile map and the renderer, while replacing its station fiction and art with SPQR's Roman civic world. Home displays an interactive, geometry-first Forum navigation slice. The concept image remains an art-direction reference; its detailed art is deferred until the level and runtime contracts are established. The station adapter and walk-path projection are in `game/model/`.

## Art target

![Forum level concept](assets/forum-concept-v1.png)

`assets/forum-concept-v1.png` is an original mood and composition concept, not a production tilesheet. It establishes the Forum as a civic command complex: pale travertine and marble, oxblood standards, bronze fittings, olive planting, warm torchlight, and cool readable shadows. Keep the camera top-down and the forms legible at small scale. The existing Colosseum image can inform atmosphere, but this art direction should not reproduce its photographic look.

The production art should be built from repeatable 12-pixel logical tiles. Separate floor, wall, doorway, trim, lighting, and prop layers so material variants do not change pathing. Use small hue-shifted palettes per zone, with shared stone ramps to make the whole complex feel like one place. Avoid text baked into tiles; room names and UI belong to the app layer.

## Playable level: The Forum palace court

See the [current level map](forum-map-v2.svg) and [`forum-level-v2.json`](forum-level-v2.json) for the layout. It follows the supplied palace composition: a broad emperor's court, mirrored gardens, four palace wings, a north processional entry, and a south gallery. The marked north, west, and east approaches converge on the central court. All regions are walkable in the logical map; statues, emperors, columns, furniture, hedges, and fountains will be renderer props or character sprites, not baked into navigation geometry.

The earlier compact hub is retained as [`forum-level-v1.json`](forum-level-v1.json) and [its map](forum-map-v1.svg) as the first geometry prototype.

The rectangle coordinates are signed logical tile coordinates. Rooms and corridors are separate geometry records; the renderer adds the hull margin and projects them into its non-negative bake frame. Every room exceeds StarNet's 3-tile minimum, each connector exceeds its 2-tile minimum, and the complete plan is far inside the 240-tile per-axis span. The corridors touch adjoining room edges, keeping every palace wing and approach connected.

The JSON is SPQR's design format, not a StarNet save document or `StationBake` input. The adapter translates `[x, y, width, height]` into the model's inclusive rectangle endpoints (`x1=x`, `y1=y`, `x2=x+width-1`, `y2=y+height-1`), adds stable room IDs/order, then projects signed coordinates into a margin-padded local grid. The `connections` list documents intended routes; the world model derives doors from adjacent room/corridor boundaries. The adapter checks that declared connections touch and each room is path-reachable. Do not pass the design file straight to the bake or shift its signed coordinates a second time.

This is a small SPQR-owned geometry slice that follows the relevant rules in StarNet's [world model](https://github.com/androoAGI/starnet/blob/feat/harness-backend/frontend/app/worldmodel.js) and [station bake](https://github.com/androoAGI/starnet/blob/feat/harness-backend/frontend/app/stationbake.js); it is not a port of the complete editor or renderer. The upstream model uses a 12px tile, inclusive rectangles, a 3-tile projection margin, automatic open seams between adjacent zones, and cardinal path search. This first implementation covers those level-geometry needs only.

### Translation notes

- Keep geometry projection deterministic and independent of canvas or art assets; inject `createdAt` when creating the station document.
- Treat zone palettes and decorative props as presentation metadata; they must not affect reachability.
- The palace map plans 4-tile minimum approach corridors and 4-tile entrance landings; preserve that clearance when props are added.
- Add doors, columns, furniture, and garden fixtures as a later art/prop pass after the room geometry is running.
- Treat this as a first authored layout. Home can route a placeholder marker across the projected room geometry with pointer or keyboard input; this is a navigation slice, not a game agent or art-complete level.
- The current projection handles room/corridor geometry and cardinal pathfinding. Props, belts, sealing, chamfer blocking, the production rendering bake, persistence, and Hermes/game-agent wiring remain later work.
