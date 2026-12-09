import type { CSSProperties } from 'react'
import {
  boardCount,
  boardHasRoom,
  seatLayout,
  sharedPiles,
  zoneId,
  zoneName,
  type GameState,
  type Seat,
  type ZoneId,
  type ZoneInfo,
} from '../../shared/game.ts'
import type { GameApi } from '../game/useLocalGame.ts'
import { HiddenZones, OwnDeckDraw } from './DraftScreen.tsx'
import { GameLog } from './GameLog.tsx'
import { Pile, Row, Zone } from './Zone.tsx'

interface Props {
  game: GameApi
  seat: Seat
  opponent: Seat
  /** Zone of the card being dragged right now, if any. */
  dragFrom: ZoneId | null
  /** Practice only: also draw the other player's team and choices and both decks, which are normally hidden. */
  showHidden?: boolean
  onSelect: (cardId: string) => void
}

/** From this many rows a side, row names go beside the rows instead of above them, so the cards keep their size. */
const TIGHT_ROWS = 3

/** The board: both players' rows and team as the layout sets them, the extra piles, the defeated and the log. */
export function BattleScreen({ game, seat, opponent, dragFrom, showHidden = false, onSelect }: Props) {
  const { state } = game
  const them = state.players[opponent].name
  const mine = seatLayout(state, seat)
  const theirs = seatLayout(state, opponent)
  const shared = sharedPiles(state)
  const theyAreDrafting = state.screenSync === 'separate' && state.players[opponent].screen === 'draft'
  const team = zoneName(state, zoneId(seat, 'team'))
  const tight = mine.rows.length >= TIGHT_ROWS
  // The stylesheet sizes the cards from these: how many rows are on screen and how many slots each has.
  const fit = { '--rows': mine.rows.length + theirs.rows.length, '--slots': state.slotsPerRow } as CSSProperties
  const rowProps = { state, dragFrom, onSelect }

  return (
    <div className="battle">
      {/* The field is sized to fit without scrolling; the other team shown on top of that may need it. */}
      <main className={`field${showHidden ? ' is-revealed' : ''}${tight ? ' is-tight' : ''}`} style={fit}>
        {/* Their rows face yours: their front row nearest the middle, so drawn back to front. */}
        {[...theirs.rows].reverse().map((row) => (
          <Row key={row.id} id={row.id} label={tight ? row.name : `${them} · ${row.name}`} className="zone-theirs" {...rowProps} />
        ))}
        <BoardCounts state={state} seat={seat} opponent={opponent} />
        {mine.rows.map((row) => (
          <Row key={row.id} id={row.id} label={tight ? row.name : `My ${row.name}`} {...rowProps} />
        ))}
        <Zone
          id={zoneId(seat, 'team')}
          state={state}
          label={`My ${team} (not placed yet)`}
          size="sm"
          empty="Drag characters from here onto your rows"
          onSelect={onSelect}
          className="zone-team"
        />
        {showHidden && (
          <Zone
            id={zoneId(opponent, 'team')}
            state={state}
            label={`${them}'s ${zoneName(state, zoneId(opponent, 'team'))} (not placed yet)`}
            size="sm"
            empty="None"
            onSelect={onSelect}
            className="zone-team"
          />
        )}
      </main>

      <aside className="side">
        {theyAreDrafting && <p className="draft-turn">{them} is still drafting</p>}
        {!state.rules.ownSideOnly && <p className="rule-off">Own side only is off: either player can move any card they can see, to either side.</p>}
        {state.mode === 'ownDecks' && (
          <section className="side-draw">
            <h3 className="zone-label">Reinforcements</h3>
            <OwnDeckDraw game={game} seat={seat} opponent={opponent} compact />
          </section>
        )}
        <Piles
          piles={[
            ...mine.piles.map((pile) => ({ pile, label: `My ${pile.name}` })),
            ...shared.map((pile) => ({ pile, label: pile.name })),
            ...theirs.piles.map((pile) => ({ pile, label: `${them}'s ${pile.name}`, theirs: true })),
          ]}
          state={state}
          onSelect={onSelect}
        />
        <Zone
          id={zoneId(seat, 'defeated')}
          state={state}
          label={`My ${zoneName(state, zoneId(seat, 'defeated'))}`}
          size="sm"
          empty="None"
          onSelect={onSelect}
        />
        <Zone
          id={zoneId(opponent, 'defeated')}
          state={state}
          label={`${them}'s ${zoneName(state, zoneId(opponent, 'defeated'))}`}
          size="sm"
          empty="None"
          onSelect={onSelect}
        />
        {/* "Own deck" games draw during the battle, and with separate screens one player can still be drafting. */}
        {showHidden && <HiddenZones state={state} seat={seat} opponent={opponent} compact onSelect={onSelect} />}
        <GameLog state={state} seat={seat} />
      </aside>
    </div>
  )
}

interface PilesProps {
  piles: { pile: ZoneInfo; label: string; theirs?: boolean }[]
  state: GameState
  onSelect: (cardId: string) => void
}

/** The extra piles in use: yours, the shared ones, then the other player's, as small stacks side by side. */
function Piles({ piles, state, onSelect }: PilesProps) {
  if (piles.length === 0) return null
  return (
    <div className="piles">
      {piles.map(({ pile, label, theirs }) => (
        <Pile
          key={pile.id}
          id={pile.id}
          state={state}
          label={label}
          secret={pile.secret}
          onSelect={onSelect}
          className={theirs ? 'zone-theirs' : ''}
        />
      ))}
    </div>
  )
}

/** The line between the two sides: how many characters each side has on the board, against the limit. */
function BoardCounts({ state, seat, opponent }: { state: GameState; seat: Seat; opponent: Seat }) {
  const side = (who: Seat, name: string) => {
    // As for your own: with the own-side rule off, you may be the one trying to place a card there.
    const full = !boardHasRoom(state, who)
    return (
      <span className={full ? 'is-full' : ''}>
        {name}: {onBoard(state, boardCount(state, who))} on the board
        {full && ' · no room left'}
      </span>
    )
  }
  return (
    <div className="divider-band">
      {side(opponent, state.players[opponent].name)}
      <span className="divider" aria-hidden />
      {side(seat, 'You')}
    </div>
  )
}

/** "3 of 5", or just "3 (no limit)" while the board limit rule is off. */
function onBoard(state: GameState, count: number): string {
  return state.rules.boardLimit ? `${count} of ${state.boardLimit}` : `${count} (no limit)`
}
