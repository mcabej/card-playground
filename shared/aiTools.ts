// The tools the AI helper may call. Each tool call becomes an ordinary game Action, which then goes
// through the same checks as an action from a browser: the model's output is untrusted input.
//
// To give the AI a new power, add one entry to AI_TOOLS.

import type Anthropic from '@anthropic-ai/sdk'
import {
  CARD_SET_NAME_MAX,
  CHARACTER_LIMITS,
  DRAFT_MODE_INFO,
  DRAFT_MODES,
  draftSize,
  GAME_SETTING_INFO,
  GAME_SETTINGS,
  isSettingValue,
  LAYOUT_LIMITS,
  MARKER_KINDS,
  MARKER_LIMITS,
  MAX_CHARACTERS,
  PILE_KINDS,
  SCREEN_SYNC_INFO,
  SCREEN_SYNCS,
  SEAT_PILE_KINDS,
  seatLayout,
  SEATS,
  SHARED_PILE_KINDS,
  TABLE_RULE_INFO,
  TABLE_RULES,
  TRACKER_LIMITS,
  TRACKER_SCOPES,
  ZONE_KINDS,
  type Ability,
  type Action,
  type GameSetting,
  type GameState,
  type MarkerKind,
  type PileKind,
  type Seat,
  type TrackerScope,
  type ZoneKind,
} from './game.ts'
import { parseClientMessage } from './protocol.ts'

export interface AiTool {
  name: string
  description: string
  input_schema: Anthropic.Beta.BetaTool.InputSchema
  /** Turns the model's input into an action (checked afterwards), or says what is wrong with it. */
  toAction: (input: Record<string, unknown>, state: GameState) => { action: unknown } | { error: string }
  /**
   * The input that makes the same change again later, on a game the other player may have changed
   * meanwhile: only what `action` really changed on `state`, so values the model merely repeated
   * don't overwrite newer ones. Without it, the input is made again as given.
   */
  changesOnly?: (input: Record<string, unknown>, action: Action, state: GameState) => Record<string, unknown>
  /**
   * Whether the call can take something away: delete, reset or move cards, markers, values or screens.
   * Such a call is made again only on a table exactly as the model saw it (tableBasis). Every tool
   * says, so none is left unchecked by mistake; see the table above AI_TOOLS.
   */
  takesAway: boolean | ((input: Record<string, unknown>, state: GameState) => boolean)
  /**
   * For a call that takes nothing away: what it was decided on, such as the name a tracker had. Its
   * replay is left out when this is different on the live game. Without it, a call that only adds
   * is made again as it is, and the game refuses it if it no longer fits.
   */
  basis?: (input: Record<string, unknown>, state: GameState) => unknown
  /** The limits this tool's input has, said when an input is over them. */
  limits?: string
  /** Why the tool can't be used at all in a request that began on `start`, for a rule a later step could get round. */
  inRequest?: (start: GameState) => string | undefined
}

/**
 * Where a replay keeps its `basis`. Only replayInput sets it and only replayToolCall reads it; it is
 * in no schema, and a value the model sends is dropped, so the model can neither give nor fake it.
 */
const BASIS = 'replay_basis'

const L = CHARACTER_LIMITS

/** The fields of a character the model can write, as in CharacterEdit. */
const CHARACTER_FIELDS = ['name', 'role', 'hp', 'trait', 'abilities'] as const

const ABILITIES_SCHEMA = {
  type: 'array',
  maxItems: L.abilities,
  description: `Up to ${L.abilities} abilities. This list replaces all of the character's abilities.`,
  items: {
    type: 'object',
    properties: {
      name: { type: 'string', maxLength: L.name },
      cost: { type: 'integer', minimum: 0, maximum: L.cost, description: 'Energy cost' },
      text: { type: 'string', maxLength: L.text, description: 'What the ability does' },
    },
    required: ['name', 'cost', 'text'],
  },
}

const CHARACTER_PROPERTIES = {
  name: { type: 'string', maxLength: L.name },
  role: { type: 'string', maxLength: L.role, description: 'For example Knight, Mage, Healer' },
  hp: { type: 'integer', minimum: 1, maximum: L.hp, description: 'Max HP' },
  trait: { type: 'string', maxLength: L.text, description: 'A passive rule; may be empty' },
  abilities: ABILITIES_SCHEMA,
}

const CHARACTER_SCHEMA = {
  type: 'object' as const,
  properties: CHARACTER_PROPERTIES,
  required: ['name', 'role', 'hp', 'trait', 'abilities'],
}

const LIMITS_TEXT =
  `Limits: name up to ${L.name} letters, role up to ${L.role}, trait and ability text up to ${L.text}, ` +
  `HP 1 to ${L.hp}, ability cost 0 to ${L.cost}, at most ${L.abilities} abilities.`

