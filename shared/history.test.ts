import { describe, expect, it } from 'vitest'
import {
  CHARACTER_LIMITS,
  createGame,
  GAME_SETTING_INFO,
  LAYOUT_LIMITS,
  MARKER_LIMITS,
  MAX_CHARACTERS,
  MAX_LOG,
  MAX_RESULTS,
  MAX_TURN,
  NOTE_MAX,
  PLAYER_NAME_MAX,
  SEATS,
  TRACKER_LIMITS,
  ZONE_KINDS,
  type CharacterDef,
  type GameResult,
} from './game.ts'
import {
  historyKey,
  keyLegacyHistory,
  MAX_HISTORY,
  pushHistory,
  STORAGE_VALUE_LIMIT,
  type StoredEntry,
} from './history.ts'

const pushMany = (count: number, history: StoredEntry<number>[] = []) => {
  for (let i = 0; i < count; i++) history = pushHistory(history, i).history
  return history
}

describe('pushHistory', () => {
  it('gives keys that sort in the order the entries were made', () => {
    const history = pushMany(12)
    const keys = history.map((entry) => entry.key)
    expect(keys).toEqual([...keys].sort())
    expect(keys[9] < keys[10]).toBe(true)
    expect(history.map((entry) => entry.value)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
  })

  it('drops the oldest entry past the limit and says which key to delete', () => {
    const full = pushMany(MAX_HISTORY)
    const { history, dropped } = pushHistory(full, 99)
    expect(history).toHaveLength(MAX_HISTORY)
    expect(dropped).toEqual([full[0].key])
    expect(history[0]).toEqual(full[1])
    expect(history.at(-1)).toEqual({ key: historyKey(MAX_HISTORY + 1), value: 99 })
    expect(full).toHaveLength(MAX_HISTORY)
  })

  it('carries on after the newest entry, also after an undo', () => {
    const history = pushMany(3).slice(0, -1)
    expect(pushHistory(history, 7).history.at(-1)?.key).toBe(historyKey(3))
    expect(pushHistory([], 7)).toEqual({ history: [{ key: historyKey(1), value: 7 }], dropped: [] })
  })
})

describe('keyLegacyHistory', () => {
  it('keys an old single list in order, keeping the newest entries', () => {
    const list = Array.from({ length: MAX_HISTORY + 2 }, (_, i) => i)
    const history = keyLegacyHistory(list)
    expect(history.map((entry) => entry.value)).toEqual(list.slice(2))
    expect(history[0].key).toBe(historyKey(1))
    expect(pushHistory(history, 99).history.at(-1)?.key).toBe(historyKey(MAX_HISTORY + 1))
  })
})

describe('storage size', () => {
  it('keeps the biggest possible game far under the limit on one stored value', () => {
    // Every list at its cap and every text full, in a script that takes more bytes per letter than
    // English. Built from the game's own caps, so raising one makes this measure the new worst case.
    const text = (length: number) => '漢'.repeat(length)
    const limits = CHARACTER_LIMITS
    const defs = Array.from({ length: MAX_CHARACTERS }, (_, i): CharacterDef => ({
      id: `def-${i}`,
      name: text(limits.name),
      role: text(limits.role),
      hp: limits.hp,
      trait: text(limits.text),
      abilities: Array.from({ length: limits.abilities }, () => ({ name: text(limits.name), cost: limits.cost, text: text(limits.text) })),
    }))
    const names = { p1: { name: text(PLAYER_NAME_MAX) }, p2: { name: text(PLAYER_NAME_MAX) } }
    // Own decks give every player a card of every character.
    const state = createGame(defs, { mode: 'ownDecks', names }, () => 0)
    state.zoneNames = Object.fromEntries(ZONE_KINDS.map((kind) => [kind, text(LAYOUT_LIMITS.name)])) as typeof state.zoneNames
    state.markerTypes = Array.from({ length: MARKER_LIMITS.types }, (_, i) => ({ id: `mk-${i}`, name: text(MARKER_LIMITS.name), kind: 'counter', color: 0 }))
    // Every card carries every marker at its biggest count.
    for (const card of Object.values(state.cards)) {
      card.markers = Object.fromEntries(state.markerTypes.map((type) => [type.id, MARKER_LIMITS.max]))
    }
    state.trackers = Array.from({ length: TRACKER_LIMITS.trackers }, (_, i) => ({
      id: `tr-${i}`,
      name: text(TRACKER_LIMITS.name),
      scope: 'perPlayer',
      start: TRACKER_LIMITS.min,
      values: { p1: TRACKER_LIMITS.min, p2: TRACKER_LIMITS.min },
    }))
    // Log lines have no cap of their own. The longest the game writes is a note, or the line for a row
    // taken away, which names every card moved off both players' rows ("Aldric to Josh's Team, ...").
    const movedCard = limits.name + PLAYER_NAME_MAX + LAYOUT_LIMITS.name + 10
    const longestLine = Math.max(NOTE_MAX, 100 + SEATS.length * GAME_SETTING_INFO.slotsPerRow.max * movedCard)
    // A full log, every line that long, in both players' words.
    state.log = Array.from({ length: MAX_LOG }, (_, i) => ({ id: i, at: Date.now(), seat: 'p1', text: text(longestLine), publicText: text(longestLine) }))
    // Every result kept, each naming every card of the game: a result names the cards on the boards
    // and in the Defeated piles, and with the own-side rule off one side can hold all of them.
    const onBoard = LAYOUT_LIMITS.rows * GAME_SETTING_INFO.slotsPerRow.max
    const cardNames = Object.keys(state.cards).map(() => text(limits.name))
    const result: GameResult = {
      at: Date.now(),
      mode: 'ownDecks',
      winner: 'p1',
      names: { p1: text(PLAYER_NAME_MAX), p2: text(PLAYER_NAME_MAX) },
      turn: MAX_TURN,
      sides: {
        p1: { board: cardNames.slice(0, onBoard), defeated: cardNames.slice(2 * onBoard) },
        p2: { board: cardNames.slice(onBoard, 2 * onBoard), defeated: [] },
      },
    }
    expect(SEATS.flatMap((seat) => [...result.sides[seat].board, ...result.sides[seat].defeated])).toHaveLength(2 * MAX_CHARACTERS)
    state.results = Array.from({ length: MAX_RESULTS }, () => result)
    // UTF-8 JSON is at least as big as the stored form: that stores these letters in 2 bytes, not 3.
    const bytes = new TextEncoder().encode(JSON.stringify({ state, by: 'p1' })).length
    // About 2.3 MB with today's caps: the log (1.3 MB), the characters (0.4 MB) and the results
    // (0.55 MB). Under a third of the limit, which leaves room for what later versions add to the game.
    expect(bytes).toBeGreaterThan(2_000_000)
    expect(bytes).toBeLessThan(STORAGE_VALUE_LIMIT / 3)
  })
})
