import { useEffect, useState } from 'react'
import {
  DRAFT_MODE_INFO,
  resultStats,
  SEATS,
  seenResults,
  WINNERS,
  type Action,
  type GameResult,
  type GameState,
  type Seat,
  type Winner,
} from '../../shared/game.ts'
import type { ActionOutcome } from '../game/useLocalGame.ts'
import { keepArmed, resultsKey, settleRequests, winnerRenamed, type ResultsRequest } from './resultsSheet.ts'

interface Props {
  state: GameState
  seat: Seat
  /** Returns the action's number for `outcomeOf`, or null when it could not be sent. */
  dispatch: (action: Action) => number | null
  /** What became of an action (GameApi.outcomeOf): a refused Clear all or Remove last says so. */
  outcomeOf: (id: number) => ActionOutcome
  onClose: () => void
}

/** Who won this game, and every recorded game with the numbers across them. Shared by both players. */
export function ResultsSheet({ state, seat, dispatch, outcomeOf, onClose }: Props) {
  const { results } = state
  // Clear all was tapped once and waits for Confirm, since it takes every result away at once. It is
  // armed for the results as they were then: once they change (the other player records, corrects or
  // removes one), it is dropped, so Confirm never clears results the player has not seen.
  const [armedFor, setArmedFor] = useState<string | null>(null)
  const key = resultsKey(results)
  // Dropped in state, not just hidden, so a change the other player then undoes doesn't re-arm it.
  const kept = keepArmed(armedFor, key)
  if (kept !== armedFor) setArmedFor(kept)
  const confirming = results.length > 0 && kept !== null
  // Sent with Remove last and Clear all: the room refuses them if the results changed since.
  const seen = seenResults(results)

  // Clear all and Remove last taps the room has not answered yet, and what to tell the player once it
  // has: a refusal leaves the list as it was, which would otherwise look like nothing happened.
  const [requests, setRequests] = useState<ResultsRequest[]>([])
  const [notice, setNotice] = useState<string | null>(null)
  if (requests.length > 0) {
    const settled = settleRequests(requests, requests.map(({ id }) => (id === null ? 'unknown' : outcomeOf(id))))
    if (settled.done) {
      setRequests([])
      setNotice(settled.notice)
    }
  }
  const send = (kind: ResultsRequest['kind'], action: Action) => {
    const id = dispatch(action)
    setNotice(null)
    // Taps sent before the room answered the last are settled together, so a double tap is one answer.
    setRequests((waiting) => [...waiting, { kind, id }])
  }
  const noticeLine = notice && (
    <p className="sheet-note results-notice" role="alert">
      {notice}
    </p>
  )

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const stats = resultStats(results)
  const newestFirst = results.slice().reverse()
  const names = state.players
  // Wins by the name at the time only add something once a winner's seat has another name now.
  const renamed = winnerRenamed(results, names)

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div
        className="sheet results-sheet"
        role="dialog"
        aria-label="Results"
        onClick={(event) => {
          event.stopPropagation()
          // Any tap in the sheet other than on Confirm itself disarms it.
          setArmedFor(null)
        }}
      >
        <header className="sheet-header">
          <h2 className="sheet-name">Results</h2>
          <button type="button" className="btn btn-ghost" autoFocus onClick={onClose}>
            Close
          </button>
        </header>
        <div className="sheet-body">
          <p>Both players see the same results. A new game or card set keeps them.</p>
          <WhoWon state={state} seat={seat} dispatch={dispatch} />

          {results.length === 0 ? (
            <>
              <p className="sheet-note results-empty">No games recorded yet. When a game ends, tap who won above.</p>
              {noticeLine}
            </>
          ) : (
            <>
              <h3 className="sheet-subheading">Across {plural(stats.games, 'game')}</h3>
              <div className="results-totals">
                {SEATS.map((who) => (
                  <Total key={who} label={`${names[who].name} won`} value={stats.winsBySeat[who]} />
                ))}
                <Total label="Draws" value={stats.draws} />
              </div>
              <p className="results-small">Wins count by seat, under the players' names now.</p>
              {renamed && (
                <table className="results-table">
                  <caption>Wins by the name at the time</caption>
                  <thead>
                    <tr>
                      <th scope="col">Name</th>
                      <th scope="col">Wins</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.winsByName.map(({ name, wins }) => (
                      <tr key={name}>
                        <th scope="row" title={name}>
                          {name}
                        </th>
                        <td>{wins}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              <h3 className="sheet-subheading">Games, newest first</h3>
              <ol className="results-games">
                {newestFirst.map((result, i) => (
                  <GameRow key={`${result.n}-${i}`} result={result} current={i === 0 && state.resultRecorded} />
                ))}
              </ol>
              {/*
                Clear all and Keep them share one slot of the same width, and Confirm sits left of it. The
                note below can move the row up or down, but never sideways, so the second tap of a double
                tap on Clear all lands on Keep them or on nothing, never on Confirm.
              */}
              <div className="results-actions">
                {confirming ? (
                  <button
                    type="button"
                    className="btn btn-danger"
                    onClick={(event) => {
                      event.stopPropagation()
                      send('clear', { type: 'clearResults', seen })
                      setArmedFor(null)
                    }}
                  >
                    Clear {plural(results.length, 'result')}
                  </button>
                ) : (
                  <button type="button" className="btn" onClick={() => send('remove', { type: 'removeLastResult', seen })}>
                    Remove last
                  </button>
                )}
                {confirming ? (
                  <button type="button" className="btn results-clear-slot" onClick={() => setArmedFor(null)}>
                    Keep them
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn results-clear-slot"
                    onClick={(event) => {
                      event.stopPropagation()
                      setArmedFor(key)
                      setNotice(null)
                    }}
                  >
                    Clear all
                  </button>
                )}
              </div>
              {confirming && (
                <p className="sheet-note results-confirm" role="alert">
                  This clears every result for both players. Tap the red button to confirm, or anywhere else to keep them.
                </p>
              )}
              {noticeLine}

              {stats.characters.length > 0 && (
                <>
                  <h3 className="sheet-subheading">Characters</h3>
                  <p className="results-small">
                    A game counts for a character on the board or in Defeated at the end. When both sides had the same character,
                    that game counts twice: once for each side. Defeated counts its cards there.
                  </p>
                  <div className="results-scroll">
                    <table className="results-table results-chars">
                      <thead>
                        <tr>
                          <th scope="col">Character</th>
                          <th scope="col">Games</th>
                          <th scope="col">Won</th>
                          <th scope="col">Lost</th>
                          <th scope="col">Drew</th>
                          <th scope="col">Defeated</th>
                        </tr>
                      </thead>
                      <tbody>
                        {stats.characters.map((c) => (
                          <tr key={c.name}>
                            <th scope="row" title={c.name}>
                              {c.name}
                            </th>
                            <td>{c.games}</td>
                            <td>{c.wins}</td>
                            <td>{c.losses}</td>
                            <td>{c.draws}</td>
                            <td>{c.defeated}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}

/**
 * One tap records who won this game. The engine keeps one result per game: the same answer again
 * changes nothing, and another answer corrects it, so a double tap never records twice. Each tap
 * names this game's number, so one that arrives after the other player started a new game is refused.
 */
function WhoWon({ state, seat, dispatch }: Pick<Props, 'state' | 'seat' | 'dispatch'>) {
  const recorded = state.resultRecorded ? state.results.at(-1) : undefined
  const label = (winner: Winner) =>
    winner === 'draw' ? 'Draw' : winner === seat ? `${state.players[winner].name} (you)` : state.players[winner].name

  return (
    <section>
      <h3 className="sheet-subheading">Who won this game?</h3>
      <div className="results-winners" role="group" aria-label="Who won this game">
        {WINNERS.map((winner) => {
          const on = recorded?.winner === winner
          return (
            <button
              key={winner}
              type="button"
              className={`btn${on ? ' is-recorded' : ''}`}
              aria-pressed={on}
              title={label(winner)}
              onClick={() => dispatch({ type: 'recordResult', winner, gameNumber: state.gameNumber })}
            >
              {on && <span aria-hidden="true">✓ </span>}
              {label(winner)}
            </button>
          )
        })}
      </div>
      <p className={`sheet-note results-status${recorded ? ' is-recorded' : ''}`} role="status">
        {recorded
          ? `Recorded at ${clock(recorded.at)}: ${winnerWords(recorded)}. Tap another to correct it.`
          : 'Not recorded yet. A result keeps who won and what each side had on the board and in Defeated.'}
      </p>
    </section>
  )
}

function Total({ label, value }: { label: string; value: number }) {
  return (
    <div className="results-total">
      <span className="results-total-value">{value}</span>
      <span className="results-total-label" title={label}>
        {label}
      </span>
    </div>
  )
}

function GameRow({ result, current }: { result: GameResult; current: boolean }) {
  const details = [
    `${result.names.p1} vs ${result.names.p2}`,
    DRAFT_MODE_INFO[result.mode]?.name,
    result.turn === null ? null : `turn ${result.turn}`,
  ].filter(Boolean)
  return (
    <li className={current ? 'is-current' : undefined}>
      <span className="results-game-head">
        <strong className="results-game-winner">{winnerWords(result)}</strong>
        {current && <span className="results-tag">This game</span>}
        <time className="results-game-time" dateTime={new Date(result.at).toISOString()}>
          {when(result.at)}
        </time>
      </span>
      <span className="results-game-details">{details.join(' · ')}</span>
    </li>
  )
}

/** "Josh won" by the name at the time, or "Draw". */
function winnerWords(result: GameResult): string {
  return result.winner === 'draw' ? 'Draw' : `${result.names[result.winner]} won`
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`
}

function clock(at: number): string {
  return new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
}

/** "Dec 8, 14:03": rooms last hours, but a practice tab or a long session can span days. */
function when(at: number): string {
  return new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}
