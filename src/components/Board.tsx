import {
  DndContext,
  DragOverlay,
  MouseSensor,
  pointerWithin,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import { useCallback, useRef, useState, type ReactNode } from 'react'
import {
  BOARD_LIMIT_CHOICES,
  boardCount,
  DRAFT_MODE_INFO,
  DRAFT_MODES,
  findZone,
  otherSeat,
  SLOT_CHOICES,
  reserveName,
  reserveZone,
  zoneId,
  type DraftMode,
  type Seat,
} from '../../shared/game.ts'
import { parseDropId } from '../game/dropIds.ts'
import { navigate } from '../game/router.ts'
import { SeatContext } from '../game/seatContext.ts'
import type { GameApi } from '../game/useLocalGame.ts'
import { CardSheet } from './CardSheet.tsx'
import { CharacterCard } from './CharacterCard.tsx'
import { DraftPanel } from './DraftPanel.tsx'
import { Row, Zone } from './Zone.tsx'

interface Props {
  game: GameApi
  seat: Seat
  /** Extra controls for the top bar, e.g. the seat switcher. */
  toolbar?: ReactNode
}

export function Board({ game, seat, toolbar }: Props) {
  const { state, dispatch } = game
  const opponent = otherSeat(seat)
  const [selected, setSelected] = useState<string | null>(null)
  const [dragging, setDragging] = useState<string | null>(null)
  const [newGameOpen, setNewGameOpen] = useState(false)
  const lastDragEnd = useRef(0)

  // Mouse: drag after moving 6px. Touch: press and hold briefly, so a quick tap opens the card
  // and a swipe still scrolls a full row.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 120, tolerance: 8 } }),
  )

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setDragging(null)
    lastDragEnd.current = Date.now()
    if (!over) return
    const { zone, slot } = parseDropId(String(over.id))
    dispatch({ type: 'move', cardId: String(active.id), to: zone, slot })
  }

  const select = useCallback((cardId: string) => {
    // Ignore the click some browsers fire at the end of a drag.
    if (Date.now() - lastDragEnd.current > 250) setSelected(cardId)
  }, [])
  const closeSheet = useCallback(() => setSelected(null), [])

  const me = state.players[seat].name
  const them = state.players[opponent].name
  const draggedCard = dragging ? state.cards[dragging] : null
  const dragFrom = dragging ? findZone(state, dragging) : null

  // Right-click on a team card undoes the draft: back to the shared pool, or the owner's own pool or deck.
  const undraft = (cardId: string, owner: Seat) => dispatch({ type: 'move', cardId, to: reserveZone(state.mode, owner) })
  const undraftHint = `Right-click a card to put it back in the ${reserveName(state.mode)}`

  return (
    <SeatContext.Provider value={seat}>
      <DndContext
        sensors={sensors}
        // Drop onto whatever is under the finger, so a taken slot never redirects the card next door.
        collisionDetection={pointerWithin}
        onDragStart={({ active }) => setDragging(String(active.id))}
        onDragEnd={onDragEnd}
        onDragCancel={() => setDragging(null)}
      >
        <div className="board">
          <header className="topbar">
            <h1 className="title">
              <button type="button" className="title-button" onClick={() => navigate('/')}>
                Playground
              </button>
            </h1>
            <div className="topbar-actions">
              {toolbar}
              <button type="button" className="btn" onClick={game.undo} disabled={!game.canUndo}>
                Undo
              </button>
              <button type="button" className="btn" onClick={() => setNewGameOpen(true)}>
                New game
              </button>
            </div>
          </header>

          <main className="field">
            <Row id={zoneId(opponent, 'rearguard')} state={state} label={`${them} · Rearguard`} dragFrom={dragFrom} onSelect={select} className="zone-theirs" />
            <Row id={zoneId(opponent, 'vanguard')} state={state} label={`${them} · Vanguard`} dragFrom={dragFrom} onSelect={select} className="zone-theirs" />
            <div className="divider">
              <span>
                {them}: {boardCount(state, opponent)} / {state.boardLimit} on the board
              </span>
              <span className="divider-line" aria-hidden />
              <span className={boardCount(state, seat) >= state.boardLimit ? 'is-full' : ''}>
                Me: {boardCount(state, seat)} / {state.boardLimit} on the board
              </span>
            </div>
            <Row id={zoneId(seat, 'vanguard')} state={state} label="My Vanguard" dragFrom={dragFrom} onSelect={select} />
            <Row id={zoneId(seat, 'rearguard')} state={state} label="My Rearguard" dragFrom={dragFrom} onSelect={select} />
            <Zone
              id={zoneId(seat, 'team')}
              state={state}
              label="My Team (not placed yet)"
              size="sm"
              empty="Your drafted characters land here"
              onSelect={select}
              onQuickAction={(cardId) => undraft(cardId, seat)}
              mouseHint={undraftHint}
              className="zone-team"
            />
          </main>

          <aside className="side">
            <DraftPanel game={game} seat={seat} opponent={opponent} onSelect={select} />
            <Zone
              id={zoneId(opponent, 'team')}
              state={state}
              label={`${them}'s Team`}
              size="sm"
              empty="Nothing drafted yet"
              onSelect={select}
            />
            <Zone id={zoneId(seat, 'defeated')} state={state} label="My Defeated" size="sm" empty="None" onSelect={select} />
            <Zone id={zoneId(opponent, 'defeated')} state={state} label={`${them}'s Defeated`} size="sm" empty="None" onSelect={select} />
            <section className="log">
              <h3 className="zone-label">Game log</h3>
              <ol>
                {state.log
                  .slice()
                  .reverse()
                  .map((entry) => (
                    <li key={entry.id}>
                      <strong>{entry.seat === seat ? me : them}</strong> {entry.text}
                    </li>
                  ))}
              </ol>
            </section>
          </aside>
        </div>

        <DragOverlay dropAnimation={null}>
          {draggedCard && <CharacterCard def={state.defs[draggedCard.defId]} card={draggedCard} size="md" />}
        </DragOverlay>

        {selected && <CardSheet cardId={selected} state={state} mySeat={seat} dispatch={dispatch} onClose={closeSheet} />}
        {newGameOpen && (
          <NewGameSheet
            slotsPerRow={state.slotsPerRow}
            boardLimit={state.boardLimit}
            onPick={(mode, slotsPerRow, boardLimit) => {
              dispatch({ type: 'newGame', mode, slotsPerRow, boardLimit })
              setNewGameOpen(false)
            }}
            onClose={() => setNewGameOpen(false)}
          />
        )}
      </DndContext>
    </SeatContext.Provider>
  )
}

