import { describe, expect, it } from 'vitest'
import {
  ALL_ZONES,
  applyAction,
  cardName,
  createGame,
  DRAFT_MODES,
  isSecretFrom,
  MAX_CHARACTERS,
  SEATS,
  usesPool,
  viewFor,
  type Action,
  type DraftMode,
  type GameState,
  type Seat,
  type ZoneId,
} from './game.ts'
import { pushHistory } from './history.ts'
import { SAMPLE_CHARACTERS } from './sampleCharacters.ts'
import {
  MAX_SCENARIO_CARDS,
  MAX_SCENARIO_FILE_LENGTH,
  parseScenario,
  parseScenarioFile,
  readScenario,
  scenarioFileName,
  scenarioFromState,
  type Scenario,
} from './scenario.ts'

/** A repeatable random, so tests can shuffle and make ids without depending on luck. */
const seeded = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647

/**
 * A table with everything a scenario holds: 3 rows, renamed zones, a secret pile, an open pile and a
 * shared one, markers of both kinds, both kinds of tracker with changed values, the turn marker, and
 * cards hurt, charged and marked across the table, some face down to one or both players.
 */
function richGame(mode: DraftMode): GameState {
  const random = seeded(7)
  let state = createGame(SAMPLE_CHARACTERS, { mode }, random)
  const run = (action: Action, seat: Seat = 'p1') => {
    const next = applyAction(state, action, { seat, random, now: 1000 })
    // Every step must do something, or the table isn't what this test thinks it is.
    expect(next, JSON.stringify(action)).not.toBe(state)
    state = next
  }
  run({ type: 'setName', seat: 'p1', name: 'Josh' })
  run({ type: 'setName', seat: 'p2', name: 'Sam' }, 'p2')
  run({ type: 'setRule', rule: 'turnOrder', on: false })
  run({ type: 'setRule', rule: 'defeatAtZero', on: true })
  run({ type: 'setScreenSync', sync: 'separate' })
  run({ type: 'setSetting', setting: 'rowCount', value: 3 })
  run({ type: 'setSetting', setting: 'slotsPerRow', value: 4 })
  run({ type: 'setSetting', setting: 'teamSize', value: 6 })
  run({ type: 'setSetting', setting: 'turnEnergy', value: 1 })
  run({ type: 'renameZone', kind: 'rearguard', name: 'Bench' })
  run({ type: 'setPile', pile: 'pile1', on: true, secret: true, name: 'Hand' })
  run({ type: 'setPile', pile: 'pile2', on: true, secret: false, name: 'Discard' })
  run({ type: 'setPile', pile: 'sharedPile1', on: true, name: 'Market' })
  run({ type: 'addMarkerType', name: 'Shield', kind: 'counter' })
  run({ type: 'addMarkerType', name: 'Stunned', kind: 'tag' })
  const [shield, stunned] = state.markerTypes.map((type) => type.id)
  run({ type: 'addTracker', name: 'Life', scope: 'perPlayer', start: 20 })
  run({ type: 'addTracker', name: 'Round', scope: 'shared', start: 1 })
  run({ type: 'adjustTracker', trackerId: state.trackers[0].id, side: 'p2', delta: -3 })
  run({ type: 'adjustTracker', trackerId: state.trackers[1].id, side: 'shared', delta: 4 })
  // Player 1 takes 4 characters and player 2 takes 5, from the shared pool or their own pool or deck.
  for (const [seat, count] of [['p1', 4], ['p2', 5]] as const) {
    if (usesPool(mode)) for (const cardId of state.zones.pool.slice(0, count)) run({ type: 'move', cardId, to: `${seat}.team` }, seat)
    else if (mode === 'ownDecks') run({ type: 'draw', seat, count }, seat)
    else {
      // "Draw & keep" deals one choice at a time, and keeping it is the pick.
      for (let i = 0; i < count; i++) {
        run({ type: 'offer', seat, count: 1 }, seat)
        run({ type: 'move', cardId: state.zones[`${seat}.offer`][0], to: `${seat}.team` }, seat)
      }
    }
  }
  const [a1, b1, c1, d1] = state.zones['p1.team']
  run({ type: 'move', cardId: a1, to: 'p1.vanguard', slot: 3 })
  run({ type: 'move', cardId: b1, to: 'p1.support', slot: 1 })
  run({ type: 'move', cardId: c1, to: 'p1.pile1' })
  run({ type: 'move', cardId: d1, to: 'sharedPile1' })
  run({ type: 'adjustHp', cardId: a1, delta: -2 })
  run({ type: 'adjustMarker', cardId: a1, markerId: shield, delta: 2 })
  run({ type: 'adjustEnergy', cardId: b1, delta: 3 })
  run({ type: 'setTag', cardId: c1, markerId: stunned, on: true })
  const [a2, b2, c2, d2] = state.zones['p2.team']
  run({ type: 'move', cardId: a2, to: 'p2.rearguard', slot: 0 }, 'p2')
  run({ type: 'move', cardId: b2, to: 'p2.pile2' }, 'p2')
  run({ type: 'move', cardId: c2, to: 'p2.pile1' }, 'p2')
  run({ type: 'move', cardId: d2, to: 'p2.defeated' }, 'p2')
  run({ type: 'adjustMarker', cardId: c2, markerId: shield, delta: 5 }, 'p2')
  // Player 2 keeps one character in their team, face down to player 1.
  if (mode === 'drawKeep') run({ type: 'offer', seat: 'p2', count: 2 }, 'p2')
  run({ type: 'startTurns', first: 'p2' })
  run({ type: 'endTurn', turn: 1 }, 'p2')
  return state
}

