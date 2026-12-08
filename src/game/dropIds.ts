import type { ZoneId } from '../../shared/game.ts'

/** Drop target ids: a zone (`p1.team`) or one slot of a row (`p1.vanguard#2`). */
export function slotDropId(zone: ZoneId, slot: number): string {
  return `${zone}#${slot}`
}

export function parseDropId(id: string): { zone: ZoneId; slot?: number } {
  const [zone, slot] = id.split('#')
  return slot === undefined ? { zone: zone as ZoneId } : { zone: zone as ZoneId, slot: Number(slot) }
}
