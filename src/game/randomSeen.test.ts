import { describe, expect, it } from 'vitest'
import type { RandomResult } from '../../shared/game.ts'
import { MAX_SEEN, QUICK_ROLL_PAUSE_MS, notice, quickRollAllowed, startSeen, type Seen } from './randomSeen.ts'

const result = (id: string, at: number): RandomResult => ({ id, at, seat: 'p1', kind: 'coin', text: 'flipped a coin: heads', coin: 'heads' })

/** Feeds states one by one, as the banner sees them, and lists the ids it would show. */
function run(steps: { result: RandomResult | null; connected?: boolean }[], from: Seen = startSeen()) {
  let seen = from
  const shown: string[] = []
  for (const step of steps) {
    const next = notice(seen, step.result, step.connected ?? true)
    seen = next.seen
    if (next.show) shown.push(next.show.id)
  }
  return { seen, shown }
}

describe('notice', () => {
  it('does not show what the first state of a connection already holds', () => {
    expect(run([{ result: result('rr-old', 5_000) }]).shown).toEqual([])
  })

  it('shows a new result after the first state, whatever the times are compared with this browser', () => {
    // Times far in the past or future (a room whose clock differs from the tablet's) still count.
    expect(run([{ result: null }, { result: result('rr-a', 1) }]).shown).toEqual(['rr-a'])
    expect(run([{ result: result('rr-old', 10) }, { result: result('rr-a', 9e15) }]).shown).toEqual(['rr-a'])
  })

  it('shows a result once, even when the same state arrives twice', () => {
    const a = result('rr-a', 100)
    expect(run([{ result: null }, { result: a }, { result: a }, { result: a }]).shown).toEqual(['rr-a'])
  })

  it('does not show an older result that an undo brings back', () => {
    const a = result('rr-a', 100)
    const b = result('rr-b', 200)
    // b shown, then undone back to a (already seen).
    expect(run([{ result: null }, { result: a }, { result: b }, { result: a }]).shown).toEqual(['rr-a', 'rr-b'])
    // An undo back to a result from before this connection: never seen here, but older than the baseline.
    expect(run([{ result: result('rr-x', 50) }, { result: result('rr-y', 60) }, { result: result('rr-w', 40) }]).shown).toEqual(['rr-y'])
  })

  it('does not show a result undone and then brought back by a redo of the same state', () => {
    const a = result('rr-a', 100)
    expect(run([{ result: null }, { result: a }, { result: null }, { result: a }]).shown).toEqual(['rr-a'])
  })

  it('shows a result made at the same time as the last one shown', () => {
    expect(run([{ result: null }, { result: result('rr-a', 100) }, { result: result('rr-b', 100) }]).shown).toEqual(['rr-a', 'rr-b'])
  })

  it('does not replay the last result on a reconnect, and takes the first state after it as the new baseline', () => {
    const a = result('rr-a', 100)
    const b = result('rr-b', 200)
    const c = result('rr-c', 300)
    const { shown } = run([
      { result: null },
      { result: a },
      { result: a, connected: false },
      // Made while this browser was away: the first state of the new connection holds it, so it is old.
      { result: b },
      { result: c },
    ])
    expect(shown).toEqual(['rr-a', 'rr-c'])
  })

  it('shows nothing while disconnected', () => {
    expect(run([{ result: null }, { result: result('rr-a', 100), connected: false }]).shown).toEqual([])
  })

  it('returns the same object when nothing changes, so a render can call it freely', () => {
    const first = run([{ result: result('rr-a', 100) }]).seen
    expect(notice(first, result('rr-a', 100), true).seen).toBe(first)
    expect(notice(first, null, true).seen).toBe(first)
  })

  it('keeps a bounded list of ids', () => {
    let seen = run([{ result: null }]).seen
    for (let i = 0; i < MAX_SEEN * 3; i++) seen = notice(seen, result(`rr-${i}`, i), true).seen
    expect(seen.ids.length).toBe(MAX_SEEN)
    expect(seen.ids.at(-1)).toBe(`rr-${MAX_SEEN * 3 - 1}`)
  })
})

describe('quickRollAllowed', () => {
  it('ignores a second press within the pause, and allows one after it', () => {
    expect(quickRollAllowed(null, 1000)).toBe(true)
    expect(quickRollAllowed(1000, 1000 + QUICK_ROLL_PAUSE_MS - 1)).toBe(false)
    expect(quickRollAllowed(1000, 1000 + QUICK_ROLL_PAUSE_MS)).toBe(true)
  })
})