/** Whether no player sees this zone's cards: a load shuffles it. */
const faceDown = (state: GameState, zone: ZoneId) => SEATS.every((seat) => isSecretFrom(state, zone, seat))

/** A list in a fixed order whatever order it came in, for piles a load shuffles. */
const sorted = <T>(list: T[]) => [...list].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))

/**
 * The table as players see it, with every id swapped for what it stands for, to compare two games.
 * Face-down piles count as the same in any order.
 */
function table(state: GameState) {
  const markerName = (id: string) => state.markerTypes.find((type) => type.id === id)!.name
  return {
    mode: state.mode,
    settings: [state.slotsPerRow, state.boardLimit, state.teamSize, state.startEnergy, state.rowCount, state.turnEnergy],
    screenSync: state.screenSync,
    rules: state.rules,
    zoneNames: state.zoneNames,
    piles: state.piles,
    draftTurn: state.draftTurn,
    turnMarker: state.turnMarker,
    characters: Object.values(state.defs).map(({ id: _id, ...def }) => def),
    markerTypes: state.markerTypes.map(({ id: _id, ...type }) => type),
    trackers: state.trackers.map(({ id: _id, ...tracker }) => tracker),
    zones: Object.fromEntries(
      ALL_ZONES.map((zone) => {
        const cards = state.zones[zone].map((id) => {
          const { defId, hp, energy, markers, slot } = state.cards[id]
          const named = markers && Object.fromEntries(Object.entries(markers).map(([markerId, value]) => [markerName(markerId), value]))
          return { name: state.defs[defId].name, hp, energy, markers: named, slot }
        })
        return [zone, faceDown(state, zone) ? sorted(cards) : cards]
      }),
    ),
  }
}

/** Another game to load into: other players' names, a log, a recorded result and a roll. */
function otherGame(): GameState {
  const random = seeded(3)
  let state = createGame(SAMPLE_CHARACTERS.slice(0, 3), { mode: 'ownDecks' }, random)
  const steps: [Action, Seat][] = [
    [{ type: 'setName', seat: 'p1', name: 'Ann' }, 'p1'],
    [{ type: 'setName', seat: 'p2', name: 'Bo' }, 'p2'],
    [{ type: 'addMarkerType', name: 'Poison', kind: 'counter' }, 'p1'],
    [{ type: 'recordResult', winner: 'p2' }, 'p1'],
    [{ type: 'rollDice', count: 2, sides: 6 }, 'p2'],
  ]
  for (const [action, seat] of steps) state = applyAction(state, action, { seat, random, now: 500 })
  return state
}

const load = (state: GameState, scenario: Scenario, seat: Seat = 'p1') =>
  applyAction(state, { type: 'loadScenario', scenario }, { seat, random: seeded(11), now: 2000 })

/** A valid scenario to break in the tests below. Made once: each test gets its own copy. */
let baseScenario: Scenario | undefined
const base = () => structuredClone((baseScenario ??= scenarioFromState(richGame('sharedPool'), 'Turn 5')!))
/** The base file as an "Own deck" game: its pool card (that mode has no pool) goes to the first deck. */
const toOwnDecks = (f: Record<string, any>) => {
  f.mode = 'ownDecks'
  f.zones['p1.deck'] = f.zones.pool
  delete f.zones.pool
}
const withChange = (change: (file: Record<string, any>) => void) => {
  const file = JSON.parse(JSON.stringify(base()))
  change(file)
  return file
}

