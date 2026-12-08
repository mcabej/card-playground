// A scenario: a whole table set up once ("turn 5, both boards full, Mage at 2 HP") to come back to
// again and again, or hand to someone else. It holds the characters, every setting and where every
// card is, but nothing about the players: no log, names, screens, undo history or results.
//
// It names every hidden card, so it is only ever made from a full game (practice mode's, or the room's
// own), never from a player's view, and a room never sends one to a browser.

import {
  ALL_ZONES,
  cleanSetName,
  cleanStoredCharacter,
  DEFAULT_ZONE_NAMES,
  DRAFT_MODES,
  GAME_SETTINGS,
  isRowZone,
  isSettingValue,
  LAYOUT_LIMITS,
  MARKER_COLORS,
  MARKER_KINDS,
  MARKER_LIMITS,
  MAX_CHARACTERS,
  MAX_TURN,
  PILE_KINDS,
  reserveZone,
  SCREEN_SYNCS,
  SEATS,
  SHARED_PILE_KINDS,
  storedNames,
  TABLE_RULES,
  TRACKER_LIMITS,
  TRACKER_SCOPES,
  trackerSides,
  usesPool,
  ZONE_KINDS,
  zoneId,
  zoneInUse,
  zoneKind,
  zoneOwner,
  type CharacterEdit,
  type DraftMode,
  type GameSetting,
  type GameState,
  type MarkerKind,
  type PileKind,
  type PileSetup,
  type ScreenSync,
  type Seat,
  type TableRules,
  type TrackerScope,
  type TrackerSide,
  type TurnMarker,
  type ZoneId,
  type ZoneKind,
} from './game.ts'

export const SCENARIO_FORMAT = 'card-playground-scenario'
export const SCENARIO_VERSION = 1

/**
 * Most cards a scenario holds: one of each character per player, as "Draw & keep" and "Own deck"
 * deal them. No game can have more, so every real table fits, and a file can't make the room hold more.
 */
export const MAX_SCENARIO_CARDS = MAX_CHARACTERS * SEATS.length

/** Longest scenario file a browser reads, so a huge file is refused before it is parsed. */
export const MAX_SCENARIO_FILE_LENGTH = 4 * 1024 * 1024

/**
 * HP and energy have a floor of 0 in the game but no cap (taps can keep adding), so any whole number
 * a game can hold goes.
 */
const MAX_CARD_NUMBER = Number.MAX_SAFE_INTEGER

/**
 * A character or marker type's id inside the file, only so cards can point at them. A load gives
 * them fresh ids, so a file's ids never reach the game.
 */
const LOCAL_ID = /^[A-Za-z0-9_-]{1,32}$/

export interface ScenarioCharacter extends CharacterEdit {
  id: string
}

export interface ScenarioMarkerType {
  id: string
  name: string
  kind: MarkerKind
  color: number
}

/** A tracker with its values now. No id: nothing in the file points at one. */
export interface ScenarioTracker {
  name: string
  scope: TrackerScope
  start: number
  values: Partial<Record<TrackerSide, number>>
}

export interface ScenarioCard {
  /** A character's id in this file. */
  character: string
  hp: number
  energy: number
  /** Marker type id in this file → value: a counter's number, or 1 for a tag. Absent when none. */
  markers?: Record<string, number>
  /** Its slot, in a board row and only there. */
  slot?: number
}

export interface Scenario {
  format: typeof SCENARIO_FORMAT
  version: typeof SCENARIO_VERSION
  name: string
  mode: DraftMode
  settings: Pick<GameState, GameSetting>
  screenSync: ScreenSync
  rules: TableRules
  zoneNames: Record<ZoneKind, string>
  piles: Record<PileKind, PileSetup>
  /** Whose pick it is in a "Take turns" draft. */
  draftTurn: Seat
  characters: ScenarioCharacter[]
  markerTypes: ScenarioMarkerType[]
  trackers: ScenarioTracker[]
  turnMarker: TurnMarker | null
  /** The cards in each zone that has any, in order: a deck's first card is its top one. */
  zones: Partial<Record<ZoneId, ScenarioCard[]>>
}

export type ScenarioResult = { ok: true; scenario: Scenario } | { ok: false; error: string }

