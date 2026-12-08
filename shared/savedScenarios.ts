// The list of saved scenarios, for a room (kept in its storage) and for practice mode (kept in the
// browser). Only names and dates: each scenario's contents live under a key of their own, so the list
// is cheap to read and send, and never holds a hidden card.

import { CARD_SET_NAME_MAX, cleanScenarioName, SEATS, type Seat } from './game.ts'

/** What players see of a saved scenario. Never its contents. */
export interface SavedScenarioInfo {
  id: string
  name: string
  /** When it was saved, in ms since 1970. */
  savedAt: number
  /** Which seat saved it. Missing in practice mode, where one person plays both. */
  by?: Seat
}

/**
 * Most scenarios a room or a browser keeps. A worst-case scenario is about a million characters, so
 * ten of them are about 20 MB in a room, far under a Durable Object's storage, while a browser's
 * storage (about 5 MB) only fits ten of the usual, much smaller ones.
 */
export const MAX_SAVED_SCENARIOS = 10

/** Longest name: the most a scenario file keeps of one. */
export const SCENARIO_NAME_MAX = CARD_SET_NAME_MAX

/** Longest name a browser may send. Longer than the limit, so a long name is refused with a reason, not dropped. */
export const MAX_SENT_SCENARIO_NAME = 200

/** Storage key of the list (names and dates only). */
export const SAVED_SCENARIOS_KEY = 'scenarios'
/** Each scenario's contents are stored under this prefix and its id. */
export const SAVED_SCENARIO_PREFIX = 'scenario:'

export function savedScenarioKey(id: string): string {
  return SAVED_SCENARIO_PREFIX + id
}

const SAVED_ID = /^sc-[a-z0-9]{8,32}$/

export function isSavedScenarioId(value: unknown): value is string {
  return typeof value === 'string' && SAVED_ID.test(value)
}

/** A new random id. getRandomValues also works on a plain-http LAN address (an iPad in dev). */
export function newSavedScenarioId(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789'
  return 'sc-' + Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) => alphabet[byte % alphabet.length]).join('')
}

export type SavedListChange = { ok: true; list: SavedScenarioInfo[] } | { ok: false; error: string }

/** The cleaned name, or why it can't be used. */
function checkName(list: SavedScenarioInfo[], value: unknown, exceptId?: string): { name: string } | { error: string } {
  const name = cleanScenarioName(value)
  if (!name) {
    const tooLong = typeof value === 'string' && value.trim().length > SCENARIO_NAME_MAX
    return { error: tooLong ? `A scenario name can be up to ${SCENARIO_NAME_MAX} characters.` : 'Give the scenario a name.' }
  }
  if (list.some((saved) => saved.id !== exceptId && saved.name.toLowerCase() === name.toLowerCase())) {
    return { error: `There is already a scenario called "${name}". Pick another name, or delete that one first.` }
  }
  return { name }
}

/** Checks the name and the cap before the table is turned into a scenario. Returns the name to save under. */
export function checkNewSaved(list: SavedScenarioInfo[], name: unknown): { ok: true; name: string } | { ok: false; error: string } {
  if (list.length >= MAX_SAVED_SCENARIOS) {
    return { ok: false, error: `There are already ${MAX_SAVED_SCENARIOS} saved scenarios. Delete one to save another.` }
  }
  const checked = checkName(list, name)
  return 'error' in checked ? { ok: false, error: checked.error } : { ok: true, name: checked.name }
}

/** The list with a new scenario added, newest first. */
export function addSaved(list: SavedScenarioInfo[], info: SavedScenarioInfo): SavedListChange {
  const checked = checkNewSaved(list, info.name)
  if (!checked.ok) return checked
  if (list.some((saved) => saved.id === info.id)) return { ok: false, error: 'Something went wrong. Try again.' }
  return { ok: true, list: [{ ...info, name: checked.name }, ...list] }
}

