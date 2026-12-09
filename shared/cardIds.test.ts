import { describe, expect, it } from 'vitest'
import { applyAction, createGame, type Action, type GameState, type Seat } from './game.ts'
import { liftNextId, restoreSnapshot } from './history.ts'
import { SAMPLE_CHARACTERS } from './sampleCharacters.ts'
import { scenarioFromState } from './scenario.ts'

// Card ids come from `nextId`, and it never goes back: a stale move from the other browser, sent
// before it heard of an undo, a new game or a load, must never reach a different card under an old id.

const ctx = (seat: Seat = 'p1') => ({ seat, random: () => 0.4, now: 1000 })
const play = (state: GameState, action: Action, seat: Seat = 'p1') => applyAction(state, action, ctx(seat))
const ids = (state: GameState) => Object.keys(state.cards)
const highest = (state: GameState) => Math.max(...ids(state).map((id) => Number(id.slice(1))))

describe('card ids never come back', () => {
  const start = () => createGame(SAMPLE_CHARACTERS, { mode: 'sharedPool' }, Math.random)

  it('a new game carries on from the old one', () => {
    const before = start()
    const fresh = play(before, { type: 'newGame', mode: 'ownDecks' })
    expect(ids(fresh).some((id) => Object.hasOwn(before.cards, id))).toBe(false)
    expect(Math.min(...ids(fresh).map((id) => Number(id.slice(1))))).toBe(before.nextId)
    expect(fresh.nextId).toBe(highest(fresh) + 1)
  })

  it('a card set carries on from the old game', () => {
    const before = start()
    const loaded = play(before, { type: 'loadCharacters', name: 'Two', characters: SAMPLE_CHARACTERS.slice(0, 2) })
    expect(ids(loaded).some((id) => Object.hasOwn(before.cards, id))).toBe(false)
    expect(loaded.nextId).toBeGreaterThan(before.nextId)
  })

  it('a scenario carries on from the game it replaces', () => {
    const before = start()
    const loaded = play(before, { type: 'loadScenario', scenario: scenarioFromState(before, 'Same')! })
    expect(ids(loaded).some((id) => Object.hasOwn(before.cards, id))).toBe(false)
    expect(loaded.nextId).toBe(before.nextId + ids(before).length)
  })

  it('undo keeps the higher nextId, so a card made after it gets a new id', () => {
    const before = start()
    const fresh = play(before, { type: 'newGame', mode: 'sharedPool' })
    const undone = restoreSnapshot(fresh, before)
    // The old table is back, card for card, but its next card id is past every one the new game used.
    expect(undone.cards).toBe(before.cards)
    expect(undone.nextId).toBe(fresh.nextId)
    const again = play(undone, { type: 'newGame', mode: 'sharedPool' })
    expect(ids(again).some((id) => Object.hasOwn(before.cards, id) || Object.hasOwn(fresh.cards, id))).toBe(false)
  })

  it('undo of a move that made no card changes nothing else', () => {
    const before = start()
    const moved = play(before, { type: 'randomPick', seat: 'p1' })
    expect(moved.nextId).toBe(before.nextId)
    expect(restoreSnapshot(moved, before)).toBe(before)
  })

  it('a room stored before this change loads as it was', () => {
    // Stored rooms already have a nextId past every card; nothing in them needs changing.
    const stored = JSON.parse(JSON.stringify(start())) as GameState
    const fresh = play(stored, { type: 'newGame', mode: 'sharedPool' })
    expect(fresh.nextId).toBe(stored.nextId + ids(fresh).length)
  })
})

describe('a room waking up', () => {
  it('lifts nextId past every snapshot, for rooms that took it back before this was fixed', () => {
    const game = { nextId: 21, name: 'live' }
    const lifted = liftNextId(game, [{ nextId: 81 }, { nextId: 5 }])
    expect(lifted).toEqual({ nextId: 81, name: 'live' })
    expect(game.nextId).toBe(21)
    // Already past every snapshot: the same game back.
    const ahead = { nextId: 90 }
    expect(liftNextId(ahead, [{ nextId: 81 }])).toBe(ahead)
    expect(liftNextId(ahead, [])).toBe(ahead)
  })

  it('S4: lifts the game counter past every snapshot too', () => {
    const game = { nextId: 90, lastGameNumber: 2 }
    expect(liftNextId(game, [{ nextId: 81, lastGameNumber: 5 }, { nextId: 5 }])).toEqual({ nextId: 90, lastGameNumber: 5 })
    expect(liftNextId(game, [{ nextId: 81, lastGameNumber: 1 }])).toBe(game)
  })
})

describe('the game counter on undo', () => {
  it('S4: undo keeps the higher game counter, so the next game gets a number never used', () => {
    const before = createGame(SAMPLE_CHARACTERS, { mode: 'sharedPool' }, Math.random)
    const fresh = play(before, { type: 'newGame', mode: 'sharedPool' })
    const undone = restoreSnapshot(fresh, before)
    expect(undone.gameNumber).toBe(before.gameNumber)
    expect(undone.lastGameNumber).toBe(fresh.gameNumber)
  })
})

describe('a card added to a face-down deck', () => {
  /** Own decks, with one card each player has seen put back on the deck. */
  const withReturned = () => {
    let state = createGame(SAMPLE_CHARACTERS, { mode: 'ownDecks' }, Math.random)
    state = play(state, { type: 'draw', seat: 'p1', count: 2 })
    const returned = state.zones['p1.team'][0]
    state = play(state, { type: 'move', cardId: returned, to: 'p1.deck' })
    expect(state.zones['p1.deck']).toContain(returned)
    return state
  }
  const added = (state: GameState, random: () => number) =>
    applyAction(state, { type: 'addCharacter', def: { name: 'Newcomer', role: 'Tank', hp: 9, trait: '', abilities: [] }, to: 'reserve' }, { seat: 'p1', random, now: 1000 })

  it('never makes an id that was seen name a different character', () => {
    for (const at of [0, 0.3, 0.6, 0.99]) {
      const before = withReturned()
      const after = added(before, () => at)
      for (const id of ids(before)) {
        if (Object.hasOwn(after.cards, id)) expect(after.cards[id].defId, `${id} at ${at}`).toBe(before.cards[id].defId)
      }
    }
  })

  it('gives the deck fresh ids in deck order, so the new card is not told apart by its id', () => {
    for (const at of [0, 0.3, 0.6, 0.99]) {
      const before = withReturned()
      const after = added(before, () => at)
      for (const seat of ['p1', 'p2'] as const) {
        const deck = after.zones[`${seat}.deck`]
        const numbers = deck.map((id) => Number(id.slice(1)))
        expect(numbers).toEqual([...numbers].sort((a, b) => a - b))
        expect(numbers.every((n) => n >= before.nextId)).toBe(true)
      }
      // The new card sits where the random put it, not last.
      const newcomer = after.zones['p1.deck'].findIndex((id) => after.defs[after.cards[id].defId].name === 'Newcomer')
      expect(newcomer).toBe(Math.floor(at * (before.zones['p1.deck'].length + 1)))
      expect(after.nextId).toBe(highest(after) + 1)
    }
  })
})
