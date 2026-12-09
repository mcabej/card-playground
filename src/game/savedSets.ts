import { useCallback, useState } from 'react'
import { readCardSet, type CardSet } from '../../shared/cardSet.ts'

// Card sets saved in this browser only, so the cards players write outlive a room.
// Storage can be blocked (private browsing) or full, so every access is wrapped.

const STORAGE_KEY = 'playground.cardSets'

/** Saved sets, skipping any entry that no longer reads as a card set. */
function readAll(): CardSet[] {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '[]')
    if (!Array.isArray(value)) return []
    return value.flatMap((item) => {
      const result = readCardSet(item)
      return result.ok ? [result.set] : []
    })
  } catch {
    return []
  }
}

/** Returns false when the browser would not store it. */
function writeAll(sets: CardSet[]): boolean {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(sets))
    return true
  } catch {
    return false
  }
}

/** Two names are the same set when they differ only in capitals. */
export const sameSetName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

export function useSavedSets() {
  const [sets, setSets] = useState(readAll)

  /** Saves a set, replacing one with the same name. Returns false when storage is blocked or full. */
  const save = useCallback((set: CardSet): boolean => {
    // Read again first, so a set saved in another tab meanwhile isn't lost.
    const others = readAll().filter((saved) => !sameSetName(saved.name, set.name))
    const next = [...others, set].sort((a, b) => a.name.localeCompare(b.name))
    if (!writeAll(next)) return false
    setSets(next)
    return true
  }, [])

  const remove = useCallback((name: string): boolean => {
    const next = readAll().filter((saved) => !sameSetName(saved.name, name))
    if (!writeAll(next)) return false
    setSets(next)
    return true
  }, [])

  return { sets, save, remove }
}
