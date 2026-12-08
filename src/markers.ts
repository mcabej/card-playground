import type { CardInstance, MarkerKind, MarkerType } from '../shared/game.ts'

export const MARKER_KIND_NAMES: Record<MarkerKind, string> = { counter: 'Counter', tag: 'On / off' }

// The marker palette: one colour for each of the model's MARKER_COLORS indexes. Dark enough for white
// text on top, and far enough apart to tell markers apart on a small card.
const PALETTE = ['#c0532f', '#2f7fbf', '#2e8b57', '#a87a0a', '#8a4fbf', '#14918a', '#c2447a', '#5f6b7a']

export function markerColor(index: number): string {
  return PALETTE[Math.abs(index) % PALETTE.length]
}

/** The marker types this card carries, in the order they were made, with each one's value. */
export function cardMarkers(markerTypes: MarkerType[], card: CardInstance): { type: MarkerType; value: number }[] {
  if (card.hidden || !card.markers) return []
  return markerTypes.flatMap((type) => {
    const value = card.markers?.[type.id] ?? 0
    return value > 0 ? [{ type, value }] : []
  })
}

/** "Shield 2, Stunned", for a screen reader reading a card. */
export function markersText(markerTypes: MarkerType[], card: CardInstance): string {
  return cardMarkers(markerTypes, card)
    .map(({ type, value }) => (type.kind === 'counter' ? `${type.name} ${value}` : type.name))
    .join(', ')
}