interface NewGameSheetProps {
  slotsPerRow: number
  boardLimit: number
  onPick: (mode: DraftMode, slotsPerRow: number, boardLimit: number) => void
  onClose: () => void
}

function NewGameSheet({ slotsPerRow, boardLimit, onPick, onClose }: NewGameSheetProps) {
  const [slots, setSlots] = useState(slotsPerRow)
  const [limit, setLimit] = useState(boardLimit)
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet sheet-small" role="dialog" aria-label="New game" onClick={(event) => event.stopPropagation()}>
        <header className="sheet-header">
          <h2 className="sheet-name">New game</h2>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
        </header>
        <div className="sheet-body">
          <p>This clears the table for both players.</p>
          <NumberChoice label="Characters on the board" options={BOARD_LIMIT_CHOICES} value={limit} onChange={setLimit} />
          <NumberChoice label="Slots per row" options={SLOT_CHOICES} value={slots} onChange={setSlots} />
          <h3 className="sheet-subheading">How should the draft work?</h3>
          <div className="choice-list">
            {DRAFT_MODES.map((mode) => (
              <button key={mode} type="button" className="choice" onClick={() => onPick(mode, slots, limit)}>
                <strong>{DRAFT_MODE_INFO[mode].name}</strong>
                <span>{DRAFT_MODE_INFO[mode].description}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

interface NumberChoiceProps {
  label: string
  options: readonly number[]
  value: number
  onChange: (value: number) => void
}

function NumberChoice({ label, options, value, onChange }: NumberChoiceProps) {
  return (
    <>
      <h3 className="sheet-subheading">{label}</h3>
      <div className="segmented segmented-wide" role="group" aria-label={label}>
        {options.map((option) => (
          <button
            key={option}
            type="button"
            className={option === value ? 'is-active' : ''}
            aria-pressed={option === value}
            onClick={() => onChange(option)}
          >
            {option}
          </button>
        ))}
      </div>
    </>
  )
}
