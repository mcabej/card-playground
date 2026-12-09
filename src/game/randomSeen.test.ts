import { describe, expect, it } from 'vitest'
import type { RandomResult } from '../../shared/game.ts'
import { QUICK_ROLL_PAUSE_MS, dismissBanner, followBanner, notice, quickRollAllowed, startBanner, startSeen, type Banner, type Seen, type Table } from './randomSeen.ts'

// `at` is the clock of whoever made it, so each test gives times that would mislead an order by clock.
const result = (id: string, n: number, at = 0): RandomResult => ({ id, n, at, seat: 'p1', kind: 'coin', text: 'flipped a coin: heads', coin: 'heads' })

/**
 * A table as the banner sees it. `nextId` defaults to just past the result, as right after a roll;
 * a test gives it where the table has moved on (a new game, an undo, which never takes it back).
 */
const table = (lastRandom: RandomResult | null, nextId = (lastRandom?.n ?? 0) + 1): Table => ({ lastRandom, nextId })

type Step = { table: Table; connected?: boolean }

/** Feeds states one by one, as the banner sees them, and lists the ids it would show. */
function run(steps: Step[], from: Seen = startSeen()) {
  let seen = from
  const shown: string[] = []
  for (const step of steps) {
    const next = notice(seen, step.table, step.connected ?? true)
    seen = next.seen
    if (next.show) shown.push(next.show.id)
  }
  return { seen, shown }
}

describe('notice', () => {
  it('does not show what the first state of a connection already holds', () => {
    expect(run([{ table: table(result('rr-old', 5)) }]).shown).toEqual([])
  })

  it('shows a new result after the first state', () => {
    expect(run([{ table: table(null, 1) }, { table: table(result('rr-a', 1)) }]).shown).toEqual(['rr-a'])
    expect(run([{ table: table(result('rr-old', 10)) }, { table: table(result('rr-a', 11)) }]).shown).toEqual(['rr-a'])
  })

  it('shows a new result made on a clock set back, so no roll is swallowed', () => {
    const a = result('rr-a', 10, 9_000_000)
    const b = result('rr-b', 11, 9_000_000 - 3_600_000)
    const c = result('rr-c', 12, 1)
    expect(run([{ table: table(null, 10) }, { table: table(a) }, { table: table(b) }, { table: table(c) }]).shown).toEqual(['rr-a', 'rr-b', 'rr-c'])
  })

  it('shows a result once, even when the same state arrives twice', () => {
    const a = result('rr-a', 10)
    expect(run([{ table: table(null, 10) }, { table: table(a) }, { table: table(a) }, { table: table(a) }]).shown).toEqual(['rr-a'])
  })

  it('does not show an older result that an undo brings back, whatever its clock says', () => {
    const a = result('rr-a', 10, 500)
    const b = result('rr-b', 11, 100)
    // b shown, then undone back to a (already seen); nextId stays past b.
    expect(run([{ table: table(null, 10) }, { table: table(a) }, { table: table(b) }, { table: table(a, 12) }]).shown).toEqual(['rr-a', 'rr-b'])
    // An undo back to a result from before this connection: never seen here, but below the baseline.
    expect(run([{ table: table(result('rr-x', 50)) }, { table: table(result('rr-y', 60)) }, { table: table(result('rr-w', 40, 9e15), 61) }]).shown).toEqual(['rr-y'])
  })

  it('does not show a result undone and then brought back by a redo of the same state', () => {
    const a = result('rr-a', 10)
    expect(run([{ table: table(null, 10) }, { table: table(a) }, { table: table(null, 11) }, { table: table(a) }]).shown).toEqual(['rr-a'])
  })

  it('does not replay the last result on a reconnect, and takes the first state after it as the new baseline', () => {
    const a = result('rr-a', 10)
    const b = result('rr-b', 20)
    const c = result('rr-c', 30)
    const { shown } = run([
      { table: table(null, 10) },
      { table: table(a) },
      { table: table(a), connected: false },
      // Made while this browser was away: the first state of the new connection holds it, so it is old.
      { table: table(b) },
      { table: table(c) },
    ])
    expect(shown).toEqual(['rr-a', 'rr-c'])
  })

  it('shows the rolls of a room that expired and started over while this tab was away, however low their numbers', () => {
    const { shown } = run([
      { table: table(null, 50) },
      { table: table(result('rr-a', 57)) },
      { table: table(result('rr-a', 57)), connected: false },
      // A fresh room: nextId starts low again, and its first roll is at or above it.
      { table: table(null, 20) },
      { table: table(result('rr-new1', 20)) },
      { table: table(result('rr-new2', 21)) },
    ])
    expect(shown).toEqual(['rr-a', 'rr-new1', 'rr-new2'])
  })

  it('does not replay a roll after a reconnect to an empty new game that is then undone', () => {
    const r57 = result('rr-57', 57)
    const { shown } = run([
      { table: table(null, 50) },
      { table: table(r57) },
      // A new game (its cards take ids 58 to 67), roll 68, then 68 undone: nextId stays at 69.
      { table: table(null, 68) },
      { table: table(result('rr-68', 68)) },
      { table: table(null, 69), connected: false },
      // Back to the empty new game: no roll in it, but nextId says everything before is old.
      { table: table(null, 69) },
      // The new game undone: roll 57 is the newest again.
      { table: table(r57, 69) },
    ])
    expect(shown).toEqual(['rr-57', 'rr-68'])
  })

  it('does not replay a roll after a reconnect to an older roll the other seat undid back to', () => {
    const r56 = result('rr-56', 56)
    const r57 = result('rr-57', 57)
    const { shown } = run([
      { table: table(null, 50) },
      { table: table(r56) },
      { table: table(r57) },
      { table: table(r57), connected: false },
      // The other seat undid 57 while this tab was away: 56 is the newest, nextId still past 57.
      { table: table(r56, 58) },
      // A redo-like return of 57 (the same state again): nothing.
      { table: table(r57) },
    ])
    expect(shown).toEqual(['rr-56', 'rr-57'])
  })

  it('never shows a result numbered 0 (stored before numbering), whatever the baseline', () => {
    // A room whose table has no result, and whose undo brings back an unnumbered roll.
    expect(run([{ table: table(null, 0) }, { table: table(result('rr-legacy', 0), 0) }]).shown).toEqual([])
    expect(run([{ table: table(null, 30) }, { table: table(result('rr-a', 31)) }, { table: table(result('rr-old', 0), 32) }]).shown).toEqual(['rr-a'])
  })

  it('shows nothing while disconnected', () => {
    expect(run([{ table: table(null, 10) }, { table: table(result('rr-a', 10)), connected: false }]).shown).toEqual([])
  })

  it('returns the same object when nothing changes, so a render can call it freely', () => {
    const first = run([{ table: table(result('rr-a', 10)) }]).seen
    expect(notice(first, table(result('rr-a', 10)), true).seen).toBe(first)
    expect(notice(first, table(null, 11), true).seen).toBe(first)
  })
})

