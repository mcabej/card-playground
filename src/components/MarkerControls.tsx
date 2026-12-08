import { MARKER_LIMITS, type CardInstance, type MarkerType } from '../../shared/game.ts'
import type { PendingTaps } from '../game/usePendingTaps.ts'
import { MarkerSwatch } from './MarkersSheet.tsx'

interface Props {
  card: CardInstance
  markerTypes: MarkerType[]
  /** False when the game would refuse a change: the card is face down to this player. */
  canChange: boolean
  /** The board's quick changes: they batch the taps, and outlive this sheet. */
  taps: PendingTaps
  /** Opens the Markers sheet, to make the first marker type. */
  onManage: () => void
}

/** The card sheet's markers: − and + for each counter, a switch for each tag. */
export function MarkerControls({ card, markerTypes, canChange, taps, onManage }: Props) {
  const target = (type: MarkerType) => ({ kind: 'marker' as const, cardId: card.id, markerId: type.id })
  const valueOf = (type: MarkerType) => taps.valueOf(target(type))

  if (markerTypes.length === 0) {
    if (!canChange) return null
    return (
      <section className="sheet-section">
        <h3>Markers</h3>
        <button type="button" className="btn markers-manage" onClick={onManage}>
          Add a marker type…
        </button>
      </section>
    )
  }

  return (
    <section className="sheet-section">
      <h3>Markers</h3>
      <ul className="marker-controls">
        {markerTypes.map((type) => {
          const value = valueOf(type)
          return (
            <li key={type.id} className={`marker-control${value > 0 ? ' is-set' : ''}`}>
              <MarkerSwatch type={type} />
              <span className="marker-control-name">{type.name}</span>
              {type.kind === 'counter' ? (
                <span className="marker-control-counter">
                  {canChange && (
                    <button
                      type="button"
                      className="btn btn-round"
                      disabled={value === 0}
                      aria-label={`${type.name} minus 1`}
                      onClick={() => taps.tap(target(type), -1)}
                    >
                      −
                    </button>
                  )}
                  <span className="marker-control-value" aria-live="polite">
                    {value}
                  </span>
                  {canChange && (
                    <button
                      type="button"
                      className="btn btn-round"
                      disabled={value >= MARKER_LIMITS.max}
                      aria-label={`${type.name} plus 1`}
                      onClick={() => taps.tap(target(type), 1)}
                    >
                      +
                    </button>
                  )}
                </span>
              ) : (
                <button
                  type="button"
                  role="switch"
                  aria-checked={value > 0}
                  aria-label={type.name}
                  className={`btn marker-toggle${value > 0 ? ' is-on' : ''}`}
                  disabled={!canChange}
                  onClick={() => taps.toggle(target(type))}
                >
                  {value > 0 ? 'On' : 'Off'}
                </button>
              )}
            </li>
          )
        })}
      </ul>
      {canChange && (
        <button type="button" className="btn btn-ghost markers-manage" onClick={onManage}>
          Edit marker types…
        </button>
      )}
    </section>
  )
}