describe('scenarioFromState', () => {
  it('writes the table with ids of its own, the same for the same table', () => {
    const state = richGame('drawKeep')
    const scenario = scenarioFromState(state, '  Turn 5  ')!
    expect(scenario).toMatchObject({ format: 'card-playground-scenario', version: 1, name: 'Turn 5', mode: 'drawKeep', draftTurn: 'p1' })
    expect(scenario.settings).toEqual({ slotsPerRow: 4, boardLimit: 5, teamSize: 6, startEnergy: 0, rowCount: 3, turnEnergy: 1 })
    expect(scenario.characters.map((c) => c.id)).toEqual(SAMPLE_CHARACTERS.map((_, i) => `ch${i + 1}`))
    expect(scenario.markerTypes).toEqual([
      { id: 'mk1', name: 'Shield', kind: 'counter', color: 0 },
      { id: 'mk2', name: 'Stunned', kind: 'tag', color: 1 },
    ])
    expect(scenario.trackers).toEqual([
      { name: 'Life', scope: 'perPlayer', start: 20, values: { p1: 20, p2: 17 } },
      { name: 'Round', scope: 'shared', start: 1, values: { shared: 5 } },
    ])
    expect(scenario.turnMarker).toEqual({ seat: 'p1', number: 2 })
    expect(scenario.zones['p1.vanguard']).toEqual([{ character: expect.any(String), hp: expect.any(Number), energy: 1, markers: { mk1: 2 }, slot: 3 }])
    expect(scenario.zones['p1.pile1']).toEqual([expect.objectContaining({ markers: { mk2: 1 } })])
    // Empty zones are left out, and nothing about the players is kept.
    expect(Object.keys(scenario.zones)).not.toContain('p1.team')
    for (const key of ['log', 'players', 'results', 'lastRandom', 'nextId', 'cards', 'defs']) expect(scenario).not.toHaveProperty(key)
    expect(scenarioFromState(structuredClone(state), 'Turn 5')).toEqual(scenario)
  })

  it("refuses a player's view, which has blanked cards, but takes one with nothing face down", () => {
    for (const mode of DRAFT_MODES) {
      const state = richGame(mode)
      for (const seat of SEATS) expect(scenarioFromState(viewFor(state, seat), 'x')).toBeNull()
    }
    // A shared-pool game before any pick has nothing hidden: a view is the whole table then.
    const fresh = createGame(SAMPLE_CHARACTERS, { mode: 'sharedPool' }, () => 0)
    expect(scenarioFromState(viewFor(fresh, 'p2'), 'x')).toEqual(scenarioFromState(fresh, 'x'))
  })

  it('refuses a game whose card points at a character it does not have', () => {
    const state = richGame('sharedPool')
    state.cards[state.zones['p1.pile1'][0]].defId = 'gone'
    expect(scenarioFromState(state, 'x')).toBeNull()
  })
})

