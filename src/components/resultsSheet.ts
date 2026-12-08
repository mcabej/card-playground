import type { GameResult, Seat } from '../../shared/game.ts'
import type { ActionOutcome } from '../game/useLocalGame.ts'

/** A Clear all or Remove last the sheet sent, by the number `dispatch` gave it (null: not sent). */
export interface ResultsRequest {
  kind: 'clear' | 'remove'
  id: number | null
}

const DONE_WORDS = { clear: 'cleared', remove: 'removed' } as const
const NOT_KNOWN = { clear: 'the results were cleared', remove: 'the last result was removed' } as const
const TRY_AGAIN = { clear: 'Check the list and confirm again.', remove: 'Check the list and tap Remove last again if you still mean to.' } as const

/**
 * What became of the requests sent in one go (one tap, or the taps of a double tap, each sent before
 * the last was answered), given each one's outcome: `done` once none is waiting, and what to tell the
 * player then. A refusal after an earlier request of the same kind changed the table is the extra tap
 * of a double tap, which the room refused on purpose, so it says nothing.
 */
export function settleRequests(requests: readonly ResultsRequest[], outcomes: readonly ActionOutcome[]): { done: boolean; notice: string | null } {
  if (outcomes.some((outcome) => outcome === 'waiting')) return { done: false, notice: null }
  for (const [i, { kind, id }] of requests.entries()) {
    const words = DONE_WORDS[kind]
    if (id === null) return { done: true, notice: `Not connected to the table, so nothing was ${words}. Try again once it reconnects.` }
    const outcome = outcomes[i]
    if (outcome === 'changed') continue
    if (outcome === 'unknown') {
      return { done: true, notice: `The connection dropped before the table answered, so it is not known whether ${NOT_KNOWN[kind]}. Look at the list to see.` }
    }
    const extraTap = requests.slice(0, i).some((earlier, j) => earlier.kind === kind && outcomes[j] === 'changed')
    if (!extraTap) return { done: true, notice: `The results changed before this reached the table, so nothing was ${words}. ${TRY_AGAIN[kind]}` }
  }
  return { done: true, notice: null }
}

/**
 * Whether any game was won under another name than the one its winner's seat has now. Only then do
 * wins by the name at the time say something the wins by seat do not. Compared seat by seat, so two
 * players who swapped seats count as renamed.
 */
export function winnerRenamed(results: readonly GameResult[], players: Record<Seat, { name: string }>): boolean {
  return results.some((result) => result.winner !== 'draw' && result.names[result.winner] !== players[result.winner].name)
}

/**
 * What the results are, as one string: a confirmation armed for one list of results is dropped when
 * this changes, e.g. when the other player adds, corrects or removes one.
 */
export function resultsKey(results: readonly GameResult[]): string {
  return JSON.stringify(results)
}

/**
 * The armed confirmation after a render that shows results `key`: dropped for good the moment they
 * differ from the ones it was armed for, so a change the other player then undoes cannot bring the
 * confirm button back.
 */
export function keepArmed(armedFor: string | null, key: string): string | null {
  return armedFor === key ? armedFor : null
}
