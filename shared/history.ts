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

/**
 * The game an undo goes back to: the older snapshot, but with card ids carrying on from the newest
 * game. Otherwise a card made after the undo could get the id of a card made before it, and a stale
 * move from the other browser, sent before it heard of the undo, could hit the wrong card.
 */
export function restoreSnapshot<T extends { nextId: number }>(current: T, snapshot: T): T {
  return snapshot.nextId >= current.nextId ? snapshot : { ...snapshot, nextId: current.nextId }
}

/**
 * The game a room wakes up with, its nextId lifted past every stored snapshot's. A room saved before
 * nextId stopped going back can have a live nextId below an older snapshot's, and would hand out an
 * id that a card already had.
 */
export function liftNextId<T extends { nextId: number }>(game: T, snapshots: { nextId: number }[]): T {
  const highest = Math.max(game.nextId, ...snapshots.map((snapshot) => snapshot.nextId))
  return highest === game.nextId ? game : { ...game, nextId: highest }
}