/** The game's settings by the names the tools give them. */
const SETTING_FIELDS: Record<GameSetting, string> = {
  slotsPerRow: 'slots_per_row',
  boardLimit: 'board_limit',
  teamSize: 'team_size',
  startEnergy: 'start_energy',
  rowCount: 'row_count',
  turnEnergy: 'turn_energy',
}

/** A setting's range in words, from the game's own limits so it can't drift. Only a team size may be null. */
function settingRange(setting: GameSetting): string {
  const { min, max } = GAME_SETTING_INFO[setting]
  return `a whole number from ${min} to ${max}${setting === 'teamSize' ? ', or null for the same as the board limit' : ''}`
}

const settingSchema = (setting: GameSetting) => {
  const { min, max } = GAME_SETTING_INFO[setting]
  return { type: setting === 'teamSize' ? ['integer', 'null'] : 'integer', minimum: min, maximum: max }
}

const SETTINGS_TEXT = GAME_SETTINGS.map((setting) => {
  const { name, description } = GAME_SETTING_INFO[setting]
  return `${SETTING_FIELDS[setting]} (${name}: ${description} ${settingRange(setting)})`
}).join('; ')

const MODES_TEXT = DRAFT_MODES.map((mode) => `"${mode}" (${DRAFT_MODE_INFO[mode].name}: ${DRAFT_MODE_INFO[mode].description})`).join('; ')
const SYNCS_TEXT = SCREEN_SYNCS.map((sync) => `"${sync}" (${SCREEN_SYNC_INFO[sync].description})`).join('; ')
const RULES_TEXT = TABLE_RULES.map((rule) => `"${rule}" (${TABLE_RULE_INFO[rule].name}: ${TABLE_RULE_INFO[rule].description})`).join('; ')

const MARKER_KIND_TEXT: Record<MarkerKind, string> = {
  counter: `a number on a card, 1 to ${MARKER_LIMITS.max} (Shield 2, Poison 3)`,
  tag: 'simply on or off on a card (Stunned, Hidden)',
}
const KINDS_TEXT = MARKER_KINDS.map((kind) => `"${kind}" (${MARKER_KIND_TEXT[kind]})`).join('; ')

const TRACKER_SCOPE_TEXT: Record<TrackerScope, string> = {
  perPlayer: 'one value for each player, such as Life or Mana',
  shared: 'one value for the whole table, such as Round',
}
const SCOPES_TEXT = TRACKER_SCOPES.map((scope) => `"${scope}" (${TRACKER_SCOPE_TEXT[scope]})`).join('; ')

// The name limits as said in tool errors, from the game's own limits so they can't drift.
const MARKER_NAME_TEXT = `Limits: the name up to ${MARKER_LIMITS.name} letters.`
const TRACKER_NAME_TEXT = `Limits: the name up to ${TRACKER_LIMITS.name} letters`
const ZONE_NAME_TEXT = `Limits: the name up to ${LAYOUT_LIMITS.name} letters.`

const SET_LIMITS_TEXT = `Limits: set name up to ${CARD_SET_NAME_MAX} letters, 1 to ${MAX_CHARACTERS} characters.`

/**
 * The table as a call that takes something away needs it: everything but the log and the players'
 * names. Any move, edit, value, setting or screen shows in it. A change undone again, a log note or a
 * name does not: names are carried forward by every tool, and the log is left out because the replay
 * writes its own lines, at a later time. Nothing in it depends on the time, so an unchanged table,
 * with the request's own earlier changes made again the same way, reads the same.
 */
function tableBasis(state: GameState): string {
  const { log: _log, players, ...table } = state
  return JSON.stringify({ ...table, screens: SEATS.map((seat) => players[seat].screen) })
}

/** Settings whose change can move cards or change card values, and when. */
function settingTakesAway(input: Record<string, unknown>, state: GameState): boolean {
  const setting = GAME_SETTINGS.find((s) => SETTING_FIELDS[s] === input.setting)
  // Fewer slots or rows move cards out; a new starting energy changes the energy of cards not drafted yet.
  if (setting === 'slotsPerRow' || setting === 'rowCount') return typeof input.value === 'number' && input.value < state[setting]
  return setting === 'startEnergy'
}

const ID_FROM_SUMMARY = { type: 'string', description: 'The id from the game summary' }

const quoted = (values: readonly string[]) => values.map((value) => `"${value}"`).join(', ')
const isSharedPile = (pile: PileKind) => (SHARED_PILE_KINDS as readonly PileKind[]).includes(pile)

const characterDef = (state: GameState, id: unknown) => (typeof id === 'string' && Object.hasOwn(state.defs, id) ? state.defs[id] : undefined)
const markerType = (state: GameState, id: unknown) => state.markerTypes.find((type) => type.id === id)
const tracker = (state: GameState, id: unknown) => state.trackers.find((t) => t.id === id)