describe('followBanner', () => {
  /** Feeds states one by one and lists what the banner holds after each (an id, or null). */
  function shownAfter(steps: (Step & { dismiss?: boolean })[]) {
    let banner: Banner = startBanner()
    return steps.map((step) => {
      if (step.dismiss) banner = dismissBanner(banner)
      banner = followBanner(banner, step.table, step.connected ?? true)
      return banner.shown?.id ?? null
    })
  }

  it('holds a new result until it is dismissed', () => {
    const a = table(result('rr-a', 10))
    expect(shownAfter([{ table: table(null, 10) }, { table: a }, { table: a }, { table: a, dismiss: true }])).toEqual([null, 'rr-a', 'rr-a', null])
  })

  it('drops the result when the connection does, so a later undo back to it does not replay it', () => {
    const a = result('rr-a', 10)
    const b = result('rr-b', 20)
    expect(
      shownAfter([
        { table: table(null, 10) },
        { table: table(a) },
        { table: table(a), connected: false },
        // Back with b, rolled while away: the baseline, not shown.
        { table: table(b) },
        // The other player undoes b: a is the newest again, but its banner is long over.
        { table: table(a, 21) },
      ]),
    ).toEqual([null, 'rr-a', null, null, null])
  })

  it('drops the result once it stops being the newest, so an undo back to it does not replay it', () => {
    const a = result('rr-a', 10)
    const b = result('rr-b', 20)
    // a shown, b rolled (shown instead), b undone: a is not shown again.
    expect(shownAfter([{ table: table(null, 10) }, { table: table(a) }, { table: table(b) }, { table: table(a, 21) }])).toEqual([null, 'rr-a', 'rr-b', null])
    // a undone (nothing), then the same state again by a redo: still nothing.
    expect(shownAfter([{ table: table(null, 10) }, { table: table(a) }, { table: table(null, 11) }, { table: table(a) }])).toEqual([null, 'rr-a', null, null])
  })

  it('returns the same object when nothing changes', () => {
    const a = table(result('rr-a', 10))
    let banner = followBanner(startBanner(), table(null, 10), true)
    banner = followBanner(banner, a, true)
    expect(followBanner(banner, a, true)).toBe(banner)
  })
})

describe('quickRollAllowed', () => {
  it('ignores a second press within the pause, and allows one after it', () => {
    expect(quickRollAllowed(null, 1000)).toBe(true)
    expect(quickRollAllowed(1000, 1000 + QUICK_ROLL_PAUSE_MS - 1)).toBe(false)
    expect(quickRollAllowed(1000, 1000 + QUICK_ROLL_PAUSE_MS)).toBe(true)
  })
})
