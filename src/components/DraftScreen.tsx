import {
  DRAFT_MODE_INFO,
  DRAFT_MODES,
  draftDone,
  draftedCount,
  findZone,
  hasTurns,
  reserveName,
  reserveZone,
  SCREEN_SYNC_INFO,
  SCREEN_SYNCS,
  zoneId,
  zoneKind,
  type DraftMode,
  type GameState,
  type Seat,
} from '../../shared/game.ts'
import type { GameApi } from '../game/useLocalGame.ts'
import { GameLog } from './GameLog.tsx'
import { Zone } from './Zone.tsx'

interface Props {
  game: GameApi
  seat: Seat
  opponent: Seat
  /** Practice only: also draw the cards a player normally can't see. */
  showHidden?: boolean
  onSelect: (cardId: string) => void
}

const OFFER_SIZES = [2, 3, 4]

/** The draft: pick characters for your team. The board waits on the battle screen. */
export function DraftScreen({ game, seat, opponent, showHidden = false, onSelect }: Props) {
  const { state, dispatch } = game
  const myPick = state.draftTurn === seat
  const them = state.players[opponent].name
  const done = draftDone(state, seat)
  const together = state.screenSync === 'together'

  const switchMode = (mode: DraftMode) => {
    if (mode === state.mode) return
    const question = `Switch to "${DRAFT_MODE_INFO[mode].name}"? This starts a new draft and clears the table.`
    if (draftStarted(state) && !window.confirm(question)) return
    dispatch({ type: 'newGame', mode, slotsPerRow: state.slotsPerRow, boardLimit: state.boardLimit })
  }

  // Right-click on a team card undoes the pick: back to the shared pool, or your own pool or deck.
  const undraft = (cardId: string) => dispatch({ type: 'move', cardId, to: reserveZone(state.mode, seat) })

  return (
    <div className="draft-screen">
      <main className="draft-main">
        <div className="draft-intro">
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
        </div>

        <DraftStatus state={state} seat={seat} opponent={opponent} />

        {state.mode === 'sharedPool' && (
          <>
            <Zone
              id="pool"
              state={state}
              label="Draft pool"
              size="md"
              empty="The pool is empty"
              onSelect={onSelect}
              onQuickAction={(cardId) => dispatch({ type: 'move', cardId, to: zoneId(seat, 'team') })}
              mouseHint="Right-click a card to draft it"
              className="zone-pool"
            />
            <button
              type="button"
              className="btn btn-primary draft-action"
              disabled={!myPick || state.zones.pool.length === 0}
              onClick={() => dispatch({ type: 'randomPick', seat })}
            >
              Random pick to my team
            </button>
          </>
        )}

        {state.mode === 'drawKeep' && (
          <DrawKeep game={game} seat={seat} opponent={opponent} showHidden={showHidden} onSelect={onSelect} />
        )}

        {state.mode === 'ownDecks' && <OwnDeckDraw game={game} seat={seat} opponent={opponent} />}

        {/* The decks are only ever counted on screen, so showing hidden cards draws them out in full. */}
        {showHidden && state.mode !== 'sharedPool' && (
          <>
            <Zone id={zoneId(seat, 'deck')} state={state} label={`My ${reserveName(state.mode)}`} size="sm" empty="Empty" onSelect={onSelect} />
            <Zone
              id={zoneId(opponent, 'deck')}
              state={state}
              label={`${them}'s ${reserveName(state.mode)}`}
              size="sm"
              empty="Empty"
              onSelect={onSelect}
            />
          </>
        )}
      </main>

      <aside className="draft-side">
        <Zone
          id={zoneId(seat, 'team')}
          state={state}
          label="My team"
          note={`${draftedCount(state, seat)} of ${state.boardLimit}`}
          size="sm"
          empty="Characters you draft land here"
          onSelect={onSelect}
          onQuickAction={undraft}
          mouseHint={`Right-click to put back in the ${reserveName(state.mode)}`}
        />
        <p className="draft-help">
          {them} has drafted {draftedCount(state, opponent)} of {state.boardLimit}
        </p>
        {showHidden && (
          <Zone id={zoneId(opponent, 'team')} state={state} label={`${them}'s team`} size="sm" empty="None yet" onSelect={onSelect} />
        )}

        <section className="screen-settings">
          <button
            type="button"
            className={`btn btn-block${done ? ' btn-primary' : ''}`}
            onClick={() => dispatch({ type: 'setScreen', screen: 'battle' })}
          >
            {together ? 'Go to the battle (both players)' : 'Go to the battle'}
          </button>
          <h3 className="zone-label">Switching screens</h3>
          <div className="segmented segmented-fill" role="group" aria-label="Switching screens">
            {SCREEN_SYNCS.map((sync) => (
              <button
                key={sync}
                type="button"
                className={sync === state.screenSync ? 'is-active' : ''}
                aria-pressed={sync === state.screenSync}
                onClick={() => dispatch({ type: 'setScreenSync', sync })}
              >
                {SCREEN_SYNC_INFO[sync].name}
              </button>
            ))}
          </div>
          <p className="draft-help">{SCREEN_SYNC_INFO[state.screenSync].description}</p>
          {!together && state.players[opponent].screen === 'battle' && (
            <p className="draft-help">{them} is on the battle screen.</p>
          )}
        </section>

        <GameLog state={state} seat={seat} />
      </aside>
    </div>
  )
}

