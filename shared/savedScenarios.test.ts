import { describe, expect, it } from 'vitest'
import { CHARACTER_LIMITS, createGame, MAX_CHARACTERS, SEATS, viewFor, type CharacterDef } from './game.ts'
import { STORAGE_VALUE_LIMIT } from './history.ts'
import { SAMPLE_CHARACTERS } from './sampleCharacters.ts'
import {
  addSaved,
  checkNewSaved,
  findConfirmed,
  isAnswerTo,
  isSavedScenarioId,
  SAVED_DONE,
  MAX_SAVED_SCENARIOS,
  MAX_SENT_SCENARIO_NAME,
  newSavedScenarioId,
  readSavedList,
  removeSaved,
  renameSaved,
  SAVED_GONE,
  sameConfirmedName,
  SCENARIO_NAME_MAX,
  type SavedScenarioInfo,
} from './savedScenarios.ts'
import { scenarioFromState } from './scenario.ts'

const info = (name: string, id = newSavedScenarioId()): SavedScenarioInfo => ({ id, name, savedAt: 1000, by: 'p1' })

const listOf = (count: number) => {
  let list: SavedScenarioInfo[] = []
  for (let i = 0; i < count; i++) {
    const added = addSaved(list, info(`Scenario ${i + 1}`))
    if (!added.ok) throw new Error(added.error)
    list = added.list
  }
  return list
}

describe('saved scenario list', () => {
  it('adds newest first, with the name tidied onto one line', () => {
    const first = addSaved([], info('  Turn 5\n  full boards '))
    expect(first.ok && first.list.map((saved) => saved.name)).toEqual(['Turn 5 full boards'])
    const second = first.ok && addSaved(first.list, info('Mage at 2 HP'))
    expect(second && second.ok && second.list.map((saved) => saved.name)).toEqual(['Mage at 2 HP', 'Turn 5 full boards'])
  })

  it('refuses a missing, too long or taken name, saying why', () => {
    const list = listOf(1)
    expect(checkNewSaved(list, '   ')).toEqual({ ok: false, error: 'Give the scenario a name.' })
    expect(checkNewSaved(list, 'x'.repeat(SCENARIO_NAME_MAX))).toEqual({ ok: true, name: 'x'.repeat(SCENARIO_NAME_MAX) })
    expect(checkNewSaved(list, 'x'.repeat(SCENARIO_NAME_MAX + 1))).toEqual({ ok: false, error: `A scenario name can be up to ${SCENARIO_NAME_MAX} characters.` })
    expect(checkNewSaved(list, 'SCENARIO 1')).toEqual({
      ok: false,
      error: 'There is already a scenario called "SCENARIO 1". Pick another name, or delete that one first.',
    })
  })

  it('refuses with a reason a name too long for a room to take, so the room hook never sends one', () => {
    const tooLong = 'x'.repeat(MAX_SENT_SCENARIO_NAME + 1)
    const list = listOf(1)
    expect(checkNewSaved(list, tooLong)).toEqual({ ok: false, error: `A scenario name can be up to ${SCENARIO_NAME_MAX} characters.` })
    expect(renameSaved(list, list[0].id, tooLong)).toEqual({ ok: false, error: `A scenario name can be up to ${SCENARIO_NAME_MAX} characters.` })
  })

  it(`keeps up to ${MAX_SAVED_SCENARIOS}`, () => {
    const full = listOf(MAX_SAVED_SCENARIOS)
    expect(full).toHaveLength(MAX_SAVED_SCENARIOS)
    expect(addSaved(full, info('One more'))).toEqual({
      ok: false,
      error: `There are already ${MAX_SAVED_SCENARIOS} saved scenarios. Delete one to save another.`,
    })
    const fewer = removeSaved(full, full[3].id)
    expect(fewer.ok && addSaved(fewer.list, info('One more')).ok).toBe(true)
  })

  it('renames one, keeping its place and date, and refuses a taken name', () => {
    const list = listOf(3)
    const renamed = renameSaved(list, list[1].id, ' Late game ')
    expect(renamed.ok && renamed.list.map((saved) => saved.name)).toEqual(['Scenario 3', 'Late game', 'Scenario 1'])
    expect(renamed.ok && renamed.list[1].savedAt).toBe(list[1].savedAt)
    // Its own name in other capitals is fine; another's is not.
    expect(renameSaved(list, list[1].id, 'scenario 2').ok).toBe(true)
    expect(renameSaved(list, list[1].id, 'Scenario 1').ok).toBe(false)
    expect(renameSaved(list, list[1].id, '')).toEqual({ ok: false, error: 'Give the scenario a name.' })
  })

  it('says so when the scenario was deleted meanwhile', () => {
    const list = listOf(2)
    expect(renameSaved(list, 'sc-missing0', 'X')).toEqual({ ok: false, error: SAVED_GONE })
    expect(removeSaved(list, 'sc-missing0')).toEqual({ ok: false, error: SAVED_GONE })
    const removed = removeSaved(list, list[0].id)
    expect(removed.ok && removed.list).toEqual([list[1]])
  })

  it('reads a stored list, skipping anything that is not an entry', () => {
    const good = info('Good')
    const stored = [good, { ...good }, { id: 'bad id', name: 'X', savedAt: 1 }, { id: newSavedScenarioId(), name: '', savedAt: 1 }, null, 'x', { ...info('No seat'), by: 'p3' }]
    const read = readSavedList(stored)
    expect(read.map((saved) => saved.name)).toEqual(['Good', 'No seat'])
    expect(read[1]).not.toHaveProperty('by')
    expect(readSavedList('nope')).toEqual([])
    // Names that differ only in capitals, which save and rename refuse: the newest (first) one stays.
    expect(readSavedList([info('Same'), info('SAME')]).map((saved) => saved.name)).toEqual(['Same'])
    expect(readSavedList(Array.from({ length: 20 }, (_, i) => info(`S${i}`)))).toHaveLength(MAX_SAVED_SCENARIOS)
  })

  it('makes ids that pass its own check and differ', () => {
    const ids = Array.from({ length: 50 }, newSavedScenarioId)
    expect(ids.every(isSavedScenarioId)).toBe(true)
    expect(new Set(ids).size).toBe(ids.length)
    for (const bad of ['', 'sc-', 'sc-ABCDEFGH', 'scenario:x', '__proto__', 7]) expect(isSavedScenarioId(bad)).toBe(false)
  })
})

