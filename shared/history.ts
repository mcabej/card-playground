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
 * Where a change goes when it belongs with an earlier one (every change from one AI request is one
 * undo step): into that earlier entry while it is still the newest, else into a new entry, so undo
 * never wipes out a move someone made in between. `added` is null when the earlier entry was kept.
 */
export function pushOrExtendHistory<T>(
  history: StoredEntry<T>[],
  own: StoredEntry<T> | null,
  value: T,
): { history: StoredEntry<T>[]; dropped: string[]; added: StoredEntry<T> | null } {
  if (own && history.at(-1) === own) return { history, dropped: [], added: null }
  const { history: next, dropped } = pushHistory(history, value)
  return { history: next, dropped, added: next.at(-1)! }
}