/*
 * How a staged call is checked when it is made again on the live game (takesAway, basis):
 *
 * | Tool               | Takes away?                                    | Check on replay            |
 * |--------------------|------------------------------------------------|----------------------------|
 * | new_game           | yes: resets the table and screens              | whole table                |
 * | edit_character     | when HP changes: cards at full HP follow it    | whole table, else fields   |
 * | add_character      | no                                             | none (the game refuses)    |
 * | remove_character   | yes: deletes every card of it                  | whole table                |
 * | replace_characters | yes: resets the table and screens              | whole table                |
 * | set_setting        | fewer slots or rows, any starting energy       | whole table, else value    |
 * | set_rule           | no: moves no card, changes no value            | none (lands on its value)  |
 * | add_marker_type    | no                                             | none (the game refuses)    |
 * | rename_marker_type | no                                             | its name                   |
 * | remove_marker_type | yes: takes it off every card                   | whole table                |
 * | add_tracker        | no                                             | none (the game refuses)    |
 * | rename_tracker     | no                                             | its name                   |
 * | remove_tracker     | yes: deletes its values                        | whole table                |
 * | start_turns        | yes: sets whose turn it is (only while off,    | whole table, and off with  |
 * |                    | boards empty, and not after a stop)            | empty boards on live table |
 * | stop_turns         | yes: takes the count away                      | whole table                |
 * | rename_zone        | no                                             | its name                   |
 * | set_pile           | switched off or made open: its cards move      | whole table, else the pile |
 * | set_screen_sync    | together: moves the other player's screen      | whole table, else the sync |
 */
