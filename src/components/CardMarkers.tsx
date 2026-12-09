import type { CSSProperties } from 'react'
import type { CardInstance, MarkerType } from '../../shared/game.ts'
import { cardMarkers, markerColor } from '../markers.ts'
import type { CardSize } from './CharacterCard.tsx'

// Most chips across the art of each size of card, when there is room. A card can be much narrower
// (the AI panel shrinks the table), so the chips come in sets of three, two and one, and the styles
// show the biggest set that fits the card as it is drawn.
const MAX_CHIPS: Record<CardSize, number> = { sm: 2, md: 3 }
const TIERS = [3, 2, 1]

/**
 * A card's markers as small chips over its art: a counter shows its number, a tag the first letter of
 * its name, each in the marker's colour. The card sheet lists them in full.
 */
export function CardMarkers({ markerTypes, card, size }: { markerTypes: MarkerType[]; card: CardInstance; size: CardSize }) {
  const markers = cardMarkers(markerTypes, card)
  if (markers.length === 0) return null
  const tiers = TIERS.filter((tier) => tier <= MAX_CHIPS[size])
  return (
    <div className="card-markers" aria-hidden>
      {tiers.map((max, index) => {
        const shown = markers.length > max ? markers.slice(0, max - 1) : markers
        const more = markers.length - shown.length
        // Below the biggest set, a counter of two digits shows as "9+", so a chip stays one width.
        const short = index > 0
        return (
          <div key={max} className={`card-markers-set is-${max}`}>
            {shown.map(({ type, value }) => (
              <span
                key={type.id}
                className={`marker-chip is-${type.kind}`}
                style={{ '--marker': markerColor(type.color) } as CSSProperties}
                title={type.kind === 'counter' ? `${type.name} ${value}` : type.name}
              >
                {type.kind === 'tag' ? type.name.charAt(0).toUpperCase() : short && value > 9 ? '9+' : value}
              </span>
            ))}
            {more > 0 && (
              <span className="marker-chip is-more" title={markers.slice(shown.length).map(({ type }) => type.name).join(', ')}>
                +{more}
              </span>
            )}
          </div>
        )
      })}
    </div>
  )
}
