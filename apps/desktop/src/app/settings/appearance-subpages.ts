import { isSpqrDesktop } from '@/lib/spqr-desktop'

const SUBPAGES = [
  { id: 'general', labelKey: 'appearanceGeneral' },
  { id: 'theme', labelKey: 'appearanceTheme' },
  { id: 'typography', labelKey: 'appearanceTypography' },
  { id: 'window-layout', labelKey: 'appearanceWindowLayout' },
  { id: 'chat-display', labelKey: 'appearanceChatDisplay' },
  { id: 'pet', labelKey: 'appearancePet' }
] as const

export type AppearanceSubpageId = (typeof SUBPAGES)[number]['id']

export const APPEARANCE_SUBPAGES = SUBPAGES.filter(page => page.id !== 'pet' || !isSpqrDesktop())
