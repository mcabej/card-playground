import { describe, expect, it } from 'vitest'
import { AI_TOOL_DEFINITIONS, AI_TOOLS, aiGameSummary, replayInput, toolCallToAction } from './aiTools.ts'
import { CHARACTER_LIMITS, createGame, GAME_SETTING_INFO, MAX_CHARACTERS } from './game.ts'
import { SAMPLE_CHARACTERS } from './sampleCharacters.ts'

const game = () => createGame(SAMPLE_CHARACTERS, { mode: 'sharedPool' }, () => 0)
const healer = { name: 'Mira', role: 'Healer', hp: 5, trait: '', abilities: [{ name: 'Mend', cost: 1, text: 'Heal 2.' }] }

describe('AI tool definitions', () => {
  it('have unique names, and say the limits in their own words', () => {
    const names = AI_TOOL_DEFINITIONS.map((tool) => tool.name)
    expect(new Set(names).size).toBe(names.length)
    expect(AI_TOOLS).toHaveLength(names.length)
    const text = (name: string) => AI_TOOLS.find((tool) => tool.name === name)!.description
    for (const { name, min, max } of Object.values(GAME_SETTING_INFO)) {
      expect(text('new_game')).toContain(`${name}: `)
      expect(text('new_game')).toContain(`from ${min} to ${max}`)
    }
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
    expect(toolCallToAction('new_game', { team_size: 8, start_energy: 2 }, game())).toEqual({
      action: { type: 'newGame', mode: 'sharedPool', teamSize: 8, startEnergy: 2 },
    })
    expect(toolCallToAction('new_game', { team_size: null }, game())).toEqual({ action: { type: 'newGame', mode: 'sharedPool', teamSize: null } })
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
    const info = GAME_SETTING_INFO
    expect(fails('new_game', { slots_per_row: info.slotsPerRow.max + 1 })).toBe(true)
    expect(fails('new_game', { board_limit: info.boardLimit.min - 1 })).toBe(true)
    expect(fails('new_game', { board_limit: 3.5 })).toBe(true)
    expect(fails('new_game', { board_limit: null })).toBe(true)
    expect(fails('new_game', { team_size: info.teamSize.max + 1 })).toBe(true)
    expect(fails('new_game', { start_energy: -1 })).toBe(true)
    expect(fails('new_game', { start_energy: '2' })).toBe(true)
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

describe('replayInput', () => {
  const staged = (name: string, input: Record<string, unknown>, state = game()) => {
    const made = toolCallToAction(name, input, state)
    if ('error' in made) throw new Error(made.error)
    return replayInput(name, input, made.action, state)
  }

  it('keeps only the fields an edit really changes', () => {
    const { name, hp, trait, abilities } = game().defs.orrin
    // Text the game trims, and abilities equal to the current ones, are no change either.
    const abilitiesInOtherOrder = abilities.map(({ text, cost, name }) => ({ text, cost, name }))
    expect(staged('edit_character', { character_id: 'orrin', name: ` ${name}`, hp, role: 'Wizard', trait, abilities: abilitiesInOtherOrder })).toEqual({
      character_id: 'orrin',
      role: 'Wizard',
    })
    expect(staged('edit_character', { character_id: 'orrin', abilities: [] })).toEqual({ character_id: 'orrin', abilities: [] })
  })

  it('keeps only the settings a new game changes', () => {
    const state = game()
    expect(staged('new_game', { mode: state.mode, slots_per_row: 4, board_limit: state.boardLimit, screen_sync: 'separate' })).toEqual({
      slots_per_row: 4,
      screen_sync: 'separate',
    })
  })

  it('keeps the input of a tool whose input is all change', () => {
    expect(staged('add_character', healer)).toEqual(healer)
    expect(staged('remove_character', { character_id: 'vex' })).toEqual({ character_id: 'vex' })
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
