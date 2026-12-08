import { describe, expect, it } from 'vitest'
import type Anthropic from '@anthropic-ai/sdk'
import { AiError, MAX_AI_ROUNDS, MAX_AI_TOOL_CALLS, runAiRequest, type AiModel, type AiRoom } from './aiHelper.ts'
import { applyAction, createGame, type GameState, type Seat } from './game.ts'
import { pushHistory, pushOrExtendHistory, type StoredEntry } from './history.ts'
import type { AiEntry } from './protocol.ts'
import { SAMPLE_CHARACTERS } from './sampleCharacters.ts'

type Reply = Awaited<ReturnType<AiModel>>
type Call = { name: string; input: unknown }

let nextId = 1
const toolTurn = (...calls: Call[]): Reply => ({
  stop_reason: 'tool_use',
  content: calls.map(({ name, input }) => ({ type: 'tool_use', id: `tu${nextId++}`, name, input })) as Reply['content'],
})
const textTurn = (text: string): Reply => ({ stop_reason: 'end_turn', content: [{ type: 'text', text }] as Reply['content'] })

/** A model that gives these replies in turn, and remembers what it was sent each time. */
function fakeModel(replies: (Reply | (() => Reply))[]) {
  const sent: Anthropic.Beta.BetaMessageParam[][] = []
  const model: AiModel = async (messages) => {
    sent.push(structuredClone(messages))
    const reply = replies.shift()
    if (!reply) throw new Error('the model was called too often')
    return typeof reply === 'function' ? reply() : reply
  }
  return { model, sent }
}

type Entry = StoredEntry<{ state: GameState; by: Seat }>

/** A room like the real one: the game, its undo history, and moves that may come in between. */
function fakeRoom(game: GameState) {
  const room = {
    game,
    history: [] as Entry[],
    commits: 0,
    own: null as Entry | null,
    /** A move by a player, the way the room stores one. */
    move(seat: Seat, next: GameState) {
      room.history = pushHistory<Entry['value']>(room.history, { state: room.game, by: seat }).history
      room.game = next
    },
  }
  const api: AiRoom = {
    current: () => room.game,
    commit: (next) => {
      const { history, added } = pushOrExtendHistory<Entry['value']>(room.history, room.own, { state: room.game, by: 'p1' })
      room.history = history
      if (added) room.own = added
      room.game = next
      room.commits++
      return true
    },
  }
  return { room, api }
}

const newGame = () => createGame(SAMPLE_CHARACTERS, { mode: 'sharedPool' }, () => 0)
const ask = (model: AiModel, api: AiRoom, transcript: AiEntry[] = []) =>
  runAiRequest({ model, room: api, seat: 'p1', text: 'Give every Mage 2 less HP', transcript, random: () => 0.5, now: () => 1000 })
const userContent = (messages: Anthropic.Beta.BetaMessageParam[]) => messages.at(-1)!.content
const toolResults = (messages: Anthropic.Beta.BetaMessageParam[]) =>
  (userContent(messages) as Anthropic.Beta.BetaContentBlockParam[]).filter((block) => block.type === 'tool_result')

