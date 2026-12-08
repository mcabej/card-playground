import {
  DRAFT_MODE_INFO,
  DRAFT_MODES,
  findZone,
  hasTurns,
  zoneId,
  zoneKind,
  type DraftMode,
  type GameState,
  type Seat,
} from '../../shared/game.ts'
import type { GameApi } from '../game/useLocalGame.ts'
import { Zone } from './Zone.tsx'

interface Props {
  game: GameApi
  seat: Seat
  opponent: Seat
  onSelect: (cardId: string) => void
}

const OFFER_SIZES = [2, 3, 4]

/** The draft method switch plus the controls for whichever method is active. */
export function DraftPanel({ game, seat, opponent, onSelect }: Props) {
  const { state, dispatch } = game
  const myPick = state.draftTurn === seat

  const switchMode = (mode: DraftMode) => {
    if (mode === state.mode) return
    const question = `Switch to "${DRAFT_MODE_INFO[mode].name}"? This starts a new draft and clears the table.`
    if (draftStarted(state) && !window.confirm(question)) return
    dispatch({ type: 'newGame', mode, slotsPerRow: state.slotsPerRow })
  }

  return (
    <section className="draft">
      <h3 className="zone-label">Draft method</h3>
      <div className="segmented segmented-fill" role="group" aria-label="Draft method">
        {DRAFT_MODES.map((mode) => (
          <button
            key={mode}
            type="button"
            className={mode === state.mode ? 'is-active' : ''}
            aria-pressed={mode === state.mode}
            onClick={() => switchMode(mode)}
          >
            {DRAFT_MODE_INFO[mode].name}
          </button>
        ))}
      </div>
      <p className="draft-help">{DRAFT_MODE_INFO[state.mode].description}</p>

      {hasTurns(state.mode) && (
        <p className={`draft-turn${myPick ? ' is-mine' : ''}`}>
          {myPick ? 'Your pick' : `Waiting for ${state.players[state.draftTurn].name} to pick`}
        </p>
      )}

      {state.mode === 'sharedPool' && (
        <>
          <Zone
            id="pool"
            state={state}
            label="Draft pool"
            size="sm"
            empty="The pool is empty"
            onSelect={onSelect}
            onQuickAction={(cardId) => dispatch({ type: 'move', cardId, to: zoneId(seat, 'team') })}
            mouseHint="Right-click a card to draft it"
          />
          <button
            type="button"
            className="btn btn-primary"
            disabled={!myPick || state.zones.pool.length === 0}
            onClick={() => dispatch({ type: 'randomPick', seat })}
          >
            Random pick to my team
          </button>
        </>
      )}

      {state.mode === 'drawKeep' && (
        <DrawKeep game={game} seat={seat} opponent={opponent} onSelect={onSelect} />
      )}

      {state.mode === 'ownDecks' && <OwnDeck game={game} seat={seat} opponent={opponent} />}
    </section>
  )
}

function DrawKeep({ game, seat, opponent, onSelect }: Props) {
  const { state, dispatch } = game
  const myChoices = state.zones[zoneId(seat, 'offer')]
  const theirChoices = state.zones[zoneId(opponent, 'offer')]
  const poolSize = state.zones[zoneId(seat, 'deck')].length
  const theirPool = state.zones[zoneId(opponent, 'deck')].length
  return (
    <>
      <p className="deck-count">
        My pool: {poolSize} left (hidden) · {state.players[opponent].name} has {theirPool}
      </p>
      <div className="draft-buttons">
        {OFFER_SIZES.map((count) => (
          <button
            key={count}
            type="button"
            className="btn btn-primary"
            disabled={myChoices.length > 0 || poolSize === 0}
            onClick={() => dispatch({ type: 'offer', seat, count })}
          >
            Draw {count}
          </button>
        ))}
      </div>
      <Zone
        id={zoneId(seat, 'offer')}
        state={state}
        label="My choices: keep one"
        size="sm"
        empty="Draw to see your choices"
        onSelect={onSelect}
        onQuickAction={(cardId) => dispatch({ type: 'move', cardId, to: zoneId(seat, 'team') })}
        mouseHint="Right-click a card to keep it"
      />
      {theirChoices.length > 0 && (
        <p className="deck-count">
          {state.players[opponent].name} is choosing from {theirChoices.length}
        </p>
      )}
    </>
  )
}

function OwnDeck({ game, seat, opponent }: Omit<Props, 'onSelect'>) {
  const { state, dispatch } = game
  const mine = state.zones[zoneId(seat, 'deck')].length
  const theirs = state.zones[zoneId(opponent, 'deck')].length
  return (
    <>
      <p className="deck-count">
        My deck: {mine} cards left · {state.players[opponent].name} has {theirs}
      </p>
      <div className="draft-buttons">
        <button type="button" className="btn btn-primary" disabled={mine === 0} onClick={() => dispatch({ type: 'draw', seat, count: 1 })}>
          Draw 1
        </button>
        <button type="button" className="btn btn-primary" disabled={mine === 0} onClick={() => dispatch({ type: 'draw', seat, count: 5 })}>
          Draw 5
        </button>
      </div>
    </>
  )
}

/** True once any card has left the pool or the decks, i.e. switching method would lose progress. */
function draftStarted(state: GameState): boolean {
  return Object.keys(state.cards).some((cardId) => {
    const zone = findZone(state, cardId)
    return zone !== null && zone !== 'pool' && zoneKind(zone) !== 'deck'
  })
}
