import { describe, expect, it } from 'vitest'
import { AI_TOOL_DEFINITIONS, AI_TOOLS, aiGameSummary, toolCallToAction } from './aiTools.ts'
import { BOARD_LIMIT_CHOICES, CHARACTER_LIMITS, createGame, MAX_CHARACTERS, SLOT_CHOICES } from './game.ts'
import { SAMPLE_CHARACTERS } from './sampleCharacters.ts'

const game = () => createGame(SAMPLE_CHARACTERS, { mode: 'sharedPool' }, () => 0)
const healer = { name: 'Mira', role: 'Healer', hp: 5, trait: '', abilities: [{ name: 'Mend', cost: 1, text: 'Heal 2.' }] }

describe('AI tool definitions', () => {
  it('have unique names, and say the limits in their own words', () => {
    const names = AI_TOOL_DEFINITIONS.map((tool) => tool.name)
    expect(new Set(names).size).toBe(names.length)
    expect(AI_TOOLS).toHaveLength(names.length)
    const text = (name: string) => AI_TOOLS.find((tool) => tool.name === name)!.description
    expect(text('new_game')).toContain(SLOT_CHOICES.join(', '))
    expect(text('new_game')).toContain(BOARD_LIMIT_CHOICES.join(', '))
    expect(text('new_game')).toContain('clears the table')
    expect(text('replace_characters')).toContain('clears the table')
    expect(text('add_character')).toContain(String(MAX_CHARACTERS))
    expect(text('edit_character')).toContain(`HP 1 to ${CHARACTER_LIMITS.hp}`)
  })
})

describe('toolCallToAction', () => {
  it('starts a new game, keeping the mode when none is given', () => {
    expect(toolCallToAction('new_game', { slots_per_row: 4, board_limit: 3 }, game())).toEqual({
      action: { type: 'newGame', mode: 'sharedPool', slotsPerRow: 4, boardLimit: 3 },
    })
    expect(toolCallToAction('new_game', { mode: 'ownDecks', screen_sync: 'separate' }, game())).toEqual({
      action: { type: 'newGame', mode: 'ownDecks', screenSync: 'separate' },
    })
  })

  it('edits only the fields given, keeping the rest of the character as it is now', () => {
    const state = game()
    const made = toolCallToAction('edit_character', { character_id: 'orrin', hp: 8 }, state)
    const { id: _id, ...orrin } = state.defs.orrin
    expect(made).toEqual({ action: { type: 'editCharacter', defId: 'orrin', def: { ...orrin, hp: 8 } } })
  })

  it('adds, removes and replaces characters', () => {
    expect(toolCallToAction('add_character', { ...healer, to: 'team' }, game())).toEqual({
      action: { type: 'addCharacter', def: healer, to: 'reserve' },
    })
    expect(toolCallToAction('remove_character', { character_id: 'vex' }, game())).toEqual({
      action: { type: 'removeCharacter', defId: 'vex' },
    })
    expect(toolCallToAction('replace_characters', { set_name: 'Pirates', characters: [healer, healer] }, game())).toEqual({
      action: { type: 'loadCharacters', name: 'Pirates', characters: [healer, healer] },
    })
  })

  it('turns bad model output into a short reason instead of an action', () => {
    const state = game()
    const fails = (name: string, input: unknown) => 'error' in toolCallToAction(name, input, state)
    expect(fails('move_card', {})).toBe(true)
    expect(fails('new_game', 'big')).toBe(true)
    expect(fails('new_game', [])).toBe(true)
    expect(fails('new_game', { mode: 'chess' })).toBe(true)
    expect(fails('new_game', { slots_per_row: 7 })).toBe(true)
    expect(fails('new_game', { board_limit: 2 })).toBe(true)
    expect(fails('new_game', { screen_sync: 'sometimes' })).toBe(true)
    expect(fails('edit_character', { character_id: 'nobody', hp: 3 })).toBe(true)
    expect(fails('edit_character', { character_id: 'constructor', hp: 3 })).toBe(true)
    expect(fails('edit_character', { character_id: 'orrin', hp: CHARACTER_LIMITS.hp + 1 })).toBe(true)
    expect(fails('edit_character', { character_id: 'orrin', hp: '8' })).toBe(true)
    expect(fails('edit_character', { character_id: 'orrin', name: 'x'.repeat(CHARACTER_LIMITS.name + 1) })).toBe(true)
    expect(fails('edit_character', { character_id: 'orrin', abilities: 'none' })).toBe(true)
    expect(fails('add_character', { ...healer, hp: 0 })).toBe(true)
    expect(fails('add_character', { name: 'Mira' })).toBe(true)
    expect(fails('remove_character', {})).toBe(true)
    expect(fails('replace_characters', { set_name: 'Big', characters: Array(MAX_CHARACTERS + 1).fill(healer) })).toBe(true)
    expect(fails('replace_characters', { set_name: 'Empty', characters: [] })).toBe(true)
    expect(fails('replace_characters', { set_name: 'Bad', characters: [healer, { ...healer, role: '' }] })).toBe(true)
  })
})

describe('aiGameSummary', () => {
  it('tells the settings, players and characters, but not where any card is', () => {
    const state = createGame(SAMPLE_CHARACTERS, { mode: 'drawKeep' }, () => 0)
    state.log.push({ id: 1, at: 0, seat: 'p2', text: 'drew Vex', publicText: 'drew a character' })
    const summary = aiGameSummary(state, 'p2')
    expect(summary).toContain('p2: "Player 2" (asking)')
    expect(summary).toContain('Slots per row: 5')
    expect(summary).toContain('"id":"vex"')
    expect(summary).not.toMatch(/"c\d+"|deck|drew/)
  })
})