/**
 * The table of a full game as a scenario, or null for a player's view: its face-down cards are
 * blanked, and a scenario of it would silently lose them. Ids in the file are numbered afresh
 * (ch1, mk1...), so the same table always makes the same file. Cards in a zone the table does not
 * use are written where `placeCards` puts them.
 */
export function scenarioFromState(state: GameState, name: string): Scenario | null {
  if (Object.values(state.cards).some((card) => card.hidden || !Object.hasOwn(state.defs, card.defId))) return null
  const characterIds = new Map(Object.keys(state.defs).map((id, i) => [id, `ch${i + 1}`]))
  const markerIds = new Map(state.markerTypes.map((type, i) => [type.id, `mk${i + 1}`]))
  const zones: Partial<Record<ZoneId, ScenarioCard[]>> = {}
  const placed = placeCards(state)
  for (const zone of ALL_ZONES) {
    if (placed[zone].length === 0) continue
    zones[zone] = placed[zone].map((id) => {
      const { defId, hp, energy, markers, slot } = state.cards[id]
      return {
        character: characterIds.get(defId)!,
        hp,
        energy,
        // A marker id the game doesn't list becomes "undefined", which the check below refuses.
        ...(markers ? { markers: Object.fromEntries(Object.entries(markers).map(([id, value]) => [String(markerIds.get(id)), value])) } : {}),
        // Only a row has slots: a card moved out of one by `placeCards` leaves its slot behind.
        ...(slot !== undefined && isRowZone(zone) ? { slot } : {}),
      }
    })
  }
  const scenario: Scenario = {
    format: SCENARIO_FORMAT,
    version: SCENARIO_VERSION,
    name,
    mode: state.mode,
    settings: Object.fromEntries(GAME_SETTINGS.map((setting) => [setting, state[setting]])) as Scenario['settings'],
    screenSync: state.screenSync,
    rules: { ...state.rules },
    zoneNames: { ...state.zoneNames },
    piles: structuredClone(state.piles),
    draftTurn: state.draftTurn,
    characters: Object.values(state.defs).map(({ id, name, role, hp, trait, abilities }) => ({
      id: characterIds.get(id)!,
      name,
      role,
      hp,
      trait,
      abilities: abilities.map(({ name, cost, text }) => ({ name, cost, text })),
    })),
    markerTypes: state.markerTypes.map(({ id, name, kind, color }) => ({ id: markerIds.get(id)!, name, kind, color })),
    trackers: state.trackers.map(({ name, scope, start, values }) => ({ name, scope, start, values: { ...values } })),
    turnMarker: state.turnMarker ? { ...state.turnMarker } : null,
    zones,
  }
  // Through the same checks as a file, so a saved scenario always loads back.
  const result = readScenario(scenario)
  return result.ok ? result.scenario : null
}

/**
 * Each zone's card ids for a scenario. A room saved before each draft mode kept to its own zones can
 * hold cards in a zone its table does not use (choices dealt in "Take turns"), which a file can't
 * hold, as no screen would show them. Rather than fail to save, those cards go where the game puts
 * cards it takes back: from a draft zone (pool, deck, choices) to their player's pool or deck, as
 * unkept choices go; from anywhere else to their owner's team, as from a row or pile taken away.
 * A card in the pool has no owner: with a set per player it goes to a player short of that character.
 */
function placeCards(state: GameState): Record<ZoneId, string[]> {
  const zones = Object.fromEntries(ALL_ZONES.map((zone) => [zone, zoneInUse(state, zone) ? [...state.zones[zone]] : []])) as Record<ZoneId, string[]>
  for (const zone of ALL_ZONES) {
    if (zoneInUse(state, zone)) continue
    for (const id of state.zones[zone]) {
      const defId = state.cards[id].defId
      const held = (seat: Seat) =>
        ALL_ZONES.filter((z) => zoneOwner(z) === seat).reduce((n, z) => n + zones[z].filter((c) => state.cards[c].defId === defId).length, 0)
      const seat = zoneOwner(zone) ?? (held('p2') < held('p1') ? 'p2' : 'p1')
      const kind = zoneKind(zone)
      const draft = kind === 'pool' || kind === 'deck' || kind === 'offer'
      zones[draft ? reserveZone(state.mode, seat) : zoneId(seat, 'team')].push(id)
    }
  }
  return zones
}

/** Checks a scenario from anywhere (a file, browser storage, a browser's message). Null when anything is wrong. */
export function parseScenario(value: unknown): Scenario | null {
  const result = readScenario(value)
  return result.ok ? result.scenario : null
}