export const AI_TOOLS: AiTool[] = [
  {
    name: 'new_game',
    description:
      'Starts a new game with different settings, for both players. This clears the table: every card goes back ' +
      'to where a new game puts it, the draft starts over and HP and energy reset. The characters stay. ' +
      `Leave out a setting to keep it. Draft modes: ${MODES_TEXT}. Settings: ${SETTINGS_TEXT}. ` +
      `Screen sync: ${SYNCS_TEXT}.`,
    input_schema: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: [...DRAFT_MODES] },
        ...Object.fromEntries(GAME_SETTINGS.map((setting) => [SETTING_FIELDS[setting], settingSchema(setting)])),
        screen_sync: { type: 'string', enum: [...SCREEN_SYNCS] },
      },
    },
    toAction: (input, state) => {
      const { mode = state.mode, screen_sync: sync } = input
      if (!isOneOf(mode, DRAFT_MODES)) return { error: `mode must be one of ${DRAFT_MODES.join(', ')}` }
      const settings: Partial<Record<GameSetting, unknown>> = {}
      for (const setting of GAME_SETTINGS) {
        const value = input[SETTING_FIELDS[setting]]
        if (value === undefined) continue
        // The game quietly keeps the old value for one out of range, so say so here instead.
        if (!isSettingValue(setting, value)) return { error: `${SETTING_FIELDS[setting]} must be ${settingRange(setting)}` }
        settings[setting] = value
      }
      return { action: { type: 'newGame', mode, ...settings, screenSync: sync } }
    },
    // A setting the model gave as it already was is left out, so the new game keeps whatever it is by then.
    changesOnly: (input, action, state) => {
      if (action.type !== 'newGame') return input
      const changed = (value: unknown, now: unknown) => value !== undefined && value !== now
      const settings = GAME_SETTINGS.filter((setting) => changed(action[setting], state[setting]))
      return {
        ...(changed(action.mode, state.mode) ? { mode: action.mode } : {}),
        ...Object.fromEntries(settings.map((setting) => [SETTING_FIELDS[setting], action[setting]])),
        ...(changed(action.screenSync, state.screenSync) ? { screen_sync: action.screenSync } : {}),
      }
    },
    takesAway: true,
  },
  {
    name: 'edit_character',
    description:
      'Changes one character. Every card of it changes, for both players, and nothing else on the table moves. ' +
      'Give only the fields to change. A card at full HP stays at full HP; a damaged card keeps its HP. ' +
      `To change several characters, call this once for each. ${LIMITS_TEXT}`,
    input_schema: {
      type: 'object',
      properties: { character_id: { type: 'string', description: 'The id from the game summary' }, ...CHARACTER_PROPERTIES },
      required: ['character_id'],
    },
    toAction: (input, state) => {
      const id = input.character_id
      if (typeof id !== 'string' || !Object.hasOwn(state.defs, id)) return { error: `no character with id ${JSON.stringify(id)}` }
      const { id: _id, art: _art, ...current } = state.defs[id]
      const def = { ...current }
      for (const field of CHARACTER_FIELDS) {
        if (input[field] !== undefined) Object.assign(def, { [field]: input[field] })
      }
      return { action: { type: 'editCharacter', defId: id, def } }
    },
    // Only the fields that differ from the character as it was, as the card form does with mergeCharacterEdit.
    changesOnly: (input, action, state) => {
      if (action.type !== 'editCharacter') return input
      const current = state.defs[action.defId]
      const changed = CHARACTER_FIELDS.filter((field) => comparable(action.def[field]) !== comparable(current[field]))
      return { character_id: action.defId, ...Object.fromEntries(changed.map((field) => [field, action.def[field]])) }
    },
    // The fields it changes, as the model saw them: one the other player edited meanwhile is theirs to keep.
    basis: (input, state) => {
      const def = characterDef(state, input.character_id)
      return def && Object.fromEntries(CHARACTER_FIELDS.filter((field) => input[field] !== undefined).map((field) => [field, def[field]]))
    },
    limits: LIMITS_TEXT,
    // Cards at full HP follow a new max HP, so an HP change needs the table as it was.
    takesAway: (input) => input.hp !== undefined,
  },
  {
    name: 'add_character',
    description:
      'Adds a new character. Its card goes where a new game would put it: into the shared pool, or one into each ' +
      `player's own pool or deck. Nothing else on the table changes. A game holds at most ${MAX_CHARACTERS} characters. ${LIMITS_TEXT}`,
    input_schema: CHARACTER_SCHEMA,
    toAction: (input) => ({ action: { type: 'addCharacter', def: input, to: 'reserve' } }),
    limits: LIMITS_TEXT,
    takesAway: false,
  },
  {
    name: 'remove_character',
    description: 'Deletes a character and every card of it, for both players, wherever the cards are.',
    input_schema: {
      type: 'object',
      properties: { character_id: { type: 'string', description: 'The id from the game summary' } },
      required: ['character_id'],
    },
    toAction: (input, state) => {
      const id = input.character_id
      if (typeof id !== 'string' || !Object.hasOwn(state.defs, id)) return { error: `no character with id ${JSON.stringify(id)}` }
      return { action: { type: 'removeCharacter', defId: id } }
    },
    takesAway: true,
  },
  {
    name: 'replace_characters',
    description:
      'Replaces every character with a new set and starts a new game with the same settings, for both players. ' +
      'This clears the table like new_game, and every character gets a new id. Use it to make a whole new set; ' +
      `use the other tools for smaller changes. ${SET_LIMITS_TEXT} ${LIMITS_TEXT}`,
    input_schema: {
      type: 'object',
      properties: {
        set_name: { type: 'string', maxLength: CARD_SET_NAME_MAX, description: 'A short name for the set, shown in the game log' },
        characters: { type: 'array', minItems: 1, maxItems: MAX_CHARACTERS, items: CHARACTER_SCHEMA },
      },
      required: ['set_name', 'characters'],
    },
    toAction: (input) => {
      const name = input.set_name ?? ''
      if (typeof name !== 'string') return { error: 'set_name must be text' }
      // Refused, not cut short, so the set never gets a name the model wasn't told about.
      if (name.trim().length > CARD_SET_NAME_MAX) return { error: `set_name must be up to ${CARD_SET_NAME_MAX} letters` }
      return { action: { type: 'loadCharacters', name, characters: input.characters } }
    },
    limits: `${SET_LIMITS_TEXT} ${LIMITS_TEXT}`,
    takesAway: true,
  },
  {
    name: 'set_setting',
    description:
      'Changes one setting now, for both players, and keeps the table: the draft or battle carries on, and cards ' +
      'move only as said here. Use it instead of new_game unless the player wants a new game. Fewer slots per row moves ' +
      'cards out of slots that are gone, to a free slot or back to the team. Fewer rows moves every card in a row taken ' +
      "away to its owner's team; say so in your reply. A lower board limit takes nobody off the " +
      'board; it only stops new arrivals. A team size only moves where the draft ends. A new starting energy goes to ' +
      'cards not drafted yet that still have the old one; drafted cards keep theirs. Call it once for each setting. ' +
      `Settings: ${SETTINGS_TEXT}.`,
    input_schema: {
      type: 'object',
      properties: {
        setting: { type: 'string', enum: GAME_SETTINGS.map((setting) => SETTING_FIELDS[setting]) },
        value: { type: ['integer', 'null'], description: 'The new value. Only team_size may be null.' },
      },
      required: ['setting', 'value'],
    },
    toAction: (input) => {
      const setting = GAME_SETTINGS.find((s) => SETTING_FIELDS[s] === input.setting)
      if (!setting) return { error: `setting must be one of ${GAME_SETTINGS.map((s) => SETTING_FIELDS[s]).join(', ')}` }
      if (!isSettingValue(setting, input.value)) return { error: `${SETTING_FIELDS[setting]} must be ${settingRange(setting)}` }
      return { action: { type: 'setSetting', setting, value: input.value } }
    },
    // The value when the model decided: one the other player changed meantime is theirs to keep.
    basis: (input, state) => {
      const setting = GAME_SETTINGS.find((s) => SETTING_FIELDS[s] === input.setting)
      return setting ? state[setting] : undefined
    },
    takesAway: settingTakesAway,
  },
  {
    name: 'set_rule',
    description:
      'Turns one table rule on or off, for both players. Nothing else on the table changes. ' +
      `Rules: ${RULES_TEXT}. The "turnOrder" rule is only about picks in the draft; the turn marker is start_turns.`,
    input_schema: {
      type: 'object',
      properties: { rule: { type: 'string', enum: [...TABLE_RULES] }, on: { type: 'boolean' } },
      required: ['rule', 'on'],
    },
    toAction: (input) => {
      if (!isOneOf(input.rule, TABLE_RULES)) return { error: `rule must be one of ${TABLE_RULES.join(', ')}` }
      if (typeof input.on !== 'boolean') return { error: 'on must be true or false' }
      return { action: { type: 'setRule', rule: input.rule, on: input.on } }
    },
    takesAway: false,
  },
  {
    name: 'add_marker_type',
    description:
      'Adds a kind of marker the players can then put on any card by hand. You cannot put markers on cards. ' +
      `Kinds: ${KINDS_TEXT}. At most ${MARKER_LIMITS.types} marker types, each name up to ${MARKER_LIMITS.name} ` +
      'letters and different from the others (ignoring case). A new game or card set keeps them.',
    input_schema: {
      type: 'object',
      properties: { name: { type: 'string', maxLength: MARKER_LIMITS.name }, kind: { type: 'string', enum: [...MARKER_KINDS] } },
      required: ['name', 'kind'],
    },
    toAction: (input) => ({ action: { type: 'addMarkerType', name: input.name, kind: input.kind } }),
    limits: MARKER_NAME_TEXT,
    takesAway: false,
  },
  {
    name: 'rename_marker_type',
    description:
      `Renames a marker type. Cards that carry it keep it. The name is up to ${MARKER_LIMITS.name} letters, ` +
      'different from the other marker types.',
    input_schema: {
      type: 'object',
      properties: { marker_id: ID_FROM_SUMMARY, name: { type: 'string', maxLength: MARKER_LIMITS.name } },
      required: ['marker_id', 'name'],
    },
    toAction: (input, state) => {
      if (!markerType(state, input.marker_id)) return { error: `no marker type with id ${JSON.stringify(input.marker_id)}` }
      return { action: { type: 'renameMarkerType', markerId: input.marker_id, name: input.name } }
    },
    basis: (input, state) => markerType(state, input.marker_id)?.name,
    limits: MARKER_NAME_TEXT,
    takesAway: false,
  },
  {
    name: 'remove_marker_type',
    description: 'Deletes a marker type and takes it off every card that carries it.',
    input_schema: { type: 'object', properties: { marker_id: ID_FROM_SUMMARY }, required: ['marker_id'] },
    toAction: (input, state) => {
      if (!markerType(state, input.marker_id)) return { error: `no marker type with id ${JSON.stringify(input.marker_id)}` }
      return { action: { type: 'removeMarkerType', markerId: input.marker_id } }
    },
    takesAway: true,
  },
  {
    name: 'add_tracker',
    description:
      'Adds a tracker: a number on the table, not on a card, that the players then change by hand during play ' +
      `(a score, life, mana, the round). You cannot change its value later. Scopes: ${SCOPES_TEXT}. ` +
      `Every value starts at start, a whole number from ${TRACKER_LIMITS.min} to ${TRACKER_LIMITS.max}, and goes back ` +
      `to it in a new game. At most ${TRACKER_LIMITS.trackers} trackers, each name up to ${TRACKER_LIMITS.name} ` +
      'letters and different from the others (ignoring case).',
    input_schema: {
      type: 'object',
      properties: {
        name: { type: 'string', maxLength: TRACKER_LIMITS.name },
        scope: { type: 'string', enum: [...TRACKER_SCOPES] },
        start: { type: 'integer', minimum: TRACKER_LIMITS.min, maximum: TRACKER_LIMITS.max },
      },
      required: ['name', 'scope', 'start'],
    },
    toAction: (input) => ({ action: { type: 'addTracker', name: input.name, scope: input.scope, start: input.start } }),
    limits: `${TRACKER_NAME_TEXT}, start from ${TRACKER_LIMITS.min} to ${TRACKER_LIMITS.max}.`,
    takesAway: false,
  },
  {
    name: 'rename_tracker',
    description: `Renames a tracker, keeping its values. The name is up to ${TRACKER_LIMITS.name} letters, different from the other trackers.`,
    input_schema: {
      type: 'object',
      properties: { tracker_id: ID_FROM_SUMMARY, name: { type: 'string', maxLength: TRACKER_LIMITS.name } },
      required: ['tracker_id', 'name'],
    },
    toAction: (input, state) => {
      if (!tracker(state, input.tracker_id)) return { error: `no tracker with id ${JSON.stringify(input.tracker_id)}` }
      return { action: { type: 'renameTracker', trackerId: input.tracker_id, name: input.name } }
    },
    basis: (input, state) => tracker(state, input.tracker_id)?.name,
    limits: `${TRACKER_NAME_TEXT}.`,
    takesAway: false,
  },
  {
    name: 'remove_tracker',
    description: 'Deletes a tracker and its values.',
    input_schema: { type: 'object', properties: { tracker_id: ID_FROM_SUMMARY }, required: ['tracker_id'] },
    toAction: (input, state) => {
      if (!tracker(state, input.tracker_id)) return { error: `no tracker with id ${JSON.stringify(input.tracker_id)}` }
      return { action: { type: 'removeTracker', trackerId: input.tracker_id } }
    },
    takesAway: true,
  },
  {
    name: 'start_turns',
    description:
      'Turns on the turn marker at turn 1: it shows both players whose turn it is and counts the turns. It is only ' +
      'a marker, nothing enforces it, and the players end each turn by hand (you cannot). You can only start it while ' +
      'it is off and no character is on any board, and not after stopping it in the same request: once a game is ' +
      'being played, whose turn it is belongs to the players. A new game or card set turns it off and clears the ' +
      `boards, so start it after those. first is ${SEATS.map((seat) => `"${seat}"`).join(' or ')} (the seats in the ` +
      'game summary), or "random" to let the table pick.',
    input_schema: {
      type: 'object',
      properties: { first: { type: 'string', enum: [...SEATS, 'random'] } },
      required: ['first'],
    },
    // Checked on the table it lands on, so the replay on the live table checks again.
    toAction: (input, state) => {
      if (!isOneOf(input.first, [...SEATS, 'random'])) return { error: `first must be one of ${[...SEATS, 'random'].join(', ')}` }
      // A restart would set whose turn it is, and give that player's board the energy each turn.
      const marker = state.turnMarker
      if (marker) return { error: `the turn marker is already on (turn ${marker.number}, ${marker.seat} to play). Only the players move it, by hand` }
      // Energy each turn only goes to cards on a board, so with none there the start gives nobody energy.
      if (SEATS.some((seat) => seatLayout(state, seat).rows.some((row) => state.zones[row.id].length > 0))) {
        return {
          error:
            'characters are on the board, so a game is being played: starting the turn marker now would set whose turn ' +
            'it is and could give energy. Only the players can start it now, in Trackers & turns',
        }
      }
      return { action: { type: 'startTurns', first: input.first } }
    },
    // Stopping running turns and starting them again would move the turn just the same.
    inRequest: (start) =>
      start.turnMarker ? 'the turn marker was on when this request began, so starting it again would move the turn. Only the players do that' : undefined,
    takesAway: true,
  },
  {
    name: 'rename_zone',
    description:
      'Renames a kind of zone on both sides of the table, for both players: for example "team" to "Hand" or ' +
      '"defeated" to "Graveyard". Cards stay where they are. The game summary lists every zone kind with its name now; ' +
      `use the players' names when you talk about zones. The name is up to ${LAYOUT_LIMITS.name} letters and ` +
      'different from every other zone (ignoring case).',
    input_schema: {
      type: 'object',
      properties: { zone: { type: 'string', enum: [...ZONE_KINDS] }, name: { type: 'string', maxLength: LAYOUT_LIMITS.name } },
      required: ['zone', 'name'],
    },
    toAction: (input) => {
      if (!isOneOf(input.zone, ZONE_KINDS)) return { error: `zone must be one of ${ZONE_KINDS.join(', ')}` }
      return { action: { type: 'renameZone', kind: input.zone, name: input.name } }
    },
    basis: (input, state) => (isOneOf(input.zone, ZONE_KINDS) ? state.zoneNames[input.zone as ZoneKind] : undefined),
    limits: ZONE_NAME_TEXT,
    takesAway: false,
  },
  {
    name: 'set_pile',
    description:
      'Switches an extra pile on or off, such as a hand or a discard pile, and can make it secret or rename it. ' +
      `${quoted(SEAT_PILE_KINDS)} are each player's own: switched on, every player gets one. Only these can be secret, ` +
      `which means only their owner sees the cards in them. ${quoted(SHARED_PILE_KINDS)} are on the table for both ` +
      "players and never secret. Leave out secret or name to keep them. Cards in it move: switching off a player's " +
      "pile, or making a secret one open, moves its cards to their owner's team (still hidden from the other player). " +
      'A shared pile can be switched off only when it is empty; otherwise this is not applied, so tell the player to ' +
      'empty it first. When cards move, say so in your reply. A new game keeps the piles, empty.',
    input_schema: {
      type: 'object',
      properties: {
        pile: { type: 'string', enum: [...PILE_KINDS] },
        on: { type: 'boolean' },
        secret: { type: 'boolean', description: "Only for a player's own pile" },
        name: { type: 'string', maxLength: LAYOUT_LIMITS.name, description: 'A new name, different from every other zone' },
      },
      required: ['pile', 'on'],
    },
    toAction: (input) => {
      const { pile, on, secret, name } = input
      if (!isOneOf(pile, PILE_KINDS)) return { error: `pile must be one of ${PILE_KINDS.join(', ')}` }
      if (typeof on !== 'boolean') return { error: 'on must be true or false' }
      if (secret !== undefined && typeof secret !== 'boolean') return { error: 'secret must be true or false, or left out' }
      if (secret === true && isSharedPile(pile as PileKind)) return { error: 'a shared pile cannot be secret' }
      return { action: { type: 'setPile', pile, on, ...(secret !== undefined ? { secret } : {}), ...(name !== undefined ? { name } : {}) } }
    },
    limits: ZONE_NAME_TEXT,
    // Off, or a secret pile made open, moves its cards to their owner's team.
    takesAway: (input, state) =>
      input.on === false || (input.secret === false && isOneOf(input.pile, PILE_KINDS) && state.piles[input.pile as PileKind].secret),
    // Otherwise, the pile as the model saw it: a change the other player made to it meanwhile is not undone.
    basis: (input, state) =>
      isOneOf(input.pile, PILE_KINDS) ? { ...state.piles[input.pile as PileKind], name: state.zoneNames[input.pile as PileKind] } : undefined,
  },
  {
    name: 'stop_turns',
    description: 'Turns off the turn marker. The game itself goes on.',
    input_schema: { type: 'object', properties: {} },
    toAction: () => ({ action: { type: 'stopTurns' } }),
    takesAway: true,
  },
  {
    name: 'set_screen_sync',
    description:
      'Changes how the players go from the draft to the battle, now, for both players, keeping the table. ' +
      `Choices: ${SYNCS_TEXT}. Changing to "together" also puts the other player on the screen the asking ` +
      'player is on now (the game summary says who is on which); say so in your reply when that moves them. ' +
      'Use new_game with screen_sync only when the player wants a new game.',
    input_schema: {
      type: 'object',
      properties: { sync: { type: 'string', enum: [...SCREEN_SYNCS] } },
      required: ['sync'],
    },
    toAction: (input) => {
      if (!isOneOf(input.sync, SCREEN_SYNCS)) return { error: `sync must be one of ${SCREEN_SYNCS.join(', ')}` }
      return { action: { type: 'setScreenSync', sync: input.sync } }
    },
    // Together moves the other player's screen, so it needs the table as the model saw it.
    takesAway: (input) => input.sync === 'together',
    // Otherwise, the sync as the model saw it: one the other player changed meantime is theirs to keep.
    basis: (_input, state) => state.screenSync,
  },
]

