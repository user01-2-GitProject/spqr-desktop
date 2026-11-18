/**
 * Typed definitions for the Forum's placed fixtures.
 *
 * The Forum is watched rather than played, so a fixture that means nothing is a
 * defect here, not neutral decoration. Every definition therefore carries an
 * `activityRole`: the thing an agent is really doing when it stands here.
 *
 * Geometry mirrors the authored level (`design/colosseum-level-v3.json`) and the art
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
  /** File name inside the Colosseum prop art folders. Resolved at render time. */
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
  stateSprites?: Record<string, string>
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
    name: 'Honorary statue base',
    latin: 'basis statuae',
    width: 3,
    height: 3,
    layer: ISO_LAYER.prop,
    blocksMovement: true,
    activityRole: 'signal',
    historicalNote:
      'A stone base for an honorary or imperial statue in the amphitheatre arcade. Sculpture should use restrained evidence-based colour and bronze detail rather than bare white marble.',
    sprite: sprite('statue-plinth', 3, 3, 72)
  },
  'council-table': {
    type: 'council-table',
    name: 'Senatorial benches',
    latin: 'subsellia senatorum',
    width: 8,
    height: 2,
    layer: ISO_LAYER.prop,
    blocksMovement: true,
    activityRole: 'deliberation',
    historicalNote:
      'Reserved marble and timber seating on the podium for senatorial deliberation; wax tablets and scrolls record the council work.',
    sprite: sprite('council-table', 8, 2, 30)
  },
  'assembly-table': {
    type: 'assembly-table',
    name: 'Imperial tribunal',
    latin: 'tribunal imperiale',
    width: 8,
    height: 2,
    layer: ISO_LAYER.prop,
    blocksMovement: true,
    activityRole: 'assembly',
    historicalNote:
      'The Pulvinar tribunal gives the emperor a formal place to hear and judge finished work without importing a Forum rostra.',
    sprite: sprite('assembly-table', 8, 2, 30)
  },
  'scroll-shelves': {
    type: 'scroll-shelves',
    name: 'Equipment racks',
    latin: 'armamentaria',
    width: 6,
    height: 2,
    layer: ISO_LAYER.prop,
    blocksMovement: true,
    activityRole: 'records',
    historicalNote:
      'Timber racks and labelled chests inventory amphitheatre equipment and its records; they are not modern bookcases.',
    sprite: sprite('scroll-shelves', 6, 2, 60)
  },
  'command-table': {
    type: 'command-table',
    name: 'Lift control bench',
    latin: 'mensa machinarum',
    width: 8,
    height: 2,
    layer: ISO_LAYER.prop,
    blocksMovement: true,
    activityRole: 'dispatch',
    historicalNote:
      'A Hypogeum staging bench with wax tablets, lift markers, seals and document rolls used to coordinate dispatch through the arena machinery.',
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
  },
  'vesta-hearth': {
    type: 'vesta-hearth', name: 'Arena brazier', latin: 'foculus', width: 3, height: 3,
    layer: ISO_LAYER.prop, blocksMovement: true, activityRole: 'signal',
    historicalNote: 'A portable bronze brazier reports whether the Bridge is available. It is not presented as Vesta’s sacred civic flame, which belonged in her Forum temple.',
    sprite: sprite('vesta-hearth', 3, 3, 36),
    stateSprites: Object.fromEntries(['lit', 'cold', 'unknown'].map(state => [state, `vesta-hearth-${state}-72x72-v1.png`]))
  },
  album: {
    type: 'album', name: 'Dispatch board', latin: 'album munerum', width: 2, height: 2,
    layer: ISO_LAYER.prop, blocksMovement: true, activityRole: 'signal',
    historicalNote: 'A whitewashed service board in the Hypogeum holds brief task tablets; its visible tablets count queued and running Bridge jobs.',
    sprite: sprite('album', 2, 2, 36),
    stateSprites: Object.fromEntries(['zero', 'one', 'two', 'many', 'unknown'].map(state => [state, `album-${state}-48x60-v1.png`]))
  },
  clepsydra: {
    type: 'clepsydra', name: 'Water clock', latin: 'clepsydra', width: 1, height: 1,
    layer: ISO_LAYER.prop, blocksMovement: true, activityRole: 'signal',
    historicalNote: 'A marked bronze outflow vessel measures elapsed time by water level; it is a vessel clock, not a sandglass.',
    sprite: sprite('clepsydra', 1, 1, 48),
    stateSprites: Object.fromEntries(['full', 'draining-3', 'draining-2', 'draining-1', 'empty', 'dry', 'unknown'].map(state => [state, `clepsydra-${state}-24x60-v1.png`]))
  },
  rostra: {
    type: 'rostra', name: 'Emperor’s seat', latin: 'suggestus imperatoris', width: 3, height: 2,
    layer: ISO_LAYER.prop, blocksMovement: true, activityRole: 'signal',
    historicalNote: 'The central seat of the Pulvinar represents the selected emperor; an imperial bust appears only when the emperor and Bridge Brain slot are known.',
    sprite: sprite('rostra', 3, 2, 60),
    stateSprites: Object.fromEntries(['occupied', 'empty', 'unknown'].map(state => [state, `rostra-${state}-60x90-v1.png`]))
  },
  signa: {
    type: 'signa', name: 'Standards', latin: 'signa militaria', width: 3, height: 3,
    layer: ISO_LAYER.prop, blocksMovement: true, activityRole: 'signal',
    historicalNote: 'A rack of legionary poles, aquilae and vexilla; each standard corresponds to an enabled Bridge agent.',
    sprite: sprite('signa', 3, 3, 48),
    stateSprites: Object.fromEntries(['zero', 'one', 'two', 'three', 'four', 'five', 'many', 'unknown'].map(state => [state, `signa-${state}-72x84-v1.png`]))
  },
  'miliarium-aureum': {
    type: 'miliarium-aureum', name: 'Arena tally', latin: 'tabula numeraria', width: 2, height: 2,
    layer: ISO_LAYER.prop, blocksMovement: true, activityRole: 'signal',
    historicalNote: 'A service tally records today’s dispatch count in Roman numerals. The numeral is an interface overlay rather than a modern painted sign.',
    sprite: sprite('miliarium-aureum', 2, 2, 42),
    stateSprites: { stone: 'miliarium-aureum-stone-48x66-v1.png', unknown: 'miliarium-aureum-unknown-48x66-v1.png' }
  },
  signaculum: {
    type: 'signaculum', name: 'Wax seal', latin: 'signaculum', width: 2, height: 1,
    layer: ISO_LAYER.prop, blocksMovement: true, activityRole: 'signal',
    historicalNote: 'A bronze signet seal and wax tablet sit beside the command surface; its seal is shown only while a write-authorized task is running.',
    sprite: sprite('signaculum', 2, 1, 30),
    stateSprites: Object.fromEntries(['sealed', 'bare', 'unknown'].map(state => [state, `signaculum-${state}-36x48-v1.png`]))
  },
  capsae: {
    type: 'capsae', name: 'Inventory chests', latin: 'arcae armamentariae', width: 2, height: 2,
    layer: ISO_LAYER.prop, blocksMovement: true, activityRole: 'signal',
    historicalNote: 'Labelled Armamentarium chests hold inventory rolls and reflect the shared Library of Alexandria note count.',
    sprite: sprite('capsae', 2, 2, 42),
    stateSprites: Object.fromEntries(['empty', 'some', 'full', 'unknown'].map(state => [state, `capsae-${state}-48x66-v1.png`]))
  },
  urna: {
    type: 'urna', name: 'Sortition urn', latin: 'urna sortis', width: 2, height: 2,
    layer: ISO_LAYER.prop, blocksMovement: true, activityRole: 'signal',
    historicalNote: 'A handled terracotta urn holds marked lots for civic selection; fill indicates members assigned to the Curia team.',
    sprite: sprite('urna', 2, 2, 36),
    stateSprites: Object.fromEntries(['empty', 'filled', 'unknown'].map(state => [state, `urna-${state}-48x60-v1.png`]))
  },
  'acta-diurna': {
    type: 'acta-diurna', name: 'Daily gazette', latin: 'acta diurna', width: 2, height: 2,
    layer: ISO_LAYER.prop, blocksMovement: true, activityRole: 'signal',
    historicalNote: 'A public notice board carries the day’s posted reports, echoing the Roman acta diurna without modern printing or typography.',
    sprite: sprite('acta-diurna', 2, 2, 48),
    stateSprites: Object.fromEntries(['blank', 'posted', 'unknown'].map(state => [state, `acta-diurna-${state}-48x72-v1.png`]))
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
