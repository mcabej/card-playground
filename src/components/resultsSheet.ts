import type { GameResult, Seat } from '../../shared/game.ts'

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
