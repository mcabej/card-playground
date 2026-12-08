// A colour per role, so a team's make-up reads at a glance.
const ROLE_COLORS: Record<string, string> = {
  knight: '#5f7f9e',
  paladin: '#c39a32',
  mage: '#7d55b8',
  sniper: '#3d8a56',
  cleric: '#3f9ea8',
  rogue: '#5b5368',
  berserker: '#b2463b',
}

export function roleColor(role: string): string {
  const known = ROLE_COLORS[role.trim().toLowerCase()]
  if (known) return known
  // Unknown roles still get a stable colour of their own.
  let hash = 0
  for (const char of role) hash = (hash * 31 + char.charCodeAt(0)) | 0
  return `hsl(${Math.abs(hash) % 360} 40% 45%)`
}