describe('loading a scenario', () => {
  it.each(DRAFT_MODES)('gives back the same table in a %s game, through JSON, into another game', (mode) => {
    const original = richGame(mode)
    const scenario = scenarioFromState(original, 'Turn 5')!
    const file = parseScenarioFile(JSON.stringify(scenario, null, 2))
    expect(file).toEqual({ ok: true, scenario })
    const loaded = load(otherGame(), scenario)
    expect(table(loaded)).toEqual(table(original))
    // The same file again, but for the order of the face-down piles.
    const again = scenarioFromState(loaded, 'Turn 5')!
    const decks = (file: Scenario) => ({ ...file, zones: Object.fromEntries(Object.entries(file.zones).map(([zone, cards]) => [zone, zone.endsWith('.deck') ? sorted(cards) : cards])) })
    expect(decks(again)).toEqual(decks(scenario))
  })

  it('omits empty marker maps when loading a typed scenario directly', () => {
    const scenario = base()
    const card = scenario.zones['p1.vanguard']?.[0]
    if (!card) throw new Error('The base scenario needs a card in the vanguard')
    card.markers = {}
    const loaded = load(otherGame(), scenario)
    expect(loaded.cards[loaded.zones['p1.vanguard'][0]]).not.toHaveProperty('markers')
  })

  it('keeps the players, the log and the results, adds one log line, and starts a game with no roll or result for it', () => {
    const before = otherGame()
    const loaded = load(before, base(), 'p2')
    expect(loaded.players.p1.name).toBe('Ann')
    expect(loaded.players.p2.name).toBe('Bo')
    expect(loaded.results).toEqual(before.results)
    expect(loaded.resultRecorded).toBe(false)
    expect(loaded.lastRandom).toBeNull()
    expect(loaded.log.slice(0, -1)).toEqual(before.log)
    expect(loaded.log.at(-1)).toMatchObject({ id: before.log.at(-1)!.id + 1, seat: 'p2', text: 'loaded the scenario "Turn 5"' })
    expect(loaded.log.at(-1)).not.toHaveProperty('publicText')
    const nameless = load(before, { ...base(), name: '' })
    expect(nameless.log.at(-1)?.text).toBe('loaded a scenario')
  })

  it('gives every part a fresh id no earlier part had, so a stale move or edit reaches nothing', () => {
    const before = otherGame()
    const loaded = load(before, base())
    const oldIds = [...Object.keys(before.defs), ...Object.keys(before.cards), ...before.markerTypes.map((t) => t.id)]
    const newIds = [...Object.keys(loaded.defs), ...Object.keys(loaded.cards), ...loaded.markerTypes.map((t) => t.id), ...loaded.trackers.map((t) => t.id)]
    expect(newIds.filter((id) => oldIds.includes(id))).toEqual([])
    expect(new Set(newIds).size).toBe(newIds.length)
    expect(loaded.nextId).toBe(before.nextId + Object.keys(loaded.cards).length)
    const staleCard = Object.keys(before.cards)[0]
    expect(applyAction(loaded, { type: 'adjustHp', cardId: staleCard, delta: -1 }, { seat: 'p1', random: Math.random, now: 3000 })).toBe(loaded)
    // Ids go in table order after the shuffle, so a face-down card's id says only where it now lies.
    const order = ALL_ZONES.flatMap((zone) => loaded.zones[zone]).map((id) => Number(id.slice(1)))
    expect(order).toEqual([...order].sort((x, y) => x - y))
  })

  it.each(DRAFT_MODES)('shuffles what is face down to both players in a %s game, and keeps the order of every zone a player sees', (mode) => {
    const scenario = scenarioFromState(richGame(mode), 'x')!
    const orders = (random: () => number) => {
      const loaded = applyAction(otherGame(), { type: 'loadScenario', scenario }, { seat: 'p1', random, now: 2000 })
      return Object.fromEntries(ALL_ZONES.map((zone) => [zone, loaded.zones[zone].map((id) => cardName(loaded, id))]))
    }
    const runs = [orders(seeded(1)), orders(seeded(2)), orders(seeded(3))]
    const loaded = load(otherGame(), scenario)
    for (const zone of ALL_ZONES) {
      const names = runs.map((run) => run[zone])
      if (faceDown(loaded, zone)) {
        // Only the decks. With five cards or more, three orders all alike would be a fluke.
        expect(zone.endsWith('.deck')).toBe(true)
        if (names[0].length >= 5) expect(new Set(names.map((list) => list.join())).size).toBeGreaterThan(1)
        for (const list of names) expect(sorted(list)).toEqual(sorted(names[0]))
      } else {
        const inFile = (scenario.zones[zone] ?? []).map((card) => scenario.characters.find((c) => c.id === card.character)!.name)
        for (const list of names) expect(list).toEqual(inFile)
      }
    }
    expect(ALL_ZONES.filter((zone) => faceDown(loaded, zone) && loaded.zones[zone].length > 0)).toEqual(usesPool(mode) ? [] : ['p1.deck', 'p2.deck'])
    // Player 1's deck has six cards in both modes with decks, so a shuffle is always seen.
    if (!usesPool(mode)) expect(loaded.zones['p1.deck'].length).toBe(6)
  })

  it('sends each player to the battle once their draft is done, else the draft', () => {
    // Player 1 has drafted 2 (both on the board), player 2 only 1 once their team card is defeated.
    const scenario = base()
    const zones = { ...scenario.zones, 'p2.team': [], 'p2.defeated': [...scenario.zones['p2.defeated']!, ...scenario.zones['p2.team']!] }
    const screens = (screenSync: 'together' | 'separate', teamSize: number) => {
      const loaded = load(otherGame(), { ...scenario, zones, screenSync, settings: { ...scenario.settings, teamSize } })
      return SEATS.map((seat) => loaded.players[seat].screen)
    }
    expect(screens('separate', 2)).toEqual(['battle', 'draft'])
    expect(screens('together', 2)).toEqual(['draft', 'draft'])
    expect(screens('together', 1)).toEqual(['battle', 'battle'])
    expect(screens('separate', 3)).toEqual(['draft', 'draft'])
  })

  it('is one undo step: the game before is untouched and comes back whole', () => {
    const before = otherGame()
    const copy = structuredClone(before)
    const loaded = load(before, base(), 'p2')
    // What the room keeps for it: one snapshot of the game before, by who loaded.
    const { history } = pushHistory<{ state: GameState; by: Seat }>([], { state: before, by: 'p2' })
    expect(before).toEqual(copy)
    expect(history).toHaveLength(1)
    // Undo puts back the snapshot: the old table, names, log and results.
    expect(history.at(-1)!.value.state).toEqual(copy)
    expect(loaded).not.toEqual(copy)
  })

  it.each(DRAFT_MODES)("hides from each player exactly what a %s game hides, in a room's views", (mode) => {
    const loaded = load(otherGame(), scenarioFromState(richGame(mode), 'x')!)
    for (const viewer of SEATS) {
      const view = viewFor(loaded, viewer)
      for (const zone of ALL_ZONES) {
        for (const id of loaded.zones[zone]) {
          const secret = isSecretFrom(loaded, zone, viewer)
          // A face-down card tells nothing: no character, HP, energy, markers or slot.
          expect(view.cards[id], `${zone} for ${viewer}`).toEqual(secret ? { id, defId: '', hp: 0, energy: 0, hidden: true } : loaded.cards[id])
        }
      }
      expect(view.log.at(-1)?.text).toBe('loaded the scenario "x"')
    }
    // The zones that must be face down are: both decks for everyone, the other player's team, choices and secret pile.
    const hiddenFrom = (viewer: Seat) =>
      ALL_ZONES.filter((zone) => loaded.zones[zone].length > 0 && loaded.zones[zone].some((id) => viewFor(loaded, viewer).cards[id].hidden))
    const decks = usesPool(mode) ? [] : ['p1.deck', 'p2.deck']
    expect(hiddenFrom('p1').sort()).toEqual([...decks, 'p2.pile1', 'p2.team', ...(mode === 'drawKeep' ? ['p2.offer'] : [])].sort())
    expect(hiddenFrom('p2').sort()).toEqual([...decks, 'p1.pile1'].sort())
  })

  it('refuses a scenario that skipped the checks and points at a character or marker it does not have', () => {
    const scenario = base()
    const zone = scenario.zones['p1.vanguard']!
    const noCharacter = { ...scenario, zones: { ...scenario.zones, 'p1.vanguard': [{ ...zone[0], character: 'nobody' }] } }
    const noMarker = { ...scenario, zones: { ...scenario.zones, 'p1.vanguard': [{ ...zone[0], markers: { toString: 1 } }] } }
    const before = otherGame()
    expect(load(before, noCharacter)).toBe(before)
    expect(load(before, noMarker)).toBe(before)
  })

  it('takes ids like __proto__ in a file as plain names, and never as the game ids', () => {
    const file = withChange((f) => {
      f.characters[0].id = '__proto__'
      f.markerTypes[0].id = 'constructor'
      for (const cards of Object.values(f.zones) as Record<string, any>[][]) {
        for (const card of cards) {
          if (card.character === 'ch1') card.character = '__proto__'
          if (card.markers?.mk1) card.markers = { constructor: card.markers.mk1, ...(card.markers.mk2 ? { mk2: 1 } : {}) }
        }
      }
    })
    const scenario = parseScenario(JSON.parse(JSON.stringify(file)))!
    expect(scenario).not.toBeNull()
    const loaded = load(otherGame(), scenario)
    expect(table(loaded)).toEqual(table(load(otherGame(), base())))
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    expect(Object.keys(loaded.defs).some((id) => id === '__proto__')).toBe(false)
  })
})