/** Whose pick it is, or how far along each player is when there are no turns. */
function DraftStatus({ state, seat, opponent }: Omit<Props, 'game' | 'onSelect'> & { state: GameState }) {
  const them = state.players[opponent].name
  if (draftDone(state, seat)) {
    const waiting = state.screenSync === 'together' && !draftDone(state, opponent)
    return (
      <p className="draft-turn is-done">
        {waiting ? `Your team is ready. Waiting for ${them} to finish drafting.` : 'Your team is ready.'}
      </p>
    )
  }
  if (!hasTurns(state.mode)) return null
  const myPick = state.draftTurn === seat
  return (
    <p className={`draft-turn${myPick ? ' is-mine' : ''}`}>{myPick ? 'Your pick' : `Waiting for ${them} to pick`}</p>
  )
}

function DrawKeep({ game, seat, opponent, showHidden, onSelect }: Props) {
  const { state, dispatch } = game
  const myChoices = state.zones[zoneId(seat, 'offer')]
  const theirChoices = state.zones[zoneId(opponent, 'offer')]
  const poolSize = state.zones[zoneId(seat, 'deck')].length
  const theirPool = state.zones[zoneId(opponent, 'deck')].length
  return (
    <>
      <p className="deck-count">
        My pool: {poolSize} left{showHidden ? '' : ' (hidden)'} · {state.players[opponent].name} has {theirPool}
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
        size="md"
        empty="Draw to see your choices"
        onSelect={onSelect}
        onQuickAction={(cardId) => dispatch({ type: 'move', cardId, to: zoneId(seat, 'team') })}
        mouseHint="Right-click a card to keep it"
        className="zone-pool"
      />
      {theirChoices.length > 0 && showHidden && (
        <Zone
          id={zoneId(opponent, 'offer')}
          state={state}
          label={`${state.players[opponent].name}'s choices`}
          size="md"
          empty=""
          onSelect={onSelect}
          className="zone-pool"
        />
      )}
      {theirChoices.length > 0 && !showHidden && (
        <p className="deck-count">
          {state.players[opponent].name} is choosing from {theirChoices.length}
        </p>
      )}
    </>
  )
}

/** "Own deck" draws: the whole draft in that mode, and reinforcements during the battle. */
export function OwnDeckDraw({ game, seat, opponent, compact = false }: Omit<Props, 'onSelect'> & { compact?: boolean }) {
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
        {!compact && (
          <button type="button" className="btn btn-primary" disabled={mine === 0} onClick={() => dispatch({ type: 'draw', seat, count: 5 })}>
            Draw 5
          </button>
        )}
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