/** Reads a scenario from a file's text. Never throws: bad input gives a short error to show. */
export function parseScenarioFile(text: string): ScenarioResult {
  if (text.length > MAX_SCENARIO_FILE_LENGTH) return fail('This file is too big to be a scenario')
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return fail('This file is not a scenario')
  }
  return readScenario(value)
}

/**
 * Checks a scenario strictly, with the same limits the actions keep, and rebuilds it from what it
 * checked, so no unknown field is kept. Never throws.
 */
export function readScenario(value: unknown): ScenarioResult {
  if (!isRecord(value) || value.format !== SCENARIO_FORMAT) return fail('This file is not a scenario')
  if (typeof value.version === 'number' && value.version > SCENARIO_VERSION) {
    return fail('This scenario was made by a newer version of the playground')
  }
  if (value.version !== SCENARIO_VERSION) return fail('This file is not a scenario')

  const mode = DRAFT_MODES.find((m) => m === value.mode)
  if (!mode) return fail('This scenario has no draft mode')
  const settings = readSettings(value.settings)
  if (!settings) return fail('This scenario has a setting that is missing or out of range')
  const screenSync = SCREEN_SYNCS.find((sync) => sync === value.screenSync)
  if (!screenSync) return fail('This scenario does not say how screens switch')
  const rules = readRules(value.rules)
  if (!rules) return fail('This scenario has a table rule that is missing or not on or off')
  const zoneNames = readZoneNames(value.zoneNames)
  if (!zoneNames) return fail('This scenario has a zone name that is missing, too long or used twice')
  const piles = readPiles(value.piles)
  if (!piles) return fail('This scenario has an extra pile that is missing or set up wrong')
  const draftTurn = SEATS.find((seat) => seat === value.draftTurn)
  if (!draftTurn) return fail('This scenario does not say whose pick it is')
  const turnMarker = value.turnMarker === null ? null : readTurnMarker(value.turnMarker)
  if (turnMarker === undefined) return fail('This scenario has a turn marker that is not valid')

  const characters = readCharacters(value.characters)
  if (typeof characters === 'string') return fail(characters)
  const markerTypes = readMarkerTypes(value.markerTypes)
  if (typeof markerTypes === 'string') return fail(markerTypes)
  const trackers = readTrackers(value.trackers)
  if (typeof trackers === 'string') return fail(trackers)

  const zones = readZones(value.zones, { mode, settings, piles, characters, markerTypes })
  if (typeof zones === 'string') return fail(zones)

  return {
    ok: true,
    scenario: {
      format: SCENARIO_FORMAT,
      version: SCENARIO_VERSION,
      name: cleanSetName(value.name),
      mode,
      settings,
      screenSync,
      rules,
      zoneNames,
      piles,
      draftTurn,
      characters,
      markerTypes,
      trackers,
      turnMarker,
      zones,
    },
  }
}

function readSettings(value: unknown): Scenario['settings'] | null {
  if (!isRecord(value)) return null
  const settings: Partial<Record<GameSetting, number | null>> = {}
  for (const setting of GAME_SETTINGS) {
    if (!isSettingValue(setting, value[setting])) return null
    settings[setting] = value[setting]
  }
  return settings as Scenario['settings']
}

function readRules(value: unknown): TableRules | null {
  if (!isRecord(value) || !TABLE_RULES.every((rule) => typeof value[rule] === 'boolean')) return null
  return Object.fromEntries(TABLE_RULES.map((rule) => [rule, value[rule]])) as TableRules
}

/**
 * Every zone's name, each unique in any case, as `renameZone` keeps them. A file saved before names
 * were single lines still loads (`storedNames`): a name that cleans to nothing is the zone's first name.
 */
function readZoneNames(value: unknown): Record<ZoneKind, string> | null {
  if (!isRecord(value)) return null
  const names = storedNames(ZONE_KINDS.map((kind) => value[kind]), LAYOUT_LIMITS.name, (i) => DEFAULT_ZONE_NAMES[ZONE_KINDS[i]])
  if (names.some((name) => name === null)) return null
  return Object.fromEntries(ZONE_KINDS.map((kind, i) => [kind, names[i]])) as Record<ZoneKind, string>
}

