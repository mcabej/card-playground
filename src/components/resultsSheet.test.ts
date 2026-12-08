import { describe, expect, it } from 'vitest'
import type { GameResult, Winner } from '../../shared/game.ts'
import { keepArmed, resultsKey, winnerRenamed } from './resultsSheet.ts'

const result = (winner: Winner, names = { p1: 'Alex', p2: 'Pat' }, at = 0): GameResult => ({
  at,
  mode: 'sharedPool',
  winner,
  names,
  turn: null,
  sides: { p1: { board: [], defeated: [] }, p2: { board: [], defeated: [] } },
})

const players = (p1: string, p2: string) => ({ p1: { name: p1 }, p2: { name: p2 } })

describe('winnerRenamed', () => {
  it('is false while every winner still has the name of their seat', () => {
    expect(winnerRenamed([result('p1'), result('p2'), result('draw')], players('Alex', 'Pat'))).toBe(false)
    expect(winnerRenamed([], players('Alex', 'Pat'))).toBe(false)
  })

  it('is true when a winner had another name, even one the other seat has now', () => {
    // Seat 1 won as Alex; now Pat sits on seat 1 and Alex on seat 2.
    expect(winnerRenamed([result('p1')], players('Pat', 'Alex'))).toBe(true)
    expect(winnerRenamed([result('p2', { p1: 'Alex', p2: 'Sam' })], players('Alex', 'Pat'))).toBe(true)
  })

  it('ignores a draw and the loser', () => {
    expect(winnerRenamed([result('draw', { p1: 'Old', p2: 'Older' })], players('Alex', 'Pat'))).toBe(false)
    expect(winnerRenamed([result('p1', { p1: 'Alex', p2: 'Old' })], players('Alex', 'Pat'))).toBe(false)
  })
})

describe('resultsKey', () => {
  it('stays the same for the same results, and changes when one is added, replaced or removed', () => {
    const one = [result('p1', undefined, 1)]
    expect(resultsKey(structuredClone(one))).toBe(resultsKey(one))
    expect(resultsKey([...one, result('p2', undefined, 2)])).not.toBe(resultsKey(one))
    // A correction keeps the count but changes the winner and time.
    expect(resultsKey([result('p2', undefined, 3)])).not.toBe(resultsKey(one))
    expect(resultsKey([])).not.toBe(resultsKey(one))
  })
})

describe('keepArmed', () => {
  it('keeps a confirmation while the results stay as they were', () => {
    const one = resultsKey([result('p1', undefined, 1)])
    expect(keepArmed(one, one)).toBe(one)
    expect(keepArmed(null, one)).toBeNull()
  })

  it('drops it for good once the results change, even if they change back', () => {
    const one = resultsKey([result('p1', undefined, 1)])
    const two = resultsKey([result('p1', undefined, 1), result('p2', undefined, 2)])
    // Each render passes on what it returned: armed for one, shown two, then one again after an undo.
    let armed: string | null = one
    armed = keepArmed(armed, two)
    armed = keepArmed(armed, one)
    expect(armed).toBeNull()
  })
})
