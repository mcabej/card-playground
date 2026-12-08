import { useDraggable, useDroppable } from '@dnd-kit/core'
import { useState, type ReactNode } from 'react'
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

/** A board row (named by the layout): a fixed number of slots that cards lock into. */
export function Row({ id, state, label, note, dragFrom, onSelect, className = '' }: RowProps) {
  const slots = Array.from({ length: state.slotsPerRow }, (_, slot) => slot)
  return (
    // The title keeps the whole name in reach where a tight board cuts the label short.
    <section className={`zone zone-md zone-row ${className}`} title={label}>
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
  // A face-down card has no face to draw or move: only its back.
  if (card.hidden || !def) return <CardBack />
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

/** The back of a card, for a card this player may not see. */
export function CardBack() {
  return <div className="card card-sm card-back" aria-hidden />
}

interface PileProps {
  id: ZoneId
  state: GameState
  label: string
  /** Secret from the other player (a secret pile): marked so its owner knows what the other player sees. */
  secret: boolean
  onSelect: (cardId: string) => void
  className?: string
}

/**
 * An extra pile, kept small: a stack showing the top card and a count, which a tap opens to show
 * every card. Cards are dropped on the stack, and dragged out (or tapped to read) once it is open.
 * A pile secret from this player shows only the back and the count, as the room sends nothing more.
 */
export function Pile({ id, state, label, secret, onSelect, className = '' }: PileProps) {
  const seat = useSeat()
  const [open, setOpen] = useState(false)
  const { setNodeRef, isOver } = useDroppable({ id, disabled: !canUseZone(state, id, seat) })
  const cards = state.zones[id]
  // Practice can show a secret pile's faces, but they stay look-only, as in any secret zone.
  const readOnly = isSecretFrom(state, id, seat)
  const faceDown = cards.some((cardId) => state.cards[cardId].hidden)
  const canOpen = !faceDown && cards.length > 0
  const isOpen = open && canOpen
  const top = cards.at(-1)
  const count = cards.length === 1 ? '1 card' : `${cards.length} cards`
  const toggle = () => setOpen(!isOpen)
  return (
    <section
      ref={setNodeRef}
      className={`zone pile${isOpen ? ' is-open' : ''}${isOver ? ' is-over' : ''} ${className}`}
      aria-label={`${label}: ${count}${faceDown ? ', face down to you' : ''}`}
    >
      <button type="button" className="pile-head" disabled={!canOpen} aria-expanded={canOpen ? isOpen : undefined} onClick={toggle}>
        <span className="pile-name" title={label}>
          {label}
        </span>
        {secret && <span className="pile-secret">{readOnly || faceDown ? 'Face down' : 'Secret'}</span>}
        <span className="zone-count">{cards.length}</span>
      </button>
      {isOpen ? (
        <div className="pile-cards">
          {cards.map((cardId) => (
            <DraggableCard key={cardId} cardId={cardId} state={state} size="sm" readOnly={readOnly} onSelect={onSelect} />
          ))}
        </div>
      ) : (
        <button
          type="button"
          className={`pile-stack${cards.length > 1 ? ' is-stacked' : ''}`}
          disabled={!canOpen}
          aria-label={canOpen ? `Open ${label}` : undefined}
          onClick={toggle}
        >
          {top === undefined ? (
            <span className="pile-empty">Empty</span>
          ) : state.cards[top].hidden ? (
            <CardBack />
          ) : (
            <CharacterCard def={state.defs[state.cards[top].defId]} card={state.cards[top]} size="sm" markerTypes={state.markerTypes} />
          )}
        </button>
      )}
    </section>
  )
}