/** Every extra pile on or off, and secret or open. A shared pile is never secret, as `setPile` keeps it. */
function readPiles(value: unknown): Record<PileKind, PileSetup> | null {
  if (!isRecord(value)) return null
  const piles: Partial<Record<PileKind, PileSetup>> = {}
  for (const pile of PILE_KINDS) {
    const setup = value[pile]
    if (!isRecord(setup) || typeof setup.on !== 'boolean' || typeof setup.secret !== 'boolean') return null
    if (setup.secret && SHARED_PILE_KINDS.some((kind) => kind === pile)) return null
    piles[pile] = { on: setup.on, secret: setup.secret }
  }
  return piles as Record<PileKind, PileSetup>
}

/** The turn marker, or undefined when it is not one. */
function readTurnMarker(value: unknown): TurnMarker | undefined {
  if (!isRecord(value)) return undefined
  const seat = SEATS.find((s) => s === value.seat)
  return seat && isIntBetween(value.number, 1, MAX_TURN) ? { seat, number: value.number } : undefined
}

/** The characters, or an error to show. */
function readCharacters(value: unknown): ScenarioCharacter[] | string {
  if (!Array.isArray(value)) return 'This scenario has no list of characters'
  if (value.length > MAX_CHARACTERS) return `This scenario has ${value.length} characters. A game holds up to ${MAX_CHARACTERS}.`
  const ids = new Set<string>()
  const characters: ScenarioCharacter[] = []
  for (const [i, item] of value.entries()) {
    // Names saved before they were single lines are cleaned, not refused.
    const def = cleanStoredCharacter(item, i)
    const id = isRecord(item) ? item.id : undefined
    if (!def || !isLocalId(id) || ids.has(id)) return `Character ${i + 1} of this scenario is not a valid character`
    ids.add(id)
    characters.push({ id, ...def })
  }
  return characters
}

/** The marker types, each name unique in any case as `addMarkerType` keeps them, or an error to show. */
function readMarkerTypes(value: unknown): ScenarioMarkerType[] | string {
  if (!Array.isArray(value)) return 'This scenario has no list of markers'
  if (value.length > MARKER_LIMITS.types) return `This scenario has more than ${MARKER_LIMITS.types} markers`
  const ids = new Set<string>()
  const names = storedNames(value.map((item) => (isRecord(item) ? item.name : undefined)), MARKER_LIMITS.name, (i) => `Marker ${i + 1}`)
  const types: ScenarioMarkerType[] = []
  for (const [i, item] of value.entries()) {
    const problem = `Marker ${i + 1} of this scenario is not valid`
    if (!isRecord(item) || !isLocalId(item.id) || ids.has(item.id)) return problem
    const name = names[i]
    const kind = MARKER_KINDS.find((k) => k === item.kind)
    if (!name || !kind || !isIntBetween(item.color, 0, MARKER_COLORS - 1)) return problem
    ids.add(item.id)
    types.push({ id: item.id, name, kind, color: item.color })
  }
  return types
}

/** The trackers, each name unique in any case as `addTracker` keeps them, or an error to show. */
function readTrackers(value: unknown): ScenarioTracker[] | string {
  if (!Array.isArray(value)) return 'This scenario has no list of trackers'
  if (value.length > TRACKER_LIMITS.trackers) return `This scenario has more than ${TRACKER_LIMITS.trackers} trackers`
  const { min, max } = TRACKER_LIMITS
  const names = storedNames(value.map((item) => (isRecord(item) ? item.name : undefined)), TRACKER_LIMITS.name, (i) => `Tracker ${i + 1}`)
  const trackers: ScenarioTracker[] = []
  for (const [i, item] of value.entries()) {
    const problem = `Tracker ${i + 1} of this scenario is not valid`
    if (!isRecord(item) || !isRecord(item.values)) return problem
    const name = names[i]
    const scope = TRACKER_SCOPES.find((s) => s === item.scope)
    if (!name || !scope || !isIntBetween(item.start, min, max)) return problem
    // Only this scope's sides. One left out is at the start, as the game reads a missing value.
    const values: Partial<Record<TrackerSide, number>> = {}
    for (const side of trackerSides(scope)) {
      const current = item.values[side] === undefined ? item.start : item.values[side]
      if (!isIntBetween(current, min, max)) return problem
      values[side] = current
    }
    trackers.push({ name, scope, start: item.start, values })
  }
  return trackers
}

