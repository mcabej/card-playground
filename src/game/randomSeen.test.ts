import { describe, expect, it } from 'vitest'
import type { RandomResult } from '../../shared/game.ts'
import { QUICK_ROLL_PAUSE_MS, dismissBanner, followBanner, notice, quickRollAllowed, startBanner, startSeen, type Banner, type Seen } from './randomSeen.ts'

// `at` is the clock of whoever made it, so each test gives times that would mislead an order by clock.
const result = (id: string, n: number, at = 0): RandomResult => ({ id, n, at, seat: 'p1', kind: 'coin', text: 'flipped a coin: heads', coin: 'heads' })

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
    expect(run([{ result: result('rr-old', 5) }]).shown).toEqual([])
  })

  it('shows a new result after the first state', () => {
    expect(run([{ result: null }, { result: result('rr-a', 1) }]).shown).toEqual(['rr-a'])
    expect(run([{ result: result('rr-old', 10) }, { result: result('rr-a', 11) }]).shown).toEqual(['rr-a'])
  })

  it('shows a new result made on a clock set back, so no roll is swallowed', () => {
    const a = result('rr-a', 10, 9_000_000)
    const b = result('rr-b', 11, 9_000_000 - 3_600_000)
    const c = result('rr-c', 12, 1)
    expect(run([{ result: null }, { result: a }, { result: b }, { result: c }]).shown).toEqual(['rr-a', 'rr-b', 'rr-c'])
  })

  it('shows a result once, even when the same state arrives twice', () => {
    const a = result('rr-a', 10)
    expect(run([{ result: null }, { result: a }, { result: a }, { result: a }]).shown).toEqual(['rr-a'])
  })

  it('does not show an older result that an undo brings back, whatever its clock says', () => {
    const a = result('rr-a', 10, 500)
    const b = result('rr-b', 11, 100)
    // b shown, then undone back to a (already seen).
    expect(run([{ result: null }, { result: a }, { result: b }, { result: a }]).shown).toEqual(['rr-a', 'rr-b'])
    // An undo back to a result from before this connection: never seen here, but older than the baseline.
    expect(run([{ result: result('rr-x', 50) }, { result: result('rr-y', 60) }, { result: result('rr-w', 40, 9e15) }]).shown).toEqual(['rr-y'])
  })

  it('does not show a result undone and then brought back by a redo of the same state', () => {
    const a = result('rr-a', 10)
    expect(run([{ result: null }, { result: a }, { result: null }, { result: a }]).shown).toEqual(['rr-a'])
  })

  it('treats a stored result from before results were numbered (0) as old', () => {
    expect(run([{ result: null }, { result: result('rr-a', 5) }, { result: result('rr-old', 0) }]).shown).toEqual(['rr-a'])
  })

  it('does not replay the last result on a reconnect, and takes the first state after it as the new baseline', () => {
    const a = result('rr-a', 10)
    const b = result('rr-b', 20)
    const c = result('rr-c', 30)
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

  it('takes the first state of a new connection as the mark, even when it is lower (the room expired and started over)', () => {
    const { shown } = run([
      { result: null },
      { result: result('rr-a', 57) },
      { result: null, connected: false },
      // A fresh room: its numbers start low again.
      { result: result('rr-new1', 20) },
      { result: result('rr-new2', 21) },
      { result: result('rr-new3', 22) },
    ])
    expect(shown).toEqual(['rr-a', 'rr-new2', 'rr-new3'])
    // A fresh room with no result yet: its first roll shows, however low.
    expect(run([{ result: null }, { result: result('rr-a', 57) }, { result: null, connected: false }, { result: null }, { result: result('rr-b', 3) }]).shown).toEqual(['rr-a', 'rr-b'])
  })

  it('still shows nothing on a reconnect followed by an undo back to an older result', () => {
    const { shown } = run([
      { result: null },
      { result: result('rr-x', 10) },
      { result: result('rr-x', 10), connected: false },
      { result: result('rr-y', 11) },
      { result: result('rr-x', 10) },
    ])
    expect(shown).toEqual(['rr-x'])
  })

  it('never shows a result numbered 0 (stored before numbering), even before any mark', () => {
    // A room whose table has no result, and whose undo brings back an unnumbered roll.
    expect(run([{ result: null }, { result: result('rr-legacy', 0) }]).shown).toEqual([])
  })

  it('shows nothing while disconnected', () => {
    expect(run([{ result: null }, { result: result('rr-a', 10), connected: false }]).shown).toEqual([])
  })

  it('returns the same object when nothing changes, so a render can call it freely', () => {
    const first = run([{ result: result('rr-a', 10) }]).seen
    expect(notice(first, result('rr-a', 10), true).seen).toBe(first)
    expect(notice(first, null, true).seen).toBe(first)
  })
})

describe('followBanner', () => {
  /** Feeds states one by one and lists what the banner holds after each (an id, or null). */
  function shownAfter(steps: { result: RandomResult | null; connected?: boolean; dismiss?: boolean }[]) {
    let banner: Banner = startBanner()
    return steps.map((step) => {
      if (step.dismiss) banner = dismissBanner(banner)
      banner = followBanner(banner, step.result, step.connected ?? true)
      return banner.shown?.id ?? null
    })
  }

  it('holds a new result until it is dismissed', () => {
    const a = result('rr-a', 10)
    expect(shownAfter([{ result: null }, { result: a }, { result: a }, { result: a, dismiss: true }])).toEqual([null, 'rr-a', 'rr-a', null])
  })

  it('drops the result when the connection does, so a later undo back to it does not replay it', () => {
    const a = result('rr-a', 10)
    const b = result('rr-b', 20)
    expect(
      shownAfter([
        { result: null },
        { result: a },
        { result: a, connected: false },
        // Back with b, rolled while away: the baseline, not shown.
        { result: b },
        // The other player undoes b: a is the newest again, but its banner is long over.
        { result: a },
      ]),
    ).toEqual([null, 'rr-a', null, null, null])
  })

  it('drops the result once it stops being the newest, so an undo back to it does not replay it', () => {
    const a = result('rr-a', 10)
    const b = result('rr-b', 20)
    // a shown, b rolled (shown instead), b undone: a is not shown again.
    expect(shownAfter([{ result: null }, { result: a }, { result: b }, { result: a }])).toEqual([null, 'rr-a', 'rr-b', null])
    // a undone (nothing), then the same state again by a redo: still nothing.
    expect(shownAfter([{ result: null }, { result: a }, { result: null }, { result: a }])).toEqual([null, 'rr-a', null, null])
  })

  it('returns the same object when nothing changes', () => {
    const a = result('rr-a', 10)
    let banner = followBanner(startBanner(), null, true)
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
