// A game room's undo history, kept in storage one entry per key. A single value holding every
// snapshot could pass the storage limit on one value, and would be rewritten on every move.

/** How many moves back a room keeps. */
export const MAX_HISTORY = 30

export const HISTORY_PREFIX = 'history:'

/**
 * Most a SQLite-backed Durable Object stores under one key, key and value together:
 * https://developers.cloudflare.com/durable-objects/platform/limits/
 */
export const STORAGE_VALUE_LIMIT = 8 * 1024 * 1024

/** A history entry and the storage key it lives under. */
export interface StoredEntry<T> {
  key: string
  value: T
}

/** Zero-padded, so storage's sorted key order is also the order the entries were made in. */
export function historyKey(seq: number): string {
  return HISTORY_PREFIX + String(seq).padStart(10, '0')
}

/**
 * Adds an entry after the newest one and drops the oldest past MAX_HISTORY. Returns the new list
 * (the added entry is its last item) and the keys of the dropped entries, to delete from storage.
 */
export function pushHistory<T>(history: StoredEntry<T>[], value: T): { history: StoredEntry<T>[]; dropped: string[] } {
  const last = history.at(-1)
  const seq = last ? Number(last.key.slice(HISTORY_PREFIX.length)) + 1 : 1
  const next = [...history, { key: historyKey(seq), value }]
  const dropped = next.splice(0, Math.max(0, next.length - MAX_HISTORY)).map((entry) => entry.key)
  return { history: next, dropped }
}

/** Keys for a history saved as one list by an older version, oldest first. */
export function keyLegacyHistory<T>(list: T[]): StoredEntry<T>[] {
  return list.slice(-MAX_HISTORY).map((value, i) => ({ key: historyKey(i + 1), value }))
}

/** The counters undo never takes back: card ids, and the highest game number given out. */
interface Counters {
  nextId: number
  /** Missing on a snapshot stored before games were counted. */
  lastGameNumber?: number
}

/** `game` with each counter at least the highest of `others`'. The same object when none is higher. */
function liftCounters<T extends Counters>(game: T, others: Counters[]): T {
  const nextId = Math.max(game.nextId, ...others.map((other) => other.nextId))
  const lastGameNumber = Math.max(game.lastGameNumber ?? 0, ...others.map((other) => other.lastGameNumber ?? 0))
  if (nextId === game.nextId && lastGameNumber === (game.lastGameNumber ?? 0)) return game
  return { ...game, nextId, ...(lastGameNumber > 0 ? { lastGameNumber } : {}) }
}

/**
 * The game an undo goes back to: the older snapshot, but with card ids and game numbers carrying on
 * from the newest game. Otherwise a card made after the undo could get the id of a card made before
 * it, and a stale move from the other browser, sent before it heard of the undo, could hit the wrong
 * card; and a game started after undoing a new game could reuse the abandoned game's number.
 */
export function restoreSnapshot<T extends Counters>(current: T, snapshot: T): T {
  return liftCounters(snapshot, [current])
}

/**
 * The game a room wakes up with, its counters lifted past every stored snapshot's. A room saved
 * before nextId stopped going back can have a live nextId below an older snapshot's, and would hand
 * out an id that a card already had.
 */
export function liftNextId<T extends Counters>(game: T, snapshots: Counters[]): T {
  return liftCounters(game, snapshots)
}