interface ZoneContext {
  mode: DraftMode
  settings: Scenario['settings']
  piles: Record<PileKind, PileSetup>
  characters: ScenarioCharacter[]
  markerTypes: ScenarioMarkerType[]
}

/**
 * Every card, in zones that exist and are in use. A row card needs a slot of its own inside the row;
 * no other card has one. Each character has as many cards as its draft mode deals, or fewer.
 */
function readZones(value: unknown, context: ZoneContext): Partial<Record<ZoneId, ScenarioCard[]>> | string {
  if (!isRecord(value)) return 'This scenario has no cards list'
  const { mode, settings, piles, characters, markerTypes } = context
  const layout = { mode, rowCount: settings.rowCount, piles }
  for (const key of Object.keys(value)) {
    const zone = ALL_ZONES.find((z) => z === key)
    if (!zone) return `This scenario has cards in "${key.slice(0, 40)}", which is not a place on the table`
    if (!zoneInUse(layout, zone)) return `This scenario has cards in ${zone}, which is not in use on its table`
  }
  // Each character's card count, by its id in the file. A Map, so an id like __proto__ is only a key.
  const counts = new Map(characters.map((character) => [character.id, 0]))
  const perCharacter = usesPool(mode) ? 1 : SEATS.length
  const kinds = new Map(markerTypes.map((type) => [type.id, type.kind]))
  const zones: Partial<Record<ZoneId, ScenarioCard[]>> = {}
  let total = 0
  for (const zone of ALL_ZONES) {
    const list = value[zone]
    if (list === undefined) continue
    if (!Array.isArray(list)) return `This scenario's ${zone} is not a list of cards`
    // Counted before any card is read, so a huge list costs nothing.
    total += list.length
    if (total > MAX_SCENARIO_CARDS) return `This scenario has more than ${MAX_SCENARIO_CARDS} cards`
    const slots = new Set<number>()
    const cards: ScenarioCard[] = []
    for (const [i, item] of list.entries()) {
      const problem = `Card ${i + 1} in ${zone} of this scenario is not valid`
      if (!isRecord(item) || typeof item.character !== 'string') return problem
      const count = counts.get(item.character)
      if (count === undefined) return `Card ${i + 1} in ${zone} of this scenario is of a character it does not have`
      if (count >= perCharacter) return `This scenario has too many cards of one character for its draft mode`
      counts.set(item.character, count + 1)
      if (!isIntBetween(item.hp, 0, MAX_CARD_NUMBER) || !isIntBetween(item.energy, 0, MAX_CARD_NUMBER)) return problem
      const card: ScenarioCard = { character: item.character, hp: item.hp, energy: item.energy }
      if (item.markers !== undefined) {
        if (!isRecord(item.markers)) return problem
        const entries = Object.entries(item.markers)
        if (entries.length > MARKER_LIMITS.types) return problem
        for (const [id, amount] of entries) {
          const kind = kinds.get(id)
          if (!kind) return `Card ${i + 1} in ${zone} of this scenario has a marker the scenario does not have`
          if (!isIntBetween(amount, 1, kind === 'tag' ? 1 : MARKER_LIMITS.max)) return problem
        }
        // fromEntries makes own keys only, so an id like __proto__ stays a plain key.
        if (entries.length > 0) card.markers = Object.fromEntries(entries) as Record<string, number>
      }
      if (isRowZone(zone)) {
        if (!isIntBetween(item.slot, 0, settings.slotsPerRow - 1) || slots.has(item.slot)) {
          return `Card ${i + 1} in ${zone} of this scenario needs a free slot from 1 to ${settings.slotsPerRow}`
        }
        slots.add(item.slot)
        card.slot = item.slot
      } else if (item.slot !== undefined) {
        return problem
      }
      cards.push(card)
    }
    if (cards.length > 0) zones[zone] = cards
  }
  return zones
}

/** A file name for a scenario: its name with only safe characters, or "scenario". */
export function scenarioFileName(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return `${base || 'scenario'}.scenario.json`
}

function fail(error: string): ScenarioResult {
  return { ok: false, error }
}

function isLocalId(value: unknown): value is string {
  return typeof value === 'string' && LOCAL_ID.test(value)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isIntBetween(value: unknown, min: number, max: number): value is number {
  return Number.isInteger(value) && (value as number) >= min && (value as number) <= max
}
