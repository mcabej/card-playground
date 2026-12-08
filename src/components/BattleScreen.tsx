import { boardCount, zoneId, type Seat, type ZoneId } from '../../shared/game.ts'
import type { GameApi } from '../game/useLocalGame.ts'
import { HiddenZones, OwnDeckDraw } from './DraftScreen.tsx'
import { GameLog } from './GameLog.tsx'
import { Row, Zone } from './Zone.tsx'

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

/** The board: both players' rows, your team waiting to be placed, the defeated and the log. */
export function BattleScreen({ game, seat, opponent, dragFrom, showHidden = false, onSelect }: Props) {
  const { state } = game
  const them = state.players[opponent].name
  const myCount = boardCount(state, seat)
  const theirCount = boardCount(state, opponent)
  const full = myCount >= state.boardLimit
  const theyAreDrafting = state.screenSync === 'separate' && state.players[opponent].screen === 'draft'

  return (
    <div className="battle">
      {/* The field is sized to fit without scrolling; the other team shown on top of that may need it. */}
      <main className={`field${showHidden ? ' is-revealed' : ''}`}>
        <Row id={zoneId(opponent, 'rearguard')} state={state} label={`${them} · Rearguard`} dragFrom={dragFrom} onSelect={onSelect} className="zone-theirs" />
        <Row
          id={zoneId(opponent, 'vanguard')}
          state={state}
          label={`${them} · Vanguard`}
          note={`${them} has ${theirCount} of ${state.boardLimit} on the board`}
          dragFrom={dragFrom}
          onSelect={onSelect}
          className="zone-theirs"
        />
        <div className="divider" aria-hidden />
        <Row
          id={zoneId(seat, 'vanguard')}
          state={state}
          label="My Vanguard"
          note={
            <span className={full ? 'is-full' : ''}>
              You have {myCount} of {state.boardLimit} on the board
              {full && ' · limit reached'}
            </span>
          }
          dragFrom={dragFrom}
          onSelect={onSelect}
        />
        <Row id={zoneId(seat, 'rearguard')} state={state} label="My Rearguard" dragFrom={dragFrom} onSelect={onSelect} />
        <Zone
          id={zoneId(seat, 'team')}
          state={state}
          label="My Team (not placed yet)"
          size="sm"
          empty="Drag characters from here onto your rows"
          onSelect={onSelect}
          className="zone-team"
        />
        {showHidden && (
          <Zone
            id={zoneId(opponent, 'team')}
            state={state}
            label={`${them}'s Team (not placed yet)`}
            size="sm"
            empty="None"
            onSelect={onSelect}
            className="zone-team"
          />
        )}
      </main>

      <aside className="side">
        {theyAreDrafting && <p className="draft-turn">{them} is still drafting</p>}
        {state.mode === 'ownDecks' && (
          <section className="side-draw">
            <h3 className="zone-label">Reinforcements</h3>
            <OwnDeckDraw game={game} seat={seat} opponent={opponent} compact />
          </section>
        )}
        <Zone id={zoneId(seat, 'defeated')} state={state} label="My Defeated" size="sm" empty="None" onSelect={onSelect} />
        <Zone id={zoneId(opponent, 'defeated')} state={state} label={`${them}'s Defeated`} size="sm" empty="None" onSelect={onSelect} />
        {/* "Own deck" games draw during the battle, and with separate screens one player can still be drafting. */}
        {showHidden && <HiddenZones state={state} seat={seat} opponent={opponent} compact onSelect={onSelect} />}
        <GameLog state={state} seat={seat} />
      </aside>
    </div>
  )
}
