// The tools the AI helper may call. Each tool call becomes an ordinary game Action, which then goes
// through the same checks as an action from a browser: the model's output is untrusted input.
//
// To give the AI a new power, add one entry to AI_TOOLS.

import type Anthropic from '@anthropic-ai/sdk'
import {
  BOARD_LIMIT_CHOICES,
  CHARACTER_LIMITS,
  DRAFT_MODE_INFO,
  DRAFT_MODES,
  MAX_CHARACTERS,
  SCREEN_SYNC_INFO,
  SCREEN_SYNCS,
  SEATS,
  SLOT_CHOICES,
  type Action,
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
}

const L = CHARACTER_LIMITS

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

const MODES_TEXT = DRAFT_MODES.map((mode) => `"${mode}" (${DRAFT_MODE_INFO[mode].name}: ${DRAFT_MODE_INFO[mode].description})`).join('; ')
const SYNCS_TEXT = SCREEN_SYNCS.map((sync) => `"${sync}" (${SCREEN_SYNC_INFO[sync].description})`).join('; ')

export const AI_TOOLS: AiTool[] = [
  {
    name: 'new_game',
    description:
      'Starts a new game with different settings, for both players. This clears the table: every card goes back ' +
      'to where a new game puts it, the draft starts over and HP and energy reset. The characters stay. ' +
      `Leave out a setting to keep it. Draft modes: ${MODES_TEXT}. ` +
      `Slots per row (Vanguard and Rearguard each): one of ${SLOT_CHOICES.join(', ')}. ` +
      `Board limit (most characters one player has on the board at once): one of ${BOARD_LIMIT_CHOICES.join(', ')}. ` +
      `Screen sync: ${SYNCS_TEXT}.`,
    input_schema: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: [...DRAFT_MODES] },
        slots_per_row: { type: 'integer', enum: [...SLOT_CHOICES] },
        board_limit: { type: 'integer', enum: [...BOARD_LIMIT_CHOICES] },
        screen_sync: { type: 'string', enum: [...SCREEN_SYNCS] },
      },
    },
    toAction: (input, state) => {
      const { mode = state.mode, slots_per_row: slots, board_limit: limit, screen_sync: sync } = input
      if (!isOneOf(mode, DRAFT_MODES)) return { error: `mode must be one of ${DRAFT_MODES.join(', ')}` }
      // The game quietly keeps the old value for one it doesn't offer, so say so here instead.
      if (slots !== undefined && !isOneOf(slots, SLOT_CHOICES)) return { error: `slots_per_row must be one of ${SLOT_CHOICES.join(', ')}` }
      if (limit !== undefined && !isOneOf(limit, BOARD_LIMIT_CHOICES)) {
        return { error: `board_limit must be one of ${BOARD_LIMIT_CHOICES.join(', ')}` }
      }
      return { action: { type: 'newGame', mode, slotsPerRow: slots, boardLimit: limit, screenSync: sync } }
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
      for (const field of ['name', 'role', 'hp', 'trait', 'abilities'] as const) {
        if (input[field] !== undefined) Object.assign(def, { [field]: input[field] })
      }
      return { action: { type: 'editCharacter', defId: id, def } }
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

/** The tool definitions as the Claude API takes them. */
export const AI_TOOL_DEFINITIONS: Anthropic.Beta.BetaTool[] = AI_TOOLS.map(({ name, description, input_schema }) => ({
  name,
  description,
  input_schema,
}))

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