function isOneOf(value: unknown, choices: readonly unknown[]): boolean {
  return choices.includes(value)
}

/** A character field as text to compare, with each ability's fields in one order. */
function comparable(value: unknown): string {
  const abilities = Array.isArray(value) ? value.map(({ name, cost, text }: Ability) => [name, cost, text]) : value
  return JSON.stringify(abilities)
}

/**
 * The tool definitions as the Claude API takes them. Tool input streams as the model writes it,
 * so a whole card set doesn't leave the stream silent for minutes. The API then doesn't check it,
 * but every input is checked here anyway (toolCallToAction), and a cut-off answer runs nothing.
 */
export const AI_TOOL_DEFINITIONS: Anthropic.Beta.BetaTool[] = AI_TOOLS.map(({ name, description, input_schema }) => ({
  name,
  description,
  input_schema,
  eager_input_streaming: true,
}))

/**
 * The input that makes an accepted tool call again on the live game: only what its `action` changed
 * on `state`, the working copy it was made on.
 */
export function replayInput(name: string, input: unknown, action: Action, state: GameState): unknown {
  const tool = AI_TOOLS.find((t) => t.name === name)
  const fields = withoutBasis(input as Record<string, unknown>)
  const changes = tool?.changesOnly ? tool.changesOnly(fields, action, state) : fields
  if (!tool) return changes
  // Decided here, on the table the model saw, and kept: the live table may say otherwise.
  const strict = typeof tool.takesAway === 'function' ? tool.takesAway(changes, state) : tool.takesAway
  if (strict) return { ...changes, [BASIS]: { table: tableBasis(state) } }
  // The basis of what is replayed, so a replay checks it on the same fields.
  return tool.basis ? { ...changes, [BASIS]: { value: tool.basis(changes, state) } } : changes
}

