// A card set: a named list of characters, saved in a browser or exported as a .json file, so
// the cards players write outlive the room. The same shape is used for both.

import {
  CHARACTER_LIMITS,
  cleanSetName,
  cleanStoredCharacter,
  MAX_CHARACTERS,
  type CharacterDef,
  type CharacterEdit,
} from './game.ts'

export const CARD_SET_FORMAT = 'card-playground-set'
export const CARD_SET_VERSION = 1

export interface CardSet {
  format: typeof CARD_SET_FORMAT
  version: typeof CARD_SET_VERSION
  name: string
  /** No ids: a loaded set gets fresh ones, so it never clashes with the game it lands in. */
  characters: CharacterEdit[]
}

export type CardSetResult = { ok: true; set: CardSet } | { ok: false; error: string }

/** A card set of the game's characters, in the order the game lists them. */
export function makeCardSet(name: string, defs: CharacterDef[]): CardSet {
  return {
    format: CARD_SET_FORMAT,
    version: CARD_SET_VERSION,
    name: cleanSetName(name),
    characters: defs.map(({ name, role, hp, trait, abilities }) => ({
      name,
      role,
      hp,
      trait,
      abilities: abilities.map(({ name, cost, text }) => ({ name, cost, text })),
    })),
  }
}

/** Reads a card set from a file's text. Never throws: bad input gives a short error to show. */
export function parseCardSet(text: string): CardSetResult {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return fail('This file is not a card set')
  }
  return readCardSet(value)
}

/** Checks a card set from anywhere (a file, browser storage). Never throws. */
export function readCardSet(value: unknown): CardSetResult {
  if (!isRecord(value) || value.format !== CARD_SET_FORMAT) return fail('This file is not a card set')
  if (typeof value.version === 'number' && value.version > CARD_SET_VERSION) {
    return fail('This card set was made by a newer version of the playground')
  }
  if (value.version !== CARD_SET_VERSION) return fail('This file is not a card set')
  const list = value.characters
  if (!Array.isArray(list) || list.length === 0) return fail('This card set has no characters')
  if (list.length > MAX_CHARACTERS) {
    return fail(`This card set has ${list.length} characters. A game holds up to ${MAX_CHARACTERS}.`)
  }
  const characters: CharacterEdit[] = []
  for (const [i, item] of list.entries()) {
    // Name the character too when it has a name, so the player can find it in the file.
    // On one line, as the message shows it.
    const named = isRecord(item) ? cleanSetName(item.name).slice(0, CHARACTER_LIMITS.name).trim() : ''
    const subject = `Character ${i + 1}${named ? ` (${named})` : ''}`
    const problem = characterProblem(item)
    if (problem) return fail(`${subject} ${problem}`)
    // A hand-written file may leave out an empty trait or ability list. A set saved before names were
    // single lines still loads: its names are cleaned, and one that cleans to nothing gets a plain name.
    const def = isRecord(item) ? cleanStoredCharacter({ ...item, trait: item.trait ?? '', abilities: item.abilities ?? [] }, i) : null
    if (!def) return fail(`${subject} is not a valid character`)
    characters.push(def)
  }
  return { ok: true, set: { format: CARD_SET_FORMAT, version: CARD_SET_VERSION, name: cleanSetName(value.name), characters } }
}

/** What is wrong with one character, as the end of a sentence ("has no name"), or null. */
function characterProblem(value: unknown): string | null {
  if (!isRecord(value)) return 'is not a character'
  const limits = CHARACTER_LIMITS
  const name = textProblem(value.name, limits.name, 'name')
  if (name) return name
  const role = textProblem(value.role, limits.role, 'role')
  if (role) return role
  if (!isIntBetween(value.hp, 1, limits.hp)) return `needs HP from 1 to ${limits.hp}`
  if (value.trait !== undefined) {
    if (typeof value.trait !== 'string') return 'has a trait that is not text'
    if (value.trait.trim().length > limits.text) return `has a trait longer than ${limits.text} letters`
  }
  if (value.abilities === undefined) return null
  if (!Array.isArray(value.abilities)) return 'has abilities that are not a list'
  if (value.abilities.length > limits.abilities) return `has more than ${limits.abilities} abilities`
  for (const [i, ability] of value.abilities.entries()) {
    const which = `ability ${i + 1}`
    if (!isRecord(ability)) return `has a broken ${which}`
    const abilityName = textProblem(ability.name, limits.name, 'name')
    if (abilityName) return `has an ${which} that ${abilityName}`
    if (!isIntBetween(ability.cost, 0, limits.cost)) return `has an ${which} that needs a cost from 0 to ${limits.cost}`
    if (typeof ability.text !== 'string') return `has an ${which} with no text`
    if (ability.text.trim().length > limits.text) return `has an ${which} with text longer than ${limits.text} letters`
  }
  return null
}

/** "has no name", "has a name longer than 30 letters", or null when the text is fine. */
function textProblem(value: unknown, max: number, field: string): string | null {
  if (typeof value !== 'string' || !value.trim()) return `has no ${field}`
  if (value.trim().length > max) return `has a ${field} longer than ${max} letters`
  return null
}

/** A file name for an exported set: its name with only safe characters, or "card-set". */
export function cardSetFileName(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return `${base || 'card-set'}.json`
}

function fail(error: string): CardSetResult {
  return { ok: false, error }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isIntBetween(value: unknown, min: number, max: number): boolean {
  return Number.isInteger(value) && (value as number) >= min && (value as number) <= max
}
