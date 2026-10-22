/**
 * SPQR skin — oxblood main, imperial red accents, gold leaf and ivory/white
 * for the rest. Laurel green is reserved for "stand out" states and is not a
 * skin token; it lives in SPQR_PALETTE for SPQR components that need it.
 *
 * Kept in its own file so upstream Hermes merges only touch the
 * two registration lines in themes/presets.ts.
 */

import type { DesktopTheme } from './types'

export const SPQR_PALETTE = {
  oxblood: '#5A1218',
  oxbloodDeep: '#2A0A0D',
  red: '#D4202F',
  gold: '#C9A23A',
  goldHighlight: '#E7CB72',
  ivory: '#F7F2E7',
  white: '#FFFFFF',
  laurel: '#3E8E5E'
} as const

const P = SPQR_PALETTE

export const spqrTheme: DesktopTheme = {
  name: 'spqr',
  label: 'SPQR',
  description: 'Oxblood, imperial red and gold leaf',
  // Cinzel is the display/header face (wordmark, headings, numerals); EB Garamond is the body.
  typography: {
    fontSans:
      '"EB Garamond", Garamond, "Times New Roman", Times, serif, "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", emoji',
    fontUrl:
      'https://fonts.googleapis.com/css2?family=Cinzel:wght@400;600;700;900&family=EB+Garamond:ital,wght@0,400;0,500;0,600;0,700;1,400&display=swap'
  },
  colors: {
    background: '#FBF8F1',
    foreground: P.oxbloodDeep,
    card: P.white,
    cardForeground: P.oxbloodDeep,
    muted: '#F3EBDD',
    mutedForeground: '#7A6355',
    popover: P.white,
    popoverForeground: P.oxbloodDeep,
    primary: P.red,
    primaryForeground: P.white,
    secondary: P.oxblood,
    secondaryForeground: P.ivory,
    accent: '#F3E6D8',
    accentForeground: P.oxblood,
    border: '#E6D9C6',
    input: '#E6D9C6',
    ring: '#A8842A',
    midground: '#A8842A',
    midgroundForeground: P.white,
    destructive: '#B3192A',
    destructiveForeground: P.white,
    sidebarBackground: '#F4ECDD',
    sidebarBorder: '#E2D3BC',
    userBubble: '#F3E6D8',
    userBubbleBorder: '#E2CDB6'
  },
  darkColors: {
    background: '#1A0709',
    foreground: '#F4EEE4',
    card: '#220A0D',
    cardForeground: '#F4EEE4',
    muted: '#2E1013',
    mutedForeground: '#B5A08E',
    popover: '#260C0F',
    popoverForeground: '#F4EEE4',
    primary: P.red,
    primaryForeground: P.white,
    secondary: P.oxblood,
    secondaryForeground: P.goldHighlight,
    accent: '#3A0F14',
    accentForeground: P.goldHighlight,
    border: '#3D1A1D',
    input: '#3D1A1D',
    ring: P.gold,
    midground: P.gold,
    midgroundForeground: P.oxbloodDeep,
    destructive: '#E0303F',
    destructiveForeground: P.white,
    sidebarBackground: '#24090C',
    sidebarBorder: '#3D1A1D',
    userBubble: '#3A0F14',
    userBubbleBorder: '#5A1E24'
  }
}