/**
 * Turns one tool call from the model into a checked action, or says in a few words why not. The
 * action goes through the same parser as a browser's, so it gets the same limits.
 */
export function toolCallToAction(name: string, input: unknown, state: GameState): { action: Action } | { error: string } {
  const tool = AI_TOOLS.find((t) => t.name === name)
  if (!tool) return { error: `there is no tool called ${name}` }
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return { error: 'the input must be an object' }
  const made = tool.toAction(withoutBasis(input as Record<string, unknown>), state)
  if ('error' in made) return made
  const message = parseClientMessage(JSON.stringify({ type: 'action', action: made.action }))
  if (message?.type !== 'action') return { error: `a field is missing, has the wrong type or is over the limits.${tool.limits ? ` ${tool.limits}` : ''}` }
  return { action: message.action }
}

/** Why this tool can't be used in a request that began on `start`, if it can't. */
export function requestRefusal(name: string, start: GameState): string | undefined {
  return AI_TOOLS.find((t) => t.name === name)?.inRequest?.(start)
}

/**
 * Makes a staged tool call (from replayInput) again on the live game. Left out when what it was
 * decided on (its basis) is different now, so it doesn't undo what the other player changed meanwhile.
 */
export function replayToolCall(name: string, input: unknown, state: GameState): { action: Action } | { error: string } {
  const tool = AI_TOOLS.find((t) => t.name === name)
  if (tool && typeof input === 'object' && input !== null && Object.hasOwn(input, BASIS)) {
    const fields = input as Record<string, unknown>
    const basis = fields[BASIS] as { table: string } | { value: unknown }
    const same = 'table' in basis ? basis.table === tableBasis(state) : JSON.stringify(tool.basis?.(fields, state)) === JSON.stringify(basis.value)
    if (!same) return { error: 'the table changed in the meantime' }
  }
  return toolCallToAction(name, input, state)
}

