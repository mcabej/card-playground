import type { CSSProperties } from 'react'
import type { CardInstance, MarkerType } from '../../shared/game.ts'
import { cardMarkers, markerColor } from '../markers.ts'
import type { CardSize } from './CharacterCard.tsx'

// Chips that fit across the art of the smallest card of each size. Past that, the last one says how many more.
const MAX_CHIPS: Record<CardSize, number> = { sm: 2, md: 3 }

/**
 * A card's markers as small chips over its art: a counter shows its number, a tag the first letter of
 * its name, each in the marker's colour. The card sheet lists them in full.
 */
export function CardMarkers({ markerTypes, card, size }: { markerTypes: MarkerType[]; card: CardInstance; size: CardSize }) {
  const markers = cardMarkers(markerTypes, card)
  if (markers.length === 0) return null
  const max = MAX_CHIPS[size]
  const shown = markers.length > max ? markers.slice(0, max - 1) : markers
  const more = markers.length - shown.length
  return (
    <div className="card-markers" aria-hidden>
      {shown.map(({ type, value }) => (
        <span
          key={type.id}
          className={`marker-chip is-${type.kind}`}
          style={{ '--marker': markerColor(type.color) } as CSSProperties}
          title={type.kind === 'counter' ? `${type.name} ${value}` : type.name}
        >
          {type.kind === 'counter' ? value : type.name.charAt(0).toUpperCase()}
        </span>
      ))}
      {more > 0 && (
        <span className="marker-chip is-more" title={markers.slice(shown.length).map(({ type }) => type.name).join(', ')}>
          +{more}
        </span>
      )}
    </div>
  )
}
