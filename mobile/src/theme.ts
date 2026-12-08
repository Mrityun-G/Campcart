/**
 * CampCart mobile design tokens — the "Maya Ross" palette chosen for the brand:
 * cream paper, cobalt accent, ink. Same values as the admin portal so both read as one system.
 * Text/background pairs were contrast-checked (all ≥ 4.5:1 for body text).
 */
export const colors = {
  paper: '#F2F0EB',
  surface: '#FBFAF7',
  sunken: '#E9E6DE',
  ink: '#0E0F12',
  ink2: '#4F525B',
  ink3: '#62656E',
  line: '#DCD8CE',
  cobalt: '#1D3FD8',
  cobaltSoft: '#E2E7FB',
  onInk: '#F2F0EB',
  white: '#FFFFFF',
  success: '#1B6E45',
  successSoft: '#DCEFE4',
  warning: '#8A5A12',
  warningSoft: '#F6E9CF',
  danger: '#B3302A',
  dangerSoft: '#F7DFDC',
  overlay: 'rgba(14,15,18,0.55)',
} as const

export const fonts = {
  display: 'Anton_400Regular',
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
} as const

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const
export const radius = { sm: 10, md: 16, lg: 24, pill: 999 } as const
