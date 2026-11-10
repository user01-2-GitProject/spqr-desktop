/**
 * Typed definitions for the Forum's placed fixtures.
 *
 * The Forum is watched rather than played, so a fixture that means nothing is a
 * defect here, not neutral decoration. Every definition therefore carries an
 * `activityRole`: the thing an agent is really doing when it stands here.
 *
 * Geometry mirrors the authored level (`design/forum-level-v2.json`) and the art
 * contract (`design/ISOMETRIC-SPEC.md`). Sprite files are named, never imported,
 * so a drawing can land one file at a time without touching this module and
 * without breaking the build while it is missing.
 */

import { ISO_LAYER, type IsoLayer } from '../render/iso'

/** What an agent is doing when it occupies a fixture. */
export type ActivityRole =
  | 'deliberation'
  | 'assembly'
  | 'records'
  | 'dispatch'
  | 'idle'
  | 'signal'

export type ItemSprite = {
  /** File name inside `design/assets/forum-v2/props/`. Resolved at render time. */
  file: string
  width: number
  height: number
  /** Projected height of the footprint diamond alone, without vertical rise. */
  groundHeight: number
  /** Painted height above the ground diamond. */
  risePx: number
  /**
   * Horizontal pixel of the footprint's southern lattice corner.
   *
   * This is `12 * footprintWidth`, which equals the canvas centre only for a
   * square footprint. An 8x2 table's southern corner sits 36px right of
   * centre, so treating every anchor as bottom-centre would mis-place every
   * table sprite.
   */
  anchorX: number
  /** Bottom row of the canvas: padding is added above, never below. */
  anchorY: number
}

export type ItemDefinition = {
  /** Matches `StationProp.type` in the authored level. */
  type: string
  name: string
  latin: string
  width: number
  height: number
  layer: IsoLayer
  blocksMovement: boolean
  activityRole: ActivityRole
  /** Why the art looks the way it does. These are requirements, not flavour. */
  historicalNote: string
  sprite: ItemSprite
}

function sprite(type: string, width: number, height: number, risePx: number): ItemSprite {
  const canvasWidth = (width + height) * 12
  const groundHeight = (width + height) * 6
  const canvasHeight = groundHeight + risePx

  return {
    file: `${type}-${canvasWidth}x${canvasHeight}-v1.png`,
    width: canvasWidth,
    height: canvasHeight,
    groundHeight,
    risePx,
    anchorX: width * 12,
    anchorY: canvasHeight - 1
  }
}

export const FORUM_ITEMS: Record<string, ItemDefinition> = {
  'statue-plinth': {
    type: 'statue-plinth',
    name: 'Statue plinth',
    latin: 'basis statuae',
    width: 3,
    height: 3,
    layer: ISO_LAYER.prop,
    blocksMovement: true,
    activityRole: 'signal',
    historicalNote:
      'Three-stage stone plinth carrying a Roman civic or imperial statue. Sculpture should not default to bare white marble: restrained evidence-based colour and bronze detail is the accurate reading.',
    sprite: sprite('statue-plinth', 3, 3, 72)
  },
  'council-table': {
    type: 'council-table',
    name: 'Council table',
    latin: 'mensa consilii',
    width: 8,
    height: 2,
    layer: ISO_LAYER.prop,
    blocksMovement: true,
    activityRole: 'deliberation',
    historicalNote:
      'Long timber council table with wax tablets, scrolls and ink equipment, seating implied inside the blocked footprint.',
    sprite: sprite('council-table', 8, 2, 30)
  },
  'assembly-table': {
    type: 'assembly-table',
    name: 'Assembly table',
    latin: 'mensa conventus',
    width: 8,
    height: 2,
    layer: ISO_LAYER.prop,
    blocksMovement: true,
    activityRole: 'assembly',
    historicalNote:
      'A formal administrative and hearing table, distinct from the Curia table. The basilica is not a dining hall.',
    sprite: sprite('assembly-table', 8, 2, 30)
  },
  'scroll-shelves': {
    type: 'scroll-shelves',
    name: 'Scroll shelves',
    latin: 'armaria',
    width: 6,
    height: 2,
    layer: ISO_LAYER.prop,
    blocksMovement: true,
    activityRole: 'records',
    historicalNote:
      'Wooden armaria or pigeonhole storage holding rolled documents, labelled bundles and document chests. Not modern bookcases of codices.',
    sprite: sprite('scroll-shelves', 6, 2, 60)
  },
  'command-table': {
    type: 'command-table',
    name: 'Command table',
    latin: 'mensa praetoria',
    width: 8,
    height: 2,
    layer: ISO_LAYER.prop,
    blocksMovement: true,
    activityRole: 'dispatch',
    historicalNote:
      'Administrative command surface with wax tablets, route markers, seals and document rolls. A large paper map would be anachronistic.',
    sprite: sprite('command-table', 8, 2, 30)
  },
  fountain: {
    type: 'fountain',
    name: 'Fountain',
    latin: 'salientes',
    width: 2,
    height: 2,
    layer: ISO_LAYER.prop,
    blocksMovement: true,
    activityRole: 'idle',
    historicalNote:
      'A low masonry basin with a modest jet or mask outlet. Not a tiered Renaissance fountain.',
    sprite: sprite('fountain', 2, 2, 18)
  }
}

export function forumItemTypes(): string[] {
  return Object.keys(FORUM_ITEMS)
}

export function itemFor(type: string): ItemDefinition | null {
  return FORUM_ITEMS[type] ?? null
}

export function itemsForRole(role: ActivityRole): ItemDefinition[] {
  return Object.values(FORUM_ITEMS).filter(item => item.activityRole === role)
}
