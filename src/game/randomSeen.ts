import type { RandomResult } from '../../shared/game.ts'

/**
 * What the result banner has already seen. Results are ordered by their number `n`, which only goes
 * up, not by `at`: that is the clock of whoever made it (in practice mode this device's), and a
 * clock set back would otherwise hide every new result until it caught up.
 */
export interface Seen {
  /** The number of the newest result seen on this connection, or null before any. */
  lastN: number | null
  /** Waiting for the first state of a connection, which sets what counts as old. */
  waiting: boolean
}

export const startSeen = (): Seen => ({ lastN: null, waiting: true })

/**
 * Takes the newest result in a state and says whether it is news to show. The first state of each
 * connection (practice mode has one) is old news, so opening, reloading or reconnecting never
 * replays a result, and its number is the mark from then on. After that, a result is new when its
 * number is above every one seen on this connection, so an undo
 * that brings an older result back, or the same state arriving twice, shows nothing, and a result
 * made later always shows. Returns the same `seen` when nothing changed, so a render can call it freely.
 */
export function notice(seen: Seen, result: RandomResult | null, connected: boolean): { seen: Seen; show: RandomResult | null } {
  if (!connected) return { seen: seen.waiting ? seen : { ...seen, waiting: true }, show: null }
  if (seen.waiting) {
    // The mark starts over with each connection: the room may have expired meanwhile and be counting from low again.
    return { seen: { lastN: result ? result.n : null, waiting: false }, show: null }
  }
  // 0 is a result stored before results were numbered: old, whatever the mark.
  if (!result || result.n === 0 || (seen.lastN !== null && result.n <= seen.lastN)) return { seen, show: null }
  return { seen: { lastN: result.n, waiting: false }, show: result }
}

/** The banner: what it has seen, and the result it is showing, if any. */
export interface Banner {
  seen: Seen
  shown: RandomResult | null
}

export const startBanner = (): Banner => ({ seen: startSeen(), shown: null })

/**
 * The banner after a new state. A result stays up only while the connection is up and it is the
 * table's newest: once it goes, it is over for good, so an undo that makes it the newest again
 * can't bring it back with a fresh timer. Returns the same banner when nothing changed.
 */
export function followBanner(banner: Banner, result: RandomResult | null, connected: boolean): Banner {
  const next = notice(banner.seen, result, connected)
  const still = banner.shown && connected && result?.id === banner.shown.id ? banner.shown : null
  const shown = next.show ?? still
  if (next.seen === banner.seen && shown === banner.shown) return banner
  return { seen: next.seen, shown }
}

/** Tapped away or timed out. */
export const dismissBanner = (banner: Banner): Banner => (banner.shown ? { ...banner, shown: null } : banner)

/** A double tap on the quick roll button rolls once. */
export const QUICK_ROLL_PAUSE_MS = 800

/** Whether a press at `now` rolls, given when the last one that did was (null: never). */
export function quickRollAllowed(lastRoll: number | null, now: number): boolean {
  return lastRoll === null || now - lastRoll >= QUICK_ROLL_PAUSE_MS
}