export function renameSaved(list: SavedScenarioInfo[], id: string, name: unknown): SavedListChange {
  if (!list.some((saved) => saved.id === id)) return gone()
  const checked = checkName(list, name, id)
  if ('error' in checked) return { ok: false, error: checked.error }
  return { ok: true, list: list.map((saved) => (saved.id === id ? { ...saved, name: checked.name } : saved)) }
}

export function removeSaved(list: SavedScenarioInfo[], id: string): SavedListChange {
  if (!list.some((saved) => saved.id === id)) return gone()
  return { ok: true, list: list.filter((saved) => saved.id !== id) }
}

/** What a player is told when a request worked, in a room and in practice alike. */
export const SAVED_DONE = {
  saved: (name: string) => `Saved "${name}".`,
  loaded: (name: string) => `Loaded "${name}".`,
  renamed: (name: string) => `Renamed to "${name}".`,
  deleted: (name: string) => `Deleted "${name}".`,
}

/**
 * Whether a room's answer is for the request still waiting. Requests are numbered, so a late answer
 * to one that timed out is never taken for the answer to a newer one.
 */
export function isAnswerTo(waiting: number | null, answer: { request?: number }): boolean {
  return waiting !== null && answer.request === waiting
}

/** What a player is told when the scenario they asked for was deleted meanwhile (say, by the other player). */
export const SAVED_GONE = 'That scenario is not saved any more.'

/**
 * The scenario a load or delete is for, if it still has the name the player confirmed. The other
 * player can rename it while the confirmation is open and before this browser hears of it, and the
 * id alone would then load or delete something the player never read. Names compare exactly (after
 * cleaning), so a rename that only changes the case still counts as a rename, as the sheet sees it.
 * A request without a name (an older browser) goes on the id alone.
 */
export function findConfirmed(
  list: SavedScenarioInfo[],
  id: string,
  confirmed: string | undefined,
  verb: 'Load' | 'Delete',
): { ok: true; info: SavedScenarioInfo } | { ok: false; error: string } {
  const info = list.find((saved) => saved.id === id)
  if (!info) return { ok: false, error: SAVED_GONE }
  if (confirmed === undefined) return { ok: true, info }
  if (sameConfirmedName(info.name, confirmed)) return { ok: true, info }
  const name = cleanScenarioName(confirmed) ?? confirmed.trim()
  return { ok: false, error: `"${name}" is now called "${info.name}". Tap ${verb} again if you still want to.` }
}

/**
 * Whether a saved scenario still has the name a player confirmed: exactly, after the cleaning both
 * the browser and the room apply. The room, practice mode and the sheet all ask this, so they agree.
 */
export function sameConfirmedName(stored: string, confirmed: string): boolean {
  return (cleanScenarioName(confirmed) ?? confirmed.trim()) === stored
}

function gone(): SavedListChange {
  return { ok: false, error: SAVED_GONE }
}

/** A stored list, skipping anything that doesn't read as an entry (say, edited by hand in a browser). */
export function readSavedList(value: unknown): SavedScenarioInfo[] {
  if (!Array.isArray(value)) return []
  const ids = new Set<string>()
  // Save and rename keep names unique in any case; a damaged list keeps the first (newest) of a name.
  const names = new Set<string>()
  return value
    .flatMap((item): SavedScenarioInfo[] => {
      if (typeof item !== 'object' || item === null) return []
      const { id, name, savedAt, by } = item as Record<string, unknown>
      const clean = cleanScenarioName(name)
      if (!isSavedScenarioId(id) || ids.has(id) || !clean || names.has(clean.toLowerCase())) return []
      if (typeof savedAt !== 'number' || !Number.isFinite(savedAt)) return []
      ids.add(id)
      names.add(clean.toLowerCase())
      const seat = SEATS.find((s) => s === by)
      return [{ id, name: clean, savedAt, ...(seat ? { by: seat } : {}) }]
    })
    .slice(0, MAX_SAVED_SCENARIOS)
}
