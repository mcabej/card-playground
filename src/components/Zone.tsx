import { useDraggable, useDroppable } from '@dnd-kit/core'
import type { ReactNode } from 'react'
import {
  boardFull,
  canMoveCard,
  canUseZone,
  cardInSlot,
  isRowZone,
  isSecretFrom,
  zoneOwner,
  type GameState,
  type ZoneId,
} from '../../shared/game.ts'
import { slotDropId } from '../game/dropIds.ts'
import { useSeat } from '../game/seatContext.ts'
import { markersText } from '../markers.ts'
import { CharacterCard, type CardSize } from './CharacterCard.tsx'

interface ZoneProps {
  id: ZoneId
  state: GameState
  label: string
  size: CardSize
  empty: string
  onSelect: (cardId: string) => void
  /** Right-click shortcut for cards in this zone. */
  onQuickAction?: (cardId: string) => void
  /** Small tip under the label, shown only on devices with a mouse. */
  mouseHint?: string
  /** Shown at the right end of the label. */
  note?: ReactNode
  className?: string
}

/** A loose area of the table (team, pool, defeated) that cards can be dropped into. */
export function Zone({ id, state, label, size, empty, onSelect, onQuickAction, mouseHint, note, className = '' }: ZoneProps) {
  const seat = useSeat()
  // A zone secret from this player is only drawn when practice shows hidden cards: look, don't pick up.
  const readOnly = isSecretFrom(state, id, seat)
  // Dropping in still follows the room: a card may go into a secret zone, e.g. back into a deck or the other team.
  const { setNodeRef, isOver } = useDroppable({ id, disabled: !canUseZone(state, id, seat) })
  const cards = state.zones[id]
  return (
    <section ref={setNodeRef} className={`zone zone-${size}${isOver ? ' is-over' : ''} ${className}`}>
      <ZoneLabel label={label} count={note ? 0 : cards.length} hint={cards.length > 0 ? mouseHint : undefined} note={note} />
      <div className="zone-cards">
        {cards.map((cardId) => (
          <DraggableCard
            key={cardId}
            cardId={cardId}
            state={state}
            size={size}
            readOnly={readOnly}
            onSelect={onSelect}
            onQuickAction={onQuickAction}
          />
        ))}
        {cards.length === 0 && <span className="zone-empty">{empty}</span>}
      </div>
    </section>
  )
}

interface RowProps {
  id: ZoneId
  state: GameState
  label: string
  /** Shown at the right end of the label, e.g. how many characters this player has on the board. */
  note?: ReactNode
  /** Zone of the card being dragged right now, if any. */
  dragFrom: ZoneId | null
  onSelect: (cardId: string) => void
  className?: string
}

/** A Vanguard or Rearguard row: a fixed number of slots that cards lock into. */
export function Row({ id, state, label, note, dragFrom, onSelect, className = '' }: RowProps) {
  const slots = Array.from({ length: state.slotsPerRow }, (_, slot) => slot)
  return (
    <section className={`zone zone-md zone-row ${className}`}>
      {/* No count badge: the slots already show how full the row is. */}
      <ZoneLabel label={label} count={0} note={note} />
      <div className="slots">
        {slots.map((slot) => (
          <Slot key={slot} zone={id} slot={slot} state={state} dragFrom={dragFrom} onSelect={onSelect} />
        ))}
      </div>
    </section>
  )
}

interface SlotProps {
  zone: ZoneId
  slot: number
  state: GameState
  dragFrom: ZoneId | null
  onSelect: (cardId: string) => void
}

function Slot({ zone, slot, state, dragFrom, onSelect }: SlotProps) {
  const seat = useSeat()
  const cardId = cardInSlot(state, zone, slot)
  // Only slots you may use take drops, and a taken slot only accepts a card from another slot (they swap places).
  const fromRow = dragFrom !== null && isRowZone(dragFrom)
  // A character arriving in an empty slot, from off the board or from the other side's rows, needs room
  // under that side's limit. A swap never changes how many each side has.
  const arriving = !fromRow || zoneOwner(dragFrom) !== zoneOwner(zone)
  const room = !arriving || !boardFull(state, zoneOwner(zone)!)
  const accepts = canUseZone(state, zone, seat) && (cardId ? fromRow : room)
  const { setNodeRef, isOver } = useDroppable({ id: slotDropId(zone, slot), disabled: !accepts })
  return (
    <div ref={setNodeRef} className={`slot${isOver ? ' is-over' : ''}${cardId ? ' is-filled' : ''}`}>
      {cardId ? (
        <DraggableCard cardId={cardId} state={state} size="md" onSelect={onSelect} />
      ) : (
        <span className="slot-number">{slot + 1}</span>
      )}
    </div>
  )
}

interface ZoneLabelProps {
  label: string
  count: number
  hint?: string
  note?: ReactNode
}

function ZoneLabel({ label, count, hint, note }: ZoneLabelProps) {
  return (
    <h3 className="zone-label">
      {label}
      {count > 0 && <span className="zone-count">{count}</span>}
      {hint && <span className="mouse-hint">{hint}</span>}
      {note && <span className="zone-note">{note}</span>}
    </h3>
  )
}

interface DraggableCardProps {
  cardId: string
  state: GameState
  size: CardSize
  /** In a zone shown only by Show hidden cards: never picked up, whatever the rules allow. */
  readOnly?: boolean
  onSelect: (cardId: string) => void
  onQuickAction?: (cardId: string) => void
}

function DraggableCard({ cardId, state, size, readOnly = false, onSelect, onQuickAction }: DraggableCardProps) {
  const seat = useSeat()
  // The other player's cards can be looked at (tap) but not picked up.
  const locked = readOnly || !canMoveCard(state, cardId, seat)
  const { setNodeRef, listeners, attributes, isDragging } = useDraggable({ id: cardId, disabled: locked })
  const card = state.cards[cardId]
  const def = state.defs[card.defId]
  return (
    <button
      ref={setNodeRef}
      type="button"
      className={`card-slot${isDragging ? ' is-dragging' : ''}${locked ? ' is-locked' : ''}`}
      onClick={() => onSelect(cardId)}
      onContextMenu={(event) => {
        // The browser's own menu is no use on a game card.
        event.preventDefault()
        if (!locked) onQuickAction?.(cardId)
      }}
      aria-label={[`${def.name}, ${def.role}, ${card.hp} HP, ${card.energy} energy`, markersText(state.markerTypes, card)].filter(Boolean).join(', ')}
      {...attributes}
      {...listeners}
      // Locked cards can't be dragged but can still be tapped to read, so they are not "disabled".
      aria-disabled={false}
    >
      <CharacterCard def={def} card={card} size={size} markerTypes={state.markerTypes} />
    </button>
  )
}