describe('parseScenario', () => {
  const errorFor = (value: unknown) => {
    const result = readScenario(value)
    return result.ok ? null : result.error
  }

  it('drops unknown fields everywhere and tidies names', () => {
    const file = withChange((f) => {
      f.extra = 1
      f.name = `  ${'N'.repeat(60)}`
      f.settings.gravity = 2
      f.rules.chaos = true
      f.characters[0].art = 'x.png'
      f.characters[0].name = ' Aldric '
      f.markerTypes[0].secret = 1
      f.trackers[0].id = 'tr-x'
      f.trackers[1].values.p1 = 3
      f.piles.pile1.colour = 'red'
      f.zones['p1.vanguard'][0].hidden = true
      f.zones['p1.vanguard'][0].id = 'c99'
    })
    const scenario = parseScenario(file)!
    expect(scenario.name).toBe('N'.repeat(40))
    expect(scenario).toEqual({ ...base(), name: scenario.name })
  })

  it('reads a file and says what is wrong with a bad one', () => {
    expect(parseScenarioFile('not json')).toEqual({ ok: false, error: 'This file is not a scenario' })
    expect(parseScenarioFile(' '.repeat(MAX_SCENARIO_FILE_LENGTH + 1))).toEqual({ ok: false, error: 'This file is too big to be a scenario' })
    expect(errorFor({ format: 'card-playground-set', version: 1, characters: [] })).toBe('This file is not a scenario')
    expect(errorFor(withChange((f) => (f.version = 2)))).toBe('This scenario was made by a newer version of the playground')
    expect(errorFor(withChange((f) => (f.version = '1')))).toBe('This file is not a scenario')
    expect(scenarioFileName(' Turn 5: Mage at 2 HP! ')).toBe('turn-5-mage-at-2-hp.scenario.json')
    expect(scenarioFileName('!!')).toBe('scenario.scenario.json')
  })

  it('refuses a wrong type anywhere', () => {
    const odd = [null, 7, 'x', true, [], {}]
    // Each field, and the odd values that are still fine there (a whole number in range, an empty list...).
    const fields: [string, (f: Record<string, any>, v: unknown) => void, unknown[]][] = [
      ['mode', (f, v) => (f.mode = v), []],
      ['settings', (f, v) => (f.settings = v), []],
      ['a setting', (f, v) => (f.settings.slotsPerRow = v), []],
      ['screenSync', (f, v) => (f.screenSync = v), []],
      ['rules', (f, v) => (f.rules = v), []],
      ['a rule', (f, v) => (f.rules.boardLimit = v), [true]],
      ['zoneNames', (f, v) => (f.zoneNames = v), []],
      ['a zone name', (f, v) => (f.zoneNames.pool = v), ['x']],
      ['piles', (f, v) => (f.piles = v), []],
      ['a pile', (f, v) => (f.piles.pile1 = v), []],
      ['a pile secret', (f, v) => (f.piles.pile1.secret = v), [true]],
      ['draftTurn', (f, v) => (f.draftTurn = v), []],
      ['turnMarker', (f, v) => (f.turnMarker = v), [null]],
      ['turn number', (f, v) => (f.turnMarker.number = v), [7]],
      // Emptied, the cards point at characters and markers that are gone.
      ['characters', (f, v) => (f.characters = v), []],
      ['a character', (f, v) => (f.characters[0] = v), []],
      ['character HP', (f, v) => (f.characters[0].hp = v), [7]],
      ['abilities', (f, v) => (f.characters[0].abilities = v), [[]]],
      ['character id', (f, v) => (f.characters[0].id = v), []],
      ['markerTypes', (f, v) => (f.markerTypes = v), []],
      ['marker kind', (f, v) => (f.markerTypes[0].kind = v), []],
      ['marker colour', (f, v) => (f.markerTypes[0].color = v), [7]],
      ['trackers', (f, v) => (f.trackers = v), [[]]],
      ['tracker values', (f, v) => (f.trackers[0].values = v), [{}]],
      ['a tracker value', (f, v) => (f.trackers[0].values.p1 = v), [7]],
      ['tracker start', (f, v) => (f.trackers[0].start = v), [7]],
      ['zones', (f, v) => (f.zones = v), [{}]],
      ['a zone', (f, v) => (f.zones['p1.vanguard'] = v), [[]]],
      ['a card', (f, v) => (f.zones['p1.vanguard'][0] = v), []],
      ["a card's character", (f, v) => (f.zones['p1.vanguard'][0].character = v), []],
      ['card HP', (f, v) => (f.zones['p1.vanguard'][0].hp = v), [7]],
      ['card energy', (f, v) => (f.zones['p1.vanguard'][0].energy = v), [7]],
      ['card markers', (f, v) => (f.zones['p1.vanguard'][0].markers = v), [{}]],
      ['card slot', (f, v) => (f.zones['p1.vanguard'][0].slot = v), []],
    ]
    for (const [name, set, fine] of fields) {
      for (const value of odd) {
        const ok = fine.some((v) => JSON.stringify(v) === JSON.stringify(value))
        const file = withChange((f) => set(f, structuredClone(value)))
        expect(parseScenario(file) !== null, `${name} = ${JSON.stringify(value)}`).toBe(ok)
      }
    }
    for (const value of [undefined, -1, 1.5, Infinity, NaN, '3']) {
      expect(parseScenario(withChange((f) => (f.zones['p1.vanguard'][0].hp = value)))).toBeNull()
    }
    expect(parseScenario(undefined)).toBeNull()
    expect(parseScenario([])).toBeNull()
  })

  it('refuses the same slot twice, a slot outside the row, and a slot off the board', () => {
    // In an own-deck game, so the second card of that character is allowed on its own.
    const twice = (f: Record<string, any>) => {
      toOwnDecks(f)
      f.zones['p1.vanguard'].push({ ...f.zones['p1.vanguard'][0] })
    }
    expect(errorFor(withChange(twice))).toBe(
      'Card 2 in p1.vanguard of this scenario needs a free slot from 1 to 4',
    )
    expect(errorFor(withChange((f) => (f.zones['p1.vanguard'][0].slot = 4)))).toBe('Card 1 in p1.vanguard of this scenario needs a free slot from 1 to 4')
    expect(errorFor(withChange((f) => delete f.zones['p1.vanguard'][0].slot))).toMatch(/needs a free slot/)
    expect(errorFor(withChange((f) => (f.zones['p1.pile1'][0].slot = 0)))).toBe('Card 1 in p1.pile1 of this scenario is not valid')
  })

  it('refuses cards in a zone the table does not have or is not using', () => {
    expect(errorFor(withChange((f) => (f.zones['p3.team'] = [])))).toBe('This scenario has cards in "p3.team", which is not a place on the table')
    expect(errorFor(JSON.parse(JSON.stringify(base()).replace('"zones":{', '"zones":{"__proto__":[],')))).toBe(
      'This scenario has cards in "__proto__", which is not a place on the table',
    )
    // The third row, once the board has two, and a pile switched off.
    expect(errorFor(withChange((f) => (f.settings.rowCount = 2)))).toBe('This scenario has cards in p1.support, which is not in use on its table')
    expect(errorFor(withChange((f) => (f.piles.sharedPile1.on = false)))).toBe('This scenario has cards in sharedPile1, which is not in use on its table')
    // Even an empty list there: a file that names a zone not in use is not one the game made.
    expect(errorFor(withChange((f) => (f.zones.sharedPile2 = [])))).toBe('This scenario has cards in sharedPile2, which is not in use on its table')
  })

  it('refuses cards in a draft zone its draft mode never shows', () => {
    // "Take turns" has the pool and no decks or choices; "Own deck" has decks only; "Draw & keep" decks and choices.
    const card = { character: 'ch1', hp: 1, energy: 0 }
    const placed = (mode: string, zone: string) =>
      errorFor(
        withChange((f) => {
          f.mode = mode
          f.zones = { [zone]: [card] }
        }),
      )
    const allowed: Record<string, string[]> = { sharedPool: ['pool'], ownDecks: ['p1.deck'], drawKeep: ['p1.deck', 'p2.offer'] }
    for (const mode of DRAFT_MODES) {
      for (const zone of ['pool', 'p1.deck', 'p2.offer']) {
        const error = placed(mode, zone)
        expect(error, `${mode} ${zone}`).toBe(allowed[mode].includes(zone) ? null : `This scenario has cards in ${zone}, which is not in use on its table`)
      }
    }
    // Every card in the decks of a "Take turns" game: no screen could reach them.
    const hidden = withChange((f) => {
      f.zones = { 'p1.deck': f.characters.map((c: { id: string }) => ({ character: c.id, hp: 1, energy: 0 })) }
    })
    expect(errorFor(hidden)).toBe('This scenario has cards in p1.deck, which is not in use on its table')
  })

  it('is made from a table with cards where its draft mode has no screen, placing them as a room load does', () => {
    const state = createGame(SAMPLE_CHARACTERS, { mode: 'sharedPool' }, () => 0)
    const [offered, decked] = state.zones.pool
    // Moves and deals into such a zone are refused...
    expect(applyAction(state, { type: 'move', cardId: offered, to: 'p1.deck' }, { seat: 'p1', random: () => 0, now: 1 })).toBe(state)
    expect(applyAction(state, { type: 'offer', seat: 'p1', count: 2 }, { seat: 'p1', random: () => 0, now: 1 })).toBe(state)
    // ...but a room stored before then may hold some: choices dealt in "Take turns", and a card put in a deck.
    const stored = structuredClone(state)
    stored.zones.pool.splice(0, 2)
    stored.zones['p1.offer'].push(offered)
    stored.zones['p2.deck'].push(decked)
    const scenario = scenarioFromState(stored, 'x')!
    // In their owner's team, hidden from the other player as they were (the open pool would show
    // them), and the file loads.
    expect(Object.keys(scenario.zones)).toEqual(['pool', 'p1.team', 'p2.team'])
    expect(scenario.zones['p1.team']).toHaveLength(1)
    expect(scenario.zones['p2.team']).toHaveLength(1)
    expect(readScenario(JSON.parse(JSON.stringify(scenario)))).toEqual({ ok: true, scenario })

    // In an "Own deck" game a card in the unused pool goes to the deck of a player short of that character.
    const decks = createGame(SAMPLE_CHARACTERS, { mode: 'ownDecks' }, () => 0)
    const pooled = decks.zones['p2.deck'].shift()!
    decks.zones.pool.push(pooled)
    const own = scenarioFromState(decks, 'x')!
    expect(Object.keys(own.zones)).toEqual(['p1.deck', 'p2.deck'])
    expect(own.zones['p2.deck']).toHaveLength(SAMPLE_CHARACTERS.length)
  })

  it('still loads a file saved before names were single lines, cleaning the names', () => {
    const saved = withChange((f) => {
      f.characters[0].name = '\u0007'
      f.characters[0].role = 'Mage\u0007'
      f.characters[0].abilities[0].name = '\u0001'
      f.characters[1].name = 'Al\ndric'
      f.zoneNames.team = '\u0007'
      f.zoneNames.pool = 'Pool\u0007'
      f.markerTypes[1].name = 'Shield\u0007'
      f.trackers[1].name = '\u0007'
    })
    const result = readScenario(saved)
    expect(result.ok).toBe(true)
    const scenario = result.ok ? result.scenario : base()
    const [first, second] = scenario.characters
    expect([first.name, first.role, first.abilities[0].name, second.name]).toEqual(['Character 1', 'Mage', 'Ability 1', 'Al dric'])
    expect(scenario.zoneNames.team).toBe('Team')
    expect(scenario.zoneNames.pool).toBe('Pool')
    // A repeat made only by cleaning gets a number; a name that cleans to nothing gets a plain one.
    expect(scenario.markerTypes.map((type) => type.name)).toEqual(['Shield', 'Shield 2'])
    expect(scenario.trackers.map((tracker) => tracker.name)).toEqual(['Life', 'Tracker 2'])
    // A file that repeats a name as written is still not one the game made.
    expect(errorFor(withChange((f) => (f.markerTypes[1].name = 'shield')))).toBe('Marker 2 of this scenario is not valid')
  })

  it('refuses markers it does not declare, a tag above 1 and a counter out of range', () => {
    const marked = (markers: unknown) => withChange((f) => (f.zones['p1.vanguard'][0].markers = markers))
    expect(errorFor(marked({ mk9: 1 }))).toBe('Card 1 in p1.vanguard of this scenario has a marker the scenario does not have')
    expect(errorFor(JSON.parse(JSON.stringify(base()).replace('"markers":{"mk1":2}', '"markers":{"__proto__":2}')))).toMatch(/a marker the scenario does not have/)
    expect(errorFor(marked({ mk2: 2 }))).toBe('Card 1 in p1.vanguard of this scenario is not valid')
    expect(errorFor(marked({ mk1: 0 }))).toBe('Card 1 in p1.vanguard of this scenario is not valid')
    expect(errorFor(marked({ mk1: 100 }))).toBe('Card 1 in p1.vanguard of this scenario is not valid')
    expect(parseScenario(marked({}))!.zones['p1.vanguard']![0]).not.toHaveProperty('markers')
  })

  it('refuses names used twice, a secret shared pile and too many markers or trackers', () => {
    expect(errorFor(withChange((f) => (f.zoneNames.team = 'bench')))).toMatch(/zone name/)
    expect(errorFor(withChange((f) => (f.zoneNames.team = 'x'.repeat(21))))).toMatch(/zone name/)
    expect(errorFor(withChange((f) => (f.piles.sharedPile2.secret = true)))).toMatch(/extra pile/)
    expect(errorFor(withChange((f) => (f.markerTypes[1].name = 'SHIELD')))).toBe('Marker 2 of this scenario is not valid')
    expect(errorFor(withChange((f) => (f.markerTypes[1].id = 'mk1')))).toBe('Marker 2 of this scenario is not valid')
    expect(errorFor(withChange((f) => (f.markerTypes[1].color = 8)))).toBe('Marker 2 of this scenario is not valid')
    expect(errorFor(withChange((f) => (f.trackers[1].name = 'life')))).toBe('Tracker 2 of this scenario is not valid')
    expect(errorFor(withChange((f) => (f.trackers[0].values.p1 = 1000)))).toBe('Tracker 1 of this scenario is not valid')
    expect(errorFor(withChange((f) => (f.markerTypes = Array.from({ length: 21 }, (_, i) => ({ id: `m${i}`, name: `M${i}`, kind: 'tag', color: 0 })))))).toBe(
      'This scenario has more than 20 markers',
    )
    expect(errorFor(withChange((f) => (f.trackers = Array.from({ length: 11 }, (_, i) => ({ name: `T${i}`, scope: 'shared', start: 0, values: {} })))))).toBe(
      'This scenario has more than 10 trackers',
    )
    // A tracker value left out is at its start; one for the other scope is dropped.
    const tracker = parseScenario(withChange((f) => (f.trackers[0].values = { shared: 4 })))!.trackers[0]
    expect(tracker.values).toEqual({ p1: 20, p2: 20 })
  })

  it('refuses characters used twice or missing, and more cards than a draft mode deals', () => {
    expect(errorFor(withChange((f) => (f.characters[1].id = 'ch1')))).toBe('Character 2 of this scenario is not a valid character')
    expect(errorFor(withChange((f) => (f.characters[1].id = 'a'.repeat(33))))).toBe('Character 2 of this scenario is not a valid character')
    expect(errorFor(withChange((f) => (f.zones['p1.vanguard'][0].character = 'ch99')))).toBe(
      'Card 1 in p1.vanguard of this scenario is of a character it does not have',
    )
    // A shared pool has one card of each character; the other modes one per player.
    const twice = withChange((f) => f.zones['p2.team'].push(f.zones['p1.pile1'][0]))
    expect(errorFor(twice)).toBe('This scenario has too many cards of one character for its draft mode')
    const twiceOwn = withChange((f) => {
      toOwnDecks(f)
      f.zones['p2.team'].push(f.zones['p1.pile1'][0])
    })
    expect(errorFor(twiceOwn)).toBeNull()
    const thrice = { ...twiceOwn, zones: { ...twiceOwn.zones, 'p1.team': [twiceOwn.zones['p1.pile1'][0]] } }
    expect(errorFor(thrice)).toBe('This scenario has too many cards of one character for its draft mode')
  })

  it('refuses huge lists cheaply, and takes the biggest table a game can have', () => {
    const character = { name: 'X', role: 'Y', hp: 5, trait: '', abilities: [] }
    const characters = Array.from({ length: MAX_CHARACTERS }, (_, i) => ({ id: `c${i}`, ...character }))
    expect(errorFor(withChange((f) => (f.characters = [...characters, { id: 'more', ...character }])))).toBe(
      `This scenario has ${MAX_CHARACTERS + 1} characters. A game holds up to ${MAX_CHARACTERS}.`,
    )
    // A million cards in one zone is refused on its length alone.
    const huge = withChange(() => {})
    huge.zones['p1.team'] = new Array(1_000_000).fill(huge.zones['p1.pile1'][0])
    const started = performance.now()
    expect(errorFor(huge)).toBe(`This scenario has more than ${MAX_SCENARIO_CARDS} cards`)
    expect(performance.now() - started).toBeLessThan(200)
    // One card of each character for each player: every card a game can hold.
    const full = withChange((f) => {
      f.mode = 'ownDecks'
      f.characters = characters
      f.zones = {
        'p1.deck': characters.map((c) => ({ character: c.id, hp: 5, energy: 0 })),
        'p2.deck': characters.map((c) => ({ character: c.id, hp: 5, energy: 0 })),
      }
    })
    expect(errorFor(full)).toBeNull()
    expect(MAX_SCENARIO_CARDS).toBe(2 * MAX_CHARACTERS)
  })

  it('reads a scenario made from a view as one that refers to characters it does not have', () => {
    // What a scenario made from a view would hold: face-down cards with no character.
    const view = viewFor(richGame('ownDecks'), 'p2')
    const file = withChange((f) => {
      toOwnDecks(f)
      f.zones['p1.team'] = view.zones['p1.deck'].slice(0, 1).map((id) => ({ character: view.cards[id].defId, hp: 0, energy: 0 }))
    })
    expect(errorFor(file)).toBe('Card 1 in p1.team of this scenario is of a character it does not have')
    expect(errorFor(withChange((f) => (f.zones['p1.pile1'][0] = { hidden: true, id: 'c3' })))).toBe('Card 1 in p1.pile1 of this scenario is not valid')
  })
})