describe('runAiRequest', () => {
  it('applies each tool call as the player who asked and reports the result to the model', async () => {
    const { model, sent } = fakeModel([
      toolTurn({ name: 'edit_character', input: { character_id: 'orrin', hp: 5 } }, { name: 'edit_character', input: { character_id: 'elowen', hp: 5 } }),
      textTurn('Both Mages lost 2 HP.'),
    ])
    const { room, api } = fakeRoom(newGame())
    const result = await ask(model, api)

    expect(result).toEqual({ reply: 'Both Mages lost 2 HP.', changes: 2, error: false })
    expect(room.game.defs.orrin.hp).toBe(5)
    expect(room.game.defs.elowen.hp).toBe(5)
    expect(room.game.log.map((entry) => [entry.seat, entry.text])).toEqual([
      ['p1', 'asked the AI: "Give every Mage 2 less HP"'],
      ['p1', 'edited Orrin: HP 7 → 5'],
      ['p1', 'edited Elowen: HP 7 → 5'],
    ])
    const results = toolResults(sent[1])
    expect(results).toHaveLength(2)
    expect(results[0]).toMatchObject({ content: 'Applied: edited Orrin: HP 7 → 5' })
    expect(results[0]).not.toHaveProperty('is_error')
    // The model first sees the game and the request, with no card positions.
    expect(userContent(sent[0])).toMatch(/^Current game:[\s\S]*Player 1 asks: Give every Mage 2 less HP$/)
  })

  it('reports a rejected call and why, so the model can fix it', async () => {
    const { model, sent } = fakeModel([
      toolTurn({ name: 'edit_character', input: { character_id: 'nobody', hp: 8 } }, { name: 'new_game', input: { slots_per_row: 9 } }),
      toolTurn({ name: 'remove_character', input: { character_id: 'vex' } }, { name: 'remove_character', input: { character_id: 'vex' } }),
      textTurn('Removed Vex.'),
    ])
    const { room, api } = fakeRoom(newGame())
    const result = await ask(model, api)

    const [missing, badSlots] = toolResults(sent[1])
    expect(missing).toMatchObject({ is_error: true, content: 'Not applied: no character with id "nobody".' })
    expect(badSlots).toMatchObject({ is_error: true, content: 'Not applied: slots_per_row must be one of 3, 4, 5.' })
    // A second delete of the same character finds nothing left to delete.
    const [deleted, again] = toolResults(sent[2])
    expect(deleted).toMatchObject({ content: 'Applied: deleted Vex' })
    expect(again).toMatchObject({ is_error: true })
    expect(result).toMatchObject({ changes: 1, error: false })
    expect(room.game.defs.vex).toBeUndefined()
  })

  it('makes one undo step of the whole request, holding the game from before it', async () => {
    const before = newGame()
    const { model } = fakeModel([
      toolTurn({ name: 'edit_character', input: { character_id: 'orrin', hp: 5 } }),
      toolTurn({ name: 'add_character', input: { name: 'Mira', role: 'Healer', hp: 5, trait: '', abilities: [] } }),
      textTurn('Done.'),
    ])
    const { room, api } = fakeRoom(before)
    await ask(model, api)
    expect(room.commits).toBe(2)
    expect(room.history).toHaveLength(1)
    expect(room.history[0].value).toEqual({ state: before, by: 'p1' })
  })

  it("keeps the other player's move made during the request, and shows the model the game as it is now", async () => {
    const { room, api } = fakeRoom(newGame())
    const { model, sent } = fakeModel([
      toolTurn({ name: 'edit_character', input: { character_id: 'orrin', hp: 5 } }),
      () => {
        // While the model thinks, the other player renames Vex.
        const { id: _id, ...vex } = room.game.defs.vex
        room.move('p2', applyAction(room.game, { type: 'editCharacter', defId: 'vex', def: { ...vex, name: 'Vexa' } }, { seat: 'p2', random: () => 0, now: 2000 }))
        return toolTurn({ name: 'edit_character', input: { character_id: 'elowen', hp: 5 } })
      },
      textTurn('Done.'),
    ])
    await ask(model, api)

    expect(room.game.defs.vex.name).toBe('Vexa')
    expect(room.game.defs.orrin.hp).toBe(5)
    expect(room.game.defs.elowen.hp).toBe(5)
    // Undo takes back only the AI's change after the move, not the move itself.
    expect(room.history.map((entry) => entry.value.by)).toEqual(['p1', 'p2', 'p1'])
    expect(room.history[2].value.state.defs.vex.name).toBe('Vexa')
    // The summary after the move already has the new name.
    const latest = (userContent(sent[2]) as Anthropic.Beta.BetaContentBlockParam[]).at(-1)
    expect(latest).toMatchObject({ type: 'text' })
    expect((latest as { text: string }).text).toContain('"name":"Vexa"')
  })

  it('stores nothing when the request changed nothing', async () => {
    const { model } = fakeModel([toolTurn({ name: 'edit_character', input: { character_id: 'orrin', hp: 7 } }), textTurn('Orrin already has 7 HP.')])
    const { room, api } = fakeRoom(newGame())
    expect(await ask(model, api)).toEqual({ reply: 'Orrin already has 7 HP.', changes: 0, error: false })
    expect(room.commits).toBe(0)
    expect(room.game.log).toEqual([])
  })

  it('stops after the most rounds one request may take', async () => {
    let hp = 20
    const { model, sent } = fakeModel(
      Array.from({ length: MAX_AI_ROUNDS + 5 }, () => () => toolTurn({ name: 'edit_character', input: { character_id: 'orrin', hp: --hp } })),
    )
    const { api } = fakeRoom(newGame())
    const result = await ask(model, api)
    expect(sent).toHaveLength(MAX_AI_ROUNDS)
    expect(result).toMatchObject({ changes: MAX_AI_ROUNDS, error: false })
    expect(result.reply).toContain('stopped')
  })

  it('stops at the most changes one request may make', async () => {
    const calls = Array.from({ length: MAX_AI_TOOL_CALLS + 3 }, (_, i) => ({
      name: 'add_character',
      input: { name: `Extra ${i}`, role: 'Extra', hp: 3, trait: '', abilities: [] },
    }))
    const { model, sent } = fakeModel([toolTurn(...calls), textTurn('never asked')])
    const { room, api } = fakeRoom(createGame(SAMPLE_CHARACTERS.slice(0, 1), { mode: 'sharedPool' }, () => 0))
    const result = await ask(model, api)
    expect(sent).toHaveLength(1)
    expect(result).toMatchObject({ changes: MAX_AI_TOOL_CALLS, error: false })
    expect(Object.keys(room.game.defs)).toHaveLength(1 + MAX_AI_TOOL_CALLS)
  })

  it('keeps the changes already made when the model fails partway, and says what went wrong', async () => {
    const { model } = fakeModel([
      toolTurn({ name: 'edit_character', input: { character_id: 'orrin', hp: 5 } }),
      () => {
        throw new AiError('The AI took too long to answer.')
      },
    ])
    const { room, api } = fakeRoom(newGame())
    const result = await ask(model, api)
    expect(result).toEqual({ reply: 'The AI took too long to answer. (1 changes were made before that.)', changes: 1, error: true })
    expect(room.game.defs.orrin.hp).toBe(5)
  })

  it('hides the details of an unexpected failure', async () => {
    const { model } = fakeModel([
      () => {
        throw new Error('secret internals')
      },
    ])
    const result = await ask(model, fakeRoom(newGame()).api)
    expect(result).toEqual({ reply: 'The AI request failed. Try again.', changes: 0, error: true })
  })

  it('runs no tool call from a refused or cut-off answer', async () => {
    const cut = { ...toolTurn({ name: 'remove_character', input: { character_id: 'vex' } }), stop_reason: 'max_tokens' as const }
    const refused = { ...toolTurn({ name: 'remove_character', input: { character_id: 'vex' } }), stop_reason: 'refusal' as const }
    for (const reply of [cut, refused]) {
      const { room, api } = fakeRoom(newGame())
      expect(await ask(fakeModel([reply]).model, api)).toMatchObject({ changes: 0, error: true })
      expect(room.game.defs.vex).toBeDefined()
    }
  })

  it('shows the model the last few chat entries, leaving out failed replies', async () => {
    const transcript: AiEntry[] = [
      { id: 1, at: 0, seat: 'p2', from: 'ai', text: 'An answer with no question left' },
      { id: 2, at: 0, seat: 'p2', from: 'player', text: 'Add a healer' },
      { id: 3, at: 0, seat: 'p2', from: 'ai', text: 'Something went wrong.', error: true },
      { id: 4, at: 0, seat: 'p2', from: 'player', text: 'Add a healer' },
      { id: 5, at: 0, seat: 'p2', from: 'ai', text: 'Added Mira.' },
    ]
    const { model, sent } = fakeModel([textTurn('Sure.')])
    await ask(model, fakeRoom(newGame()).api, transcript)
    expect(sent[0].slice(0, -1)).toEqual([
      { role: 'user', content: 'Player 2 asked: Add a healer' },
      { role: 'user', content: 'Player 2 asked: Add a healer' },
      { role: 'assistant', content: 'Added Mira.' },
    ])
  })
})
