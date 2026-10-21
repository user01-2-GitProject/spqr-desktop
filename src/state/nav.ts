import type { View } from './store'

/** Left-rail entries. Add a view here + a case in App.tsx. */
export const NAV: { view: View; label: string; key: string }[] = [
  { view: 'chat', label: 'Chat', key: '1' },
  { view: 'skills', label: 'Skills', key: '2' },
  { view: 'tools', label: 'Tools & MCP', key: '3' },
  { view: 'cron', label: 'Scheduled', key: '4' },
  { view: 'profiles', label: 'Profiles', key: '5' },
  { view: 'settings', label: 'Settings', key: '6' }
]