describe('what a room saves', () => {
  it('is made from the whole game, never a view', () => {
    const game = createGame(SAMPLE_CHARACTERS, { mode: 'ownDecks' }, Math.random)
    expect(scenarioFromState(game, 'Decks')).not.toBeNull()
    for (const seat of SEATS) expect(scenarioFromState(viewFor(game, seat), 'Decks')).toBeNull()
  })

  it(`fits ${MAX_SAVED_SCENARIOS} of the biggest scenario in one room, each far under the storage limit on one value`, () => {
    // Every character at every limit, in a script that takes 3 bytes per letter, dealt to both decks.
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
    const scenario = scenarioFromState(createGame(defs, { mode: 'ownDecks' }, Math.random), text(SCENARIO_NAME_MAX))!
    expect(scenario.zones['p1.deck']).toHaveLength(MAX_CHARACTERS)
    // UTF-8 JSON is at least as big as the stored form, which keeps these letters in 2 bytes.
    const bytes = new TextEncoder().encode(JSON.stringify(scenario)).length
    expect(bytes).toBeLessThan(STORAGE_VALUE_LIMIT / 4)
    // A Durable Object holds 1 GB on the Free plan: ten of these are a few MB.
    expect(bytes * MAX_SAVED_SCENARIOS).toBeLessThan(25_000_000)
  })
})

describe('answers to a room request', () => {
  it('match only the request waiting for one', () => {
    expect(isAnswerTo(4, { request: 4 })).toBe(true)
    // A late answer to a request that timed out is not the answer to the newer one.
    expect(isAnswerTo(5, { request: 4 })).toBe(false)
    expect(isAnswerTo(null, { request: 4 })).toBe(false)
    expect(isAnswerTo(4, {})).toBe(false)
  })

  it('say what was done the same way in a room and in practice', () => {
    expect(SAVED_DONE.saved('Turn 5')).toBe('Saved "Turn 5".')
    expect(SAVED_DONE.loaded('Turn 5')).toBe('Loaded "Turn 5".')
    expect(SAVED_DONE.renamed('Late game')).toBe('Renamed to "Late game".')
    expect(SAVED_DONE.deleted('Turn 5')).toBe('Deleted "Turn 5".')
  })

  it('send the cleaned name, which always fits a message, however the typed one was padded', () => {
    const list = listOf(1)
    const typed = 'Act' + '\u00a0'.repeat(MAX_SENT_SCENARIO_NAME + 1) + 'Two'
    const renamed = renameSaved(list, list[0].id, typed)
    expect(renamed.ok && renamed.list[0].name).toBe('Act Two')
    expect(checkNewSaved(list, typed)).toEqual({ ok: true, name: 'Act Two' })
  })
})

describe('findConfirmed', () => {
  const list = [info('Opening', 'sc-abcdefgh1234')]
  const id = list[0].id

  it('finds the scenario when it still has the name the player confirmed, after the usual cleaning', () => {
    expect(findConfirmed(list, id, 'Opening', 'Load')).toEqual({ ok: true, info: list[0] })
    expect(findConfirmed(list, id, ' Opening ', 'Delete')).toEqual({ ok: true, info: list[0] })
  })

  it('refuses when a rename changed only the case, as the sheet does: a rename is a rename', () => {
    const renamed = renameSaved(list, id, 'OPENING')
    if (!renamed.ok) throw new Error(renamed.error)
    expect(findConfirmed(renamed.list, id, 'Opening', 'Delete')).toEqual({
      ok: false,
      error: '"Opening" is now called "OPENING". Tap Delete again if you still want to.',
    })
    expect(findConfirmed(list, id, 'opening', 'Load').ok).toBe(false)
    // The sheet's own check agrees.
    expect(sameConfirmedName(renamed.list[0].name, 'Opening')).toBe(false)
    expect(sameConfirmedName(list[0].name, ' Opening ')).toBe(true)
  })

  it('takes a request without a name, from an older browser, on the id alone', () => {
    expect(findConfirmed(list, id, undefined, 'Load')).toEqual({ ok: true, info: list[0] })
  })

  it('refuses when the scenario was renamed after the player confirmed', () => {
    const renamed = renameSaved(list, id, 'Final')
    if (!renamed.ok) throw new Error(renamed.error)
    expect(findConfirmed(renamed.list, id, 'Opening', 'Delete')).toEqual({
      ok: false,
      error: '"Opening" is now called "Final". Tap Delete again if you still want to.',
    })
    expect(findConfirmed(renamed.list, id, 'Opening', 'Load')).toEqual({
      ok: false,
      error: '"Opening" is now called "Final". Tap Load again if you still want to.',
    })
  })

  it('says when it is gone', () => {
    expect(findConfirmed([], id, 'Opening', 'Load')).toEqual({ ok: false, error: SAVED_GONE })
  })
})
