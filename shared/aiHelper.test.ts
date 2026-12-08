import { describe, expect, it } from 'vitest'
import type Anthropic from '@anthropic-ai/sdk'
import { AiError, MAX_AI_REPLY, MAX_AI_ROUNDS, MAX_AI_TOOL_CALLS, runAiRequest, type AiModel, type AiRoom } from './aiHelper.ts'
import { applyAction, createGame, GAME_SETTING_INFO, MAX_CHARACTERS, type GameState, type Seat } from './game.ts'
import { pushHistory, type StoredEntry } from './history.ts'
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
const stopTurn = (stop_reason: Reply['stop_reason']): Reply => ({ stop_reason, content: [{ type: 'text', text: 'partial' }] as Reply['content'] })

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
    /** The replies stored with each commit. */
    replies: [] as string[],
    /** A move by a player, the way the room stores one. */
    move(seat: Seat, next: GameState) {
      room.history = pushHistory<Entry['value']>(room.history, { state: room.game, by: seat }).history
      room.game = next
    },
    /** Undo, the way the room does it: only the newest entry, and only by the player who made it. */
    undo(seat: Seat) {
      const last = room.history.at(-1)
      if (last?.value.by !== seat) return
      room.history = room.history.slice(0, -1)
      room.game = last.value.state
    },
  }
  const api: AiRoom = {
    current: () => room.game,
    commit: (next, reply) => {
      room.move('p1', next)
      room.commits++
      room.replies.push(reply)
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

    expect(result).toEqual({ reply: 'Both Mages lost 2 HP.', changes: 2, skipped: 0, error: false })
    // The reply is stored together with the changes.
    expect(room.replies).toEqual(['Both Mages lost 2 HP.'])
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
    // After the results, the model sees its own changes and that they land when it finishes.
    const summary = (userContent(sent[1]) as Anthropic.Beta.BetaContentBlockParam[]).at(-1) as { text: string }
    expect(summary.text).toContain('"name":"Orrin","role":"Mage","hp":5')
    expect(summary.text).toContain('reach the table together when you finish')
    // The model first sees the game and the request, with no card positions.
    expect(userContent(sent[0])).toMatch(/^Current game:[\s\S]*Player 1 asks: Give every Mage 2 less HP$/)
  })

  it('reports a rejected call and why, so the model can fix it', async () => {
    const { model, sent } = fakeModel([
      toolTurn({ name: 'edit_character', input: { character_id: 'nobody', hp: 8 } }, { name: 'new_game', input: { slots_per_row: 99 } }),
      toolTurn({ name: 'remove_character', input: { character_id: 'vex' } }, { name: 'remove_character', input: { character_id: 'vex' } }),
      textTurn('Removed Vex.'),
    ])
    const { room, api } = fakeRoom(newGame())
    const result = await ask(model, api)

    const [missing, badSlots] = toolResults(sent[1])
    expect(missing).toMatchObject({ is_error: true, content: 'Not applied: no character with id "nobody".' })
    const { min, max } = GAME_SETTING_INFO.slotsPerRow
    expect(badSlots).toMatchObject({ is_error: true, content: `Not applied: slots_per_row must be a whole number from ${min} to ${max}.` })
    // A second delete of the same character finds nothing left to delete.
    const [deleted, again] = toolResults(sent[2])
    expect(deleted).toMatchObject({ content: 'Applied: deleted Vex' })
    expect(again).toMatchObject({ is_error: true })
    expect(result).toMatchObject({ changes: 1, skipped: 0, error: false })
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
    expect(room.commits).toBe(1)
    expect(room.history).toHaveLength(1)
    expect(room.history[0].value).toEqual({ state: before, by: 'p1' })
  })

  it("keeps the other player's move made during the request, and one undo by the asker takes back the whole request", async () => {
    const before = newGame()
    const { room, api } = fakeRoom(before)
    const { model } = fakeModel([
      toolTurn({ name: 'edit_character', input: { character_id: 'orrin', hp: 5 } }),
      () => {
        // Nothing has reached the table yet.
        expect(room.game).toBe(before)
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
    expect(room.commits).toBe(1)
    expect(room.history.map((entry) => entry.value.by)).toEqual(['p2', 'p1'])
    // The request's log lines come after the move, written when the changes landed.
    expect(room.game.log.map((entry) => [entry.seat, entry.text])).toEqual([
      ['p2', expect.stringContaining('Vexa')],
      ['p1', 'asked the AI: "Give every Mage 2 less HP"'],
      ['p1', 'edited Orrin: HP 7 → 5'],
      ['p1', 'edited Elowen: HP 7 → 5'],
    ])

    room.undo('p1')
    expect(room.game.defs.vex.name).toBe('Vexa')
    expect(room.game.defs.orrin.hp).toBe(7)
    expect(room.game.defs.elowen.hp).toBe(7)
    expect(room.history.map((entry) => entry.value.by)).toEqual(['p2'])
  })

  it('leaves out a change that no longer applies when it lands, and says which', async () => {
    const { room, api } = fakeRoom(newGame())
    const { model } = fakeModel([
      toolTurn({ name: 'edit_character', input: { character_id: 'orrin', hp: 5 } }, { name: 'edit_character', input: { character_id: 'vex', hp: 2 } }),
      () => {
        // The other player deletes Vex before the AI is done.
        room.move('p2', applyAction(room.game, { type: 'removeCharacter', defId: 'vex' }, { seat: 'p2', random: () => 0, now: 2000 }))
        return textTurn('Orrin and Vex changed.')
      },
    ])
    const result = await ask(model, api)
    expect(result).toMatchObject({ changes: 1, skipped: 1, error: false })
    expect(result.reply).toMatch(
      /^Orrin and Vex changed\.\n\nMade 1 change\. 1 could not be made because the table changed in the meantime: edited Vex: HP \d+ → 2\.$/,
    )
    expect(room.replies).toEqual([result.reply])
    expect(room.game.defs.orrin.hp).toBe(5)
    expect(room.game.defs.vex).toBeUndefined()
  })

  it('puts the counts first when many changes could not be made, and says how many are not listed', async () => {
    const roster = Array.from({ length: MAX_CHARACTERS }, (_, i) => ({ ...SAMPLE_CHARACTERS[0], id: `hero${i}`, name: `Hero with a long name ${i}` }))
    const { room, api } = fakeRoom(createGame(roster, { mode: 'sharedPool' }, () => 0))
    const ids = Object.keys(room.game.defs)
    const { model } = fakeModel([
      toolTurn(...ids.map((id) => ({ name: 'edit_character', input: { character_id: id, trait: 'A much longer trait than before.' } }))),
      () => {
        // The other player deletes all but 12 of them before the AI is done.
        for (const id of ids.slice(12)) {
          room.move('p2', applyAction(room.game, { type: 'removeCharacter', defId: id }, { seat: 'p2', random: () => 0, now: 2000 }))
        }
        return textTurn('x'.repeat(5000))
      },
    ])
    const result = await ask(model, api)
    expect(result).toMatchObject({ changes: 12, skipped: MAX_CHARACTERS - 12, error: false })
    expect(result.reply.length).toBeLessThanOrEqual(MAX_AI_REPLY)
    const note = result.reply.split('\n\n')[1]
    expect(note).toMatch(/^Made 12 changes\. 48 could not be made because the table changed in the meantime: edited Hero with a long name 12: trait; /)
    const listed = note.match(/edited Hero/g)!.length
    expect(listed).toBeGreaterThan(0)
    expect(note).toMatch(new RegExp(`; and ${48 - listed} more not listed\\.$`))
  })

  it("replays only the fields an edit changed, keeping the other player's newer values", async () => {
    const { room, api } = fakeRoom(newGame())
    const { name, trait, abilities } = room.game.defs.orrin
    const { model } = fakeModel([
      // The model repeats Orrin's HP and name, and changes only the role.
      toolTurn({ name: 'edit_character', input: { character_id: 'orrin', name, hp: 7, role: 'Wizard', trait, abilities } }),
      () => {
        // Meanwhile the other player raises Orrin's HP and rewrites his trait.
        const { id: _id, ...orrin } = room.game.defs.orrin
        const edit = { ...orrin, hp: 12, trait: 'Newer trait.' }
        room.move('p2', applyAction(room.game, { type: 'editCharacter', defId: 'orrin', def: edit }, { seat: 'p2', random: () => 0, now: 2000 }))
        return textTurn('Orrin is a Wizard now.')
      },
    ])
    expect(await ask(model, api)).toMatchObject({ changes: 1, skipped: 0, error: false })
    expect(room.game.defs.orrin).toMatchObject({ role: 'Wizard', hp: 12, trait: 'Newer trait.', name })
    expect(room.game.log.at(-1)!.text).toBe('edited Orrin: role Mage → Wizard')
  })

  it("replays a new game with only the settings the model changed", async () => {
    const { room, api } = fakeRoom(newGame())
    const { model } = fakeModel([
      toolTurn({ name: 'new_game', input: { mode: 'sharedPool', slots_per_row: 4, board_limit: room.game.boardLimit } }),
      () => {
        // Meanwhile the other player starts an own-deck game with a board limit of 3.
        room.move('p2', applyAction(room.game, { type: 'newGame', mode: 'ownDecks', boardLimit: 3 }, { seat: 'p2', random: () => 0, now: 2000 }))
        return textTurn('Four slots per row.')
      },
    ])
    expect(await ask(model, api)).toMatchObject({ changes: 1, skipped: 0, error: false })
    expect(room.game).toMatchObject({ mode: 'ownDecks', slotsPerRow: 4, boardLimit: 3 })
  })

  it('gives a new character the same id on the table as the model was told', async () => {
    const { room, api } = fakeRoom(newGame())
    let n = 0
    const random = () => (n++ % 97) / 97
    const { model, sent } = fakeModel([
      toolTurn({ name: 'add_character', input: { name: 'Mira', role: 'Healer', hp: 5, trait: '', abilities: [] } }),
      () => {
        // The id the model was told, from the game after its change.
        const summary = (userContent(sent[1]) as { text?: string }[]).at(-1)!.text!
        const id = /"id":"([^"]+)","name":"Mira"/.exec(summary)![1]
        return toolTurn({ name: 'edit_character', input: { character_id: id, hp: 6 } })
      },
      textTurn('Added Mira with 6 HP.'),
    ])
    const result = await runAiRequest({ model, room: api, seat: 'p1', text: 'Add a healer', transcript: [], random, now: () => 1000 })
    expect(result).toMatchObject({ changes: 2, skipped: 0, error: false })
    const mira = Object.values(room.game.defs).find((def) => def.name === 'Mira')
    expect(mira?.hp).toBe(6)
  })

  it('stores nothing when the request changed nothing', async () => {
    const { model } = fakeModel([toolTurn({ name: 'edit_character', input: { character_id: 'orrin', hp: 7 } }), textTurn('Orrin already has 7 HP.')])
    const { room, api } = fakeRoom(newGame())
    expect(await ask(model, api)).toEqual({ reply: 'Orrin already has 7 HP.', changes: 0, skipped: 0, error: false })
    expect(room.commits).toBe(0)
    expect(room.game.log).toEqual([])
  })

  it('stops after the most rounds one request may take', async () => {
    let hp = 20
    const { model, sent } = fakeModel(
      Array.from({ length: MAX_AI_ROUNDS + 5 }, () => () => toolTurn({ name: 'edit_character', input: { character_id: 'orrin', hp: --hp } })),
    )
    const { room, api } = fakeRoom(newGame())
    const result = await ask(model, api)
    expect(sent).toHaveLength(MAX_AI_ROUNDS)
    // Unfinished work never reaches the table.
    expect(result).toMatchObject({ changes: 0, error: true })
    expect(result.reply).toContain('Nothing was changed.')
    expect(room.commits).toBe(0)
  })

  it('has room to edit every character of a full game, with some fixes', async () => {
    const roster = Array.from({ length: MAX_CHARACTERS }, (_, i) => ({ ...SAMPLE_CHARACTERS[0], id: `hero${i}`, name: `Hero ${i}` }))
    const { room, api } = fakeRoom(createGame(roster, { mode: 'sharedPool' }, () => 0))
    const ids = Object.keys(room.game.defs)
    expect(ids).toHaveLength(MAX_CHARACTERS)
    const wrong = Array.from({ length: MAX_AI_TOOL_CALLS - MAX_CHARACTERS }, () => ({ name: 'edit_character', input: { character_id: 'nobody', hp: 1 } }))
    const { model } = fakeModel([
      toolTurn(...wrong),
      toolTurn(...ids.map((id) => ({ name: 'edit_character', input: { character_id: id, hp: 9 } }))),
      textTurn('Every character has 9 HP.'),
    ])
    const result = await ask(model, api)
    expect(result).toMatchObject({ changes: MAX_CHARACTERS, error: false })
    expect(Object.values(room.game.defs).every((def) => def.hp === 9)).toBe(true)
  })

  it('stops at the most changes one request may make, and changes nothing', async () => {
    const calls = Array.from({ length: MAX_AI_TOOL_CALLS + 1 }, (_, i) => ({ name: 'edit_character', input: { character_id: 'orrin', hp: 1 + (i % 10) } }))
    const { model, sent } = fakeModel([toolTurn(...calls), textTurn('never asked')])
    const { room, api } = fakeRoom(newGame())
    const result = await ask(model, api)
    expect(sent).toHaveLength(1)
    expect(result).toMatchObject({ changes: 0, error: true })
    expect(room.commits).toBe(0)
  })

  it('changes nothing when the model fails partway, and says so', async () => {
    const before = newGame()
    const { model } = fakeModel([
      toolTurn({ name: 'edit_character', input: { character_id: 'orrin', hp: 5 } }),
      () => {
        throw new AiError('The AI took too long to answer.')
      },
    ])
    const { room, api } = fakeRoom(before)
    const result = await ask(model, api)
    expect(result).toEqual({ reply: 'The AI took too long to answer. Nothing was changed.', changes: 0, skipped: 0, error: true })
    expect(room.game).toBe(before)
    expect(room.history).toEqual([])
  })

  it('hides the details of an unexpected failure', async () => {
    const { model } = fakeModel([
      () => {
        throw new Error('secret internals')
      },
    ])
    const result = await ask(model, fakeRoom(newGame()).api)
    expect(result).toEqual({ reply: 'The AI request failed. Try again. Nothing was changed.', changes: 0, skipped: 0, error: true })
  })

  it('runs no tool call from a refused or cut-off answer', async () => {
    const cut = { ...toolTurn({ name: 'remove_character', input: { character_id: 'vex' } }), stop_reason: 'max_tokens' as const }
    const refused = { ...toolTurn({ name: 'remove_character', input: { character_id: 'vex' } }), stop_reason: 'refusal' as const }
    const paused = { ...toolTurn({ name: 'remove_character', input: { character_id: 'vex' } }), stop_reason: 'pause_turn' as const }
    for (const reply of [cut, refused, paused]) {
      const { room, api } = fakeRoom(newGame())
      expect(await ask(fakeModel([reply]).model, api)).toMatchObject({ changes: 0, error: true })
      expect(room.game.defs.vex).toBeDefined()
    }
  })

  it('commits nothing staged when the model stops without finishing', async () => {
    for (const reason of ['max_tokens', 'model_context_window_exceeded', 'refusal', 'compaction', null] as const) {
      const before = newGame()
      const { room, api } = fakeRoom(before)
      const { model } = fakeModel([toolTurn({ name: 'edit_character', input: { character_id: 'orrin', hp: 5 } }), stopTurn(reason)])
      const result = await ask(model, api)
      expect(result).toMatchObject({ changes: 0, error: true })
      expect(result.reply).toContain('Nothing was changed.')
      expect(room.game).toBe(before)
    }
  })

  it('lets a paused turn carry on, and stores the changes when the model finishes', async () => {
    const { model, sent } = fakeModel([
      toolTurn({ name: 'edit_character', input: { character_id: 'orrin', hp: 5 } }),
      stopTurn('pause_turn'),
      textTurn('Orrin has 5 HP.'),
    ])
    const { room, api } = fakeRoom(newGame())
    expect(await ask(model, api)).toMatchObject({ reply: 'Orrin has 5 HP.', changes: 1, error: false })
    // The paused turn goes back as it is, for the model to continue.
    expect(sent[2].at(-1)).toEqual({ role: 'assistant', content: stopTurn('pause_turn').content })
    expect(room.game.defs.orrin.hp).toBe(5)
  })

  it('finishes without running tool calls in an answer that did not stop for them', async () => {
    const ended = { ...toolTurn({ name: 'remove_character', input: { character_id: 'vex' } }), stop_reason: 'end_turn' as const }
    const { room, api } = fakeRoom(newGame())
    expect(await ask(fakeModel([ended]).model, api)).toMatchObject({ changes: 0, error: false })
    expect(room.game.defs.vex).toBeDefined()
  })

  it('shows the model the last few finished exchanges, leaving out failed ones and their questions', async () => {
    const transcript: AiEntry[] = [
      { id: 1, at: 0, seat: 'p2', from: 'ai', text: 'An answer with no question left' },
      { id: 2, at: 0, seat: 'p2', from: 'player', text: 'Add a healer' },
      { id: 3, at: 0, seat: 'p2', from: 'ai', text: 'Something went wrong.', error: true },
      { id: 4, at: 0, seat: 'p2', from: 'player', text: 'Add a healer' },
      { id: 5, at: 0, seat: 'p2', from: 'ai', text: 'Added Mira.' },
      { id: 6, at: 0, seat: 'p1', from: 'player', text: 'Something refused' },
      { id: 7, at: 0, seat: 'p1', from: 'ai', text: 'The AI declined that request. Nothing was changed.', error: true },
    ]
    const { model, sent } = fakeModel([textTurn('Sure.')])
    await ask(model, fakeRoom(newGame()).api, transcript)
    expect(sent[0].slice(0, -1)).toEqual([
      { role: 'user', content: 'Player 2 asked: Add a healer' },
      { role: 'assistant', content: 'Added Mira.' },
    ])
  })
})