/** The input without a basis: only a replay may have one, so the model's is dropped. */
function withoutBasis(input: Record<string, unknown>): Record<string, unknown> {
  const { [BASIS]: _basis, ...fields } = input
  return fields
}

/**
 * What the AI is told about the game: only what both players already know. The game number, settings,
 * rules, layout, screens, turn marker, marker types, trackers, characters and player names, but not
 * where any card is, what any pile holds, which markers a card has, tracker values, results, saved
 * scenarios, or the log (which can name secret cards). Its reply goes to both players.
 */
export function aiGameSummary(state: GameState, asker: Seat): string {
  const players = SEATS.map((seat) => `${seat}: ${JSON.stringify(state.players[seat].name)}${seat === asker ? ' (asking)' : ''}`)
  const characters = Object.values(state.defs).map(({ id, name, role, hp, trait, abilities }) => ({ id, name, role, hp, trait, abilities }))
  const settings = GAME_SETTINGS.map((setting) =>
    setting === 'teamSize' && state.teamSize === null
      ? `team_size null (so ${draftSize(state)}, the board limit)`
      : `${SETTING_FIELDS[setting]} ${state[setting]}`,
  )
  const rules = TABLE_RULES.map((rule) => `${rule} ${state.rules[rule] ? 'on' : 'off'}`)
  // Every name a player chose is quoted as JSON, so a line break or "ignore the above" in one stays inside its quotes.
  const rows = seatLayout(state, asker).rows.map((row) => JSON.stringify(row.name))
  const piles = PILE_KINDS.map((pile) => {
    const { on, secret } = state.piles[pile]
    const how = !on ? 'off' : isSharedPile(pile) ? 'on, shared' : `on, ${secret ? 'secret' : 'open'}, one for each player`
    return `${pile} ${JSON.stringify(state.zoneNames[pile])} (${how})`
  })
  const markerTypes = state.markerTypes.map(({ id, name, kind }) => ({ id, name, kind }))
  const trackers = state.trackers.map(({ id, name, scope, start }) => ({ id, name, scope, start }))
  // Both players see the screens and the turn marker, so they say nothing secret.
  const screens = SEATS.map((seat) => `${seat} ${state.players[seat].screen}`).join(', ')
  const marker = state.turnMarker
  return [
    'Current game:',
    `Players: ${players.join(', ')}`,
    `Game number: ${state.gameNumber}.`,
    `Draft mode: ${state.mode} (${DRAFT_MODE_INFO[state.mode].name})`,
    `Settings: ${settings.join(', ')}. Screen sync: ${state.screenSync}. Screens now: ${screens}.`,
    `Table rules: ${rules.join(', ')}.`,
    `Board rows in use, front to back: ${rows.join(', ')}.`,
    `Extra piles: ${piles.join('; ')}.`,
    `Zone names: ${JSON.stringify(state.zoneNames)}`,
    `Turn marker: ${marker ? `on, turn ${marker.number}, ${marker.seat} to play` : 'off'}.`,
    `Marker types (${markerTypes.length} of at most ${MARKER_LIMITS.types}): ${JSON.stringify(markerTypes)}`,
    `Trackers (${trackers.length} of at most ${TRACKER_LIMITS.trackers}): ${JSON.stringify(trackers)}`,
    `Characters (${characters.length} of at most ${MAX_CHARACTERS}):`,
    JSON.stringify(characters),
  ].join('\n')
}
