import type { RandomResult } from '../../shared/game.ts'

/**
 * What the result banner has already seen. It never reads this browser's clock: a tablet with a
 * wrong clock would otherwise show old results or hide new ones. Results are compared only with
 * each other, by id and by the room's own `at`.
 */
export interface Seen {
  /** Ids already seen, newest last, at most MAX_SEEN. */
  ids: string[]
  /** The `at` of the newest result seen, or null before any. */
  lastAt: number | null
  /** Waiting for the first state of a connection, which sets what counts as old. */
  waiting: boolean
}

/** Enough to cover any run of undos a player would make; older ones are also caught by `at`. */
export const MAX_SEEN = 50

export const startSeen = (): Seen => ({ ids: [], lastAt: null, waiting: true })

function remember(seen: Seen, result: RandomResult): Seen {
  return {
    ids: [...seen.ids, result.id].slice(-MAX_SEEN),
    lastAt: seen.lastAt === null ? result.at : Math.max(seen.lastAt, result.at),
    waiting: false,
  }
}

/**
 * Takes the newest result in a state and says whether it is news to show. The first state of each
 * connection (practice mode has one) is old news, so opening, reloading or reconnecting never
 * replays a result. After that, a result is new when its id has not been seen and it is not older
 * than the newest one seen, so an undo that brings an older result back, or the same state arriving
 * twice, shows nothing. Returns the same `seen` when nothing changed, so a render can call it freely.
 */
export function notice(seen: Seen, result: RandomResult | null, connected: boolean): { seen: Seen; show: RandomResult | null } {
  if (!connected) return { seen: seen.waiting ? seen : { ...seen, waiting: true }, show: null }
  if (seen.waiting) {
    return { seen: result ? remember(seen, result) : { ...seen, waiting: false }, show: null }
  }
  if (!result || seen.ids.includes(result.id)) return { seen, show: null }
  const fresh = seen.lastAt === null || result.at >= seen.lastAt
  return { seen: remember(seen, result), show: fresh ? result : null }
}

/** A double tap on the quick roll button rolls once. */
export const QUICK_ROLL_PAUSE_MS = 800

/** Whether a press at `now` rolls, given when the last one that did was (null: never). */
export function quickRollAllowed(lastRoll: number | null, now: number): boolean {
  return lastRoll === null || now - lastRoll >= QUICK_ROLL_PAUSE_MS
}
