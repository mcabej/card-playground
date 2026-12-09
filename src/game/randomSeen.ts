import type { GameState, RandomResult } from '../../shared/game.ts'

/** What the banner reads of a table. */
export type Table = Pick<GameState, 'lastRandom' | 'nextId'>

/**
 * What the result banner has already seen. Results are ordered by their number `n`, which only goes
 * up, not by `at`: that is the clock of whoever made it (in practice mode this device's), and a
 * clock set back would otherwise hide every new result until it caught up.
 */
export interface Seen {
  /** Results numbered at or below this are old news on this connection. */
  mark: number
  /** Waiting for the first state of a connection, which sets the mark. */
  waiting: boolean
}

export const startSeen = (): Seen => ({ mark: 0, waiting: true })

/**
 * Takes a table and says whether its newest result is news to show. The first state of each
 * connection (practice mode has one) is old news, and sets the mark to its `nextId - 1`: undo never
 * takes `nextId` back, so every result made before this connection is numbered below it and every
 * one made after at or above it, whatever the table shows now (an empty new game, an older roll an
 * undo brought back, a room that expired and started counting from low again). After that, a result
 * shows when it is above the mark, and then becomes the mark, so it shows once and an undo back to
 * an older one shows nothing. 0 (stored before results were numbered) never shows. Returns the same
 * `seen` when nothing changed, so a render can call it freely.
 */
export function notice(seen: Seen, table: Table, connected: boolean): { seen: Seen; show: RandomResult | null } {
  if (!connected) return { seen: seen.waiting ? seen : { ...seen, waiting: true }, show: null }
  if (seen.waiting) return { seen: { mark: table.nextId - 1, waiting: false }, show: null }
  const result = table.lastRandom
  if (!result || result.n === 0 || result.n <= seen.mark) return { seen, show: null }
  return { seen: { mark: result.n, waiting: false }, show: result }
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
export function followBanner(banner: Banner, table: Table, connected: boolean): Banner {
  const result = table.lastRandom
  const next = notice(banner.seen, table, connected)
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
