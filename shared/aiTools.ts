// The tools the AI helper may call. Each tool call becomes an ordinary game Action, which then goes
// through the same checks as an action from a browser: the model's output is untrusted input.
//
// To give the AI a new power, add one entry to AI_TOOLS.

import type Anthropic from '@anthropic-ai/sdk'
import {
  CHARACTER_LIMITS,
  DRAFT_MODE_INFO,
  DRAFT_MODES,
  GAME_SETTING_INFO,
  GAME_SETTINGS,
  isSettingValue,
  MAX_CHARACTERS,
  SCREEN_SYNC_INFO,
  SCREEN_SYNCS,
  SEATS,
  type Ability,
  type Action,
  type GameSetting,
  type GameState,
  type Seat,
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
}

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
  },
  {
    name: 'add_character',
    description:
      'Adds a new character. Its card goes where a new game would put it: into the shared pool, or one into each ' +
      `player's own pool or deck. Nothing else on the table changes. A game holds at most ${MAX_CHARACTERS} characters. ${LIMITS_TEXT}`,
    input_schema: CHARACTER_SCHEMA,
    toAction: (input) => ({ action: { type: 'addCharacter', def: input, to: 'reserve' } }),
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
  },
  {
    name: 'replace_characters',
    description:
      'Replaces every character with a new set and starts a new game with the same settings, for both players. ' +
      'This clears the table like new_game, and every character gets a new id. Use it to make a whole new set; ' +
      `use the other tools for smaller changes. 1 to ${MAX_CHARACTERS} characters. ${LIMITS_TEXT}`,
    input_schema: {
      type: 'object',
      properties: {
        set_name: { type: 'string', description: 'A short name for the set, shown in the game log' },
        characters: { type: 'array', minItems: 1, maxItems: MAX_CHARACTERS, items: CHARACTER_SCHEMA },
      },
      required: ['set_name', 'characters'],
    },
    toAction: (input) => ({ action: { type: 'loadCharacters', name: input.set_name ?? '', characters: input.characters } }),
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
  return tool?.changesOnly ? tool.changesOnly(input as Record<string, unknown>, action, state) : input
}

/**
 * Turns one tool call from the model into a checked action, or says in a few words why not. The
 * action goes through the same parser as a browser's, so it gets the same limits.
 */
export function toolCallToAction(name: string, input: unknown, state: GameState): { action: Action } | { error: string } {
  const tool = AI_TOOLS.find((t) => t.name === name)
  if (!tool) return { error: `there is no tool called ${name}` }
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return { error: 'the input must be an object' }
  const made = tool.toAction(input as Record<string, unknown>, state)
  if ('error' in made) return made
  const message = parseClientMessage(JSON.stringify({ type: 'action', action: made.action }))
  if (message?.type !== 'action') return { error: `a field is missing, has the wrong type or is over the limits. ${LIMITS_TEXT}` }
  return { action: message.action }
}

/**
 * What the AI is told about the game: only what both players already know. The settings, the
 * characters and the player names, but not where any card is or the log (which can name secret cards).
 */
export function aiGameSummary(state: GameState, asker: Seat): string {
  const players = SEATS.map((seat) => `${seat}: ${JSON.stringify(state.players[seat].name)}${seat === asker ? ' (asking)' : ''}`)
  const characters = Object.values(state.defs).map(({ id, name, role, hp, trait, abilities }) => ({ id, name, role, hp, trait, abilities }))
  return [
    'Current game:',
    `Players: ${players.join(', ')}`,
    `Draft mode: ${state.mode} (${DRAFT_MODE_INFO[state.mode].name})`,
    `Slots per row: ${state.slotsPerRow}. Board limit: ${state.boardLimit}. Screen sync: ${state.screenSync}.`,
    `Characters (${characters.length} of at most ${MAX_CHARACTERS}):`,
    JSON.stringify(characters),
  ].join('\n')
}
