import { describe, expect, it } from 'vitest'
import type { GameResult, Winner } from '../../shared/game.ts'
import { keepArmed, resultsKey, settleRequests, winnerRenamed, type ResultsRequest } from './resultsSheet.ts'

const result = (winner: Winner, names = { p1: 'Alex', p2: 'Pat' }, at = 0): GameResult => ({
  n: at,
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

describe('settleRequests', () => {
  const clear = (id: number | null = 1): ResultsRequest => ({ kind: 'clear', id })
  const remove = (id: number | null = 1): ResultsRequest => ({ kind: 'remove', id })

  it('waits while the room has not answered', () => {
    expect(settleRequests([clear()], ['waiting'])).toEqual({ done: false, notice: null })
    expect(settleRequests([remove(1), remove(2)], ['changed', 'waiting'])).toEqual({ done: false, notice: null })
  })

  it('says nothing when the table changed', () => {
    expect(settleRequests([clear()], ['changed'])).toEqual({ done: true, notice: null })
    expect(settleRequests([remove()], ['changed'])).toEqual({ done: true, notice: null })
  })

  it('says a refused clear or removal kept the results, and to check and try again', () => {
    expect(settleRequests([clear()], ['unchanged'])).toEqual({
      done: true,
      notice: 'The results changed before this reached the table, so nothing was cleared. Check the list and confirm again.',
    })
    expect(settleRequests([remove()], ['unchanged'])).toEqual({
      done: true,
      notice: 'The results changed before this reached the table, so nothing was removed. Check the list and tap Remove last again if you still mean to.',
    })
  })

  it('says nothing about the second tap of a double tap once the first removed one', () => {
    expect(settleRequests([remove(1), remove(2)], ['changed', 'unchanged'])).toEqual({ done: true, notice: null })
    // Both refused: the other player changed the list first, so the player is told.
    expect(settleRequests([remove(1), remove(2)], ['unchanged', 'unchanged']).notice).toMatch(/nothing was removed/)
  })

  it('says when it is not known, and when nothing was sent', () => {
    expect(settleRequests([clear()], ['unknown'])).toEqual({
      done: true,
      notice: 'The connection dropped before the table answered, so it is not known whether the results were cleared. Look at the list to see.',
    })
    expect(settleRequests([remove()], ['unknown']).notice).toBe(
      'The connection dropped before the table answered, so it is not known whether the last result was removed. Look at the list to see.',
    )
    expect(settleRequests([clear(null)], ['unknown'])).toEqual({
      done: true,
      notice: 'Not connected to the table, so nothing was cleared. Try again once it reconnects.',
    })
    expect(settleRequests([remove(null)], ['unknown']).notice).toBe('Not connected to the table, so nothing was removed. Try again once it reconnects.')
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
