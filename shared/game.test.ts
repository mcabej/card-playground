import { describe, expect, it } from 'vitest'
import {
  ALL_ZONES,
  applyAction,
  CHARACTER_LIMITS,
  DEFAULT_RULES,
  DRAFT_MODES,
  LOG_LINE_MAX,
  withLogLine,
  type DraftMode,
  boardCount,
  boardFull,
  canChangeEnergy,
  canMoveCard,
  canUseZone,
  cardInSlot,
  cardName,
  createGame,
  BOARD_LIMIT_CHOICES,
  draftDone,
  draftSize,
  findZone,
  GAME_SETTING_INFO,
  GAME_SETTINGS,
  hasTurns,
  isSecretFrom,
  settingPreview,
  SEATS,
  SLOT_CHOICES,
  START_ENERGY_CHOICES,
  TEAM_SIZE_CHOICES,
  TABLE_RULE_INFO,
  TURN_ENERGY_CHOICES,
  MARKER_COLORS,
  MARKER_LIMITS,
  DIE_SIDES,
  MAX_CHARACTERS,
  MAX_DICE,
  MAX_TURN,
  TRACKER_LIMITS,
  logToText,
  MAX_RESULTS,
  resultStats,
  seenResults,
  reserveWord,
  zoneName,
  mergeCharacterEdit,
  NOTE_MAX,
  upgradeGame,
  usesPool,
  viewFor,
  DEFAULT_PILES,
  DEFAULT_ZONE_NAMES,
  draftedCount,
  LAYOUT_LIMITS,
  ROW_COUNT_CHOICES,
  seatLayout,
  seenPileChange,
  seenRowChange,
  sharedPiles,
  zoneInUse,
  zoneLabel,
  type Action,
  type ActionContext,
  type CharacterEdit,
  type GameSetting,
  type GameResult,
  type GameState,
  type RandomResult,
  type Seat,
  type ZoneId,
} from './game.ts'
import { restoreSnapshot } from './history.ts'
import { SAMPLE_CHARACTERS } from './sampleCharacters.ts'
import { scenarioFromState } from './scenario.ts'

const ctx = (overrides: Partial<ActionContext> = {}): ActionContext => ({
  seat: 'p1',
  random: () => 0,
  now: 1000,
  ...overrides,
})

const sharedGame = () => createGame(SAMPLE_CHARACTERS, { mode: 'sharedPool' }, () => 0)
const firstPoolCard = (state: GameState) => state.zones.pool[0]

describe('createGame', () => {
  it('puts one of each character in the pool for a shared-pool game', () => {
    const state = sharedGame()
    expect(state.zones.pool).toHaveLength(SAMPLE_CHARACTERS.length)
    expect(state.zones['p1.deck']).toHaveLength(0)
  })

  it('gives each player a full deck for an own-decks game', () => {
    const state = createGame(SAMPLE_CHARACTERS, { mode: 'ownDecks' }, Math.random)
    expect(state.zones.pool).toHaveLength(0)
    expect(state.zones['p1.deck']).toHaveLength(SAMPLE_CHARACTERS.length)
    expect(state.zones['p2.deck']).toHaveLength(SAMPLE_CHARACTERS.length)
  })
})

describe('move', () => {
  it('moves a card and logs it', () => {
    const state = sharedGame()
    const cardId = firstPoolCard(state)
    const next = applyAction(state, { type: 'move', cardId, to: 'p1.vanguard' }, ctx())
    expect(findZone(next, cardId)).toBe('p1.vanguard')
    expect(next.log.at(-1)?.text).toBe("drafted Aldric into Player 1's Vanguard slot 1")
  })

  it('does not change the original state', () => {
    const state = sharedGame()
    applyAction(state, { type: 'move', cardId: firstPoolCard(state), to: 'p1.team' }, ctx())
    expect(state.zones.pool).toHaveLength(SAMPLE_CHARACTERS.length)
  })

  it('resets HP and energy when a card goes back to the pool', () => {
    let state = sharedGame()
    const cardId = firstPoolCard(state)
    state = applyAction(state, { type: 'move', cardId, to: 'p1.vanguard' }, ctx())
    state = applyAction(state, { type: 'adjustHp', cardId, delta: -5 }, ctx())
    state = applyAction(state, { type: 'adjustEnergy', cardId, delta: 2 }, ctx())
    state = applyAction(state, { type: 'move', cardId, to: 'pool' }, ctx())
    expect(state.cards[cardId]).toMatchObject({ hp: 12, energy: 0 })
  })

  it('returns the same state for a move to the same zone', () => {
    const state = sharedGame()
    expect(applyAction(state, { type: 'move', cardId: firstPoolCard(state), to: 'pool' }, ctx())).toBe(state)
  })
})

describe('counters', () => {
  it('never goes below zero', () => {
    const state = sharedGame()
    const cardId = firstPoolCard(state)
    const next = applyAction(state, { type: 'adjustHp', cardId, delta: -99 }, ctx())
    expect(next.cards[cardId].hp).toBe(0)
    expect(applyAction(next, { type: 'adjustEnergy', cardId, delta: -1 }, ctx())).toBe(next)
  })

  it('merges quick repeated taps into one log entry', () => {
    let state = sharedGame()
    const cardId = firstPoolCard(state)
    state = applyAction(state, { type: 'adjustHp', cardId, delta: -1 }, ctx({ now: 1000 }))
    state = applyAction(state, { type: 'adjustHp', cardId, delta: -1 }, ctx({ now: 2000 }))
    state = applyAction(state, { type: 'adjustHp', cardId, delta: -1 }, ctx({ now: 3000 }))
    expect(state.log).toHaveLength(1)
    expect(state.log[0].text).toBe('Aldric HP 12 → 9')
  })

  it('starts a new log entry when the other player taps', () => {
    let state = sharedGame()
    const cardId = firstPoolCard(state)
    state = applyAction(state, { type: 'adjustHp', cardId, delta: -1 }, ctx({ seat: 'p1' }))
    state = applyAction(state, { type: 'adjustHp', cardId, delta: -1 }, ctx({ seat: 'p2' }))
    expect(state.log).toHaveLength(2)
  })
})

describe('drafting', () => {
  it('logs a pool card moved to a team as a draft', () => {
    const state = sharedGame()
    const cardId = firstPoolCard(state)
    const mine = applyAction(state, { type: 'move', cardId, to: 'p1.team' }, ctx())
    expect(mine.log.at(-1)?.text).toBe('drafted Aldric')
  })

  it('logs a team card going back to the pool or deck as an undo of the draft', () => {
    const state = sharedGame()
    const cardId = firstPoolCard(state)
    const drafted = applyAction(state, { type: 'move', cardId, to: 'p1.team' }, ctx())
    const back = applyAction(drafted, { type: 'move', cardId, to: 'pool' }, ctx())
    expect(back.zones.pool).toContain(cardId)
    expect(back.log.at(-1)?.text).toBe('put Aldric back in the pool')

    const decks = createGame(SAMPLE_CHARACTERS, { mode: 'ownDecks' }, () => 0.5)
    const drawn = applyAction(decks, { type: 'draw', seat: 'p1', count: 1 }, ctx())
    const drawnId = drawn.zones['p1.team'][0]
    const returned = applyAction(drawn, { type: 'move', cardId: drawnId, to: 'p1.deck' }, ctx())
    expect(returned.zones['p1.deck'].at(-1)).toBe(drawnId)
    expect(returned.log.at(-1)?.text).toMatch(/^put .+ back in their deck$/)
  })

  it('passes the pick to the other player after each draft', () => {
    let state = sharedGame()
    expect(state.draftTurn).toBe('p1')
    state = applyAction(state, { type: 'move', cardId: firstPoolCard(state), to: 'p1.team' }, ctx())
    expect(state.draftTurn).toBe('p2')
    state = applyAction(state, { type: 'randomPick', seat: 'p2' }, ctx({ seat: 'p2' }))
    expect(state.draftTurn).toBe('p1')
  })

  it('random pick moves a pool card to the player team', () => {
    const state = sharedGame()
    const next = applyAction({ ...state, draftTurn: 'p2' }, { type: 'randomPick', seat: 'p2' }, ctx({ seat: 'p2', random: () => 0.99 }))
    expect(next.zones.pool).toHaveLength(SAMPLE_CHARACTERS.length - 1)
    expect(next.zones['p2.team']).toHaveLength(1)
    expect(next.cards[next.zones['p2.team'][0]].defId).toBe('grull')
  })

  it('draw takes cards from the top of the player deck', () => {
    const state = createGame(SAMPLE_CHARACTERS, { mode: 'ownDecks' }, () => 0.5)
    const top = state.zones['p1.deck'].slice(0, 5)
    const next = applyAction(state, { type: 'draw', seat: 'p1', count: 5 }, ctx())
    expect(next.zones['p1.team']).toEqual(top)
    expect(next.zones['p1.deck']).toHaveLength(SAMPLE_CHARACTERS.length - 5)
  })

  it('new game keeps player names and the log', () => {
    let state = sharedGame()
    state = applyAction(state, { type: 'setName', seat: 'p1', name: 'Josh' }, ctx())
    state = applyAction(state, { type: 'randomPick', seat: 'p1' }, ctx())
    state = applyAction(state, { type: 'newGame', mode: 'ownDecks', slotsPerRow: 3 }, ctx())
    expect(state.players.p1.name).toBe('Josh')
    expect(state.mode).toBe('ownDecks')
    expect(state.slotsPerRow).toBe(3)
    expect(state.zones['p1.team']).toHaveLength(0)
    expect(state.log.map((entry) => entry.text)).toEqual([
      'randomly picked Aldric',
      'started a new game (own deck, 3 slots per row, 5 on the board)',
    ])
  })
})

describe('row slots', () => {
  // Draft the first `count` pool cards to player 1's team and return their ids.
  const withTeam = (count: number) => {
    let state = createGame(SAMPLE_CHARACTERS, { mode: 'sharedPool', slotsPerRow: 3 }, () => 0)
    const ids = state.zones.pool.slice(0, count)
    // Skip the turn order here: these tests are about slots, not drafting.
    for (const cardId of ids) state = applyAction({ ...state, draftTurn: 'p1' }, { type: 'move', cardId, to: 'p1.team' }, ctx())
    return { state, ids }
  }
  const run = (state: GameState, ...actions: Action[]) =>
    actions.reduce((current, action) => applyAction(current, action, ctx()), state)

  it('fills the first free slot when no slot is given', () => {
    const { state, ids } = withTeam(2)
    const next = run(
      state,
      { type: 'move', cardId: ids[0], to: 'p1.vanguard', slot: 0 },
      { type: 'move', cardId: ids[1], to: 'p1.vanguard' },
    )
    expect(next.cards[ids[1]].slot).toBe(1)
  })

  it('places a card in the chosen slot', () => {
    const { state, ids } = withTeam(1)
    const next = run(state, { type: 'move', cardId: ids[0], to: 'p1.vanguard', slot: 2 })
    expect(cardInSlot(next, 'p1.vanguard', 2)).toBe(ids[0])
  })

  it('refuses an occupied slot for a card coming from the team', () => {
    const { state, ids } = withTeam(2)
    const placed = run(state, { type: 'move', cardId: ids[0], to: 'p1.vanguard', slot: 0 })
    expect(applyAction(placed, { type: 'move', cardId: ids[1], to: 'p1.vanguard', slot: 0 }, ctx())).toBe(placed)
  })

  it('refuses a full row', () => {
    const { state, ids } = withTeam(4)
    const full = run(state, ...ids.slice(0, 3).map((cardId): Action => ({ type: 'move', cardId, to: 'p1.vanguard' })))
    expect(applyAction(full, { type: 'move', cardId: ids[3], to: 'p1.vanguard' }, ctx())).toBe(full)
  })

  it('refuses a slot outside the row', () => {
    const { state, ids } = withTeam(1)
    expect(applyAction(state, { type: 'move', cardId: ids[0], to: 'p1.vanguard', slot: 3 }, ctx())).toBe(state)
  })

  it('moves a card to another slot in the same row', () => {
    const { state, ids } = withTeam(1)
    const next = run(
      state,
      { type: 'move', cardId: ids[0], to: 'p1.vanguard', slot: 0 },
      { type: 'move', cardId: ids[0], to: 'p1.vanguard', slot: 2 },
    )
    expect(next.cards[ids[0]].slot).toBe(2)
    expect(next.zones['p1.vanguard']).toEqual([ids[0]])
  })

  it('swaps two cards in different rows', () => {
    const { state, ids } = withTeam(2)
    const next = run(
      state,
      { type: 'move', cardId: ids[0], to: 'p1.vanguard', slot: 0 },
      { type: 'move', cardId: ids[1], to: 'p1.rearguard', slot: 2 },
      { type: 'move', cardId: ids[1], to: 'p1.vanguard', slot: 0 },
    )
    expect(cardInSlot(next, 'p1.vanguard', 0)).toBe(ids[1])
    expect(cardInSlot(next, 'p1.rearguard', 2)).toBe(ids[0])
    expect(next.log.at(-1)?.text).toBe('swapped Marla and Aldric')
  })

  it('clears the slot when a card leaves the row', () => {
    const { state, ids } = withTeam(1)
    const next = run(
      state,
      { type: 'move', cardId: ids[0], to: 'p1.vanguard', slot: 1 },
      { type: 'move', cardId: ids[0], to: 'p1.defeated' },
    )
    expect(next.cards[ids[0]].slot).toBeUndefined()
  })
})

describe('draw & keep', () => {
  const drawKeepGame = () => createGame(SAMPLE_CHARACTERS, { mode: 'drawKeep' }, () => 0)

  it('gives each player their own hidden pool with every character', () => {
    const state = drawKeepGame()
    expect(state.zones.pool).toHaveLength(0)
    expect(state.zones['p1.deck']).toHaveLength(SAMPLE_CHARACTERS.length)
    expect(state.zones['p2.deck']).toHaveLength(SAMPLE_CHARACTERS.length)
  })

  it('deals random choices from your own pool only', () => {
    const next = applyAction(drawKeepGame(), { type: 'offer', seat: 'p1', count: 3 }, ctx())
    expect(next.zones['p1.offer']).toHaveLength(3)
    expect(next.zones['p1.deck']).toHaveLength(SAMPLE_CHARACTERS.length - 3)
    expect(next.zones['p2.deck']).toHaveLength(SAMPLE_CHARACTERS.length)
    expect(next.log.at(-1)?.text).toBe('drew 3 to choose from')
  })

  it('refuses a second draw before one is kept', () => {
    const offered = applyAction(drawKeepGame(), { type: 'offer', seat: 'p1', count: 3 }, ctx())
    expect(applyAction(offered, { type: 'offer', seat: 'p1', count: 3 }, ctx())).toBe(offered)
  })

  it('keeping one returns the rest to your own pool', () => {
    const offered = applyAction(drawKeepGame(), { type: 'offer', seat: 'p1', count: 3 }, ctx())
    const [kept] = offered.zones['p1.offer']
    const next = applyAction(offered, { type: 'move', cardId: kept, to: 'p1.team' }, ctx())
    expect(next.zones['p1.team']).toEqual([kept])
    expect(next.zones['p1.offer']).toHaveLength(0)
    expect(next.zones['p1.deck']).toHaveLength(SAMPLE_CHARACTERS.length - 1)
    expect(next.zones['p2.deck']).toHaveLength(SAMPLE_CHARACTERS.length)
    expect(next.log.at(-1)?.text).toMatch(/^kept .+ \(2 went back to their pool\)$/)
  })

  it('lets both players keep the same character', () => {
    let state = drawKeepGame()
    const firstId = SAMPLE_CHARACTERS[0].id
    // Draw every card so both players are sure to see the first character.
    for (const seat of ['p1', 'p2'] as const) {
      state = applyAction(state, { type: 'offer', seat, count: SAMPLE_CHARACTERS.length }, ctx({ seat }))
      const current = state
      const pick = current.zones[`${seat}.offer`].find((id) => current.cards[id].defId === firstId)!
      state = applyAction(state, { type: 'move', cardId: pick, to: `${seat}.team` }, ctx({ seat }))
    }
    expect(state.cards[state.zones['p1.team'][0]].defId).toBe(firstId)
    expect(state.cards[state.zones['p2.team'][0]].defId).toBe(firstId)
  })

  it('draws only what is left in your pool', () => {
    let state = drawKeepGame()
    state = { ...state, zones: { ...state.zones, 'p1.deck': state.zones['p1.deck'].slice(0, 2) } }
    const next = applyAction(state, { type: 'offer', seat: 'p1', count: 4 }, ctx())
    expect(next.zones['p1.offer']).toHaveLength(2)
  })

  it('deals only through choices: a direct draw from your pool is refused', () => {
    const state = drawKeepGame()
    expect(applyAction(state, { type: 'draw', seat: 'p1', count: 1 }, ctx())).toBe(state)
    expect(applyAction(state, { type: 'draw', seat: 'p1', count: 5 }, ctx())).toBe(state)
  })

  it("puts an undrafted card back in its owner's pool", () => {
    const offered = applyAction(drawKeepGame(), { type: 'offer', seat: 'p1', count: 2 }, ctx())
    const [kept] = offered.zones['p1.offer']
    const drafted = applyAction(offered, { type: 'move', cardId: kept, to: 'p1.team' }, ctx())
    const back = applyAction(drafted, { type: 'move', cardId: kept, to: 'p1.deck' }, ctx())
    expect(back.zones['p1.deck']).toContain(kept)
    expect(back.log.at(-1)?.text).toMatch(/^put .+ back in their pool$/)
  })
})

describe('ownership', () => {
  // Player 1 drafts one card and places it in their Vanguard.
  const setup = () => {
    let state = createGame(SAMPLE_CHARACTERS, { mode: 'sharedPool' }, () => 0)
    const mine = state.zones.pool[0]
    state = applyAction(state, { type: 'move', cardId: mine, to: 'p1.team' }, ctx())
    state = applyAction(state, { type: 'move', cardId: mine, to: 'p1.vanguard', slot: 0 }, ctx())
    return { state, mine, poolCard: state.zones.pool[0] }
  }
  const asP2 = ctx({ seat: 'p2' })

  it("stops a player moving the other player's cards", () => {
    const { state, mine } = setup()
    for (const to of ['p1.rearguard', 'p1.defeated', 'p2.team', 'pool'] as const) {
      expect(applyAction(state, { type: 'move', cardId: mine, to }, asP2)).toBe(state)
    }
  })

  it("stops a player putting cards on the other player's side", () => {
    const { state, poolCard } = setup()
    expect(applyAction(state, { type: 'move', cardId: poolCard, to: 'p1.team' }, asP2)).toBe(state)
    expect(applyAction(state, { type: 'move', cardId: poolCard, to: 'p2.team' }, asP2)).not.toBe(state)
  })

  it('stops drafting, drawing or dealing choices for the other player', () => {
    const { state } = setup()
    expect(applyAction(state, { type: 'randomPick', seat: 'p1' }, asP2)).toBe(state)
    expect(applyAction(state, { type: 'offer', seat: 'p1', count: 3 }, asP2)).toBe(state)
    const decks = createGame(SAMPLE_CHARACTERS, { mode: 'ownDecks' }, () => 0)
    expect(applyAction(decks, { type: 'draw', seat: 'p1', count: 1 }, asP2)).toBe(decks)
  })

  it("lets either player change HP, but only the owner change energy", () => {
    const { state, mine } = setup()
    expect(applyAction(state, { type: 'adjustHp', cardId: mine, delta: -2 }, asP2).cards[mine].hp).toBe(10)
    expect(applyAction(state, { type: 'adjustEnergy', cardId: mine, delta: 1 }, asP2)).toBe(state)
    expect(applyAction(state, { type: 'adjustEnergy', cardId: mine, delta: 1 }, ctx()).cards[mine].energy).toBe(1)
  })
})

describe('draft turns', () => {
  const asP2 = ctx({ seat: 'p2' })

  it('only lets the player whose pick it is take from the pool', () => {
    let state = sharedGame()
    state = applyAction(state, { type: 'move', cardId: firstPoolCard(state), to: 'p1.team' }, ctx())
    const card = firstPoolCard(state)
    expect(applyAction(state, { type: 'move', cardId: card, to: 'p1.team' }, ctx())).toBe(state)
    expect(applyAction(state, { type: 'randomPick', seat: 'p1' }, ctx())).toBe(state)
    expect(applyAction(state, { type: 'move', cardId: card, to: 'p2.team' }, asP2).draftTurn).toBe('p1')
  })

  it('counts drafting straight into a row as a pick', () => {
    let state = sharedGame()
    state = applyAction(state, { type: 'move', cardId: firstPoolCard(state), to: 'p1.vanguard' }, ctx())
    expect(state.draftTurn).toBe('p2')
    expect(applyAction(state, { type: 'move', cardId: firstPoolCard(state), to: 'p1.rearguard' }, ctx())).toBe(state)
  })

  it('reports pool cards as movable only on your pick', () => {
    const state = sharedGame()
    expect(canMoveCard(state, firstPoolCard(state), 'p1')).toBe(true)
    expect(canMoveCard(state, firstPoolCard(state), 'p2')).toBe(false)
  })

  it('does not let a player without the pick take pool cards into their choices, by moving or dealing', () => {
    const state = sharedGame()
    expect(applyAction(state, { type: 'move', cardId: firstPoolCard(state), to: 'p2.offer' }, asP2)).toBe(state)
    expect(applyAction(state, { type: 'offer', seat: 'p2', count: 3 }, asP2)).toBe(state)
  })

  it('never moves a pool card into choices, even on your pick or with turns and own side off', () => {
    let state = sharedGame()
    expect(applyAction(state, { type: 'move', cardId: firstPoolCard(state), to: 'p1.offer' }, ctx())).toBe(state)
    for (const rule of ['turnOrder', 'ownSideOnly'] as const) state = applyAction(state, { type: 'setRule', rule, on: false }, ctx())
    for (const to of ['p1.offer', 'p2.offer'] as const) {
      expect(applyAction(state, { type: 'move', cardId: firstPoolCard(state), to }, asP2)).toBe(state)
    }
  })

  it('has no turns in draw & keep: both players draw and keep whenever they like', () => {
    let state = createGame(SAMPLE_CHARACTERS, { mode: 'drawKeep' }, () => 0)
    state = applyAction(state, { type: 'offer', seat: 'p1', count: 3 }, ctx())
    state = applyAction(state, { type: 'offer', seat: 'p2', count: 3 }, asP2)
    expect(state.zones['p2.offer']).toHaveLength(3)
    for (let round = 0; round < 2; round++) {
      state = applyAction(state, { type: 'move', cardId: state.zones['p1.offer'][0], to: 'p1.team' }, ctx())
      state = applyAction(state, { type: 'offer', seat: 'p1', count: 3 }, ctx())
    }
    expect(state.zones['p1.team']).toHaveLength(2)
    expect(canMoveCard(state, state.zones['p2.offer'][0], 'p2')).toBe(true)
  })

  /** `count` random picks from the shared pool, each by whoever holds the pick. */
  const pick = (state: GameState, count: number) => {
    for (let i = 0; i < count; i++) {
      state = applyAction(state, { type: 'randomPick', seat: state.draftTurn }, ctx({ seat: state.draftTurn }))
    }
    return state
  }
  const limit3 = () => createGame(SAMPLE_CHARACTERS, { mode: 'sharedPool', boardLimit: 3 }, () => 0)
  const quill: CharacterEdit = { name: 'Quill', role: 'Rogue', hp: 9, trait: '', abilities: [] }

  it('passes the pick on when adding a card to your team finishes your draft', () => {
    let state = pick(limit3(), 4)
    expect(state.draftTurn).toBe('p1')
    state = applyAction(state, { type: 'addCharacter', def: quill, to: 'team' }, ctx())
    expect(draftDone(state, 'p1')).toBe(true)
    expect(state.draftTurn).toBe('p2')
    expect(canMoveCard(state, firstPoolCard(state), 'p2')).toBe(true)
  })

  it('passes the pick on when deleting a character leaves only the other player drafting', () => {
    let state = pick(limit3(), 6)
    // Both are done: the pick stays where it is.
    expect(state.draftTurn).toBe('p1')
    const theirs = state.cards[state.zones['p2.team'][0]].defId
    state = applyAction(state, { type: 'removeCharacter', defId: theirs }, ctx())
    expect(draftDone(state, 'p2')).toBe(false)
    expect(state.draftTurn).toBe('p2')
  })

  it('leaves own-deck drawing alone', () => {
    let state = createGame(SAMPLE_CHARACTERS, { mode: 'ownDecks' }, () => 0)
    state = applyAction(state, { type: 'draw', seat: 'p1', count: 1 }, ctx())
    state = applyAction(state, { type: 'draw', seat: 'p1', count: 1 }, ctx())
    expect(state.zones['p1.team']).toHaveLength(2)
  })
})

describe('board limit', () => {
  // Player 1 with `count` drafted characters and a board limit of 2.
  const setup = (count: number) => {
    let state = createGame(SAMPLE_CHARACTERS, { mode: 'sharedPool', boardLimit: 2 }, () => 0)
    const ids = state.zones.pool.slice(0, count)
    for (const cardId of ids) state = applyAction({ ...state, draftTurn: 'p1' }, { type: 'move', cardId, to: 'p1.team' }, ctx())
    return { state, ids }
  }
  const place = (state: GameState, cardId: string, to: 'p1.vanguard' | 'p1.rearguard', slot?: number) =>
    applyAction(state, { type: 'move', cardId, to, slot }, ctx())

  it('counts both rows together and refuses a new arrival once full', () => {
    const { state, ids } = setup(3)
    const full = place(place(state, ids[0], 'p1.vanguard'), ids[1], 'p1.rearguard')
    expect(boardCount(full, 'p1')).toBe(2)
    expect(boardFull(full, 'p1')).toBe(true)
    expect(place(full, ids[2], 'p1.vanguard')).toBe(full)
  })

  it('still allows moving and swapping between your own rows when full', () => {
    const { state, ids } = setup(2)
    const full = place(place(state, ids[0], 'p1.vanguard', 0), ids[1], 'p1.rearguard', 0)
    const moved = place(full, ids[0], 'p1.rearguard', 2)
    expect(moved.cards[ids[0]].slot).toBe(2)
    const swapped = place(full, ids[1], 'p1.vanguard', 0)
    expect(cardInSlot(swapped, 'p1.vanguard', 0)).toBe(ids[1])
  })

  it('frees a place when a character leaves the board', () => {
    const { state, ids } = setup(3)
    const full = place(place(state, ids[0], 'p1.vanguard'), ids[1], 'p1.rearguard')
    const freed = applyAction(full, { type: 'move', cardId: ids[0], to: 'p1.defeated' }, ctx())
    expect(boardCount(place(freed, ids[2], 'p1.vanguard'), 'p1')).toBe(2)
  })

  it('does not limit the team', () => {
    const { state } = setup(6)
    expect(state.zones['p1.team']).toHaveLength(6)
  })

  it('can be changed with a new game', () => {
    const state = applyAction(sharedGame(), { type: 'newGame', mode: 'sharedPool', boardLimit: 3 }, ctx())
    expect(state.boardLimit).toBe(3)
  })
})

describe('screens', () => {
  /** Alternate picks from the shared pool, p1 first, until each player has `each` characters. */
  const draftShared = (state: GameState, each: number) => {
    for (let i = 0; i < each * 2; i++) {
      state = applyAction(state, { type: 'randomPick', seat: state.draftTurn }, ctx({ seat: state.draftTurn }))
    }
    return state
  }
  const limit3 = (screenSync?: 'together' | 'separate') =>
    createGame(SAMPLE_CHARACTERS, { mode: 'sharedPool', boardLimit: 3, screenSync }, () => 0)

  it('starts both players on the draft screen, switching together', () => {
    const state = sharedGame()
    expect(state.players.p1.screen).toBe('draft')
    expect(state.players.p2.screen).toBe('draft')
    expect(state.screenSync).toBe('together')
  })

  it('moves both players to the battle once both teams are drafted', () => {
    let state = limit3()
    state = draftShared(state, 2)
    state = applyAction(state, { type: 'randomPick', seat: 'p1' }, ctx({ seat: 'p1' }))
    // p1 is done, p2 is not: everyone stays on the draft.
    expect(state.players.p1.screen).toBe('draft')
    state = applyAction(state, { type: 'randomPick', seat: 'p2' }, ctx({ seat: 'p2' }))
    expect(state.players.p1.screen).toBe('battle')
    expect(state.players.p2.screen).toBe('battle')
    expect(state.log.at(-1)?.text).toBe('made the last pick. On to the battle!')
  })

  it('moves each player on their own when screens switch separately', () => {
    let state = limit3('separate')
    state = draftShared(state, 2)
    state = applyAction(state, { type: 'randomPick', seat: 'p1' }, ctx({ seat: 'p1' }))
    expect(state.players.p1.screen).toBe('battle')
    expect(state.players.p2.screen).toBe('draft')
  })

  it('lets a player go back to the draft without being sent straight back', () => {
    let state = draftShared(limit3('separate'), 3)
    state = applyAction(state, { type: 'setScreen', screen: 'draft' }, ctx({ seat: 'p1' }))
    expect(state.players.p1.screen).toBe('draft')
    expect(state.players.p2.screen).toBe('battle')
    // Placing a character is not a finished draft, so p1 stays where they are.
    const cardId = state.zones['p1.team'][0]
    state = applyAction(state, { type: 'move', cardId, to: 'p1.vanguard' }, ctx({ seat: 'p1' }))
    expect(state.players.p1.screen).toBe('draft')
  })

  it('switches both players at once when screens are together', () => {
    const state = applyAction(sharedGame(), { type: 'setScreen', screen: 'battle' }, ctx({ seat: 'p2' }))
    expect(state.players.p1.screen).toBe('battle')
    expect(state.players.p2.screen).toBe('battle')
    expect(applyAction(state, { type: 'setScreen', screen: 'battle' }, ctx())).toBe(state)
  })

  it('lines both players up on the switcher’s screen when changing to together', () => {
    let state = applyAction(limit3('separate'), { type: 'setScreen', screen: 'battle' }, ctx({ seat: 'p2' }))
    expect(state.players.p1.screen).toBe('draft')
    state = applyAction(state, { type: 'setScreenSync', sync: 'together' }, ctx({ seat: 'p2' }))
    expect(state.screenSync).toBe('together')
    expect(state.players.p1.screen).toBe('battle')
  })

  it('puts everyone back on the draft for a new game and keeps the setting unless changed', () => {
    let state = applyAction(limit3('separate'), { type: 'setScreen', screen: 'battle' }, ctx())
    state = applyAction(state, { type: 'newGame', mode: 'ownDecks' }, ctx())
    expect(state.players.p1.screen).toBe('draft')
    expect(state.screenSync).toBe('separate')
    state = applyAction(state, { type: 'newGame', mode: 'ownDecks', screenSync: 'together' }, ctx())
    expect(state.screenSync).toBe('together')
  })

  it('counts an own-deck draft as done once the board limit is drawn', () => {
    let state = createGame(SAMPLE_CHARACTERS, { mode: 'ownDecks', screenSync: 'separate' }, () => 0)
    state = applyAction(state, { type: 'draw', seat: 'p1', count: 5 }, ctx())
    expect(draftDone(state, 'p1')).toBe(true)
    expect(state.players.p1.screen).toBe('battle')
    // Drawing reinforcements later changes nothing about the screen.
    state = applyAction(state, { type: 'setScreen', screen: 'draft' }, ctx())
    state = applyAction(state, { type: 'draw', seat: 'p1', count: 1 }, ctx())
    expect(state.players.p1.screen).toBe('draft')
  })

  it('upgrades a game saved before screens existed', () => {
    const old = structuredClone(sharedGame()) as unknown as Record<string, unknown>
    delete old.screenSync
    old.players = { p1: { name: 'Josh' }, p2: { name: 'Sam' } }
    const state = upgradeGame(old as unknown as GameState)
    expect(state.screenSync).toBe('together')
    expect(state.players.p1).toEqual({ name: 'Josh', screen: 'draft' })
    const current = sharedGame()
    expect(upgradeGame(current)).toBe(current)
  })
})

describe('cards in a zone the table does not use', () => {
  /** Zones not in use that hold cards. Never any, once a room is loaded. */
  const stranded = (state: GameState) => ALL_ZONES.filter((zone) => !zoneInUse(state, zone) && state.zones[zone].length > 0)
  const cardCount = (state: GameState) => ALL_ZONES.reduce((sum, zone) => sum + state.zones[zone].length, 0)

  /**
   * A room saved before each draft mode kept to its own zones, with cards where nothing shows them:
   * choices dealt in "Take turns", a card put in a deck, one on a row past the row count and one in
   * a pile that is off.
   */
  const storedTable = () => {
    const state = structuredClone(sharedGame())
    const [kept, other, decked, rowed, piled] = state.zones.pool.splice(0, 5)
    state.zones['p1.offer'].push(kept, other)
    state.zones['p2.deck'].push(decked)
    state.zones['p1.support'].push(rowed)
    state.cards[rowed].slot = 1
    state.zones['p2.pile1'].push(piled)
    return { state, kept, other, decked, rowed, piled }
  }

  it('are put back where players can see them when the room loads, once', () => {
    const { state, kept, other, decked, rowed, piled } = storedTable()
    expect(stranded(state)).toHaveLength(4)
    const loaded = upgradeGame(state)
    expect(stranded(loaded)).toEqual([])
    // In "Take turns" the pool is open to both players, so choices and a deck card, hidden there, go
    // to their owner's team instead. A row or pile card goes to its owner's team, as when a row or
    // pile is taken away, without its slot.
    expect(loaded.zones['p1.team']).toEqual([kept, other, rowed])
    expect(loaded.cards[rowed].slot).toBeUndefined()
    expect(loaded.zones['p2.team']).toEqual([decked, piled])
    expect(cardCount(loaded)).toBe(cardCount(state))
    // Nothing left to place: the same object back.
    expect(upgradeGame(loaded)).toBe(loaded)
  })

  /** Every card `seat` sees face up, by id, with what the view shows of it. */
  const seen = (state: GameState, seat: 'p1' | 'p2') => {
    const view = viewFor(state, seat)
    return new Map(Object.values(view.cards).filter((card) => !card.hidden).map((card) => [card.id, JSON.stringify(card)]))
  }

  /**
   * Legacy rooms with a card in every zone `placeCards` handles, for each mode: unused draft zones
   * (decks and choices in "Take turns", the pool elsewhere, choices in "Own deck"), a row past the row
   * count, and a secret and an open pile that are off.
   */
  const legacyTables = () =>
    DRAFT_MODES.map((mode) => {
      const state = structuredClone(createGame(SAMPLE_CHARACTERS, { mode }, () => 0))
      const take = () => (usesPool(mode) ? state.zones.pool : state.zones['p1.deck']).shift()!
      const put = (zone: ZoneId) => {
        const id = take()
        state.zones[zone].push(id)
        return id
      }
      const draftZones: ZoneId[] = mode === 'sharedPool' ? ['p1.deck', 'p2.deck', 'p1.offer', 'p2.offer'] : mode === 'ownDecks' ? ['pool', 'p1.offer', 'p2.offer'] : ['pool']
      draftZones.forEach(put)
      state.cards[put('p2.support')].slot = 0
      state.piles.pile1.secret = true
      put('p1.pile1')
      put('p2.pile2')
      return state
    })

  it('shows no seat a card it could not see before, except a face-down deck card to its owner in "Take turns"', () => {
    for (const state of legacyTables()) {
      const loaded = upgradeGame(state)
      expect(stranded(loaded), state.mode).toEqual([])
      for (const seat of SEATS) {
        const before = seen(state, seat)
        // That game has no zone hidden from both players: its owner's team is the least it can show.
        const allowed = (id: string) => state.mode === 'sharedPool' && state.zones[`${seat}.deck`].includes(id)
        const revealed = [...seen(loaded, seat).keys()].filter((id) => !before.has(id) && !allowed(id))
        expect(revealed, `${state.mode} ${seat}`).toEqual([])
      }
    }
  })

  it('keeps one seat\'s choices and a deck card in "Take turns" off the open pool, in their owner\'s team', () => {
    const { state, kept, other, decked } = storedTable()
    const loaded = upgradeGame(state)
    expect(loaded.zones.pool).not.toContain(kept)
    expect(loaded.zones['p1.team']).toEqual(expect.arrayContaining([kept, other]))
    expect(loaded.zones['p2.team']).toContain(decked)
  })

  it("puts a pool card of a game with a set per player in the deck of the player short of it", () => {
    const state = createGame(SAMPLE_CHARACTERS, { mode: 'ownDecks' }, () => 0)
    const cardId = state.zones['p2.deck'].shift()!
    state.zones.pool.push(cardId)
    const loaded = upgradeGame(state)
    expect(loaded.zones.pool).toEqual([])
    expect(loaded.zones['p2.deck'].at(-1)).toBe(cardId)
  })

  it('cannot be moved out of such a zone, nor into one', () => {
    const { state, kept, rowed } = storedTable()
    // One strict rule: a zone not in use neither gives nor takes cards.
    expect(canMoveCard(state, kept, 'p1')).toBe(false)
    expect(applyAction(state, { type: 'move', cardId: kept, to: 'pool' }, ctx())).toBe(state)
    expect(applyAction(state, { type: 'move', cardId: rowed, to: 'p1.vanguard', slot: 0 }, ctx())).toBe(state)
    const loaded = upgradeGame(state)
    expect(applyAction(loaded, { type: 'move', cardId: kept, to: 'p1.offer' }, ctx())).toBe(loaded)
    expect(applyAction(loaded, { type: 'move', cardId: rowed, to: 'p1.support', slot: 0 }, ctx())).toBe(loaded)
  })

  it('cannot be drawn from a deck a "Take turns" game does not use', () => {
    const { state } = storedTable()
    expect(applyAction(state, { type: 'draw', seat: 'p2', count: 1 }, ctx({ seat: 'p2' }))).toBe(state)
  })

  /** A table using every zone its mode has: 3 rows, every pile on, cards on rows and piles, and choices in "Draw & keep". */
  const busyTable = (mode: DraftMode) => {
    const piles = { pile1: { on: true, secret: false }, pile2: { on: true, secret: true }, sharedPile1: { on: true, secret: false }, sharedPile2: { on: true, secret: false } }
    let state = createGame(SAMPLE_CHARACTERS, { mode, rowCount: 3, piles, rules: { ...DEFAULT_RULES, turnOrder: false } }, () => 0)
    const run = (action: Action, seat: 'p1' | 'p2') => {
      const next = applyAction(state, action, ctx({ seat }))
      expect(next, JSON.stringify(action)).not.toBe(state)
      state = next
    }
    for (const seat of SEATS) {
      for (let i = 0; i < 5; i++) {
        if (mode === 'sharedPool') run({ type: 'move', cardId: state.zones.pool[0], to: `${seat}.team` }, seat)
        else if (mode === 'ownDecks') run({ type: 'draw', seat, count: 1 }, seat)
        else {
          run({ type: 'offer', seat, count: 1 }, seat)
          run({ type: 'move', cardId: state.zones[`${seat}.offer`][0], to: `${seat}.team` }, seat)
        }
      }
      const [a, b, c, d] = state.zones[`${seat}.team`]
      run({ type: 'move', cardId: a, to: `${seat}.vanguard`, slot: 0 }, seat)
      run({ type: 'move', cardId: b, to: `${seat}.support`, slot: 2 }, seat)
      run({ type: 'move', cardId: c, to: `${seat}.pile1` }, seat)
      run({ type: 'move', cardId: d, to: `${seat}.pile2` }, seat)
      if (mode === 'drawKeep') run({ type: 'offer', seat, count: 2 }, seat)
    }
    return state
  }

  it.each(DRAFT_MODES)('never stay in one after an action that changes the mode, rows or piles, in a %s game', (mode) => {
    const table = busyTable(mode)
    expect(stranded(table)).toEqual([])
    const scenario = scenarioFromState(table, 'x')!
    const actions: Action[] = [
      ...DRAFT_MODES.map((to): Action => ({ type: 'newGame', mode: to })),
      { type: 'setSetting', setting: 'rowCount', value: 1 },
      { type: 'setSetting', setting: 'slotsPerRow', value: 1 },
      ...(['pile1', 'pile2', 'sharedPile2'] as const).map((pile): Action => ({ type: 'setPile', pile, on: false })),
      { type: 'setPile', pile: 'pile2', on: true, secret: false },
      { type: 'loadCharacters', name: 'Set', characters: SAMPLE_CHARACTERS },
      { type: 'loadScenario', scenario },
    ]
    for (const action of actions) {
      for (const seat of SEATS) {
        const next = applyAction(table, action, ctx({ seat }))
        expect(next, JSON.stringify(action)).not.toBe(table)
        expect(stranded(next), JSON.stringify(action)).toEqual([])
      }
    }
  })
})

describe('names stored before they were single lines', () => {
  /** A room saved before names lost their control characters, with every kind of name holding some. */
  const storedGame = () => {
    // A copy: a new game's characters are the sample objects themselves.
    const state = structuredClone(sharedGame())
    const [first, second] = Object.values(state.defs)
    first.name = '\u0007'
    first.role = 'Mage\u0007'
    first.abilities[0].name = '\u0001'
    second.name = 'Al\ndric'
    state.markerTypes = [
      { id: 'mk-a', name: 'Shield', kind: 'counter', color: 0 },
      { id: 'mk-b', name: 'Shield\u0007', kind: 'tag', color: 1 },
      { id: 'mk-c', name: '\u0007', kind: 'tag', color: 2 },
    ]
    state.trackers = [{ id: 'tr-a', name: 'Li\tfe', scope: 'shared', start: 0, values: { shared: 0 } }]
    state.zoneNames.team = '\u0007'
    state.players.p1.name = 'Jo\nsh'
    state.players.p2.name = '\u0007'
    return state
  }

  it('cleans every name on load, with a plain name for one that cleans to nothing', () => {
    const state = upgradeGame(storedGame())
    const [first, second] = Object.values(state.defs)
    expect([first.name, first.role, first.abilities[0].name, second.name]).toEqual(['Character 1', 'Mage', 'Ability 1', 'Al dric'])
    // Names that must differ still do: a repeat made only by cleaning gets a number.
    expect(state.markerTypes.map((type) => type.name)).toEqual(['Shield', 'Shield 2', 'Marker 3'])
    expect(state.trackers[0].name).toBe('Li fe')
    expect(state.zoneNames.team).toBe(DEFAULT_ZONE_NAMES.team)
    expect([state.players.p1.name, state.players.p2.name]).toEqual(['Jo sh', 'Player 2'])
    // Only the names change, and a clean game is left as it is.
    expect(state.zones).toEqual(storedGame().zones)
    expect(upgradeGame(state)).toBe(state)
  })

  it('saves as a scenario once loaded', () => {
    expect(scenarioFromState(storedGame(), 'x')).not.toBeNull()
    expect(scenarioFromState(upgradeGame(storedGame()), 'x')).not.toBeNull()
  })
})

describe('viewFor', () => {
  it("turns the other player's team face down, and keeps your own and the pool face up", () => {
    let state = sharedGame()
    const mine = state.zones.pool[0]
    state = applyAction(state, { type: 'move', cardId: mine, to: 'p1.team' }, ctx())
    const theirs = state.zones.pool[0]
    state = applyAction(state, { type: 'move', cardId: theirs, to: 'p2.team' }, ctx({ seat: 'p2' }))

    const view = viewFor(state, 'p1')
    expect(view.cards[mine]).toEqual(state.cards[mine])
    expect(view.cards[theirs]).toEqual({ id: theirs, defId: '', hp: 0, energy: 0, hidden: true })
    expect(view.cards[view.zones.pool[0]].hidden).toBeUndefined()
    // The original game is untouched.
    expect(state.cards[theirs].hidden).toBeUndefined()
  })

  it('shows cards once they are on the board', () => {
    let state = sharedGame()
    const cardId = state.zones.pool[0]
    state = applyAction(state, { type: 'move', cardId, to: 'p1.team' }, ctx())
    state = applyAction(state, { type: 'move', cardId, to: 'p1.vanguard' }, ctx())
    expect(viewFor(state, 'p2').cards[cardId].defId).toBe(state.cards[cardId].defId)
  })

  it("hides decks from everyone and the other player's choices", () => {
    let state = createGame(SAMPLE_CHARACTERS, { mode: 'drawKeep' }, Math.random)
    state = applyAction(state, { type: 'offer', seat: 'p2', count: 3 }, ctx({ seat: 'p2' }))
    const view = viewFor(state, 'p1')
    for (const id of [...view.zones['p1.deck'], ...view.zones['p2.deck'], ...view.zones['p2.offer']]) {
      expect(view.cards[id].hidden).toBe(true)
    }
    const ownView = viewFor(state, 'p2')
    expect(ownView.zones['p2.offer'].every((id) => !ownView.cards[id].hidden)).toBe(true)
  })

  it('names your own picks in the log, but not the other player’s', () => {
    let state = sharedGame()
    state = applyAction(state, { type: 'randomPick', seat: 'p1' }, ctx())
    expect(viewFor(state, 'p1').log.at(-1)?.text).toBe('randomly picked Aldric')
    expect(viewFor(state, 'p2').log.at(-1)?.text).toBe('randomly picked a character')
    expect(viewFor(state, 'p2').log.at(-1)).not.toHaveProperty('publicText')
  })

  it('keeps a pick that goes straight onto the board public', () => {
    let state = sharedGame()
    state = applyAction(state, { type: 'move', cardId: state.zones.pool[0], to: 'p1.vanguard' }, ctx())
    expect(viewFor(state, 'p2').log.at(-1)?.text).toBe("drafted Aldric into Player 1's Vanguard slot 1")
  })

  it('hides which characters were drawn from a deck', () => {
    let state = createGame(SAMPLE_CHARACTERS, { mode: 'ownDecks' }, Math.random)
    state = applyAction(state, { type: 'draw', seat: 'p1', count: 2 }, ctx())
    expect(viewFor(state, 'p2').log.at(-1)?.text).toBe('drew 2 characters')
  })

  it('gives deck cards ids that do not follow the character list', () => {
    let calls = 0
    // A fixed but non-trivial shuffle.
    const random = () => [0.9, 0.1, 0.5, 0.3, 0.7][calls++ % 5]
    const state = createGame(SAMPLE_CHARACTERS, { mode: 'ownDecks' }, random)
    const defOrder = state.zones['p1.deck']
      .slice()
      .sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)))
      .map((id) => state.cards[id].defId)
    expect(defOrder).not.toEqual(SAMPLE_CHARACTERS.map((def) => def.id))
  })
})

describe('secrets in counters', () => {
  const withTeams = () => {
    let state = sharedGame()
    state = applyAction(state, { type: 'move', cardId: state.zones.pool[0], to: 'p1.team' }, ctx())
    state = applyAction(state, { type: 'move', cardId: state.zones.pool[0], to: 'p2.team' }, ctx({ seat: 'p2' }))
    return state
  }

  it("does not let a player change HP on a card they can't see", () => {
    const state = withTeams()
    const theirs = state.zones['p2.team'][0]
    expect(applyAction(state, { type: 'adjustHp', cardId: theirs, delta: -1 }, ctx())).toBe(state)
  })

  it("keeps the log's merge details, which name the card, out of player views", () => {
    let state = withTeams()
    const mine = state.zones['p1.team'][0]
    state = applyAction(state, { type: 'adjustHp', cardId: mine, delta: -1 }, ctx())
    expect(state.log.at(-1)?.merge).toBeDefined()
    expect(viewFor(state, 'p2').log.at(-1)).not.toHaveProperty('merge')
    expect(viewFor(state, 'p2').log.at(-1)?.text).toBe("changed a hidden character's HP")
  })
})

describe('editing a character', () => {
  const aldric = SAMPLE_CHARACTERS[0]
  const edit = (changes: Partial<CharacterEdit>): Action => ({
    type: 'editCharacter',
    defId: aldric.id,
    def: { name: aldric.name, role: aldric.role, hp: aldric.hp, trait: aldric.trait, abilities: aldric.abilities, ...changes },
  })

  it('rewrites the character and logs what changed', () => {
    const state = sharedGame()
    const next = applyAction(state, edit({ name: '  Aldric the Bold ', hp: 14, trait: 'None.' }), ctx())
    expect(next.defs.aldric).toMatchObject({ id: 'aldric', name: 'Aldric the Bold', hp: 14, trait: 'None.' })
    expect(next.log.at(-1)?.text).toBe('edited Aldric: renamed to Aldric the Bold, HP 12 → 14, trait')
  })

  it('lets either player edit, whoever holds the card', () => {
    let state = sharedGame()
    state = applyAction(state, { type: 'move', cardId: firstPoolCard(state), to: 'p1.team' }, ctx())
    const next = applyAction(state, edit({ role: 'Mage' }), ctx({ seat: 'p2' }))
    expect(next.defs.aldric.role).toBe('Mage')
    expect(next.log.at(-1)?.text).toBe('edited Aldric: role Knight → Mage')
  })

  it('moves a card at full HP to the new HP and leaves a damaged card alone', () => {
    let state = createGame(SAMPLE_CHARACTERS, { mode: 'ownDecks' }, () => 0)
    const [mine, theirs] = (['p1.deck', 'p2.deck'] as const).map(
      (deck) => state.zones[deck].find((id) => state.cards[id].defId === 'aldric')!,
    )
    state = applyAction(state, { type: 'draw', seat: 'p1', count: SAMPLE_CHARACTERS.length }, ctx())
    state = applyAction(state, { type: 'move', cardId: mine, to: 'p1.vanguard' }, ctx())
    state = applyAction(state, { type: 'adjustHp', cardId: mine, delta: -5 }, ctx())
    state = applyAction(state, edit({ hp: 20 }), ctx())
    expect(state.cards[mine].hp).toBe(7)
    expect(state.cards[theirs].hp).toBe(20)
  })

  it('replaces the abilities', () => {
    const abilities = [{ name: 'Cleave', cost: 1, text: 'Deal 2 damage to two enemies.' }]
    const next = applyAction(sharedGame(), edit({ abilities }), ctx())
    expect(next.defs.aldric.abilities).toEqual(abilities)
    expect(next.log.at(-1)?.text).toBe('edited Aldric: abilities')
  })

  it('changes nothing when the edit is the same as the card', () => {
    const state = sharedGame()
    expect(applyAction(state, edit({}), ctx())).toBe(state)
  })

  it('rejects an unknown character or a bad value', () => {
    const state = sharedGame()
    expect(applyAction(state, { ...edit({ hp: 14 }), defId: 'nobody' } as Action, ctx())).toBe(state)
    expect(applyAction(state, edit({ name: '   ' }), ctx())).toBe(state)
    expect(applyAction(state, edit({ hp: 0 }), ctx())).toBe(state)
    expect(applyAction(state, edit({ hp: 2.5 }), ctx())).toBe(state)
    expect(applyAction(state, edit({ name: 'x'.repeat(31) }), ctx())).toBe(state)
    expect(applyAction(state, edit({ abilities: [{ name: '', cost: 0, text: 'Hits.' }] }), ctx())).toBe(state)
    expect(applyAction(state, edit({ abilities: Array(7).fill(aldric.abilities[0]) }), ctx())).toBe(state)
  })
})

describe('adding a character', () => {
  const newDef: CharacterEdit = { name: 'Quill', role: 'Rogue', hp: 9, trait: '', abilities: [] }
  const add = (to: 'reserve' | 'team', def: CharacterEdit = newDef): Action => ({ type: 'addCharacter', def, to })
  const cardsOf = (state: GameState, defId: string) => Object.values(state.cards).filter((card) => card.defId === defId)
  const newId = (before: GameState, after: GameState) => Object.keys(after.defs).find((id) => !before.defs[id])!

  it('puts one card in the shared pool and logs it', () => {
    const state = sharedGame()
    const next = applyAction(state, add('reserve', { ...newDef, name: ' Quill ' }), ctx())
    const id = newId(state, next)
    expect(next.defs[id]).toEqual({ id, ...newDef })
    expect(cardsOf(next, id)).toHaveLength(1)
    expect(next.zones.pool.at(-1)).toBe(cardsOf(next, id)[0].id)
    expect(next.log.at(-1)?.text).toBe('added Quill to the pool')
    expect(next.draftTurn).toBe('p1')
  })

  it('gives each player a card at a random place in their deck', () => {
    const state = createGame(SAMPLE_CHARACTERS, { mode: 'ownDecks' }, () => 0)
    const next = applyAction(state, add('reserve'), ctx({ random: () => 0 }))
    const id = newId(state, next)
    for (const deck of ['p1.deck', 'p2.deck'] as const) {
      const ids = next.zones[deck]
      expect(ids).toHaveLength(SAMPLE_CHARACTERS.length + 1)
      // On top, yet the whole deck has fresh ids in order, so no id gives the new card away and no old id names another card.
      expect(next.cards[ids[0]].defId).toBe(id)
      expect(ids.some((cardId) => Object.hasOwn(state.cards, cardId))).toBe(false)
      expect(ids.map((cardId) => Number(cardId.slice(1)))).toEqual([...ids.map((cardId) => Number(cardId.slice(1)))].sort((a, b) => a - b))
      expect(next.cards[ids[1]].defId).toBe(state.cards[state.zones[deck][0]].defId)
    }
    expect(next.log.at(-1)?.text).toBe("added Quill to both players' decks")
  })

  it('calls them pools in a draw & keep game', () => {
    const state = createGame(SAMPLE_CHARACTERS, { mode: 'drawKeep' }, () => 0)
    const next = applyAction(state, add('reserve'), ctx())
    expect(next.zones['p1.deck']).toHaveLength(SAMPLE_CHARACTERS.length + 1)
    expect(next.log.at(-1)?.text).toBe("added Quill to both players' pools")
  })

  it("puts the card in the maker's team, without using up their pick", () => {
    const state = sharedGame()
    const next = applyAction(state, add('team'), ctx({ seat: 'p2' }))
    const [card] = cardsOf(next, newId(state, next))
    expect(next.zones['p2.team']).toEqual([card.id])
    expect(next.zones.pool).toHaveLength(SAMPLE_CHARACTERS.length)
    expect(next.draftTurn).toBe('p1')
    expect(next.log.at(-1)?.text).toBe('added Quill to their team')
  })

  it("puts the other player's copy in their deck in an own-deck game", () => {
    const state = createGame(SAMPLE_CHARACTERS, { mode: 'ownDecks' }, () => 0)
    const next = applyAction(state, add('team'), ctx())
    const id = newId(state, next)
    expect(next.zones['p1.team'].map((cardId) => next.cards[cardId].defId)).toEqual([id])
    expect(next.zones['p1.deck']).toEqual(state.zones['p1.deck'])
    expect(next.zones['p2.deck'].some((cardId) => next.cards[cardId].defId === id)).toBe(true)
    expect(next.log.at(-1)?.text).toBe("added Quill to their team, and one to Player 2's Deck")
  })

  it('does not end a draft, even when it fills the team', () => {
    let state = createGame(SAMPLE_CHARACTERS, { mode: 'ownDecks', boardLimit: 3 }, () => 0)
    state = applyAction(state, { type: 'draw', seat: 'p1', count: 3 }, ctx())
    state = applyAction(state, { type: 'draw', seat: 'p2', count: 2 }, ctx({ seat: 'p2' }))
    const next = applyAction(state, add('team'), ctx({ seat: 'p2' }))
    expect(draftDone(next, 'p2')).toBe(true)
    expect(next.players.p2.screen).toBe('draft')
  })

  it('gives every character its own id, even with the same name or after a new game', () => {
    let state = sharedGame()
    state = applyAction(state, add('reserve'), ctx())
    state = applyAction(state, add('reserve'), ctx())
    state = applyAction(state, { type: 'newGame', mode: 'sharedPool' }, ctx())
    state = applyAction(state, add('reserve'), ctx())
    const vexes = Object.values(state.defs).filter((def) => def.name === 'Quill')
    expect(new Set(vexes.map((def) => def.id)).size).toBe(3)
    expect(state.zones.pool).toHaveLength(SAMPLE_CHARACTERS.length + 3)
  })

  it('never reuses the id of a deleted character, even after a new game', () => {
    let n = 0
    const counting = ctx({ random: () => (n++ % 100) / 100 })
    let state = applyAction(sharedGame(), add('reserve'), counting)
    const first = newId(sharedGame(), state)
    state = applyAction(state, { type: 'removeCharacter', defId: first }, counting)
    state = applyAction(state, { type: 'newGame', mode: 'sharedPool' }, counting)
    const next = applyAction(state, add('reserve'), counting)
    expect(newId(state, next)).not.toBe(first)
  })

  it('stops at the character limit', () => {
    let state = createGame([], { mode: 'sharedPool' }, () => 0)
    for (let i = 0; i < MAX_CHARACTERS; i++) state = applyAction(state, add('reserve'), ctx())
    expect(Object.keys(state.defs)).toHaveLength(MAX_CHARACTERS)
    expect(applyAction(state, add('reserve'), ctx())).toBe(state)
  })

  it('rejects a bad character or place', () => {
    const state = sharedGame()
    expect(applyAction(state, add('reserve', { ...newDef, name: '' }), ctx())).toBe(state)
    expect(applyAction(state, add('reserve', { ...newDef, hp: 0 }), ctx())).toBe(state)
    expect(applyAction(state, { ...add('reserve'), to: 'pool' } as unknown as Action, ctx())).toBe(state)
  })
})

describe('deleting a character', () => {
  const remove: Action = { type: 'removeCharacter', defId: 'aldric' }
  const hasAldric = (state: GameState) => Object.values(state.cards).some((card) => card.defId === 'aldric')

  it('removes it from the pool, a team and the board', () => {
    let state = sharedGame()
    state = applyAction(state, { type: 'move', cardId: firstPoolCard(state), to: 'p1.vanguard' }, ctx())
    state = applyAction(state, { type: 'move', cardId: firstPoolCard(state), to: 'p2.team' }, ctx({ seat: 'p2' }))
    const next = applyAction(state, { type: 'removeCharacter', defId: 'marla' }, ctx({ seat: 'p2' }))
    expect(next.defs.marla).toBeUndefined()
    expect(next.zones['p2.team']).toEqual([])
    expect(next.zones['p1.vanguard']).toHaveLength(1)
    expect(Object.values(next.cards).some((card) => card.defId === 'marla')).toBe(false)
    expect(next.log.at(-1)?.text).toBe('deleted Marla')
    const again = applyAction(next, remove, ctx())
    expect(again.zones['p1.vanguard']).toEqual([])
    expect(again.zones.pool).toHaveLength(SAMPLE_CHARACTERS.length - 2)
  })

  it("removes every copy from both players' decks, teams and choices", () => {
    let state = createGame(SAMPLE_CHARACTERS, { mode: 'drawKeep' }, () => 0)
    state = applyAction(state, { type: 'offer', seat: 'p1', count: SAMPLE_CHARACTERS.length }, ctx())
    const next = applyAction(state, remove, ctx({ seat: 'p2' }))
    expect(hasAldric(next)).toBe(false)
    expect(next.zones['p1.offer']).toHaveLength(SAMPLE_CHARACTERS.length - 1)
    expect(next.zones['p2.deck']).toHaveLength(SAMPLE_CHARACTERS.length - 1)
  })

  it('does not start the battle when the last pool card goes', () => {
    let state = createGame([SAMPLE_CHARACTERS[0]], { mode: 'sharedPool' }, () => 0)
    state = applyAction(state, remove, ctx())
    expect(state.zones.pool).toEqual([])
    expect(state.players.p1.screen).toBe('draft')
    expect(state.players.p2.screen).toBe('draft')
  })

  it('leaves a new game without it, and a new game works with no characters at all', () => {
    let state = applyAction(sharedGame(), remove, ctx())
    state = applyAction(state, { type: 'newGame', mode: 'ownDecks' }, ctx())
    expect(state.zones['p1.deck']).toHaveLength(SAMPLE_CHARACTERS.length - 1)
    expect(hasAldric(state)).toBe(false)
    for (const def of Object.values(state.defs)) state = applyAction(state, { type: 'removeCharacter', defId: def.id }, ctx())
    expect(state.defs).toEqual({})
    state = applyAction(state, { type: 'newGame', mode: 'sharedPool' }, ctx())
    expect(state.zones.pool).toEqual([])
    expect(state.cards).toEqual({})
  })

  it('rejects an unknown character', () => {
    const state = sharedGame()
    expect(applyAction(state, { type: 'removeCharacter', defId: 'nobody' }, ctx())).toBe(state)
  })
})

describe('loading a card set', () => {
  const quill: CharacterEdit = { name: 'Quill', role: 'Rogue', hp: 9, trait: '', abilities: [] }
  const wren: CharacterEdit = { name: 'Wren', role: 'Mage', hp: 7, trait: 'Quick.', abilities: [{ name: 'Spark', cost: 1, text: 'Hit.' }] }
  const load = (characters: CharacterEdit[], name = 'Pirates'): Action => ({ type: 'loadCharacters', name, characters })

  it('replaces every character and starts a new game with the same settings', () => {
    let state = createGame(SAMPLE_CHARACTERS, { mode: 'ownDecks', slotsPerRow: 3, boardLimit: 4, screenSync: 'separate' }, () => 0)
    state = applyAction(state, { type: 'setName', seat: 'p2', name: 'Sam' }, ctx({ seat: 'p2' }))
    state = applyAction(state, { type: 'draw', seat: 'p1', count: 4 }, ctx())
    state = applyAction(state, { type: 'setScreen', screen: 'battle' }, ctx())
    const next = applyAction(state, load([quill, { ...wren, name: ' Wren ' }]), ctx({ seat: 'p2' }))
    expect(Object.values(next.defs).map(({ id: _id, ...def }) => def)).toEqual([quill, wren])
    expect(next).toMatchObject({ mode: 'ownDecks', slotsPerRow: 3, boardLimit: 4, screenSync: 'separate', draftTurn: 'p1' })
    expect(next.players).toEqual({ p1: { name: 'Player 1', screen: 'draft' }, p2: { name: 'Sam', screen: 'draft' } })
    expect(next.zones['p1.team']).toEqual([])
    expect(next.zones['p1.deck']).toHaveLength(2)
    expect(next.zones['p2.deck']).toHaveLength(2)
    expect(Object.keys(next.cards)).toHaveLength(4)
    expect(next.log.slice(0, state.log.length)).toEqual(state.log)
    expect(next.log.at(-1)).toMatchObject({ seat: 'p2', text: 'loaded the card set "Pirates" (2 characters)' })
  })

  it('fills the shared pool in a take-turns game', () => {
    const next = applyAction(sharedGame(), load([quill]), ctx())
    expect(next.zones.pool).toHaveLength(1)
    expect(next.cards[next.zones.pool[0]].hp).toBe(9)
    expect(next.log.at(-1)?.text).toBe('loaded the card set "Pirates" (1 character)')
  })

  it('gives fresh ids, so later new characters never clash', () => {
    let state = applyAction(sharedGame(), load([quill, quill]), ctx())
    expect(new Set(Object.keys(state.defs)).size).toBe(2)
    expect(state.defs.aldric).toBeUndefined()
    state = applyAction(state, { type: 'addCharacter', def: wren, to: 'reserve' }, ctx())
    expect(Object.keys(state.defs)).toHaveLength(3)
    expect(state.zones.pool).toHaveLength(3)
  })

  it('gives ids an earlier load never had', () => {
    let n = 0
    const counting = ctx({ random: () => (n++ % 100) / 100 })
    const once = applyAction(sharedGame(), load([quill]), counting)
    const twice = applyAction(once, load([quill]), counting)
    expect(Object.keys(twice.defs)).not.toEqual(Object.keys(once.defs))
  })

  it('tidies the name and allows none', () => {
    expect(applyAction(sharedGame(), load([quill], `  ${'x'.repeat(50)} `), ctx()).log.at(-1)?.text).toBe(
      `loaded the card set "${'x'.repeat(40)}" (1 character)`,
    )
    expect(applyAction(sharedGame(), load([quill], '  '), ctx()).log.at(-1)?.text).toBe('loaded a card set (1 character)')
  })

  it('rejects the whole set when any character is bad, or there are none or too many', () => {
    const state = sharedGame()
    expect(applyAction(state, load([]), ctx())).toBe(state)
    expect(applyAction(state, load([quill, { ...wren, hp: 0 }]), ctx())).toBe(state)
    expect(applyAction(state, load([quill, { ...wren, name: '' }]), ctx())).toBe(state)
    expect(applyAction(state, load(Array(MAX_CHARACTERS + 1).fill(quill)), ctx())).toBe(state)
    expect(Object.keys(applyAction(state, load(Array(MAX_CHARACTERS).fill(quill)), ctx()).defs)).toHaveLength(MAX_CHARACTERS)
  })
})

describe('table rules', () => {
  const asP2 = ctx({ seat: 'p2' })
  const off = (state: GameState, rule: 'turnOrder' | 'boardLimit' | 'ownSideOnly') =>
    applyAction(state, { type: 'setRule', rule, on: false }, ctx())

  it('starts with every limit on and defeat at 0 HP off, and keeps all of them through a new game or card set', () => {
    let state = sharedGame()
    expect(state.rules).toEqual({ turnOrder: true, boardLimit: true, ownSideOnly: true, defeatAtZero: false })
    // Every rule away from its default, so a reset to the defaults would show.
    state = off(off(state, 'boardLimit'), 'ownSideOnly')
    state = applyAction(state, { type: 'setRule', rule: 'defeatAtZero', on: true }, ctx())
    state = applyAction(state, { type: 'newGame', mode: 'ownDecks' }, ctx())
    expect(state.rules).toEqual({ turnOrder: true, boardLimit: false, ownSideOnly: false, defeatAtZero: true })
    const quill: CharacterEdit = { name: 'Quill', role: 'Rogue', hp: 9, trait: '', abilities: [] }
    state = applyAction(state, { type: 'loadCharacters', name: 'Set', characters: [quill] }, ctx())
    expect(state.rules).toEqual({ turnOrder: true, boardLimit: false, ownSideOnly: false, defeatAtZero: true })
  })

  it('logs a switch in plain words and ignores a switch that changes nothing or an unknown rule', () => {
    const state = off(sharedGame(), 'boardLimit')
    expect(state.rules.boardLimit).toBe(false)
    expect(state.log.at(-1)?.text).toBe('turned off the board limit')
    expect(off(state, 'boardLimit')).toBe(state)
    expect(applyAction(state, { type: 'setRule', rule: 'gravity', on: false } as unknown as Action, ctx())).toBe(state)
    expect(applyAction(state, { type: 'setRule', rule: 'boardLimit', on: 'yes' } as unknown as Action, ctx())).toBe(state)
    expect(off(sharedGame(), 'ownSideOnly').log.at(-1)?.text).toBe('turned off the own-side rule')
  })

  describe('turn order off', () => {
    it('lets either player take from the pool or pick at random at any time, without passing the pick', () => {
      let state = off(sharedGame(), 'turnOrder')
      expect(hasTurns(state)).toBe(false)
      expect(canMoveCard(state, firstPoolCard(state), 'p2')).toBe(true)
      state = applyAction(state, { type: 'move', cardId: firstPoolCard(state), to: 'p2.team' }, asP2)
      state = applyAction(state, { type: 'randomPick', seat: 'p2' }, asP2)
      state = applyAction(state, { type: 'randomPick', seat: 'p1' }, ctx())
      expect(state.zones['p2.team']).toHaveLength(2)
      expect(state.zones['p1.team']).toHaveLength(1)
      expect(state.draftTurn).toBe('p1')
      // Still only for yourself.
      expect(applyAction(state, { type: 'randomPick', seat: 'p1' }, asP2)).toBe(state)
    })

    it('gives the pick to whoever has fewer characters when it comes back on', () => {
      let state = off(sharedGame(), 'turnOrder')
      state = applyAction(state, { type: 'randomPick', seat: 'p1' }, ctx())
      state = applyAction(state, { type: 'randomPick', seat: 'p1' }, ctx())
      state = applyAction(state, { type: 'setRule', rule: 'turnOrder', on: true }, ctx())
      expect(state.draftTurn).toBe('p2')
      expect(state.log.at(-1)?.text).toBe("turned on the turn order. It's Player 2's pick")
      expect(applyAction(state, { type: 'randomPick', seat: 'p1' }, ctx())).toBe(state)
    })

    it('leaves the pick where it was on a tie', () => {
      let state = off(sharedGame(), 'turnOrder')
      state = applyAction(state, { type: 'randomPick', seat: 'p2' }, asP2)
      state = applyAction(state, { type: 'randomPick', seat: 'p1' }, ctx())
      state = applyAction(state, { type: 'setRule', rule: 'turnOrder', on: true }, asP2)
      expect(state.draftTurn).toBe('p1')
    })

    it('does not mention a pick outside a take-turns draft', () => {
      const state = off(createGame(SAMPLE_CHARACTERS, { mode: 'ownDecks' }, () => 0), 'turnOrder')
      const back = applyAction(state, { type: 'setRule', rule: 'turnOrder', on: true }, ctx())
      expect(back.log.at(-1)?.text).toBe('turned on the turn order')
    })
  })

  describe('board limit off', () => {
    // Player 1 with 4 drafted characters and a board limit of 2.
    const setup = () => {
      let state = createGame(SAMPLE_CHARACTERS, { mode: 'sharedPool', boardLimit: 2, slotsPerRow: 3 }, () => 0)
      state = off(state, 'turnOrder')
      for (let i = 0; i < 4; i++) state = applyAction(state, { type: 'randomPick', seat: 'p1' }, ctx())
      return state
    }

    it('lets a player fill their rows, limited only by free slots', () => {
      let state = off(setup(), 'boardLimit')
      const ids = state.zones['p1.team'].slice()
      for (const cardId of ids.slice(0, 3)) state = applyAction(state, { type: 'move', cardId, to: 'p1.vanguard' }, ctx())
      expect(boardCount(state, 'p1')).toBe(3)
      expect(boardFull(state, 'p1')).toBe(false)
      // The row itself is full.
      expect(applyAction(state, { type: 'move', cardId: ids[3], to: 'p1.vanguard' }, ctx())).toBe(state)
      expect(boardCount(applyAction(state, { type: 'move', cardId: ids[3], to: 'p1.rearguard' }, ctx()), 'p1')).toBe(4)
    })

    it('still counts the draft as done at the limit', () => {
      const state = off(setup(), 'boardLimit')
      expect(draftDone(state, 'p1')).toBe(true)
      expect(state.players.p1.screen).toBe('draft')
    })

    it('limits the board again when turned back on, without taking anyone off it', () => {
      let state = off(setup(), 'boardLimit')
      const ids = state.zones['p1.team'].slice()
      for (const cardId of ids.slice(0, 3)) state = applyAction(state, { type: 'move', cardId, to: 'p1.vanguard' }, ctx())
      state = applyAction(state, { type: 'setRule', rule: 'boardLimit', on: true }, ctx())
      expect(boardCount(state, 'p1')).toBe(3)
      expect(applyAction(state, { type: 'move', cardId: ids[3], to: 'p1.rearguard' }, ctx())).toBe(state)
    })
  })

  describe('own side only off', () => {
    // Player 1 has Aldric in their Vanguard and Marla in their (secret) team.
    const setup = () => {
      let state = sharedGame()
      const [onBoard, inTeam] = state.zones.pool
      state = applyAction(state, { type: 'move', cardId: onBoard, to: 'p1.vanguard', slot: 0 }, ctx())
      state = applyAction(state, { type: 'move', cardId: state.zones.pool[1], to: 'p2.team' }, asP2)
      state = applyAction(state, { type: 'move', cardId: inTeam, to: 'p1.team' }, ctx())
      return { state: off(state, 'ownSideOnly'), onBoard, inTeam }
    }

    it("lets a player move a card they can see anywhere on either side", () => {
      const { state, onBoard } = setup()
      expect(canMoveCard(state, onBoard, 'p2')).toBe(true)
      expect(canUseZone(state, 'p1.rearguard', 'p2')).toBe(true)
      for (const to of ['p1.rearguard', 'p1.defeated', 'p2.vanguard', 'p2.defeated', 'p2.team', 'p1.team', 'pool'] as const) {
        const next = applyAction(state, { type: 'move', cardId: onBoard, to }, asP2)
        expect(findZone(next, onBoard)).toBe(to)
      }
      const moved = applyAction(state, { type: 'move', cardId: onBoard, to: 'p2.vanguard', slot: 1 }, asP2)
      expect(moved.log.at(-1)?.text).toBe("moved Aldric to Player 2's Vanguard slot 2")
    })

    it('lets a player put a pool card on the other side, on their pick', () => {
      const { state } = setup()
      expect(state.draftTurn).toBe('p2')
      expect(applyAction(state, { type: 'move', cardId: firstPoolCard(state), to: 'p2.team' }, ctx())).toBe(state)
      const cardId = firstPoolCard(state)
      const next = applyAction(state, { type: 'move', cardId, to: 'p1.team' }, asP2)
      expect(next.zones['p1.team']).toHaveLength(2)
      expect(next.draftTurn).toBe('p1')
      // Not "drafted X", which would read as p2 taking it. Both saw it in the pool, and p1 now holds it.
      const text = `drafted ${cardName(state, cardId)} into Player 1's Team`
      expect(viewFor(next, 'p1').log.at(-1)?.text).toBe(text)
      expect(viewFor(next, 'p2').log.at(-1)?.text).toBe(text)
    })

    it("names the other player's team when keeping a choice into it, and only to who may know the card", () => {
      let state = off(createGame(SAMPLE_CHARACTERS, { mode: 'drawKeep' }, () => 0), 'ownSideOnly')
      state = applyAction(state, { type: 'offer', seat: 'p1', count: 2 }, ctx())
      const [kept] = state.zones['p1.offer']
      const next = applyAction(state, { type: 'move', cardId: kept, to: 'p2.team' }, ctx())
      expect(next.zones['p2.team']).toEqual([kept])
      const text = `kept ${cardName(state, kept)} into Player 2's Team (1 went back to their pool)`
      expect(viewFor(next, 'p1').log.at(-1)?.text).toBe(text)
      expect(viewFor(next, 'p2').log.at(-1)?.text).toBe(text)
      // Into your own team the other player learns nothing.
      const own = applyAction(state, { type: 'move', cardId: kept, to: 'p1.team' }, ctx())
      expect(viewFor(own, 'p1').log.at(-1)?.text).toBe(`kept ${cardName(state, kept)} (1 went back to their pool)`)
      expect(viewFor(own, 'p2').log.at(-1)?.text).toBe('kept a character (1 went back to their pool)')
    })

    it("does not let a player without the pick take a pool card into either player's choices", () => {
      const { state } = setup()
      expect(state.draftTurn).toBe('p2')
      for (const to of ['p1.offer', 'p2.offer'] as const) {
        expect(applyAction(state, { type: 'move', cardId: firstPoolCard(state), to }, ctx())).toBe(state)
      }
    })

    it("lets either player change the energy of any card they can see", () => {
      const { state, onBoard, inTeam } = setup()
      expect(canChangeEnergy(state, onBoard, 'p2')).toBe(true)
      expect(applyAction(state, { type: 'adjustEnergy', cardId: onBoard, delta: 2 }, asP2).cards[onBoard].energy).toBe(2)
      expect(canChangeEnergy(state, inTeam, 'p2')).toBe(false)
      expect(applyAction(state, { type: 'adjustEnergy', cardId: inTeam, delta: 1 }, asP2)).toBe(state)
    })

    it("never lets a player touch a card hidden from them", () => {
      const { state, inTeam } = setup()
      expect(canMoveCard(state, inTeam, 'p2')).toBe(false)
      for (const to of ['p1.defeated', 'p2.team', 'pool', 'p1.vanguard'] as const) {
        expect(applyAction(state, { type: 'move', cardId: inTeam, to }, asP2)).toBe(state)
      }
      expect(applyAction(state, { type: 'adjustHp', cardId: inTeam, delta: -1 }, asP2)).toBe(state)
      const decks = off(createGame(SAMPLE_CHARACTERS, { mode: 'drawKeep' }, () => 0), 'ownSideOnly')
      const offered = applyAction(decks, { type: 'offer', seat: 'p1', count: 2 }, ctx())
      for (const cardId of [offered.zones['p1.offer'][0], offered.zones['p1.deck'][0]]) {
        expect(canMoveCard(offered, cardId, 'p2')).toBe(false)
        expect(applyAction(offered, { type: 'move', cardId, to: 'p2.team' }, asP2)).toBe(offered)
      }
    })

    it("still counts a card coming from the other player's row against the board limit", () => {
      let state = createGame(SAMPLE_CHARACTERS, { mode: 'sharedPool', boardLimit: 1 }, () => 0)
      state = off(off(state, 'ownSideOnly'), 'turnOrder')
      const [a, b] = state.zones.pool
      state = applyAction(state, { type: 'move', cardId: a, to: 'p1.vanguard' }, ctx())
      state = applyAction(state, { type: 'move', cardId: b, to: 'p2.vanguard', slot: 0 }, asP2)
      expect(applyAction(state, { type: 'move', cardId: a, to: 'p2.vanguard', slot: 1 }, asP2)).toBe(state)
      // A swap keeps both counts the same.
      const swapped = applyAction(state, { type: 'move', cardId: a, to: 'p2.vanguard', slot: 0 }, asP2)
      expect(findZone(swapped, a)).toBe('p2.vanguard')
      expect(findZone(swapped, b)).toBe('p1.vanguard')
    })

    it("keeps a card put into the other player's deck secret from them", () => {
      let state = off(createGame(SAMPLE_CHARACTERS, { mode: 'ownDecks' }, () => 0), 'ownSideOnly')
      state = applyAction(state, { type: 'draw', seat: 'p1', count: 1 }, ctx())
      const [drawn] = state.zones['p1.team']
      const next = applyAction(state, { type: 'move', cardId: drawn, to: 'p2.deck' }, ctx())
      expect(findZone(next, drawn)).toBe('p2.deck')
      expect(viewFor(next, 'p1').log.at(-1)?.text).toBe(`moved ${cardName(state, drawn)} to Player 2's Deck`)
      expect(viewFor(next, 'p2').log.at(-1)?.text).toBe("moved a character to Player 2's Deck")
      expect(viewFor(next, 'p2').cards[drawn].hidden).toBe(true)
      // A "Take turns" game has no decks to put a card in.
      const { state: shared, inTeam } = setup()
      expect(applyAction(shared, { type: 'move', cardId: inTeam, to: 'p2.deck' }, ctx())).toBe(shared)
    })

    it("names a secret card to the other player only once it is in their sight", () => {
      const { state, inTeam } = setup()
      const given = applyAction(state, { type: 'move', cardId: inTeam, to: 'p2.team' }, ctx())
      expect(viewFor(given, 'p2').log.at(-1)?.text).toBe("moved Marla to Player 2's Team")
      expect(viewFor(given, 'p1').cards[inTeam].hidden).toBe(true)
      const defeated = applyAction(state, { type: 'move', cardId: inTeam, to: 'p1.defeated' }, ctx())
      expect(viewFor(defeated, 'p2').log.at(-1)?.text).toBe("moved Marla to Player 1's Defeated")
    })

    it('never lets a player move a face-down card out of their own deck, onto either board or anywhere else', () => {
      for (const mode of ['ownDecks', 'drawKeep'] as const) {
        const decks = off(createGame(SAMPLE_CHARACTERS, { mode }, () => 0), 'ownSideOnly')
        const top = decks.zones['p1.deck'][0]
        expect(canMoveCard(decks, top, 'p1')).toBe(false)
        for (const to of ['p1.vanguard', 'p2.vanguard', 'p2.rearguard', 'p1.team', 'p2.team', 'p1.defeated', 'p2.deck', 'pool'] as const) {
          expect(applyAction(decks, { type: 'move', cardId: top, to }, ctx())).toBe(decks)
        }
      }
    })
  })

  describe('secrets with every rule on', () => {
    it('never lets a player move a face-down card out of their own deck: only Draw and Draw & keep take one out', () => {
      for (const mode of ['ownDecks', 'drawKeep'] as const) {
        const decks = createGame(SAMPLE_CHARACTERS, { mode }, () => 0)
        const top = decks.zones['p1.deck'][0]
        expect(canMoveCard(decks, top, 'p1')).toBe(false)
        for (const to of ['p1.vanguard', 'p1.rearguard', 'p1.team', 'p1.offer', 'p1.defeated'] as const) {
          expect(applyAction(decks, { type: 'move', cardId: top, to }, ctx())).toBe(decks)
        }
      }
    })

    it('does not name a choice put back in your own pool to the other player', () => {
      const decks = createGame(SAMPLE_CHARACTERS, { mode: 'drawKeep' }, () => 0)
      const offered = applyAction(decks, { type: 'offer', seat: 'p1', count: 2 }, ctx())
      const next = applyAction(offered, { type: 'move', cardId: offered.zones['p1.offer'][0], to: 'p1.deck' }, ctx())
      expect(viewFor(next, 'p2').log.at(-1)?.text).toBe('kept a character (1 went back to their pool)')
    })
  })

  it('fills in the rules for a game saved before they existed', () => {
    const old = structuredClone(sharedGame()) as unknown as Record<string, unknown>
    delete old.rules
    const state = upgradeGame(old as unknown as GameState)
    expect(state.rules).toEqual({ turnOrder: true, boardLimit: true, ownSideOnly: true, defeatAtZero: false })
    expect(state.screenSync).toBe('together')
    const partly = structuredClone(sharedGame()) as unknown as { rules: Record<string, boolean> }
    partly.rules = { boardLimit: false }
    expect(upgradeGame(partly as unknown as GameState).rules).toEqual({ turnOrder: true, boardLimit: false, ownSideOnly: true, defeatAtZero: false })
  })
})

describe('markers', () => {
  const asP2 = ctx({ seat: 'p2' })
  const addType = (state: GameState, name: string, kind: 'counter' | 'tag' = 'counter', at = ctx()) =>
    applyAction(state, { type: 'addMarkerType', name, kind }, at)
  const typeId = (state: GameState, name: string) => state.markerTypes.find((t) => t.name === name)!.id
  // Player 1 has Aldric on the board and Marla in their (secret) team; Shield and Stunned exist.
  const setup = () => {
    let state = off(sharedGame())
    const [onBoard, inTeam] = state.zones.pool
    state = applyAction(state, { type: 'move', cardId: onBoard, to: 'p1.vanguard' }, ctx())
    state = applyAction(state, { type: 'move', cardId: inTeam, to: 'p1.team' }, ctx())
    state = addType(addType(state, 'Shield'), 'Stunned', 'tag')
    return { state, onBoard, inTeam, shield: typeId(state, 'Shield'), stunned: typeId(state, 'Stunned') }
  }
  // Turns don't matter here.
  function off(state: GameState) {
    return applyAction(state, { type: 'setRule', rule: 'turnOrder', on: false }, ctx())
  }

  it('starts with no marker types', () => {
    const state = sharedGame()
    expect(state.markerTypes).toEqual([])
    expect(state.cards[firstPoolCard(state)]).not.toHaveProperty('markers')
  })

  it('adds marker types with their own ids and colours, and logs them', () => {
    let state = addType(sharedGame(), '  Shield ')
    state = addType(state, 'Stunned', 'tag', asP2)
    expect(state.markerTypes.map(({ name, kind, color }) => ({ name, kind, color }))).toEqual([
      { name: 'Shield', kind: 'counter', color: 0 },
      { name: 'Stunned', kind: 'tag', color: 1 },
    ])
    expect(state.markerTypes[0].id).toMatch(/^mk-/)
    expect(state.markerTypes[0].id).not.toBe(state.markerTypes[1].id)
    expect(state.log.at(-2)?.text).toBe('added the marker Shield')
    expect(state.log.at(-1)).toMatchObject({ seat: 'p2', text: 'added the marker Stunned' })
  })

  it('reuses a freed colour before repeating one', () => {
    let state = sharedGame()
    for (const name of ['A', 'B', 'C']) state = addType(state, name)
    state = applyAction(state, { type: 'removeMarkerType', markerId: typeId(state, 'B') }, ctx())
    state = addType(state, 'D')
    expect(state.markerTypes.find((t) => t.name === 'D')!.color).toBe(1)
    for (let i = 0; i < MARKER_COLORS; i++) state = addType(state, `E${i}`)
    expect(state.markerTypes.every((t) => t.color >= 0 && t.color < MARKER_COLORS)).toBe(true)
  })

  it('rejects a bad, duplicate or one-too-many marker type', () => {
    let state = addType(sharedGame(), 'Shield')
    expect(addType(state, '   ')).toBe(state)
    expect(addType(state, 'x'.repeat(MARKER_LIMITS.name + 1))).toBe(state)
    expect(addType(state, 'shield')).toBe(state)
    expect(applyAction(state, { type: 'addMarkerType', name: 'Poison', kind: 'dial' } as unknown as Action, ctx())).toBe(state)
    for (let i = 1; i < MARKER_LIMITS.types; i++) state = addType(state, `M${i}`)
    expect(state.markerTypes).toHaveLength(MARKER_LIMITS.types)
    expect(addType(state, 'Poison')).toBe(state)
  })

  it('renames a marker type, unless the name is bad or taken', () => {
    const { state, shield } = setup()
    const next = applyAction(state, { type: 'renameMarkerType', markerId: shield, name: ' Guard ' }, asP2)
    expect(next.markerTypes[0]).toMatchObject({ id: shield, name: 'Guard', kind: 'counter' })
    expect(next.log.at(-1)?.text).toBe('renamed the marker Shield to Guard')
    expect(applyAction(state, { type: 'renameMarkerType', markerId: shield, name: 'Shield' }, ctx())).toBe(state)
    expect(applyAction(state, { type: 'renameMarkerType', markerId: shield, name: 'STUNNED' }, ctx())).toBe(state)
    expect(applyAction(state, { type: 'renameMarkerType', markerId: shield, name: '' }, ctx())).toBe(state)
    expect(applyAction(state, { type: 'renameMarkerType', markerId: 'nobody', name: 'Guard' }, ctx())).toBe(state)
  })

  it('changes a counter, clamped at 0 and the max, and merges quick taps like HP', () => {
    let { state, onBoard, shield } = setup()
    state = applyAction(state, { type: 'adjustMarker', cardId: onBoard, markerId: shield, delta: 1 }, ctx({ now: 1000 }))
    state = applyAction(state, { type: 'adjustMarker', cardId: onBoard, markerId: shield, delta: 1 }, ctx({ now: 2000 }))
    expect(state.cards[onBoard].markers).toEqual({ [shield]: 2 })
    expect(state.log.at(-1)?.text).toBe('Aldric Shield 0 → 2')
    expect(state.log.at(-2)?.text).toBe('added the marker Stunned')
    state = applyAction(state, { type: 'adjustMarker', cardId: onBoard, markerId: shield, delta: 99 }, ctx({ now: 3000 }))
    expect(state.cards[onBoard].markers).toEqual({ [shield]: MARKER_LIMITS.max })
    expect(applyAction(state, { type: 'adjustMarker', cardId: onBoard, markerId: shield, delta: 1 }, ctx())).toBe(state)
    state = applyAction(state, { type: 'adjustMarker', cardId: onBoard, markerId: shield, delta: -200 }, ctx({ now: 4000 }))
    expect(state.cards[onBoard]).not.toHaveProperty('markers')
    expect(state.log.at(-1)?.text).toBe('Aldric Shield 0 → 0')
    expect(applyAction(state, { type: 'adjustMarker', cardId: onBoard, markerId: shield, delta: -1 }, ctx())).toBe(state)
  })

  it('starts a new log line when the other player taps', () => {
    let { state, onBoard, shield } = setup()
    state = applyAction(state, { type: 'adjustMarker', cardId: onBoard, markerId: shield, delta: 2 }, ctx())
    state = applyAction(state, { type: 'adjustMarker', cardId: onBoard, markerId: shield, delta: -1 }, asP2)
    expect(state.log.slice(-2).map((entry) => entry.text)).toEqual(['Aldric Shield 0 → 2', 'Aldric Shield 2 → 1'])
  })

  it('puts a tag on and takes it off', () => {
    let { state, onBoard, stunned } = setup()
    state = applyAction(state, { type: 'setTag', cardId: onBoard, markerId: stunned, on: true }, asP2)
    expect(state.cards[onBoard].markers).toEqual({ [stunned]: 1 })
    expect(state.log.at(-1)?.text).toBe('Aldric is Stunned')
    expect(applyAction(state, { type: 'setTag', cardId: onBoard, markerId: stunned, on: true }, ctx())).toBe(state)
    state = applyAction(state, { type: 'setTag', cardId: onBoard, markerId: stunned, on: false }, ctx())
    expect(state.cards[onBoard]).not.toHaveProperty('markers')
    expect(state.log.at(-1)?.text).toBe('Aldric is no longer Stunned')
  })

  it('refuses the wrong action for the kind, an unknown marker or card, or a bad value', () => {
    const { state, onBoard, shield, stunned } = setup()
    expect(applyAction(state, { type: 'setTag', cardId: onBoard, markerId: shield, on: true }, ctx())).toBe(state)
    expect(applyAction(state, { type: 'adjustMarker', cardId: onBoard, markerId: stunned, delta: 1 }, ctx())).toBe(state)
    expect(applyAction(state, { type: 'adjustMarker', cardId: onBoard, markerId: 'nobody', delta: 1 }, ctx())).toBe(state)
    expect(applyAction(state, { type: 'adjustMarker', cardId: 'toString', markerId: shield, delta: 1 }, ctx())).toBe(state)
    expect(applyAction(state, { type: 'adjustMarker', cardId: onBoard, markerId: shield, delta: 1.5 }, ctx())).toBe(state)
    expect(applyAction(state, { type: 'setTag', cardId: onBoard, markerId: stunned, on: 'yes' } as unknown as Action, ctx())).toBe(state)
  })

  it("lets either player mark any card they can see, whatever the own-side rule", () => {
    const { state, onBoard, shield } = setup()
    expect(state.rules.ownSideOnly).toBe(true)
    expect(applyAction(state, { type: 'adjustMarker', cardId: onBoard, markerId: shield, delta: 1 }, asP2).cards[onBoard].markers).toEqual({ [shield]: 1 })
    const pool = firstPoolCard(state)
    expect(applyAction(state, { type: 'adjustMarker', cardId: pool, markerId: shield, delta: 1 }, asP2)).not.toBe(state)
  })

  it('never lets a player mark a card hidden from them', () => {
    const { state, inTeam, shield, stunned } = setup()
    expect(applyAction(state, { type: 'adjustMarker', cardId: inTeam, markerId: shield, delta: 1 }, asP2)).toBe(state)
    expect(applyAction(state, { type: 'setTag', cardId: inTeam, markerId: stunned, on: true }, asP2)).toBe(state)
    const decks = addType(createGame(SAMPLE_CHARACTERS, { mode: 'ownDecks' }, () => 0), 'Shield')
    const top = decks.zones['p1.deck'][0]
    expect(applyAction(decks, { type: 'adjustMarker', cardId: top, markerId: typeId(decks, 'Shield'), delta: 1 }, ctx())).toBe(decks)
  })

  it("does not name a hidden card or show its markers to the other player", () => {
    let { state, inTeam, shield, stunned } = setup()
    state = applyAction(state, { type: 'adjustMarker', cardId: inTeam, markerId: shield, delta: 2 }, ctx())
    expect(viewFor(state, 'p1').log.at(-1)?.text).toBe('Marla Shield 0 → 2')
    expect(viewFor(state, 'p2').log.at(-1)?.text).toBe("changed a hidden character's Shield")
    expect(viewFor(state, 'p2').log.at(-1)).not.toHaveProperty('merge')
    state = applyAction(state, { type: 'setTag', cardId: inTeam, markerId: stunned, on: true }, ctx())
    expect(viewFor(state, 'p2').log.at(-1)?.text).toBe('a hidden character is Stunned')
    state = applyAction(state, { type: 'setTag', cardId: inTeam, markerId: stunned, on: false }, ctx())
    expect(viewFor(state, 'p2').log.at(-1)?.text).toBe('a hidden character is no longer Stunned')
    expect(viewFor(state, 'p1').cards[inTeam].markers).toEqual({ [shield]: 2 })
    expect(viewFor(state, 'p2').cards[inTeam]).toEqual({ id: inTeam, defId: '', hp: 0, energy: 0, hidden: true })
  })

  it('keeps markers when a card moves around the table, and clears them back in the pool or a deck', () => {
    let { state, onBoard, inTeam, shield } = setup()
    for (const cardId of [onBoard, inTeam]) state = applyAction(state, { type: 'adjustMarker', cardId, markerId: shield, delta: 1 }, ctx())
    state = applyAction(state, { type: 'move', cardId: onBoard, to: 'p1.defeated' }, ctx())
    expect(state.cards[onBoard].markers).toEqual({ [shield]: 1 })
    state = applyAction(state, { type: 'move', cardId: onBoard, to: 'pool' }, ctx())
    expect(state.cards[onBoard]).not.toHaveProperty('markers')
    // A deck too, in a game that has decks.
    let decks = addType(off(createGame(SAMPLE_CHARACTERS, { mode: 'ownDecks' }, () => 0)), 'Shield')
    decks = applyAction(decks, { type: 'draw', seat: 'p1', count: 1 }, ctx())
    const [drawn] = decks.zones['p1.team']
    decks = applyAction(decks, { type: 'adjustMarker', cardId: drawn, markerId: typeId(decks, 'Shield'), delta: 1 }, ctx())
    decks = applyAction(decks, { type: 'move', cardId: drawn, to: 'p1.deck' }, ctx())
    expect(decks.cards[drawn]).not.toHaveProperty('markers')
  })

  it('clears every card but keeps the marker types for a new game or card set', () => {
    let { state, onBoard, shield } = setup()
    state = applyAction(state, { type: 'adjustMarker', cardId: onBoard, markerId: shield, delta: 1 }, ctx())
    const types = state.markerTypes
    const fresh = applyAction(state, { type: 'newGame', mode: 'sharedPool' }, ctx())
    expect(fresh.markerTypes).toEqual(types)
    expect(Object.values(fresh.cards).some((card) => card.markers)).toBe(false)
    const quill: CharacterEdit = { name: 'Quill', role: 'Rogue', hp: 9, trait: '', abilities: [] }
    const loaded = applyAction(state, { type: 'loadCharacters', name: 'Set', characters: [quill] }, ctx())
    expect(loaded.markerTypes).toEqual(types)
    expect(Object.values(loaded.cards).some((card) => card.markers)).toBe(false)
  })

  it('takes a removed marker type off every card', () => {
    let { state, onBoard, inTeam, shield, stunned } = setup()
    state = applyAction(state, { type: 'adjustMarker', cardId: onBoard, markerId: shield, delta: 3 }, ctx())
    state = applyAction(state, { type: 'adjustMarker', cardId: inTeam, markerId: shield, delta: 1 }, ctx())
    state = applyAction(state, { type: 'setTag', cardId: inTeam, markerId: stunned, on: true }, ctx())
    state = applyAction(state, { type: 'removeMarkerType', markerId: shield }, asP2)
    expect(state.markerTypes.map((t) => t.name)).toEqual(['Stunned'])
    expect(state.cards[onBoard]).not.toHaveProperty('markers')
    expect(state.cards[inTeam].markers).toEqual({ [stunned]: 1 })
    expect(state.log.at(-1)?.text).toBe('removed the marker Shield')
    expect(applyAction(state, { type: 'removeMarkerType', markerId: shield }, ctx())).toBe(state)
    expect(applyAction(state, { type: 'adjustMarker', cardId: onBoard, markerId: shield, delta: 1 }, ctx())).toBe(state)
  })

  it('sends unkept choices back to the pool clean, so a marked or hurt choice comes back as new', () => {
    let state = addType(addType(createGame(SAMPLE_CHARACTERS, { mode: 'drawKeep' }, () => 0), 'Shield'), 'Stunned', 'tag')
    state = applyAction(state, { type: 'offer', seat: 'p1', count: 2 }, ctx())
    const [kept, marked] = state.zones['p1.offer']
    state = applyAction(state, { type: 'adjustMarker', cardId: marked, markerId: typeId(state, 'Shield'), delta: 2 }, ctx())
    state = applyAction(state, { type: 'setTag', cardId: marked, markerId: typeId(state, 'Stunned'), on: true }, ctx())
    state = applyAction(state, { type: 'adjustHp', cardId: marked, delta: -3 }, ctx())
    state = applyAction(state, { type: 'adjustEnergy', cardId: marked, delta: 2 }, ctx())
    state = applyAction(state, { type: 'move', cardId: kept, to: 'p1.team' }, ctx())
    expect(state.zones['p1.deck']).toContain(marked)
    state = applyAction(state, { type: 'offer', seat: 'p1', count: SAMPLE_CHARACTERS.length }, ctx())
    expect(state.zones['p1.offer']).toContain(marked)
    const def = state.defs[state.cards[marked].defId]
    expect(state.cards[marked]).toEqual({ id: marked, defId: def.id, hp: def.hp, energy: 0 })
  })

  it('gives a marker made again with the same name a fresh id', () => {
    let state = addType(sharedGame(), 'Shield', 'counter', ctx({ random: () => 0.5 }))
    const first = state.markerTypes[0].id
    state = applyAction(state, { type: 'removeMarkerType', markerId: first }, ctx())
    state = addType(state, 'Shield', 'counter', ctx({ random: () => 0.25 }))
    expect(state.markerTypes[0].id).not.toBe(first)
  })

  it('fills in an empty marker list for a game saved before markers existed', () => {
    const old = structuredClone(sharedGame()) as unknown as Record<string, unknown>
    delete old.markerTypes
    const state = upgradeGame(old as unknown as GameState)
    expect(state.markerTypes).toEqual([])
    expect(state.rules.turnOrder).toBe(true)
    const current = addType(sharedGame(), 'Shield')
    expect(upgradeGame(current)).toBe(current)
  })
})

describe('trackers', () => {
  const asP2 = ctx({ seat: 'p2' })
  const add = (state: GameState, name: string, scope: 'perPlayer' | 'shared' = 'perPlayer', start = 20, at = ctx()) =>
    applyAction(state, { type: 'addTracker', name, scope, start }, at)
  const adjust = (state: GameState, trackerId: string, side: 'p1' | 'p2' | 'shared', delta: number, at = ctx()) =>
    applyAction(state, { type: 'adjustTracker', trackerId, side, delta }, at)
  // Josh and Sam with Life (20 each) and a shared Round (starts at 1).
  const setup = () => {
    let state = applyAction(sharedGame(), { type: 'setName', seat: 'p1', name: 'Josh' }, ctx())
    state = applyAction(state, { type: 'setName', seat: 'p2', name: 'Sam' }, asP2)
    state = add(add(state, 'Life'), 'Round', 'shared', 1, asP2)
    return { state, life: state.trackers[0].id, round: state.trackers[1].id }
  }

  it('starts with none, and adds trackers with their own ids, start values and log lines', () => {
    expect(sharedGame().trackers).toEqual([])
    const { state, life, round } = setup()
    expect(state.trackers).toEqual([
      { id: life, name: 'Life', scope: 'perPlayer', start: 20, values: { p1: 20, p2: 20 } },
      { id: round, name: 'Round', scope: 'shared', start: 1, values: { shared: 1 } },
    ])
    expect(life).toMatch(/^tr-/)
    expect(life).not.toBe(round)
    expect(state.log.slice(-2).map((entry) => entry.text)).toEqual([
      'added the tracker Life (each player, starts at 20)',
      'added the tracker Round (shared, starts at 1)',
    ])
  })

  it('S4: refuses a change meant for a game that a new game has replaced, and takes one for this game', () => {
    let { state, life } = setup()
    state = applyAction(state, { type: 'newGame', mode: 'sharedPool' }, asP2)
    expect(state.gameNumber).toBe(2)
    const late = applyAction(state, { type: 'adjustTracker', trackerId: life, side: 'p1', delta: 1, gameNumber: 1 }, ctx())
    expect(late).toBe(state)
    state = applyAction(state, { type: 'adjustTracker', trackerId: life, side: 'p1', delta: 1, gameNumber: 2 }, ctx())
    expect(state.trackers[0].values.p1).toBe(21)
    // An older browser names no game: it changes whichever game this is.
    state = adjust(state, life, 'p1', 1)
    expect(state.trackers[0].values.p1).toBe(22)
  })

  it("lets either player change any value, the other player's too, and merges quick taps like HP", () => {
    let { state, life, round } = setup()
    state = adjust(state, life, 'p2', -1, ctx({ now: 1000 }))
    state = adjust(state, life, 'p2', -2, ctx({ now: 2000 }))
    expect(state.trackers[0].values).toEqual({ p1: 20, p2: 17 })
    expect(state.log.at(-1)).toMatchObject({ seat: 'p1', text: "Sam's Life 20 → 17" })
    expect(state.log.at(-2)?.text).toBe('added the tracker Round (shared, starts at 1)')
    state = adjust(state, life, 'p1', -1, asP2)
    expect(state.log.at(-1)?.text).toBe("Josh's Life 20 → 19")
    state = adjust(state, round, 'shared', 1, asP2)
    expect(state.trackers[1].values).toEqual({ shared: 2 })
    expect(state.log.at(-1)?.text).toBe('Round 1 → 2')
    // Nothing about a tracker is secret.
    expect(viewFor(state, 'p1').log.at(-1)?.text).toBe('Round 1 → 2')
    expect(viewFor(state, 'p1').trackers).toEqual(state.trackers)
  })

  it('goes below zero and clamps at the range, refusing a change that changes nothing', () => {
    let { state, life } = setup()
    state = adjust(state, life, 'p1', -25)
    expect(state.trackers[0].values.p1).toBe(-5)
    state = adjust(state, life, 'p1', -5000)
    expect(state.trackers[0].values.p1).toBe(TRACKER_LIMITS.min)
    expect(adjust(state, life, 'p1', -1)).toBe(state)
    state = adjust(state, life, 'p1', 5000)
    expect(state.trackers[0].values.p1).toBe(TRACKER_LIMITS.max)
    expect(adjust(state, life, 'p1', 0)).toBe(state)
  })

  it('refuses the wrong side for the scope, an unknown tracker or a bad delta', () => {
    const { state, life, round } = setup()
    expect(adjust(state, life, 'shared', 1)).toBe(state)
    expect(adjust(state, round, 'p1', 1)).toBe(state)
    expect(adjust(state, 'nobody', 'p1', 1)).toBe(state)
    expect(adjust(state, life, 'p1', 1.5)).toBe(state)
    expect(adjust(state, life, 'toString' as 'p1', 1)).toBe(state)
  })

  it('rejects a bad, duplicate or one-too-many tracker', () => {
    let { state } = setup()
    expect(add(state, '  ')).toBe(state)
    expect(add(state, 'x'.repeat(TRACKER_LIMITS.name + 1))).toBe(state)
    expect(add(state, 'LIFE')).toBe(state)
    expect(add(state, 'Mana', 'perPlayer', TRACKER_LIMITS.max + 1)).toBe(state)
    expect(add(state, 'Mana', 'perPlayer', 1.5)).toBe(state)
    expect(applyAction(state, { type: 'addTracker', name: 'Mana', scope: 'team', start: 0 } as unknown as Action, ctx())).toBe(state)
    expect(add(state, 'Debt', 'shared', TRACKER_LIMITS.min).trackers.at(-1)?.values).toEqual({ shared: TRACKER_LIMITS.min })
    for (let i = 2; i < TRACKER_LIMITS.trackers; i++) state = add(state, `T${i}`)
    expect(state.trackers).toHaveLength(TRACKER_LIMITS.trackers)
    expect(add(state, 'Mana')).toBe(state)
  })

  it('renames and removes a tracker', () => {
    const { state, life, round } = setup()
    const renamed = applyAction(state, { type: 'renameTracker', trackerId: life, name: ' Health ' }, asP2)
    expect(renamed.trackers[0]).toMatchObject({ id: life, name: 'Health' })
    expect(renamed.log.at(-1)?.text).toBe('renamed the tracker Life to Health')
    expect(applyAction(state, { type: 'renameTracker', trackerId: life, name: 'Life' }, ctx())).toBe(state)
    expect(applyAction(state, { type: 'renameTracker', trackerId: life, name: 'round' }, ctx())).toBe(state)
    expect(applyAction(state, { type: 'renameTracker', trackerId: life, name: '' }, ctx())).toBe(state)
    const removed = applyAction(state, { type: 'removeTracker', trackerId: round }, ctx())
    expect(removed.trackers.map((t) => t.name)).toEqual(['Life'])
    expect(removed.log.at(-1)?.text).toBe('removed the tracker Round')
    expect(applyAction(removed, { type: 'removeTracker', trackerId: round }, ctx())).toBe(removed)
    expect(adjust(removed, round, 'shared', 1)).toBe(removed)
  })

  it('keeps the trackers at their start values for a new game or card set', () => {
    let { state, life, round } = setup()
    state = adjust(adjust(state, life, 'p2', -7), round, 'shared', 3)
    const fresh = applyAction(state, { type: 'newGame', mode: 'ownDecks' }, ctx())
    expect(fresh.trackers).toEqual(setup().state.trackers)
    const quill: CharacterEdit = { name: 'Quill', role: 'Rogue', hp: 9, trait: '', abilities: [] }
    const loaded = applyAction(state, { type: 'loadCharacters', name: 'Set', characters: [quill] }, ctx())
    expect(loaded.trackers).toEqual(setup().state.trackers)
    expect(state.trackers[0].values).toEqual({ p1: 20, p2: 13 })
  })

  it('never gives a new tracker the id of one in use', () => {
    let state = add(sharedGame(), 'Life')
    state = add(state, 'Mana')
    expect(state.trackers[0].id).not.toBe(state.trackers[1].id)
  })
})

describe('turn marker', () => {
  const asP2 = ctx({ seat: 'p2' })
  const named = () => applyAction(sharedGame(), { type: 'setName', seat: 'p1', name: 'Josh' }, ctx())

  it('is off until started, for a chosen player or one picked at random', () => {
    expect(sharedGame().turnMarker).toBeNull()
    const started = applyAction(named(), { type: 'startTurns', first: 'p2' }, ctx())
    expect(started.turnMarker).toEqual({ seat: 'p2', number: 1 })
    expect(started.log.at(-1)?.text).toBe('started counting turns. Turn 1: Player 2')
    const random = applyAction(named(), { type: 'startTurns', first: 'random' }, ctx({ random: () => 0.2 }))
    expect(random.turnMarker).toEqual({ seat: 'p1', number: 1 })
    expect(random.log.at(-1)?.text).toBe('picked who goes first at random. Turn 1: Josh')
    expect(applyAction(named(), { type: 'startTurns', first: 'random' }, ctx({ random: () => 0.7 })).turnMarker?.seat).toBe('p2')
  })

  it('passes to the other player and counts up when either player ends the turn, once per turn', () => {
    let state = applyAction(named(), { type: 'startTurns', first: 'p1' }, ctx())
    state = applyAction(state, { type: 'endTurn', turn: 1 }, ctx())
    expect(state.turnMarker).toEqual({ seat: 'p2', number: 2 })
    // A second press of the button for turn 1 does nothing.
    expect(applyAction(state, { type: 'endTurn', turn: 1 }, ctx())).toBe(state)
    state = applyAction(state, { type: 'endTurn', turn: 2 }, ctx())
    expect(state.turnMarker).toEqual({ seat: 'p1', number: 3 })
    expect(state.log.at(-1)?.text).toBe("ended Player 2's turn. Turn 3: Josh")
  })

  it("names whose turn ended when a player ends the other player's turn", () => {
    let state = applyAction(named(), { type: 'startTurns', first: 'p1' }, ctx())
    state = applyAction(state, { type: 'endTurn', turn: 1 }, asP2)
    expect(state.turnMarker).toEqual({ seat: 'p2', number: 2 })
    expect(state.log.at(-1)).toMatchObject({ seat: 'p2', text: "ended Josh's turn. Turn 2: Player 2" })
    state = applyAction(state, { type: 'endTurn', turn: 2 }, asP2)
    expect(state.log.at(-1)).toMatchObject({ seat: 'p2', text: 'ended their turn. Turn 3: Josh' })
  })

  it('can be set directly, which also starts it, and switched off', () => {
    let state = applyAction(named(), { type: 'setTurn', seat: 'p1', number: 4 }, asP2)
    expect(state.turnMarker).toEqual({ seat: 'p1', number: 4 })
    expect(state.log.at(-1)).toMatchObject({ seat: 'p2', text: 'set the turn marker. Turn 4: Josh' })
    expect(applyAction(state, { type: 'setTurn', seat: 'p1', number: 4 }, ctx())).toBe(state)
    expect(applyAction(state, { type: 'setTurn', seat: 'p1', number: 0 }, ctx())).toBe(state)
    expect(applyAction(state, { type: 'setTurn', seat: 'p1', number: MAX_TURN + 1 }, ctx())).toBe(state)
    state = applyAction(state, { type: 'stopTurns' }, ctx())
    expect(state.turnMarker).toBeNull()
    expect(state.log.at(-1)?.text).toBe('stopped counting turns')
    expect(applyAction(state, { type: 'stopTurns' }, ctx())).toBe(state)
    expect(applyAction(state, { type: 'endTurn', turn: 4 }, ctx())).toBe(state)
  })

  it('stops at the highest turn and refuses a bad player', () => {
    const state = applyAction(named(), { type: 'setTurn', seat: 'p1', number: MAX_TURN }, ctx())
    expect(applyAction(state, { type: 'endTurn', turn: MAX_TURN }, ctx())).toBe(state)
    expect(applyAction(state, { type: 'startTurns', first: 'p3' } as unknown as Action, ctx())).toBe(state)
  })

  it('is switched off by a new game or card set, and checks nothing else', () => {
    let state = applyAction(named(), { type: 'startTurns', first: 'p2' }, ctx())
    // A marker, not a rule: p1 still drafts on their pick while the marker says p2.
    state = applyAction(state, { type: 'randomPick', seat: 'p1' }, ctx())
    expect(state.zones['p1.team']).toHaveLength(1)
    expect(applyAction(state, { type: 'newGame', mode: 'sharedPool' }, ctx()).turnMarker).toBeNull()
    const quill: CharacterEdit = { name: 'Quill', role: 'Rogue', hp: 9, trait: '', abilities: [] }
    expect(applyAction(state, { type: 'loadCharacters', name: 'Set', characters: [quill] }, ctx()).turnMarker).toBeNull()
  })

  it('fills in no trackers and no turn marker for a game saved before they existed', () => {
    const old = structuredClone(sharedGame()) as unknown as Record<string, unknown>
    delete old.trackers
    delete old.turnMarker
    const state = upgradeGame(old as unknown as GameState)
    expect(state.trackers).toEqual([])
    expect(state.turnMarker).toBeNull()
    const current = applyAction(sharedGame(), { type: 'startTurns', first: 'p1' }, ctx())
    expect(upgradeGame(current)).toBe(current)
  })
})

describe('dice, coin and random pick', () => {
  const asP2 = ctx({ seat: 'p2' })
  /** A random that returns these values in turn. */
  const sequence = (...values: number[]) => {
    let i = 0
    return () => values[i++ % values.length]
  }

  it('rolls dice, logs each die and the total, and keeps the result for both players', () => {
    const state = applyAction(sharedGame(), { type: 'rollDice', count: 2, sides: 6 }, ctx({ random: sequence(0.4, 0.7), now: 5000 }))
    const entry = state.log.at(-1)!
    expect(entry.text).toBe('rolled 2d6: 3 + 5 = 8')
    expect(state.lastRandom).toEqual({
      id: expect.stringMatching(/^rr-/),
      n: sharedGame().nextId,
      at: 5000,
      seat: 'p1',
      kind: 'dice',
      text: 'rolled 2d6: 3 + 5 = 8',
      dice: { sides: 6, rolls: [3, 5], total: 8 },
    })
    expect(viewFor(state, 'p2').lastRandom).toEqual(state.lastRandom)
    const one = applyAction(state, { type: 'rollDice', count: 1, sides: 20 }, ctx({ random: () => 0.99 }))
    expect(one.log.at(-1)?.text).toBe('rolled 1d20: 20')
    expect(one.lastRandom?.id).not.toBe(state.lastRandom!.id)
  })

  it('gives the same result again a new id, so the UI shows it as new', () => {
    const roll = (state: GameState) => applyAction(state, { type: 'rollDice', count: 1, sides: 6 }, ctx())
    const first = roll(sharedGame())
    const second = roll(first)
    expect(second.lastRandom?.text).toBe(first.lastRandom?.text)
    expect(second.lastRandom?.id).not.toBe(first.lastRandom?.id)
    expect(roll(second).lastRandom?.id).not.toBe(second.lastRandom?.id)
  })

  it('gives a roll made again after an undo a new id, though its log line reuses the undone id', () => {
    const roll = (state: GameState, random: () => number) => applyAction(state, { type: 'rollDice', count: 1, sides: 6 }, ctx({ random }))
    const before = roll(sharedGame(), sequence(0.1, 0.2))
    const undone = roll(before, sequence(0.3, 0.4))
    // Undo puts the earlier state back; the roll made again gets the same log id as the undone one.
    const again = roll(before, sequence(0.5, 0.6))
    expect(again.log.at(-1)?.id).toBe(undone.log.at(-1)?.id)
    expect(again.lastRandom?.id).not.toBe(undone.lastRandom?.id)
    expect(again.lastRandom?.id).not.toBe(before.lastRandom?.id)
  })

  it('numbers each result from nextId, so a later one is always higher, whatever the clock says or an undo did', () => {
    const roll = (state: GameState, now: number) => applyAction(state, { type: 'rollDice', count: 1, sides: 6 }, ctx({ now }))
    const before = sharedGame()
    const first = roll(before, 5000)
    expect(first.lastRandom?.n).toBe(before.nextId)
    expect(first.nextId).toBe(before.nextId + 1)
    // A clock set back an hour still gets a higher number.
    const second = roll(first, 5000 - 3_600_000)
    expect(second.lastRandom!.n).toBeGreaterThan(first.lastRandom!.n)
    // Undo brings the first result back, and a roll after it is still past the undone one.
    const undone = restoreSnapshot(second, first)
    expect(undone.lastRandom).toEqual(first.lastRandom)
    expect(roll(undone, 0).lastRandom!.n).toBeGreaterThan(second.lastRandom!.n)
  })

  it("keeps nextId in each player's view, so a browser can tell rolls before it connected from rolls after", () => {
    const state = applyAction(sharedGame(), { type: 'flipCoin' }, ctx())
    for (const seat of SEATS) expect(viewFor(state, seat).nextId).toBe(state.nextId)
    // Every roll made so far is below it.
    expect(state.lastRandom!.n).toBeLessThan(state.nextId)
  })

  it('gives a stored result without a number one that reads as older than any new result', () => {
    const stored = structuredClone(applyAction(sharedGame(), { type: 'flipCoin' }, ctx()))
    delete (stored.lastRandom as Partial<RandomResult>).n
    const upgraded = upgradeGame(stored)
    expect(upgraded.lastRandom?.n).toBe(0)
    expect(applyAction(upgraded, { type: 'flipCoin' }, ctx()).lastRandom!.n).toBeGreaterThan(0)
  })

  it('refuses too many dice, no dice or an odd die', () => {
    const state = sharedGame()
    for (const [count, sides] of [[MAX_DICE + 1, 6], [0, 6], [1.5, 6], [1, 7], [1, 1]]) {
      expect(applyAction(state, { type: 'rollDice', count, sides }, ctx())).toBe(state)
    }
    expect(applyAction(state, { type: 'rollDice', count: MAX_DICE, sides: DIE_SIDES.at(-1)! }, ctx()).lastRandom?.dice?.rolls).toHaveLength(MAX_DICE)
  })

  it('flips a coin', () => {
    const heads = applyAction(sharedGame(), { type: 'flipCoin' }, asP2)
    expect(heads.log.at(-1)).toMatchObject({ seat: 'p2', text: 'flipped a coin: heads' })
    expect(heads.lastRandom).toMatchObject({ seat: 'p2', kind: 'coin', coin: 'heads', text: 'flipped a coin: heads' })
    expect(applyAction(sharedGame(), { type: 'flipCoin' }, ctx({ random: () => 0.5 })).lastRandom?.coin).toBe('tails')
  })

  describe('random pick', () => {
    // Josh has Aldric in his Vanguard and Grull hidden in his team; Player 2 has Marla in their Rearguard.
    const setup = () => {
      let state = applyAction(sharedGame(), { type: 'setName', seat: 'p1', name: 'Josh' }, ctx())
      const [aldric, marla] = state.zones.pool
      state = applyAction(state, { type: 'move', cardId: aldric, to: 'p1.vanguard' }, ctx())
      state = applyAction(state, { type: 'move', cardId: marla, to: 'p2.rearguard' }, asP2)
      state = applyAction(state, { type: 'randomPick', seat: 'p1' }, ctx({ random: () => 0.99 }))
      return { state, aldric, marla }
    }
    const pick = (state: GameState, from: 'p1' | 'p2' | 'both', random = 0) =>
      applyAction(state, { type: 'pickAtRandom', from }, ctx({ seat: 'p2', random: () => random }))

    it("picks from one side's board, naming the card and where it is", () => {
      const { state, aldric, marla } = setup()
      const mine = pick(state, 'p1')
      expect(mine.lastRandom).toMatchObject({ kind: 'pick', seat: 'p2', cardId: aldric, text: "picked at random: Aldric (Josh's Vanguard)" })
      expect(mine.log.at(-1)?.text).toBe("picked at random: Aldric (Josh's Vanguard)")
      expect(pick(state, 'p2').lastRandom?.cardId).toBe(marla)
      expect(pick(state, 'both', 0.99).lastRandom?.text).toBe("picked at random: Marla (Player 2's Rearguard)")
    })

    it('never picks a card off the board, so nothing secret is named to either player', () => {
      const { state, aldric, marla } = setup()
      for (let r = 0; r < 1; r += 0.1) {
        expect([aldric, marla]).toContain(pick(state, 'both', r).lastRandom?.cardId)
      }
      const next = pick(state, 'p1', 0.99)
      expect(viewFor(next, 'p1').log.at(-1)?.text).toBe(viewFor(next, 'p2').log.at(-1)?.text)
    })

    it('does nothing when there is no candidate, and refuses an unknown side', () => {
      const state = sharedGame()
      expect(pick(state, 'both')).toBe(state)
      const { state: placed } = setup()
      const p2Empty = applyAction(placed, { type: 'move', cardId: placed.zones['p2.rearguard'][0], to: 'p2.defeated' }, asP2)
      expect(pick(p2Empty, 'p2')).toBe(p2Empty)
      expect(applyAction(placed, { type: 'pickAtRandom', from: 'pool' } as unknown as Action, ctx())).toBe(placed)
    })
  })

  it('clears the latest result for a new game or card set', () => {
    const state = applyAction(sharedGame(), { type: 'flipCoin' }, ctx())
    expect(applyAction(state, { type: 'newGame', mode: 'sharedPool' }, ctx()).lastRandom).toBeNull()
    const quill: CharacterEdit = { name: 'Quill', role: 'Rogue', hp: 9, trait: '', abilities: [] }
    expect(applyAction(state, { type: 'loadCharacters', name: 'Set', characters: [quill] }, ctx()).lastRandom).toBeNull()
  })

  it('fills in no result for a game saved before results existed', () => {
    const old = structuredClone(sharedGame()) as unknown as Record<string, unknown>
    delete old.lastRandom
    expect(upgradeGame(old as unknown as GameState).lastRandom).toBeNull()
    const current = applyAction(sharedGame(), { type: 'flipCoin' }, ctx())
    expect(upgradeGame(current)).toBe(current)
  })
})

describe('settings', () => {
  const asP2 = ctx({ seat: 'p2' })
  const set = (state: GameState, setting: GameSetting, value: number | null, at = ctx()) =>
    applyAction(state, { type: 'setSetting', setting, value }, at)
  const quill: CharacterEdit = { name: 'Quill', role: 'Rogue', hp: 9, trait: '', abilities: [] }
  /** `count` random picks from the shared pool, each by whoever holds the pick. */
  const pick = (state: GameState, count: number) => {
    for (let i = 0; i < count; i++) {
      state = applyAction(state, { type: 'randomPick', seat: state.draftTurn }, ctx({ seat: state.draftTurn }))
    }
    return state
  }

  it('starts with no team size of its own and no starting energy', () => {
    const state = sharedGame()
    expect(state).toMatchObject({ teamSize: null, startEnergy: 0, boardLimit: 5 })
    expect(draftSize(state)).toBe(5)
    expect(Object.values(state.cards).every((card) => card.energy === 0)).toBe(true)
  })

  it('exports a name, description and range for each setting, and the choices in that range', () => {
    expect(GAME_SETTINGS.every((s) => GAME_SETTING_INFO[s].name && GAME_SETTING_INFO[s].description)).toBe(true)
    expect(SLOT_CHOICES).toEqual([1, 2, 3, 4, 5, 6])
    expect(BOARD_LIMIT_CHOICES).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    expect(TEAM_SIZE_CHOICES.at(-1)).toBe(GAME_SETTING_INFO.teamSize.max)
    expect(START_ENERGY_CHOICES[0]).toBe(0)
  })

  describe('starting energy', () => {
    it('gives every card that energy in a new game, and says so in the log', () => {
      const state = applyAction(sharedGame(), { type: 'newGame', mode: 'ownDecks', startEnergy: 2 }, ctx())
      expect(state.startEnergy).toBe(2)
      expect(Object.values(state.cards).every((card) => card.energy === 2)).toBe(true)
      expect(state.log.at(-1)?.text).toBe('started a new game (own deck, 5 slots per row, 5 on the board, 2 starting energy)')
      // A new character's cards too.
      const added = applyAction(state, { type: 'addCharacter', def: quill, to: 'team' }, ctx())
      expect(added.cards[added.zones['p1.team'][0]].energy).toBe(2)
    })

    it('resets a card to it, not to 0, back in a pool, a deck or with unkept choices', () => {
      let state = applyAction(sharedGame(), { type: 'newGame', mode: 'sharedPool', startEnergy: 3 }, ctx())
      const cardId = firstPoolCard(state)
      state = applyAction(state, { type: 'move', cardId, to: 'p1.vanguard' }, ctx())
      state = applyAction(state, { type: 'adjustEnergy', cardId, delta: -3 }, ctx())
      expect(state.cards[cardId].energy).toBe(0)
      state = applyAction(state, { type: 'move', cardId, to: 'pool' }, ctx())
      expect(state.cards[cardId].energy).toBe(3)

      let keep = applyAction(sharedGame(), { type: 'newGame', mode: 'drawKeep', startEnergy: 1 }, ctx())
      keep = applyAction(keep, { type: 'offer', seat: 'p1', count: 2 }, ctx())
      const [kept, other] = keep.zones['p1.offer']
      keep = applyAction(keep, { type: 'adjustEnergy', cardId: other, delta: 4 }, ctx())
      keep = applyAction(keep, { type: 'move', cardId: kept, to: 'p1.team' }, ctx())
      expect(keep.cards[other].energy).toBe(1)
    })

    it('mid-game, moves undrafted cards still at the old start and leaves drafted ones alone', () => {
      let state = sharedGame()
      const [drafted, touched] = state.zones.pool
      state = applyAction(state, { type: 'move', cardId: drafted, to: 'p1.team' }, ctx())
      // A pool card whose energy someone already changed keeps it.
      state = applyAction(state, { type: 'adjustEnergy', cardId: touched, delta: 5 }, asP2)
      state = set(state, 'startEnergy', 2, asP2)
      expect(state.startEnergy).toBe(2)
      expect(state.cards[drafted].energy).toBe(0)
      expect(state.cards[touched].energy).toBe(5)
      expect(state.zones.pool.filter((id) => id !== touched).every((id) => state.cards[id].energy === 2)).toBe(true)
      expect(state.log.at(-1)).toMatchObject({ seat: 'p2', text: 'set the starting energy to 2' })
      const decks = set(createGame(SAMPLE_CHARACTERS, { mode: 'ownDecks' }, () => 0), 'startEnergy', 1)
      expect(decks.zones['p2.deck'].every((id) => decks.cards[id].energy === 1)).toBe(true)
    })
  })

  describe('team size', () => {
    it('ends the draft at the team size, not the board limit, and moves both players on then', () => {
      let state = applyAction(sharedGame(), { type: 'newGame', mode: 'sharedPool', boardLimit: 2, teamSize: 3 }, ctx())
      expect(state.log.at(-1)?.text).toBe('started a new game (take turns, 5 slots per row, 2 on the board, teams of 3)')
      state = pick(state, 4)
      expect(draftDone(state, 'p1')).toBe(false)
      expect(state.players.p1.screen).toBe('draft')
      state = pick(state, 2)
      expect(SEATS.every((seat) => draftDone(state, seat))).toBe(true)
      expect(state.players.p1.screen).toBe('battle')
      // The board limit still caps the board: the third character waits in the team.
      const [a, b, c] = state.zones['p1.team']
      for (const cardId of [a, b]) state = applyAction(state, { type: 'move', cardId, to: 'p1.vanguard' }, ctx())
      expect(applyAction(state, { type: 'move', cardId: c, to: 'p1.vanguard' }, ctx())).toBe(state)
    })

    it('can be smaller than the board limit', () => {
      let state = applyAction(sharedGame(), { type: 'newGame', mode: 'ownDecks', teamSize: 2, screenSync: 'separate' }, ctx())
      state = applyAction(state, { type: 'draw', seat: 'p1', count: 2 }, ctx())
      expect(state.players.p1.screen).toBe('battle')
    })

    it('keeps the draft size with the board limit rule off', () => {
      let state = applyAction(sharedGame(), { type: 'newGame', mode: 'sharedPool', boardLimit: 2, teamSize: 3 }, ctx())
      state = applyAction(state, { type: 'setRule', rule: 'boardLimit', on: false }, ctx())
      state = pick(state, 4)
      expect(draftDone(state, 'p1')).toBe(false)
      state = pick(state, 2)
      expect(draftDone(state, 'p1')).toBe(true)
    })

    it('mid-game, only moves where the draft ends: no screen change, nobody loses a card, and the pick passes on', () => {
      let state = pick(sharedGame(), 3)
      expect(state.draftTurn).toBe('p2')
      // p1 has 2, p2 has 1. A team of 2 finishes p1's draft but not p2's, so the pick stays with p2.
      state = set(state, 'teamSize', 2)
      expect(draftDone(state, 'p1')).toBe(true)
      expect(state.players.p1.screen).toBe('draft')
      expect(state.log.at(-1)?.text).toBe('set the team size to 2')
      // A team of 1 finishes both; nobody is sent to the battle by a setting.
      state = set(state, 'teamSize', 1, asP2)
      expect(SEATS.every((seat) => draftDone(state, seat))).toBe(true)
      expect(state.zones['p1.team']).toHaveLength(2)
      expect(SEATS.every((seat) => state.players[seat].screen === 'draft')).toBe(true)
      // Back to following the board limit.
      state = set(state, 'teamSize', null)
      expect(state.teamSize).toBeNull()
      expect(draftDone(state, 'p1')).toBe(false)
      expect(state.log.at(-1)?.text).toBe('made the team size match the board limit (5)')
    })

    it('passes the pick from a player a smaller team size finishes', () => {
      let state = pick(sharedGame(), 3)
      // p2 holds the pick and makes two new characters for their own team: 3 against p1's 2.
      for (let i = 0; i < 2; i++) state = applyAction(state, { type: 'addCharacter', def: quill, to: 'team' }, asP2)
      expect(state.draftTurn).toBe('p2')
      state = set(state, 'teamSize', 3)
      expect(draftDone(state, 'p2')).toBe(true)
      expect(draftDone(state, 'p1')).toBe(false)
      expect(state.draftTurn).toBe('p1')
    })
  })

  describe('board limit', () => {
    it('mid-game, takes nobody off the board, refuses new arrivals over it, and moves the draft size with it', () => {
      let state = createGame(SAMPLE_CHARACTERS, { mode: 'sharedPool' }, () => 0)
      state = applyAction(state, { type: 'setRule', rule: 'turnOrder', on: false }, ctx())
      for (let i = 0; i < 3; i++) state = applyAction(state, { type: 'randomPick', seat: 'p1' }, ctx())
      const [a, b, c] = state.zones['p1.team']
      for (const cardId of [a, b]) state = applyAction(state, { type: 'move', cardId, to: 'p1.vanguard' }, ctx())
      state = set(state, 'boardLimit', 1, asP2)
      expect(state.log.at(-1)?.text).toBe('set the board limit to 1')
      expect(boardCount(state, 'p1')).toBe(2)
      expect(applyAction(state, { type: 'move', cardId: c, to: 'p1.rearguard' }, ctx())).toBe(state)
      expect(draftSize(state)).toBe(1)
      expect(draftDone(state, 'p1')).toBe(true)
      // A set team size stays put.
      expect(draftSize(set(set(state, 'teamSize', 4), 'boardLimit', 8))).toBe(4)
    })

    it('takes the full new range in a new game', () => {
      for (const [slotsPerRow, boardLimit] of [[1, 1], [6, 10]]) {
        const state = applyAction(sharedGame(), { type: 'newGame', mode: 'sharedPool', slotsPerRow, boardLimit }, ctx())
        expect(state).toMatchObject({ slotsPerRow, boardLimit })
      }
      // Out of range keeps the current value, as before.
      const state = applyAction(sharedGame(), { type: 'newGame', mode: 'sharedPool', slotsPerRow: 7, boardLimit: 11, teamSize: 0, startEnergy: 11 }, ctx())
      expect(state).toMatchObject({ slotsPerRow: 5, boardLimit: 5, teamSize: null, startEnergy: 0 })
    })
  })

  describe('slots per row', () => {
    // Player 1 has three cards in their Vanguard (slots 0, 2, 4) and one in their Rearguard (slot 3).
    const setup = () => {
      let state = applyAction(sharedGame(), { type: 'setRule', rule: 'turnOrder', on: false }, ctx())
      state = applyAction(state, { type: 'setName', seat: 'p1', name: 'Josh' }, ctx())
      const [a, b, c, d] = state.zones.pool
      state = applyAction(state, { type: 'move', cardId: a, to: 'p1.vanguard', slot: 0 }, ctx())
      state = applyAction(state, { type: 'move', cardId: b, to: 'p1.vanguard', slot: 2 }, ctx())
      state = applyAction(state, { type: 'move', cardId: c, to: 'p1.vanguard', slot: 4 }, ctx())
      state = applyAction(state, { type: 'move', cardId: d, to: 'p1.rearguard', slot: 3 }, ctx())
      return { state, a, b, c, d }
    }

    it('mid-game, adds empty slots', () => {
      const { state, c } = setup()
      const next = set(state, 'slotsPerRow', 6)
      expect(next.slotsPerRow).toBe(6)
      expect(next.cards[c].slot).toBe(4)
      expect(next.log.at(-1)?.text).toBe('set slots per row to 6')
    })

    it('mid-game, packs cards past the end into free slots in order, and sends what does not fit to its team', () => {
      const { state, a, b, c, d } = setup()
      const three = set(state, 'slotsPerRow', 3)
      expect([a, b, c].map((id) => three.cards[id].slot)).toEqual([0, 2, 1])
      expect(three.cards[d].slot).toBe(0)
      expect(three.log.at(-1)?.text).toBe('set slots per row to 3')
      const one = set(three, 'slotsPerRow', 1, asP2)
      expect(one.zones['p1.vanguard']).toEqual([a])
      // The one in slot 1 goes first, then slot 2: the order they sat in.
      expect(one.zones['p1.team']).toEqual([c, b])
      expect(one.cards[c]).not.toHaveProperty('slot')
      expect(one.zones['p1.rearguard']).toEqual([d])
      expect(boardCount(one, 'p1')).toBe(2)
      const text = `set slots per row to 1 (no room left: moved ${cardName(one, c)} to Josh's Team, ${cardName(one, b)} to Josh's Team)`
      expect(viewFor(one, 'p1').log.at(-1)?.text).toBe(text)
      expect(viewFor(one, 'p2').log.at(-1)?.text).toBe(text)
      expect(viewFor(one, 'p2').cards[b].hidden).toBe(true)
    })
  })

  it('keeps every setting through a card set, and fills cards with the starting energy', () => {
    let state = applyAction(sharedGame(), { type: 'newGame', mode: 'ownDecks', slotsPerRow: 2, boardLimit: 7, teamSize: 4, startEnergy: 1 }, ctx())
    state = applyAction(state, { type: 'loadCharacters', name: 'Set', characters: [quill] }, ctx())
    expect(state).toMatchObject({ slotsPerRow: 2, boardLimit: 7, teamSize: 4, startEnergy: 1 })
    expect(Object.values(state.cards).every((card) => card.energy === 1)).toBe(true)
    // A new game keeps them unless changed, and can unset the team size.
    state = applyAction(state, { type: 'newGame', mode: 'sharedPool' }, ctx())
    expect(state).toMatchObject({ teamSize: 4, startEnergy: 1 })
    expect(applyAction(state, { type: 'newGame', mode: 'sharedPool', teamSize: null }, ctx()).teamSize).toBeNull()
  })

  it('refuses an unknown setting, a value out of range or not whole, null for anything but the team size, or no change', () => {
    const state = sharedGame()
    expect(set(state, 'gravity' as GameSetting, 3)).toBe(state)
    expect(set(state, 'toString' as GameSetting, 3)).toBe(state)
    for (const [setting, value] of [
      ['slotsPerRow', 0],
      ['slotsPerRow', 7],
      ['boardLimit', 11],
      ['teamSize', 0],
      ['teamSize', 21],
      ['startEnergy', -1],
      ['startEnergy', 11],
      ['startEnergy', 1.5],
      ['slotsPerRow', null],
      ['startEnergy', null],
      ['slotsPerRow', 5],
      ['teamSize', null],
    ] as const) {
      expect(set(state, setting, value)).toBe(state)
    }
    expect(applyAction(state, { type: 'setSetting', setting: 'boardLimit', value: '3' } as unknown as Action, ctx())).toBe(state)
  })

  it('fills in the settings for a game saved before they existed', () => {
    const old = structuredClone(sharedGame()) as unknown as Record<string, unknown>
    delete old.teamSize
    delete old.startEnergy
    const state = upgradeGame(old as unknown as GameState)
    expect(state).toMatchObject({ teamSize: null, startEnergy: 0 })
    const current = set(sharedGame(), 'teamSize', 3)
    expect(upgradeGame(current)).toBe(current)
  })
})

describe('settingPreview', () => {
  /** A game in `mode` with the turn order off, so either player drafts whenever the test likes. */
  const game = (mode: DraftMode, options: { limitRule?: boolean; boardLimit?: number; teamSize?: number | null } = {}) => {
    const { limitRule = true, ...rest } = options
    const rules = { ...DEFAULT_RULES, turnOrder: false, boardLimit: limitRule }
    return createGame(SAMPLE_CHARACTERS, { mode, rules, screenSync: 'separate', ...rest }, () => 0)
  }
  /** `seat` drafts `count` characters into their team, the way the mode does it. */
  const take = (state: GameState, seat: Seat, count: number) => {
    const at = ctx({ seat })
    for (let i = 0; i < count; i++) {
      if (state.mode === 'sharedPool') state = applyAction(state, { type: 'randomPick', seat }, at)
      else if (state.mode === 'ownDecks') state = applyAction(state, { type: 'draw', seat, count: 1 }, at)
      else {
        state = applyAction(state, { type: 'offer', seat, count: 1 }, at)
        state = applyAction(state, { type: 'move', cardId: state.zones[`${seat}.offer`][0], to: `${seat}.team` }, at)
      }
    }
    return state
  }
  /** `seat` puts `count` of their team in their front row. */
  const place = (state: GameState, seat: Seat, count: number) => {
    for (let i = 0; i < count; i++) {
      state = applyAction(state, { type: 'move', cardId: state.zones[`${seat}.team`][0], to: `${seat}.vanguard` }, ctx({ seat }))
    }
    return state
  }
  /** `seat` puts the first card of their team in `row`, at `slot`. */
  const placeAt = (state: GameState, seat: Seat, row: 'vanguard' | 'rearguard', slot: number) =>
    applyAction(state, { type: 'move', cardId: state.zones[`${seat}.team`][0], to: `${seat}.${row}`, slot }, ctx({ seat }))
  const set = (state: GameState, setting: GameSetting, value: number | null) => applyAction(state, { type: 'setSetting', setting, value }, ctx())
  const preview = (state: GameState, setting: GameSetting, value: number | null) => settingPreview(state, setting, value)!

  it('is null for a change the engine refuses: the same value, or out of range', () => {
    const state = game('sharedPool')
    expect(settingPreview(state, 'slotsPerRow', state.slotsPerRow)).toBeNull()
    expect(settingPreview(state, 'boardLimit', 0)).toBeNull()
    expect(settingPreview(state, 'startEnergy', null)).toBeNull()
    expect(settingPreview(state, 'slotsPerRow', 6)).toEqual({
      benched: { p1: 0, p2: 0 },
      moved: { p1: 0, p2: 0 },
      draftsDone: [],
      boardsFull: [],
      energy: 0,
      energyUnseen: 0,
    })
  })

  it('leaves the state it is given alone', () => {
    const state = take(game('sharedPool'), 'p1', 2)
    const before = structuredClone(state)
    settingPreview(state, 'slotsPerRow', 1)
    settingPreview(state, 'startEnergy', 4)
    expect(state).toEqual(before)
  })

  for (const mode of DRAFT_MODES) {
    describe(mode, () => {
      it('says a board fills as soon as the limit comes down to what is on it, only with the rule on', () => {
        for (const limitRule of [true, false]) {
          let state = take(game(mode, { limitRule, teamSize: 5 }), 'p1', 3)
          state = place(state, 'p1', 3)
          expect(preview(state, 'boardLimit', 3).boardsFull).toEqual(limitRule ? ['p1'] : [])
          expect(preview(state, 'boardLimit', 2).boardsFull).toEqual(limitRule ? ['p1'] : [])
          expect(preview(state, 'boardLimit', 4).boardsFull).toEqual([])
          // The engine agrees: at a limit of 3, the board is full.
          expect(boardFull(set(state, 'boardLimit', 3), 'p1')).toBe(limitRule)
        }
      })

      it('finishes a draft by unsetting the team size when the board limit is lower', () => {
        let state = take(game(mode, { boardLimit: 3, teamSize: 5 }), 'p1', 3)
        state = take(state, 'p2', 2)
        expect(preview(state, 'teamSize', null).draftsDone).toEqual(['p1'])
        expect(draftDone(set(state, 'teamSize', null), 'p1')).toBe(true)
      })

      it('finishes a draft by lowering the board limit while the team size follows it, rule on or off', () => {
        for (const limitRule of [true, false]) {
          let state = take(game(mode, { limitRule, teamSize: null }), 'p1', 3)
          state = take(state, 'p2', 1)
          expect(preview(state, 'boardLimit', 3).draftsDone).toEqual(['p1'])
          expect(preview(state, 'boardLimit', 4).draftsDone).toEqual([])
          // A team size of its own holds the draft where it is.
          expect(preview(set(state, 'teamSize', 5), 'boardLimit', 3).draftsDone).toEqual([])
        }
      })

      it('names only the players a smaller team finishes, not those still short or already done', () => {
        let state = take(game(mode, { teamSize: 5 }), 'p1', 2)
        state = take(state, 'p2', 4)
        // p1 still needs two more at four: only p2 finishes.
        expect(preview(state, 'teamSize', 4).draftsDone).toEqual(['p2'])
        expect(preview(state, 'teamSize', 2).draftsDone).toEqual(['p1', 'p2'])
        // p2 is already done at four, so a smaller team is news for p1 only.
        const four = set(state, 'teamSize', 4)
        expect(preview(four, 'teamSize', 3).draftsDone).toEqual([])
        expect(preview(four, 'teamSize', 2).draftsDone).toEqual(['p1'])
      })

      it('gives the count for every slot choice that sends cards to the team', () => {
        let state = take(game(mode, { teamSize: 6 }), 'p1', 5)
        state = place(state, 'p1', 5)
        expect(SLOT_CHOICES.map((n) => settingPreview(state, 'slotsPerRow', n)?.benched.p1 ?? null)).toEqual([4, 3, 2, 1, null, 0])
        expect(boardCount(set(state, 'slotsPerRow', 2), 'p1')).toBe(2)
      })

      it('says a board fills when fewer slots leave no free slot, even with the limit rule off', () => {
        for (const limitRule of [true, false]) {
          let state = take(game(mode, { limitRule, teamSize: 5 }), 'p1', 3)
          state = placeAt(placeAt(state, 'p1', 'vanguard', 0), 'p1', 'rearguard', 0)
          expect(preview(state, 'slotsPerRow', 1)).toMatchObject({ benched: { p1: 0, p2: 0 }, boardsFull: ['p1'] })
          expect(preview(state, 'slotsPerRow', 2).boardsFull).toEqual([])
          // The engine agrees: the third card has nowhere to go, in either row.
          const one = set(state, 'slotsPerRow', 1)
          const third = one.zones['p1.team'][0]
          for (const to of ['p1.vanguard', 'p1.rearguard'] as const) {
            expect(applyAction(one, { type: 'move', cardId: third, to }, ctx())).toBe(one)
          }
        }
      })

      it('counts cards that stay on the board but move along their row', () => {
        // A lone card in the last slot of an otherwise empty row.
        let state = take(game(mode, { teamSize: 5 }), 'p1', 3)
        state = placeAt(state, 'p1', 'vanguard', 4)
        expect(preview(state, 'slotsPerRow', 1)).toMatchObject({ benched: { p1: 0, p2: 0 }, moved: { p1: 1, p2: 0 } })
        expect(preview(state, 'slotsPerRow', 6).moved).toEqual({ p1: 0, p2: 0 })
        // A sparse row: slots 1 and 5 filled. Three slots moves only the one past the end.
        state = placeAt(state, 'p1', 'vanguard', 0)
        expect(preview(state, 'slotsPerRow', 3)).toMatchObject({ benched: { p1: 0, p2: 0 }, moved: { p1: 1, p2: 0 } })
        // One slot keeps the first, sends the other to the team: benched, not moved.
        expect(preview(state, 'slotsPerRow', 1)).toMatchObject({ benched: { p1: 1, p2: 0 }, moved: { p1: 0, p2: 0 } })
        // The engine agrees.
        const three = set(state, 'slotsPerRow', 3)
        expect(three.zones['p1.vanguard'].map((id) => three.cards[id].slot).sort()).toEqual([0, 1])
      })

      it('counts exactly the cards the engine gives a new starting energy, and on a view only what it can see', () => {
        let state = take(game(mode), 'p1', 1)
        if (mode === 'drawKeep') state = applyAction(state, { type: 'offer', seat: 'p2', count: 2 }, ctx({ seat: 'p2' }))
        // An undrafted card someone changed keeps its energy: the engine only moves those at the old start.
        if (mode !== 'ownDecks') {
          const cardId = state.zones[mode === 'sharedPool' ? 'pool' : 'p2.offer'][0]
          state = applyAction(state, { type: 'adjustEnergy', cardId, delta: 2 }, ctx({ seat: 'p2' }))
        }
        const after = set(state, 'startEnergy', 3)
        const changed = (ids: string[]) => ids.filter((id) => after.cards[id].energy !== state.cards[id].energy).length
        const all = Object.keys(state.cards)
        expect(changed(all)).toBeGreaterThan(0)
        expect(preview(state, 'startEnergy', 3)).toMatchObject({ energy: changed(all), energyUnseen: 0 })
        // Dealt choices change too, except the one whose energy was changed.
        if (mode === 'drawKeep') expect(changed(state.zones['p2.offer'])).toBe(1)
        // A player's view can't see decks or the other player's choices: those are "unseen", the rest exact.
        const view = viewFor(state, 'p1')
        const unseen = ALL_ZONES.filter((zone) => isSecretFrom(state, zone, 'p1') && /deck|offer/.test(zone))
        expect(preview(view, 'startEnergy', 3)).toMatchObject({
          energy: changed(all.filter((id) => !view.cards[id].hidden)),
          energyUnseen: unseen.reduce((n, zone) => n + state.zones[zone].length, 0),
        })
        expect(preview(view, 'slotsPerRow', 2).energyUnseen).toBe(0)
      })

      it("says the same on either player's view as on the whole table, but for face-down energy", () => {
        let state = take(game(mode, { teamSize: 5 }), 'p1', 4)
        state = take(state, 'p2', 3)
        state = place(place(state, 'p1', 3), 'p2', 2)
        const cases: [GameSetting, number | null][] = [
          ['slotsPerRow', 2],
          ['boardLimit', 3],
          ['boardLimit', 2],
          ['teamSize', 3],
          ['teamSize', null],
          ['rowCount', 1],
        ]
        for (const seat of SEATS) {
          for (const [setting, value] of cases) {
            const { benched, moved, draftsDone, boardsFull } = preview(state, setting, value)
            expect(preview(viewFor(state, seat), setting, value)).toMatchObject({ benched, moved, draftsDone, boardsFull })
          }
        }
      })
    })
  }
})

describe('names on one line', () => {
  const run = (state: GameState, ...actions: Action[]) => actions.reduce((current, action) => applyAction(current, action, ctx()), state)
  // A line break, a tab, a carriage return, a line separator and a control character that prints nothing.
  const messy = ' Big\r\n\tBoss\u2028Two\u0007 '

  it('puts every name and role on one printable line, in every action that sets one', () => {
    const def: CharacterEdit = { name: messy, role: 'Mage\nLord', hp: 5, trait: 'Line one.\nLine two.', abilities: [{ name: 'Zap\n', cost: 1, text: 'Hit.\nHard.' }] }
    let state = run(
      sharedGame(),
      { type: 'setName', seat: 'p1', name: 'Jo\nsh' },
      { type: 'renameZone', kind: 'team', name: 'My\nSquad' },
      { type: 'setPile', pile: 'pile1', on: true, name: 'Ha\u0000nd' },
      { type: 'addMarkerType', name: 'Shi\neld', kind: 'counter' },
      { type: 'addTracker', name: 'Li\r\nfe', scope: 'shared', start: 1 },
      { type: 'addCharacter', def, to: 'reserve' },
    )
    expect(state.players.p1.name).toBe('Jo sh')
    expect(state.zoneNames.team).toBe('My Squad')
    expect(state.zoneNames.pile1).toBe('Hand')
    expect(state.markerTypes[0].name).toBe('Shi eld')
    expect(state.trackers[0].name).toBe('Li fe')
    const added = Object.values(state.defs).at(-1)!
    // The trait and ability texts keep their lines: they are paragraphs, not labels.
    expect(added).toMatchObject({ name: 'Big Boss Two', role: 'Mage Lord', trait: 'Line one.\nLine two.', abilities: [{ name: 'Zap', text: 'Hit.\nHard.' }] })
    // Spaces a player typed stay as they are.
    expect(run(state, { type: 'renameZone', kind: 'pool', name: 'The  Market' }).zoneNames.pool).toBe('The  Market')
    state = run(state, { type: 'loadCharacters', name: 'Pi\nrates', characters: [def] })
    expect(state.log.at(-1)?.text).toBe('loaded the card set "Pi rates" (1 character)')
    expect(logToText(state, 'p1', () => 'T').split('\n')).toHaveLength(state.log.length)
  })

  it('reads a name stored with a line break as it is, and tidies it the next time it is set', () => {
    const old = sharedGame()
    old.zoneNames.team = 'Old\nTeam'
    old.players.p2.name = 'S\nam'
    expect(viewFor(old, 'p1').zoneNames.team).toBe('Old\nTeam')
    // The exported log still has one line per entry.
    const moved = applyAction(old, { type: 'move', cardId: firstPoolCard(old), to: 'p1.team' }, ctx())
    expect(logToText(moved, 'p1', () => 'T')).toBe('T  Player 1 drafted Aldric')
    expect(applyAction(old, { type: 'renameZone', kind: 'team', name: 'Old\nTeam' }, ctx()).zoneNames.team).toBe('Old Team')
    expect(applyAction(old, { type: 'setName', seat: 'p2', name: 'S\nam' }, ctx({ seat: 'p2' })).players.p2.name).toBe('S am')
  })
})

describe('long log lines', () => {
  /** Every character a game can have, each with the longest name. */
  const longNames = () =>
    Array.from({ length: MAX_CHARACTERS }, (_, i) => ({ ...SAMPLE_CHARACTERS[0], id: `def-${i}`, name: `${i}`.padEnd(CHARACTER_LIMITS.name, 'x') }))

  it('name the first few cards of a long list and count the rest', () => {
    // Every card of an "Own deck" game in the open personal piles, then the piles taken away.
    const piles = { ...DEFAULT_PILES, pile1: { on: true, secret: false } }
    const state = createGame(longNames(), { mode: 'ownDecks', piles }, () => 0)
    for (const seat of SEATS) state.zones[`${seat}.pile1`] = state.zones[`${seat}.deck`].splice(0)
    const next = applyAction(state, { type: 'setPile', pile: 'pile1', on: false }, ctx())
    const line = next.log.at(-1)!
    const five = String.raw`(\d+x+, ){4}\d+x+`
    expect(line.text).toMatch(new RegExp(`^took away Pile 1 \\(moved ${five} and 55 more to Player 1's Team, ${five} and 55 more to Player 2's Team\\)$`))
    expect(line.text.length).toBeLessThanOrEqual(LOG_LINE_MAX)
  })

  it('cut any line at the cap, in both players\' words', () => {
    const state = createGame(longNames(), { mode: 'ownDecks' }, () => 0)
    const drawn = applyAction(state, { type: 'draw', seat: 'p1', count: MAX_CHARACTERS }, ctx())
    const line = drawn.log.at(-1)!
    expect(line.text).toMatch(/ and 55 more$/)
    expect(line.publicText).toBe(`drew ${MAX_CHARACTERS} characters`)
    // A line from outside the reducer (the AI helper's) is cut too.
    const long = withLogLine(state, ctx(), 'y'.repeat(LOG_LINE_MAX * 2)).log.at(-1)!
    expect(long.text).toHaveLength(LOG_LINE_MAX)
    expect(long.text.endsWith('…')).toBe(true)
  })
})

describe('notes', () => {
  const asP2 = ctx({ seat: 'p2' })
  const note = (state: GameState, text: unknown, at = ctx()) => applyAction(state, { type: 'addNote', text } as Action, at)

  it('adds a note as the player, on one line, marked as a note and the same for both players', () => {
    const state = note(sharedGame(), '  Mage feels\ntoo strong  at 3 energy ', asP2)
    const entry = state.log.at(-1)!
    expect(entry).toEqual({ id: 1, at: 1000, seat: 'p2', text: 'Mage feels too strong at 3 energy', note: true })
    expect(viewFor(state, 'p1').log.at(-1)).toEqual(entry)
    expect(viewFor(state, 'p2').log.at(-1)).toEqual(entry)
    expect(note(sharedGame(), 'x'.repeat(NOTE_MAX)).log.at(-1)?.text).toHaveLength(NOTE_MAX)
  })

  it('refuses an empty, too long or non-text note', () => {
    const state = sharedGame()
    for (const text of ['', '   ', '\n\t', 'x'.repeat(NOTE_MAX + 1), 7, null, undefined]) {
      expect(note(state, text)).toBe(state)
    }
  })

  it('never merges with a move or another note', () => {
    let state = sharedGame()
    const cardId = firstPoolCard(state)
    state = applyAction(state, { type: 'adjustHp', cardId, delta: -1 }, ctx({ now: 1000 }))
    state = note(state, 'ouch', ctx({ now: 1500 }))
    state = applyAction(state, { type: 'adjustHp', cardId, delta: -1 }, ctx({ now: 2000 }))
    state = note(state, 'ouch', ctx({ now: 2500 }))
    state = note(state, 'ouch', ctx({ now: 2600 }))
    expect(state.log.map((entry) => [entry.text, entry.note ?? false])).toEqual([
      ['Aldric HP 12 → 11', false],
      ['ouch', true],
      ['Aldric HP 11 → 10', false],
      ['ouch', true],
      ['ouch', true],
    ])
  })

  it('keeps notes past the log cap: the oldest move goes first, and ids keep going up', () => {
    let state = note(sharedGame(), 'early note', asP2)
    const cardId = firstPoolCard(state)
    for (let i = 0; i < 150; i++) state = applyAction(state, { type: 'flipCoin' }, ctx())
    state = note(state, 'middle note')
    for (let i = 0; i < 150; i++) state = applyAction(state, { type: 'flipCoin' }, ctx())
    expect(state.log).toHaveLength(200)
    expect(state.log.filter((entry) => entry.note).map((entry) => entry.text)).toEqual(['early note', 'middle note'])
    expect(state.log[0]).toMatchObject({ id: 1, text: 'early note' })
    const ids = state.log.map((entry) => entry.id)
    expect(ids).toEqual([...ids].sort((a, b) => a - b))
    expect(ids.at(-1)).toBe(302)
    // Quick taps still merge into the newest line once the log is full.
    state = applyAction(state, { type: 'adjustHp', cardId, delta: -1 }, ctx({ now: 5000 }))
    state = applyAction(state, { type: 'adjustHp', cardId, delta: -1 }, ctx({ now: 6000 }))
    expect(state.log).toHaveLength(200)
    expect(state.log.at(-1)).toMatchObject({ id: 303, text: 'Aldric HP 12 → 10' })
    expect(viewFor(state, 'p1').log.filter((entry) => entry.note)).toHaveLength(2)
  })

  it('keeps a move made while the log is all notes, dropping the oldest note for it', () => {
    let state = sharedGame()
    for (let i = 0; i < 200; i++) state = note(state, `note ${i}`, asP2)
    state = applyAction(state, { type: 'flipCoin' }, ctx())
    expect(state.log).toHaveLength(200)
    expect(state.log[0].text).toBe('note 1')
    expect(state.log.at(-1)?.text).toBe('flipped a coin: heads')
    // The next move pushes out that move, not a note.
    state = applyAction(state, { type: 'flipCoin' }, ctx({ random: () => 0.9 }))
    expect(state.log[0].text).toBe('note 1')
    expect(state.log.filter((entry) => !entry.note).map((entry) => entry.text)).toEqual(['flipped a coin: tails'])
  })

  it('keeps the log at its usual cap, so notes push out the oldest lines like any move', () => {
    let state = sharedGame()
    for (let i = 0; i < 250; i++) state = note(state, `note ${i}`, asP2)
    expect(state.log).toHaveLength(200)
    expect(state.log[0].text).toBe('note 50')
    expect(state.log.at(-1)).toMatchObject({ id: 250, text: 'note 249' })
  })

  describe('logToText', () => {
    const time = (at: number) => `t${at}`

    it('writes one line per entry, oldest first, with the time, who and what, and marks notes', () => {
      let state = applyAction(sharedGame(), { type: 'setName', seat: 'p1', name: 'Josh' }, ctx())
      state = applyAction(state, { type: 'move', cardId: firstPoolCard(state), to: 'p1.vanguard' }, ctx({ now: 2000 }))
      state = note(state, 'Aldric feels slow', ctx({ seat: 'p2', now: 3000 }))
      expect(logToText(state, 'p1', time)).toBe(
        ["t2000  Josh drafted Aldric into Josh's Vanguard slot 1", 't3000  Player 2 NOTE: Aldric feels slow'].join('\n'),
      )
      expect(logToText(sharedGame(), 'p1', time)).toBe('')
    })

    it("gives each viewer only the words meant for them, so a card hidden from them is never named", () => {
      let state = applyAction(sharedGame(), { type: 'randomPick', seat: 'p1' }, ctx())
      expect(logToText(state, 'p1', time)).toBe('t1000  Player 1 randomly picked Aldric')
      expect(logToText(state, 'p2', time)).toBe('t1000  Player 1 randomly picked a character')
      // A view already has the right words, and gives the same text.
      state = note(state, 'hmm', asP2)
      expect(logToText(viewFor(state, 'p2'), 'p2', time)).toBe(logToText(state, 'p2', time))
      expect(logToText(state, 'p2', time)).not.toContain('Aldric')
    })

    it('keeps a name with a line break on its own line, and writes the local time by default', () => {
      const aldric = SAMPLE_CHARACTERS[0]
      const def: CharacterEdit = { name: 'Al\ndric', role: aldric.role, hp: aldric.hp, trait: aldric.trait, abilities: aldric.abilities }
      const state = applyAction(sharedGame(), { type: 'editCharacter', defId: aldric.id, def }, ctx())
      expect(logToText(state, 'p1', time)).toBe('t1000  Player 1 edited Aldric: renamed to Al dric')
      expect(logToText(state, 'p1')).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d {2}Player 1 edited/)
    })
  })
})

describe('automations', () => {
  const asP2 = ctx({ seat: 'p2' })
  const run = (state: GameState, at: ActionContext, ...actions: Action[]) =>
    actions.reduce((current, action) => applyAction(current, action, at), state)
  // Josh has Aldric in his Vanguard (slot 2) and Marla in his team; Player 2 has Grull in their Rearguard and Vex in their team.
  const setup = () => {
    let state = applyAction(sharedGame(), { type: 'setName', seat: 'p1', name: 'Josh' }, ctx())
    state = applyAction(state, { type: 'setRule', rule: 'turnOrder', on: false }, ctx())
    const ids = Object.fromEntries(state.zones.pool.map((id) => [state.cards[id].defId, id]))
    state = run(state, ctx(), { type: 'move', cardId: ids.aldric, to: 'p1.vanguard', slot: 1 }, { type: 'move', cardId: ids.marla, to: 'p1.team' })
    state = run(state, asP2, { type: 'move', cardId: ids.grull, to: 'p2.rearguard' }, { type: 'move', cardId: ids.vex, to: 'p2.team' })
    return { state, aldric: ids.aldric, marla: ids.marla, grull: ids.grull, vex: ids.vex }
  }
  const hp = (cardId: string, delta: number): Action => ({ type: 'adjustHp', cardId, delta })
  const defeatOn = (state: GameState) => applyAction(state, { type: 'setRule', rule: 'defeatAtZero', on: true }, ctx())
  const energyEachTurn = (state: GameState, value: number) => applyAction(state, { type: 'setSetting', setting: 'turnEnergy', value }, ctx())

  it('are off in a new room, with a name and description for each', () => {
    const state = sharedGame()
    expect(state.rules.defeatAtZero).toBe(false)
    expect(state.turnEnergy).toBe(0)
    expect(TABLE_RULE_INFO.defeatAtZero.name).toBe('Defeat at 0 HP')
    expect(GAME_SETTING_INFO.turnEnergy).toMatchObject({ name: 'Energy each turn', min: 0, max: 5 })
    expect(TURN_ENERGY_CHOICES).toEqual([0, 1, 2, 3, 4, 5])
    // Off: a character at 0 HP stays on the board, and a turn gives no energy.
    const { state: table, aldric, grull } = setup()
    const hit = applyAction(table, hp(aldric, -99), asP2)
    expect(findZone(hit, aldric)).toBe('p1.vanguard')
    const turns = run(hit, ctx(), { type: 'startTurns', first: 'p1' }, { type: 'endTurn', turn: 1 })
    expect(turns.cards[grull].energy).toBe(0)
    expect(turns.log.at(-1)?.text).toBe('ended their turn. Turn 2: Player 2')
  })

  describe('defeat at 0 HP', () => {
    it("moves a character on the board that drops to 0 HP to its owner's Defeated pile, in the same line, for both players", () => {
      const { state: before, aldric } = setup()
      const state = defeatOn(before)
      expect(state.log.at(-1)?.text).toBe('turned on defeat at 0 HP')
      const next = applyAction(state, hp(aldric, -99), asP2)
      expect(findZone(next, aldric)).toBe('p1.defeated')
      expect(next.cards[aldric]).toMatchObject({ hp: 0 })
      expect(next.cards[aldric]).not.toHaveProperty('slot')
      expect(boardCount(next, 'p1')).toBe(0)
      const text = "Aldric HP 12 → 0, moved to Josh's Defeated"
      expect(next.log.at(-1)).toMatchObject({ seat: 'p2', text })
      expect(next.log.at(-1)).not.toHaveProperty('merge')
      expect(viewFor(next, 'p1').log.at(-1)?.text).toBe(text)
      expect(viewFor(next, 'p2').log.at(-1)?.text).toBe(text)
      // One action: undo (the state before it) puts the card back with its HP.
      expect(findZone(state, aldric)).toBe('p1.vanguard')
      expect(state.cards[aldric].hp).toBe(12)
      // A HP drop that leaves some HP does nothing more.
      expect(findZone(applyAction(state, hp(aldric, -11), ctx()), aldric)).toBe('p1.vanguard')
    })

    it('says so in a line of quick taps merged together, and a later tap starts a new line', () => {
      const { state: table, aldric } = setup()
      let state = applyAction(defeatOn(table), hp(aldric, -9), ctx({ now: 1000 }))
      for (const now of [2000, 3000, 4000]) state = applyAction(state, hp(aldric, -1), ctx({ now }))
      expect(state.log.at(-1)?.text).toBe("Aldric HP 12 → 0, moved to Josh's Defeated")
      expect(state.log.at(-2)?.text).toBe('turned on defeat at 0 HP')
      state = applyAction(state, hp(aldric, 1), ctx({ now: 5000 }))
      expect(state.log.at(-1)?.text).toBe('Aldric HP 0 → 1')
      expect(state.log.at(-2)?.text).toBe("Aldric HP 12 → 0, moved to Josh's Defeated")
      expect(findZone(state, aldric)).toBe('p1.defeated')
    })

    it("uses the row's owner and the pile's name, on any row in use", () => {
      let { state, aldric, grull } = setup()
      state = run(defeatOn(state), ctx(), { type: 'setRule', rule: 'ownSideOnly', on: false }, { type: 'renameZone', kind: 'defeated', name: 'Graveyard' })
      state = run(state, ctx(), { type: 'setSetting', setting: 'rowCount', value: 3 }, { type: 'move', cardId: aldric, to: 'p2.support' })
      state = applyAction(state, hp(aldric, -12), ctx())
      expect(findZone(state, aldric)).toBe('p2.defeated')
      expect(state.log.at(-1)?.text).toBe("Aldric HP 12 → 0, moved to Player 2's Graveyard")
      state = applyAction(state, hp(grull, -99), ctx())
      expect(findZone(state, grull)).toBe('p2.defeated')
    })

    it('leaves a card off the board where it is, and touches nothing when turned on or by a character edit', () => {
      let { state, aldric, marla } = setup()
      state = applyAction(state, hp(aldric, -99), ctx())
      state = defeatOn(state)
      // Already at 0 when the rule came on: it stays until a player moves it.
      expect(findZone(state, aldric)).toBe('p1.vanguard')
      const team = applyAction(state, hp(marla, -99), ctx())
      expect(findZone(team, marla)).toBe('p1.team')
      const pool = firstPoolCard(state)
      expect(findZone(applyAction(state, hp(pool, -99), ctx()), pool)).toBe('pool')
      // A lower max HP never takes a card to 0 (HP is at least 1, and a damaged card keeps its HP).
      const def = { ...SAMPLE_CHARACTERS[1], hp: 1 }
      const edited = applyAction(team, { type: 'editCharacter', defId: def.id, def }, ctx())
      expect(findZone(edited, marla)).toBe('p1.team')
    })
  })

  describe('energy each turn', () => {
    it('is set like any setting, gives nothing at once, and is kept by a new game or card set', () => {
      const { state: table, aldric } = setup()
      let state = energyEachTurn(table, 2)
      expect(state.turnEnergy).toBe(2)
      expect(state.log.at(-1)?.text).toBe('set energy each turn to 2')
      expect(state.cards[aldric].energy).toBe(0)
      expect(energyEachTurn(state, 6)).toBe(state)
      expect(energyEachTurn(state, 2)).toBe(state)
      expect(energyEachTurn(state, 0).log.at(-1)?.text).toBe('turned off energy each turn')
      state = applyAction(state, { type: 'newGame', mode: 'sharedPool' }, ctx())
      expect(state.turnEnergy).toBe(2)
      expect(state.log.at(-1)?.text).toBe('started a new game (take turns, 5 slots per row, 5 on the board, 2 energy each turn)')
      expect(applyAction(state, { type: 'newGame', mode: 'sharedPool', turnEnergy: 0 }, ctx()).turnEnergy).toBe(0)
      const quill: CharacterEdit = { name: 'Quill', role: 'Rogue', hp: 9, trait: '', abilities: [] }
      expect(applyAction(state, { type: 'loadCharacters', name: 'Set', characters: [quill] }, ctx()).turnEnergy).toBe(2)
    })

    it("gives every character on the board of the player whose turn comes that energy, in the turn line", () => {
      let { state, aldric, marla, grull, vex } = setup()
      state = run(state, ctx(), { type: 'setSetting', setting: 'rowCount', value: 3 }, { type: 'move', cardId: marla, to: 'p1.support' })
      state = energyEachTurn(state, 2)
      state = applyAction(state, { type: 'startTurns', first: 'p1' }, ctx())
      expect(state.log.at(-1)?.text).toBe('started counting turns. Turn 1: Josh (+2 energy: Aldric, Marla)')
      expect([aldric, marla, grull].map((id) => state.cards[id].energy)).toEqual([2, 2, 0])
      state = applyAction(state, { type: 'endTurn', turn: 1 }, ctx())
      expect(state.log.at(-1)?.text).toBe('ended their turn. Turn 2: Player 2 (+2 energy: Grull)')
      expect([aldric, grull, vex].map((id) => state.cards[id].energy)).toEqual([2, 2, 0])
      // A second press for the same turn gives nothing more.
      expect(applyAction(state, { type: 'endTurn', turn: 1 }, ctx())).toBe(state)
      // Setting the marker is a correction, not a turn passing.
      const set = applyAction(state, { type: 'setTurn', seat: 'p1', number: 5 }, ctx())
      expect(set.cards[aldric].energy).toBe(2)
      expect(set.log.at(-1)?.text).toBe('set the turn marker. Turn 5: Josh')
      // Nothing on the board: nothing to add to the line.
      const empty = applyAction(state, { type: 'move', cardId: aldric, to: 'p1.defeated' }, ctx())
      const marlaGone = applyAction(empty, { type: 'move', cardId: marla, to: 'p1.team' }, ctx())
      expect(applyAction(marlaGone, { type: 'endTurn', turn: 2 }, asP2).log.at(-1)?.text).toBe('ended their turn. Turn 3: Josh')
      // The other player's hidden team card is never touched or named.
      expect(viewFor(state, 'p1').log.every((entry) => !entry.text.includes('Vex'))).toBe(true)
    })
  })

  it('fills in both, off, for a game or undo snapshot saved before they existed', () => {
    const old = structuredClone(sharedGame()) as unknown as Record<string, unknown> & { rules: Record<string, boolean> }
    delete old.turnEnergy
    delete old.rules.defeatAtZero
    const state = upgradeGame(old as unknown as GameState)
    expect(state.turnEnergy).toBe(0)
    expect(state.rules.defeatAtZero).toBe(false)
    const current = energyEachTurn(defeatOn(sharedGame()), 1)
    expect(upgradeGame(current)).toBe(current)
  })
})

describe('game results', () => {
  const asP2 = ctx({ seat: 'p2' })
  const run = (state: GameState, at: ActionContext, ...actions: Action[]) =>
    actions.reduce((current, action) => applyAction(current, action, at), state)
  const record = (state: GameState, winner: unknown, at = ctx()) => applyAction(state, { type: 'recordResult', winner } as Action, at)
  /**
   * Josh: Aldric in his Vanguard, Marla in his (secret) team, Orrin in his secret Hand. Sam: Grull in
   * his Support row, Vex in his Defeated pile. Turn 3.
   */
  const setup = () => {
    let state = applyAction(sharedGame(), { type: 'setName', seat: 'p1', name: 'Josh' }, ctx())
    state = applyAction(state, { type: 'setName', seat: 'p2', name: 'Sam' }, asP2)
    state = run(state, ctx(), { type: 'setRule', rule: 'turnOrder', on: false }, { type: 'setSetting', setting: 'rowCount', value: 3 })
    state = applyAction(state, { type: 'setPile', pile: 'pile1', on: true, secret: true, name: 'Hand' }, ctx())
    const ids = Object.fromEntries(state.zones.pool.map((id) => [state.cards[id].defId, id]))
    state = run(
      state,
      ctx(),
      { type: 'move', cardId: ids.aldric, to: 'p1.vanguard' },
      { type: 'move', cardId: ids.marla, to: 'p1.team' },
      { type: 'move', cardId: ids.orrin, to: 'p1.team' },
      { type: 'move', cardId: ids.orrin, to: 'p1.pile1' },
    )
    state = run(
      state,
      asP2,
      { type: 'move', cardId: ids.grull, to: 'p2.support' },
      { type: 'move', cardId: ids.vex, to: 'p2.vanguard' },
      { type: 'move', cardId: ids.vex, to: 'p2.defeated' },
      { type: 'setTurn', seat: 'p2', number: 3 },
    )
    return state
  }

  it('records who won and what each side had on the board and in Defeated, by name, revealing nothing secret', () => {
    const before = setup()
    expect(before.results).toEqual([])
    const state = record(before, 'p1', ctx({ now: 9000 }))
    expect(state.results).toEqual([
      {
        n: before.nextId,
        at: 9000,
        mode: 'sharedPool',
        winner: 'p1',
        names: { p1: 'Josh', p2: 'Sam' },
        turn: 3,
        sides: { p1: { board: ['Aldric'], defeated: [] }, p2: { board: ['Grull'], defeated: ['Vex'] } },
      },
    ])
    expect(state.resultRecorded).toBe(true)
    expect(state.log.at(-1)?.text).toBe('recorded the result: Josh won')
    expect(viewFor(state, 'p2').results).toEqual(state.results)
    expect(viewFor(state, 'p2').log.at(-1)?.text).toBe('recorded the result: Josh won')
    expect(JSON.stringify(state.results)).not.toMatch(/Marla|Orrin/)
    // One action: undo (the state before it) has no result.
    expect(before.results).toEqual([])
    expect(record(sharedGame(), 'draw').results[0]).toMatchObject({ winner: 'draw', turn: null, sides: { p1: { board: [], defeated: [] } } })
  })

  it('keeps one result per game: recording again corrects it, and a new game or card set records a new one', () => {
    let state = record(setup(), 'p1')
    expect(record(state, 'p1')).toBe(state)
    state = record(state, 'draw', asP2)
    expect(state.results).toHaveLength(1)
    expect(state.results[0].winner).toBe('draw')
    expect(state.log.at(-1)).toMatchObject({ seat: 'p2', text: 'changed the result: a draw' })
    state = applyAction(state, { type: 'newGame', mode: 'ownDecks' }, ctx())
    expect(state.resultRecorded).toBe(false)
    expect(state.results).toHaveLength(1)
    state = record(state, 'p2')
    expect(state.results.map((result) => [result.mode, result.winner])).toEqual([['sharedPool', 'draw'], ['ownDecks', 'p2']])
    expect(state.log.at(-1)?.text).toBe('recorded the result: Sam won')
    const quill: CharacterEdit = { name: 'Quill', role: 'Rogue', hp: 9, trait: '', abilities: [] }
    const loaded = applyAction(state, { type: 'loadCharacters', name: 'Set', characters: [quill] }, ctx())
    expect(loaded.results).toEqual(state.results)
    expect(loaded.resultRecorded).toBe(false)
  })

  it(`keeps the last ${MAX_RESULTS}, dropping the oldest`, () => {
    let state = sharedGame()
    for (let i = 0; i < MAX_RESULTS + 5; i++) {
      state = record(applyAction(state, { type: 'newGame', mode: 'sharedPool' }, ctx()), 'p1', ctx({ now: i }))
    }
    expect(state.results).toHaveLength(MAX_RESULTS)
    expect(state.results[0].at).toBe(5)
    // Recording again still corrects this game's, the newest.
    state = record(state, 'p2')
    expect(state.results).toHaveLength(MAX_RESULTS)
    expect(state.results.at(-1)?.winner).toBe('p2')
    expect(state.results[0].at).toBe(5)
  })

  it('changes nothing when the same winner is recorded again, even after names or cards changed', () => {
    let state = record(setup(), 'p1', ctx({ now: 5000 }))
    const stored = state.results[0]
    const [aldric] = state.zones['p1.vanguard']
    const changed = run(
      state,
      ctx({ now: 6000 }),
      { type: 'setName', seat: 'p1', name: 'Pat' },
      { type: 'move', cardId: aldric, to: 'p1.defeated' },
      { type: 'setTurn', seat: 'p1', number: 7 },
    )
    // No new names, time, cards, log line or undo step.
    expect(record(changed, 'p1', ctx({ now: 7000 }))).toBe(changed)
    expect(changed.results[0]).toEqual(stored)
    // Another winner still corrects it, with the table as it is now.
    state = record(changed, 'p2', ctx({ now: 8000 }))
    expect(state.results).toHaveLength(1)
    expect(state.results[0]).toMatchObject({ at: 8000, winner: 'p2', names: { p1: 'Pat' }, turn: 7, sides: { p1: { board: [], defeated: ['Aldric'] } } })
  })

  it('numbers each game, and a new game, card set or scenario is the next number', () => {
    let state = sharedGame()
    expect(state.gameNumber).toBe(1)
    // Results and moves are part of this game.
    state = run(record(state, 'p1'), ctx(), { type: 'removeLastResult' }, { type: 'clearResults' }, { type: 'setName', seat: 'p1', name: 'Pat' })
    expect(state.gameNumber).toBe(1)
    state = applyAction(state, { type: 'newGame', mode: 'ownDecks' }, ctx())
    expect(state.gameNumber).toBe(2)
    const quill: CharacterEdit = { name: 'Quill', role: 'Rogue', hp: 9, trait: '', abilities: [] }
    state = applyAction(state, { type: 'loadCharacters', name: 'Set', characters: [quill] }, ctx())
    expect(state.gameNumber).toBe(3)
    state = applyAction(state, { type: 'loadScenario', scenario: scenarioFromState(setup(), 'x')! }, ctx())
    expect(state.gameNumber).toBe(4)
    // Not secret: both players see it.
    expect(viewFor(state, 'p2').gameNumber).toBe(4)
  })

  it('refuses a result meant for another game, so a late correction never lands on a new one', () => {
    let state = record(setup(), 'p1')
    state = applyAction(state, { type: 'newGame', mode: 'sharedPool' }, asP2)
    // Sent as a correction of game 1, arriving after game 2 started.
    const late = applyAction(state, { type: 'recordResult', winner: 'p2', gameNumber: 1 }, ctx())
    expect(late).toBe(state)
    expect(late.results.map((result) => result.winner)).toEqual(['p1'])
    expect(late.resultRecorded).toBe(false)
    // Meant for this game, it records.
    state = applyAction(state, { type: 'recordResult', winner: 'p2', gameNumber: 2 }, ctx())
    expect(state.results.map((result) => result.winner)).toEqual(['p1', 'p2'])
  })

  it('brings back the old game number when a new game is undone', () => {
    const before = record(setup(), 'p1')
    const after = applyAction(before, { type: 'newGame', mode: 'sharedPool' }, ctx())
    const undone = restoreSnapshot(after, before)
    expect(undone.gameNumber).toBe(1)
    expect(undone.resultRecorded).toBe(true)
    // A correction for the restored game is its own again.
    expect(applyAction(undone, { type: 'recordResult', winner: 'draw', gameNumber: 1 }, ctx()).results.at(-1)?.winner).toBe('draw')
  })

  it('S4: never hands out an abandoned game\'s number again: undo then a new game takes the next unused one', () => {
    const before = setup()
    const second = applyAction(before, { type: 'newGame', mode: 'sharedPool' }, ctx())
    expect(second.gameNumber).toBe(2)
    const undone = restoreSnapshot(second, before)
    expect(undone.gameNumber).toBe(1)
    // A different game started after the undo is not game 2 again.
    const replacement = applyAction(undone, { type: 'newGame', mode: 'sharedPool' }, ctx())
    expect(replacement.gameNumber).toBe(3)
    // So a result or a tap meant for the abandoned game 2 can't land on it.
    expect(applyAction(replacement, { type: 'recordResult', winner: 'p1', gameNumber: 2 }, ctx())).toBe(replacement)
    // The same holds for a card set and a scenario.
    const quill: CharacterEdit = { name: 'Quill', role: 'Rogue', hp: 9, trait: '', abilities: [] }
    const set = applyAction(undone, { type: 'loadCharacters', name: 'Set', characters: [quill] }, ctx())
    expect(set.gameNumber).toBe(3)
    const loaded = applyAction(undone, { type: 'loadScenario', scenario: scenarioFromState(setup(), 'x')! }, ctx())
    expect(loaded.gameNumber).toBe(3)
  })

  it('S4: a game stored before the counter counts on from its own number', () => {
    const old = structuredClone(setup()) as Partial<GameState>
    old.gameNumber = 4
    delete old.lastGameNumber
    const state = upgradeGame(old as GameState)
    expect(state.lastGameNumber).toBe(4)
    expect(applyAction(state, { type: 'newGame', mode: 'sharedPool' }, ctx()).gameNumber).toBe(5)
  })

  it('records a first result for a stored game that says one is recorded but has none', () => {
    const corrupt = { ...setup(), resultRecorded: true }
    const state = record(corrupt, 'p2')
    expect(state.results).toHaveLength(1)
    expect(state.log.at(-1)?.text).toBe('recorded the result: Sam won')
  })

  it('takes back the last result or clears them all, and refuses a bad winner', () => {
    let state = record(applyAction(record(setup(), 'p1'), { type: 'newGame', mode: 'sharedPool' }, ctx()), 'p2')
    state = applyAction(state, { type: 'removeLastResult' }, asP2)
    expect(state.results.map((result) => result.winner)).toEqual(['p1'])
    expect(state.resultRecorded).toBe(false)
    expect(state.log.at(-1)).toMatchObject({ seat: 'p2', text: 'removed the last result (Sam won)' })
    // This game has no result now, so recording adds one again.
    expect(record(state, 'draw').results).toHaveLength(2)
    state = applyAction(record(state, 'draw'), { type: 'clearResults' }, ctx())
    expect(state.results).toEqual([])
    expect(state.resultRecorded).toBe(false)
    expect(state.log.at(-1)?.text).toBe('cleared 2 results')
    expect(applyAction(state, { type: 'clearResults' }, ctx())).toBe(state)
    expect(applyAction(state, { type: 'removeLastResult' }, ctx())).toBe(state)
    for (const winner of ['p3', 'toString', undefined, null]) expect(record(state, winner)).toBe(state)
  })

  it('refuses to clear results the player did not see when they confirmed', () => {
    // Josh confirms Clear all for one result, but Sam's new result reaches the room first.
    const one = record(setup(), 'p1', ctx({ now: 5000 }))
    const seen = seenResults(one.results)
    expect(seen).toEqual({ count: 1, newest: one.results[0].n })
    const two = record(applyAction(one, { type: 'newGame', mode: 'sharedPool' }, asP2), 'p2', ctx({ seat: 'p2', now: 6000 }))
    expect(applyAction(two, { type: 'clearResults', seen }, ctx())).toBe(two)
    // A correction keeps the count, but is still a result they did not see.
    const corrected = record(one, 'draw', ctx({ seat: 'p2', now: 6000 }))
    expect(applyAction(corrected, { type: 'clearResults', seen }, ctx())).toBe(corrected)
    // At the cap a new result keeps the count too: the newest number tells them apart.
    let full = sharedGame()
    for (let i = 0; i < MAX_RESULTS; i++) full = record(applyAction(full, { type: 'newGame', mode: 'sharedPool' }, ctx()), 'p1', ctx({ now: i }))
    const fullSeen = seenResults(full.results)
    full = record(applyAction(full, { type: 'newGame', mode: 'sharedPool' }, ctx()), 'p2', ctx({ now: 99 }))
    expect(full.results).toHaveLength(MAX_RESULTS)
    expect(applyAction(full, { type: 'clearResults', seen: fullSeen }, ctx())).toBe(full)
    // What they saw is what the table has: it clears. Without `seen` (an older client) it clears too.
    expect(applyAction(one, { type: 'clearResults', seen }, ctx()).results).toEqual([])
    expect(applyAction(two, { type: 'clearResults' }, ctx()).results).toEqual([])
  })

  it('removes one result for a double tap on Remove last, not two', () => {
    let state = record(setup(), 'p1', ctx({ now: 5000 }))
    state = record(applyAction(state, { type: 'newGame', mode: 'sharedPool' }, ctx()), 'p2', ctx({ now: 6000 }))
    const seen = seenResults(state.results)
    // Both taps were sent with the list as it was before the first one's answer.
    const once = applyAction(state, { type: 'removeLastResult', seen }, ctx())
    expect(once.results.map((result) => result.winner)).toEqual(['p1'])
    expect(applyAction(once, { type: 'removeLastResult', seen }, ctx())).toBe(once)
    // A tap made after the answer is a real second removal.
    expect(applyAction(once, { type: 'removeLastResult', seen: seenResults(once.results) }, ctx()).results).toEqual([])
    // An older client without `seen` still removes.
    expect(applyAction(once, { type: 'removeLastResult' }, ctx()).results).toEqual([])
  })

  it('tells a result from its correction or a newer one in the same millisecond', () => {
    // The room's clock stands still while it handles messages back to back.
    const same = ctx({ now: 5000 })
    const won = record(setup(), 'p1', same)
    const seen = seenResults(won.results)
    const draw = record(won, 'draw', ctx({ seat: 'p2', now: 5000 }))
    expect(draw.results[0].at).toBe(won.results[0].at)
    expect(draw.results[0].n).not.toBe(won.results[0].n)
    expect(applyAction(draw, { type: 'clearResults', seen }, same)).toBe(draw)
    expect(applyAction(draw, { type: 'removeLastResult', seen }, same)).toBe(draw)
    // At the cap, every result in the same millisecond: a new one still gets through no request made before it.
    let full = sharedGame()
    for (let i = 0; i < MAX_RESULTS; i++) full = record(applyAction(full, { type: 'newGame', mode: 'sharedPool' }, same), 'p1', same)
    const fullSeen = seenResults(full.results)
    const more = record(applyAction(full, { type: 'newGame', mode: 'sharedPool' }, same), 'p2', same)
    expect(seenResults(more.results).count).toBe(fullSeen.count)
    expect(applyAction(more, { type: 'clearResults', seen: fullSeen }, same)).toBe(more)
    expect(applyAction(more, { type: 'removeLastResult', seen: fullSeen }, same)).toBe(more)
  })

  it('numbers results from the card id counter, which undo never takes back', () => {
    const before = setup()
    const won = record(before, 'p1')
    expect(won.results[0].n).toBe(before.nextId)
    expect(won.nextId).toBe(before.nextId + 1)
    // Undone and recorded again: the same winner, the same time, but not the same result.
    const again = record(restoreSnapshot(won, before), 'p1')
    expect(again.results[0].n).not.toBe(won.results[0].n)
    expect(applyAction(again, { type: 'clearResults', seen: seenResults(won.results) }, ctx())).toBe(again)
  })

  it('numbers results stored before they had numbers below any new one', () => {
    const stored = record(record(applyAction(record(setup(), 'p1'), { type: 'newGame', mode: 'sharedPool' }, ctx()), 'p2'), 'draw')
    const old = structuredClone(stored) as unknown as { results: Record<string, unknown>[] }
    for (const result of old.results) delete result.n
    const state = upgradeGame(old as unknown as GameState)
    expect(state.results.map((result) => result.n)).toEqual([0, 0])
    expect(upgradeGame(state)).toBe(state)
    // Card ids start at 1, so a result recorded from now on never has 0.
    const corrected = record(state, 'p1')
    expect(corrected.results.at(-1)!.n).toBeGreaterThan(0)
    expect(applyAction(corrected, { type: 'clearResults', seen: seenResults(state.results) }, ctx())).toBe(corrected)
    // What the player saw of the upgraded list still clears it.
    expect(applyAction(state, { type: 'clearResults', seen: seenResults(state.results) }, ctx()).results).toEqual([])
  })

  it('keeps a corrected unnumbered result distinct from its saved Undo snapshot', () => {
    const won = record(setup(), 'p1')
    const draw = record(won, 'draw')
    const storedWithoutNumbers = (game: GameState) => {
      const old = structuredClone(game)
      for (const result of old.results) Reflect.deleteProperty(result, 'n')
      return upgradeGame(old)
    }
    const live = storedWithoutNumbers(draw)
    const seen = seenResults(live.results)
    const restored = restoreSnapshot(live, storedWithoutNumbers(won))
    expect(seen).toMatchObject({ count: 1, newest: 0 })
    expect(seenResults(restored.results)).toMatchObject({ count: 1, newest: 0 })
    for (const type of ['clearResults', 'removeLastResult'] as const) {
      expect(applyAction(restored, { type, seen }, ctx())).toBe(restored)
      expect(applyAction(restored, { type, seen: { count: 1, newest: 0 } }, ctx())).toBe(restored)
      expect(applyAction(restored, { type, seen: seenResults(restored.results) }, ctx()).results).toEqual([])
    }
  })

  it('fills in no results for a game or undo snapshot saved before they existed', () => {
    const old = structuredClone(sharedGame()) as unknown as Record<string, unknown>
    delete old.results
    delete old.resultRecorded
    delete old.gameNumber
    const state = upgradeGame(old as unknown as GameState)
    expect(state).toMatchObject({ results: [], resultRecorded: false, gameNumber: 1 })
    const current = record(sharedGame(), 'p1')
    expect(upgradeGame(current)).toBe(current)
  })

  describe('resultStats', () => {
    const result = (winner: 'p1' | 'p2' | 'draw', p1: string[], p2: string[], defeated: string[] = [], names = { p1: 'Josh', p2: 'Sam' }): GameResult => ({
      n: 0,
      at: 0,
      mode: 'sharedPool',
      winner,
      names,
      turn: null,
      sides: { p1: { board: p1, defeated }, p2: { board: p2, defeated: [] } },
    })

    it('counts games, wins, losses, draws and defeats per character, and wins per seat and name', () => {
      const stats = resultStats([
        result('p1', ['Aldric', 'Marla'], ['Grull'], ['Vex', 'Vex']),
        result('p2', ['Aldric'], ['Aldric', 'Grull']),
        result('draw', [], ['Marla']),
        result('p1', ['Aldric'], [], [], { p1: 'Sam', p2: 'Josh' }),
      ])
      expect(stats).toMatchObject({ games: 4, draws: 1, winsBySeat: { p1: 2, p2: 1 } })
      expect(stats.winsByName).toEqual([
        { name: 'Sam', wins: 2 },
        { name: 'Josh', wins: 1 },
      ])
      expect(stats.characters).toEqual([
        // A mirror match counts for both sides: a win and a loss.
        { name: 'Aldric', games: 4, wins: 3, losses: 1, draws: 0, defeated: 0 },
        { name: 'Grull', games: 2, wins: 1, losses: 1, draws: 0, defeated: 0 },
        { name: 'Marla', games: 2, wins: 1, losses: 0, draws: 1, defeated: 0 },
        // Two copies defeated in one game: one game, two defeats.
        { name: 'Vex', games: 1, wins: 1, losses: 0, draws: 0, defeated: 2 },
      ])
    })

    it('is empty with no results, and copes with names like __proto__', () => {
      expect(resultStats([])).toEqual({ games: 0, draws: 0, winsBySeat: { p1: 0, p2: 0 }, winsByName: [], characters: [] })
      const stats = resultStats([result('p1', ['__proto__', 'constructor'], [], [], { p1: '__proto__', p2: 'x' })])
      expect(stats.characters.map((c) => c.name)).toEqual(['__proto__', 'constructor'])
      expect(stats.winsByName).toEqual([{ name: '__proto__', wins: 1 }])
    })
  })
})

describe('ids that are not own keys', () => {
  it('ignores inherited names like toString and constructor', () => {
    const state = sharedGame()
    const def: CharacterEdit = { name: 'X', role: 'Mage', hp: 5, trait: '', abilities: [] }
    for (const id of ['toString', 'constructor', '__proto__']) {
      expect(applyAction(state, { type: 'editCharacter', defId: id, def }, ctx())).toBe(state)
      expect(applyAction(state, { type: 'removeCharacter', defId: id }, ctx())).toBe(state)
      expect(applyAction(state, { type: 'adjustHp', cardId: id, delta: -1 }, ctx())).toBe(state)
      expect(applyAction(state, { type: 'adjustEnergy', cardId: id, delta: 1 }, ctx())).toBe(state)
      expect(applyAction(state, { type: 'move', cardId: id, to: 'p1.team' }, ctx())).toBe(state)
      expect(applyAction(state, { type: 'adjustMarker', cardId: firstPoolCard(state), markerId: id, delta: 1 }, ctx())).toBe(state)
      expect(applyAction(state, { type: 'removeMarkerType', markerId: id }, ctx())).toBe(state)
      expect(applyAction(state, { type: 'removeTracker', trackerId: id }, ctx())).toBe(state)
      expect(applyAction(state, { type: 'adjustTracker', trackerId: id, side: 'p1', delta: 1 }, ctx())).toBe(state)
    }
  })
})

describe('mergeCharacterEdit', () => {
  const original: CharacterEdit = { name: 'Aldric', role: 'Knight', hp: 12, trait: 'Old.', abilities: [{ name: 'Strike', cost: 0, text: 'Hit.' }] }

  it("keeps someone else's change to a field this player left alone", () => {
    const current = { ...original, role: 'Paladin', abilities: [] }
    const edit = { ...original, hp: 14 }
    expect(mergeCharacterEdit(original, edit, current)).toEqual({ ...original, role: 'Paladin', hp: 14, abilities: [] })
  })

  it("lets this player's change win on a field both changed", () => {
    const current = { ...original, name: 'Sir Aldric' }
    const edit = { ...original, name: 'Aldric the Bold', abilities: [{ name: 'Cleave', cost: 1, text: 'Hit two.' }] }
    expect(mergeCharacterEdit(original, edit, current)).toEqual(edit)
  })
})

describe('layout', () => {
  const asP2 = ctx({ seat: 'p2' })
  const run = (state: GameState, at: ActionContext, ...actions: Action[]) =>
    actions.reduce((current, action) => applyAction(current, action, at), state)
  /** Josh and Sam, with the turn order off so either can draft at any time. */
  const named = (mode: 'sharedPool' | 'drawKeep' | 'ownDecks' = 'sharedPool') => {
    let state = createGame(SAMPLE_CHARACTERS, { mode }, () => 0)
    state = applyAction(state, { type: 'setName', seat: 'p1', name: 'Josh' }, ctx())
    state = applyAction(state, { type: 'setName', seat: 'p2', name: 'Sam' }, asP2)
    return applyAction(state, { type: 'setRule', rule: 'turnOrder', on: false }, ctx())
  }
  const setRows = (state: GameState, value: number, at = ctx()) => applyAction(state, { type: 'setSetting', setting: 'rowCount', value }, at)
  const pileOn = (state: GameState, secret: boolean, name = 'Hand', at = ctx()) =>
    applyAction(state, { type: 'setPile', pile: 'pile1', on: true, secret, name }, at)
  const hidden = (state: GameState, viewer: 'p1' | 'p2', cardId: string) => viewFor(state, viewer).cards[cardId].hidden === true
  const lastText = (state: GameState, viewer: 'p1' | 'p2') => viewFor(state, viewer).log.at(-1)?.text

  it('starts as the table always was: two rows, the first names and no extra piles', () => {
    const state = sharedGame()
    expect(state).toMatchObject({ rowCount: 2, zoneNames: DEFAULT_ZONE_NAMES, piles: DEFAULT_PILES })
    expect(seatLayout(state, 'p1')).toEqual({
      rows: [
        { id: 'p1.vanguard', kind: 'vanguard', name: 'Vanguard', secret: false },
        { id: 'p1.rearguard', kind: 'rearguard', name: 'Rearguard', secret: false },
      ],
      piles: [],
    })
    expect(sharedPiles(state)).toEqual([])
    expect(ROW_COUNT_CHOICES).toEqual([1, 2, 3])
    expect(LAYOUT_LIMITS).toMatchObject({ rows: 3, seatPiles: 2, sharedPiles: 2 })
    for (const zone of ['p1.support', 'p1.pile1', 'p2.pile2', 'sharedPile1'] as const) {
      expect(zoneInUse(state, zone)).toBe(false)
      expect(canUseZone(state, zone, 'p1')).toBe(false)
      expect(applyAction(state, { type: 'move', cardId: firstPoolCard(state), to: zone }, ctx())).toBe(state)
    }
  })

  describe('names', () => {
    it('renames a zone everywhere it is printed, on both sides', () => {
      let state = applyAction(named(), { type: 'renameZone', kind: 'rearguard', name: ' Bench ' }, asP2)
      expect(state.log.at(-1)).toMatchObject({ seat: 'p2', text: 'renamed Rearguard to Bench' })
      expect(seatLayout(state, 'p2').rows.map((row) => row.name)).toEqual(['Vanguard', 'Bench'])
      const cardId = firstPoolCard(state)
      state = applyAction(state, { type: 'move', cardId, to: 'p1.rearguard' }, ctx())
      expect(state.log.at(-1)?.text).toBe(`drafted ${cardName(state, cardId)} into Josh's Bench slot 1`)
      state = applyAction(state, { type: 'pickAtRandom', from: 'p1' }, ctx())
      expect(state.log.at(-1)?.text).toBe(`picked at random: ${cardName(state, cardId)} (Josh's Bench)`)
      expect(zoneLabel(state, 'p2.rearguard')).toBe("Sam's Bench")
    })

    it('uses a chosen name as written in running text, and keeps the first names in lower case', () => {
      let state = run(named(), ctx(), { type: 'renameZone', kind: 'pool', name: 'Market' }, { type: 'renameZone', kind: 'team', name: 'Squad' })
      const cardId = firstPoolCard(state)
      state = applyAction(state, { type: 'move', cardId, to: 'p1.team' }, ctx())
      state = applyAction(state, { type: 'move', cardId, to: 'pool' }, ctx())
      expect(state.log.at(-1)?.text).toBe(`put ${cardName(state, cardId)} back in the Market`)
      const quill: CharacterEdit = { name: 'Quill', role: 'Rogue', hp: 9, trait: '', abilities: [] }
      expect(applyAction(state, { type: 'addCharacter', def: quill, to: 'team' }, ctx()).log.at(-1)?.text).toBe('added Quill to their Squad')
      expect(applyAction(state, { type: 'addCharacter', def: quill, to: 'reserve' }, ctx()).log.at(-1)?.text).toBe('added Quill to the Market')
      let decks = applyAction(named('ownDecks'), { type: 'renameZone', kind: 'deck', name: 'Library' }, ctx())
      expect(applyAction(decks, { type: 'addCharacter', def: quill, to: 'reserve' }, ctx()).log.at(-1)?.text).toBe("added Quill to each player's Library")
      expect(applyAction(decks, { type: 'addCharacter', def: quill, to: 'team' }, ctx()).log.at(-1)?.text).toBe(
        "added Quill to their team, and one to Sam's Library",
      )
      decks = applyAction(decks, { type: 'draw', seat: 'p1', count: 1 }, ctx())
      decks = applyAction(decks, { type: 'move', cardId: decks.zones['p1.team'][0], to: 'p1.deck' }, ctx())
      expect(decks.log.at(-1)?.text).toMatch(/^put .+ back in their Library$/)
      // In draw & keep a player's deck is their own pool, by the pool's name.
      const keep = applyAction(named('drawKeep'), { type: 'renameZone', kind: 'pool', name: 'Market' }, ctx())
      expect(zoneLabel(keep, 'p2.deck')).toBe("Sam's Market")
      expect(zoneLabel(named('drawKeep'), 'p2.deck')).toBe("Sam's pool")
    })

    it("calls a draw & keep deck by the pool's name in every helper, and the reserve by its game's name", () => {
      const keep = applyAction(named('drawKeep'), { type: 'renameZone', kind: 'pool', name: 'Market' }, ctx())
      expect(zoneName(keep, 'p1.deck')).toBe('Market')
      expect(zoneLabel(keep, 'p1.deck')).toBe("Josh's Market")
      expect(reserveWord(keep)).toBe('Market')
      expect(zoneName(named('drawKeep'), 'p1.deck')).toBe('Pool')
      expect(zoneLabel(named('drawKeep'), 'p1.deck')).toBe("Josh's pool")
      expect(reserveWord(named('drawKeep'))).toBe('pool')
      // An own-deck game's deck is a deck, by the deck's name; the shared pool by the pool's.
      const decks = applyAction(named('ownDecks'), { type: 'renameZone', kind: 'pool', name: 'Market' }, ctx())
      expect(zoneName(decks, 'p1.deck')).toBe('Deck')
      expect(zoneLabel(decks, 'p1.deck')).toBe("Josh's Deck")
      expect(reserveWord(decks)).toBe('deck')
      expect(reserveWord(applyAction(decks, { type: 'renameZone', kind: 'deck', name: 'Library' }, ctx()))).toBe('Library')
      expect(zoneName(keep, 'pool')).toBe('Market')
      expect(reserveWord(applyAction(named(), { type: 'renameZone', kind: 'pool', name: 'Market' }, ctx()))).toBe('Market')
    })

    it('refuses a bad, taken (in any case) or unchanged name, or an unknown kind, and allows a change of case', () => {
      const state = named()
      const rename = (kind: string, name: unknown) => applyAction(state, { type: 'renameZone', kind, name } as unknown as Action, ctx())
      for (const [kind, name] of [
        ['rearguard', '  '],
        ['rearguard', 'x'.repeat(LAYOUT_LIMITS.name + 1)],
        ['rearguard', 'vanguard'],
        ['pile1', 'TEAM'],
        ['rearguard', 'Rearguard'],
        ['board', 'Bench'],
        ['toString', 'Bench'],
        ['rearguard', 7],
      ]) {
        expect(rename(kind as string, name)).toBe(state)
      }
      expect(rename('rearguard', 'REARGUARD').zoneNames.rearguard).toBe('REARGUARD')
      expect(rename('rearguard', 'x'.repeat(LAYOUT_LIMITS.name)).zoneNames.rearguard).toHaveLength(LAYOUT_LIMITS.name)
    })
  })

  describe('rows', () => {
    it('rejects a row removal if its per-seat counts or game changed, including after an empty preview', () => {
      const empty = setRows(named(), 3)
      const [a, b] = empty.zones.pool
      const filled = applyAction(empty, { type: 'move', cardId: a, to: 'p1.support' }, ctx())
      const remove = (state: GameState) => ({ type: 'setSetting', setting: 'rowCount', value: 2, seen: seenRowChange(state, 2) }) satisfies Action
      expect(applyAction(filled, remove(empty), asP2)).toBe(filled)
      expect(applyAction(filled, remove(filled), asP2).zones['p1.team']).toEqual([a])
      const shifted = run(filled, asP2, { type: 'move', cardId: b, to: 'p2.support' })
      const sameTotal = applyAction(shifted, { type: 'move', cardId: a, to: 'p1.team' }, ctx())
      expect(seenRowChange(sameTotal, 2)).toMatchObject({ p1: 0, p2: 1 })
      expect(applyAction(sameTotal, remove(filled), asP2)).toBe(sameTotal)
      const newGame = applyAction(empty, { type: 'newGame', mode: 'sharedPool' }, ctx())
      expect(applyAction(newGame, remove(empty), asP2)).toBe(newGame)
    })

    it('uses a third row like the others: slots, the limit, swaps and the random pick', () => {
      let state = setRows(named(), 3)
      expect(state.log.at(-1)?.text).toBe('set the board to 3 rows')
      expect(seatLayout(state, 'p1').rows.map((row) => row.id)).toEqual(['p1.vanguard', 'p1.rearguard', 'p1.support'])
      const [a, b] = state.zones.pool
      state = applyAction(state, { type: 'move', cardId: a, to: 'p1.support', slot: 2 }, ctx())
      expect(state.log.at(-1)?.text).toBe(`drafted ${cardName(state, a)} into Josh's Support slot 3`)
      state = applyAction(state, { type: 'move', cardId: b, to: 'p1.rearguard', slot: 0 }, ctx())
      expect(boardCount(state, 'p1')).toBe(2)
      expect(applyAction(state, { type: 'pickAtRandom', from: 'p1' }, ctx({ random: () => 0.99 })).lastRandom?.cardId).toBe(a)
      state = applyAction(state, { type: 'move', cardId: a, to: 'p1.rearguard', slot: 0 }, ctx())
      expect(cardInSlot(state, 'p1.rearguard', 0)).toBe(a)
      expect(cardInSlot(state, 'p1.support', 2)).toBe(b)
      state = applyAction(state, { type: 'setSetting', setting: 'boardLimit', value: 2 }, ctx())
      expect(boardFull(state, 'p1')).toBe(true)
      expect(applyAction(state, { type: 'move', cardId: firstPoolCard(state), to: 'p1.support' }, ctx())).toBe(state)
      // A smaller row count still packs and benches by slot inside the rows in use.
      expect(applyAction(state, { type: 'setSetting', setting: 'slotsPerRow', value: 1 }, ctx()).zones['p1.team']).toEqual([])
    })

    it('with one row, refuses the Rearguard, even straight from the draft, and counts and picks only the one row', () => {
      let state = setRows(named(), 1)
      expect(state.log.at(-1)?.text).toBe('set the board to 1 row')
      expect(seatLayout(state, 'p1').rows.map((row) => row.kind)).toEqual(['vanguard'])
      const cardId = firstPoolCard(state)
      expect(applyAction(state, { type: 'move', cardId, to: 'p1.rearguard' }, ctx())).toBe(state)
      state = applyAction(state, { type: 'move', cardId, to: 'p1.vanguard', slot: 0 }, ctx())
      expect(applyAction(state, { type: 'move', cardId, to: 'p1.rearguard', slot: 0 }, ctx())).toBe(state)
      expect(boardCount(state, 'p1')).toBe(1)
      expect(applyAction(state, { type: 'pickAtRandom', from: 'both' }, ctx()).lastRandom?.cardId).toBe(cardId)
    })

    it("mid-game, sends cards in a row taken away to their owner's team in slot order, named to both", () => {
      let state = setRows(named(), 3)
      const [a, b, c, d] = state.zones.pool
      state = run(
        state,
        ctx(),
        { type: 'move', cardId: a, to: 'p1.vanguard', slot: 0 },
        { type: 'move', cardId: b, to: 'p1.rearguard', slot: 3 },
        { type: 'move', cardId: c, to: 'p1.rearguard', slot: 1 },
        { type: 'move', cardId: d, to: 'p1.support', slot: 0 },
      )
      state = setRows(state, 1, asP2)
      expect(state.zones['p1.vanguard']).toEqual([a])
      expect(state.zones['p1.rearguard']).toEqual([])
      expect(state.zones['p1.support']).toEqual([])
      expect(state.zones['p1.team']).toEqual([c, b, d])
      expect([b, c, d].every((id) => state.cards[id].slot === undefined)).toBe(true)
      expect(boardCount(state, 'p1')).toBe(1)
      const names = [c, b, d].map((id) => `${cardName(state, id)} to Josh's Team`).join(', ')
      const text = `set the board to 1 row (row taken away: moved ${names})`
      expect(lastText(state, 'p1')).toBe(text)
      expect(lastText(state, 'p2')).toBe(text)
      expect(hidden(state, 'p2', b)).toBe(true)
      // Not a draft pick: nobody is moved to the battle.
      expect(state.players.p1.screen).toBe('draft')
      // Back to two rows: an empty Rearguard.
      expect(setRows(state, 2).zones['p1.rearguard']).toEqual([])
    })

    it('is kept by a new game and a card set, set by a new game, and refused out of range', () => {
      let state = setRows(named(), 3)
      state = applyAction(state, { type: 'newGame', mode: 'sharedPool' }, ctx())
      expect(state.rowCount).toBe(3)
      expect(state.log.at(-1)?.text).toBe('started a new game (take turns, 5 slots per row, 5 on the board, 3 rows)')
      state = applyAction(state, { type: 'newGame', mode: 'sharedPool', rowCount: 1 }, ctx())
      expect(state.rowCount).toBe(1)
      const quill: CharacterEdit = { name: 'Quill', role: 'Rogue', hp: 9, trait: '', abilities: [] }
      expect(applyAction(state, { type: 'loadCharacters', name: 'Set', characters: [quill] }, ctx()).rowCount).toBe(1)
      for (const value of [0, 4, 1.5, null]) expect(setRows(state, value as number)).toBe(state)
      expect(applyAction(state, { type: 'newGame', mode: 'sharedPool', rowCount: 4 }, ctx()).rowCount).toBe(1)
    })
  })

  describe('extra piles', () => {
    it('sets one pile field at a time and refuses to empty a pile whose setup or counts changed', () => {
      const empty = pileOn(named(), true)
      const [a, b] = empty.zones.pool
      const filled = applyAction(empty, { type: 'move', cardId: a, to: 'p1.pile1' }, ctx())
      const open = (state: GameState) => ({ type: 'setPile', pile: 'pile1', secret: false, seen: seenPileChange(state, 'pile1', { secret: false }) }) satisfies Action
      expect(applyAction(filled, open(empty), asP2)).toBe(filled)
      const shifted = applyAction(filled, { type: 'move', cardId: b, to: 'p2.pile1' }, asP2)
      const sameTotal = applyAction(shifted, { type: 'move', cardId: a, to: 'p1.team' }, ctx())
      expect(applyAction(sameTotal, open(filled), asP2)).toBe(sameTotal)
      const opened = applyAction(filled, open(viewFor(filled, 'p2')), asP2)
      expect(opened.piles.pile1).toEqual({ on: true, secret: false })
      expect(opened.zones['p1.team']).toEqual([a])
      // Switching it off does not undo someone else's privacy change.
      expect(applyAction(opened, { type: 'setPile', pile: 'pile1', on: false }, ctx()).piles.pile1).toEqual({ on: false, secret: false })
      expect(applyAction(opened, { type: 'setPile', pile: 'pile1', on: false, seen: seenPileChange(filled, 'pile1', { on: false }) }, ctx())).toBe(opened)
    })

    it('cannot drop a card from a pile once removal sent that card back to the team', () => {
      const state = pileOn(named(), false)
      const cardId = firstPoolCard(state)
      const filled = applyAction(state, { type: 'move', cardId, from: 'pool', to: 'p1.pile1' }, ctx())
      const drop = { type: 'move', cardId, from: 'p1.pile1', to: 'p1.vanguard' } satisfies Action
      expect(applyAction(filled, drop, ctx()).zones['p1.vanguard']).toEqual([cardId])
      const off = applyAction(filled, { type: 'setPile', pile: 'pile1', on: false }, asP2)
      expect(off.zones['p1.team']).toEqual([cardId])
      expect(applyAction(off, drop, ctx())).toBe(off)
    })

    it('switches a pile on for each player, with a name and visibility, and lists it for the UI', () => {
      const state = pileOn(named(), true, ' Hand ')
      expect(state.piles.pile1).toEqual({ on: true, secret: true })
      expect(state.log.at(-1)?.text).toBe('renamed Pile 1 to Hand, added Hand for each player (secret)')
      for (const seat of SEATS) {
        expect(seatLayout(state, seat).piles).toEqual([{ id: `${seat}.pile1`, kind: 'pile1', name: 'Hand', secret: true }])
      }
      const open = applyAction(named(), { type: 'setPile', pile: 'pile2', on: true, secret: false }, ctx())
      expect(open.log.at(-1)?.text).toBe('added Pile 2 for each player (open)')
      const shared = applyAction(named(), { type: 'setPile', pile: 'sharedPile1', on: true, name: 'Graveyard' }, ctx())
      expect(shared.log.at(-1)?.text).toBe('renamed Shared pile 1 to Graveyard, added the shared pile Graveyard')
      expect(sharedPiles(shared)).toEqual([{ id: 'sharedPile1', kind: 'sharedPile1', name: 'Graveyard', secret: false }])
    })

    it('refuses a shared secret pile, a taken or bad name, an unknown pile or a change that changes nothing', () => {
      const state = pileOn(named(), true)
      const set = (action: object) => applyAction(state, { type: 'setPile', ...action } as unknown as Action, ctx())
      expect(set({ pile: 'sharedPile1', on: true, secret: true })).toBe(state)
      expect(set({ pile: 'pile2', on: true, name: 'hand' })).toBe(state)
      expect(set({ pile: 'pile2', on: true, name: 'Team' })).toBe(state)
      expect(set({ pile: 'pile2', on: true, name: '' })).toBe(state)
      expect(set({ pile: 'pile3', on: true })).toBe(state)
      expect(set({ pile: 'pile2', on: 'yes' })).toBe(state)
      expect(set({ pile: 'pile2', on: true, secret: 'yes' })).toBe(state)
      expect(set({ pile: 'pile1', on: true })).toBe(state)
      expect(set({ pile: 'pile1', on: true, secret: true, name: 'Hand' })).toBe(state)
      // While off, it can still be named and made secret, ready for later.
      const ready = set({ pile: 'pile2', on: false, secret: true, name: 'Vault' })
      expect(ready.piles.pile2).toEqual({ on: false, secret: true })
      expect(ready.log.at(-1)?.text).toBe('renamed Pile 2 to Vault, made Vault secret')
    })

    describe('a secret pile', () => {
      // Josh has Aldric on his board and Marla in his secret Hand; Sam has Grull in his team.
      const setup = (mode: 'sharedPool' | 'drawKeep' | 'ownDecks' = 'sharedPool') => {
        let state = pileOn(named(mode), true)
        if (mode !== 'sharedPool') return { state }
        const [onBoard, inHand] = state.zones.pool
        state = applyAction(state, { type: 'move', cardId: onBoard, to: 'p1.vanguard' }, ctx())
        state = applyAction(state, { type: 'move', cardId: inHand, to: 'p1.team' }, ctx())
        state = applyAction(state, { type: 'move', cardId: inHand, to: 'p1.pile1' }, ctx())
        return { state, onBoard, inHand }
      }

      it('is face down to the other player only, and its moves name no card to them', () => {
        const { state, inHand } = setup()
        expect(hidden(state, 'p2', inHand!)).toBe(true)
        expect(hidden(state, 'p1', inHand!)).toBe(false)
        expect(lastText(state, 'p1')).toBe(`moved ${cardName(state, inHand!)} to Josh's Hand`)
        expect(lastText(state, 'p2')).toBe("moved a character to Josh's Hand")
        // Back into the team: still unseen.
        const back = applyAction(state, { type: 'move', cardId: inHand!, to: 'p1.team' }, ctx())
        expect(lastText(back, 'p2')).toBe("moved a character to Josh's Team")
        // Out onto the board: now face up, so named.
        const played = applyAction(state, { type: 'move', cardId: inHand!, to: 'p1.rearguard' }, ctx())
        expect(lastText(played, 'p2')).toBe(`moved ${cardName(state, inHand!)} to Josh's Rearguard slot 1`)
        expect(hidden(played, 'p2', inHand!)).toBe(false)
      })

      it('names a card the other player saw go in, and keeps it secret afterwards', () => {
        const { state, onBoard } = setup()
        const next = applyAction(state, { type: 'move', cardId: onBoard!, to: 'p1.pile1' }, ctx())
        expect(lastText(next, 'p2')).toBe(`moved ${cardName(state, onBoard!)} to Josh's Hand`)
        expect(hidden(next, 'p2', onBoard!)).toBe(true)
      })

      it("never lets the other player touch it, even with own side only off, and lets its owner", () => {
        let { state, inHand } = setup()
        const markers = run(state, ctx(), { type: 'addMarkerType', name: 'Shield', kind: 'counter' }, { type: 'addMarkerType', name: 'Stunned', kind: 'tag' })
        const [shield, stunned] = markers.markerTypes.map((t) => t.id)
        for (const own of [true, false]) {
          state = applyAction(markers, { type: 'setRule', rule: 'ownSideOnly', on: own }, ctx())
          expect(canMoveCard(state, inHand!, 'p2')).toBe(false)
          expect(canChangeEnergy(state, inHand!, 'p2')).toBe(false)
          for (const to of ['p2.team', 'p2.pile1', 'p1.defeated', 'pool'] as const) {
            expect(applyAction(state, { type: 'move', cardId: inHand!, to }, asP2)).toBe(state)
          }
          for (const action of [
            { type: 'adjustHp', cardId: inHand!, delta: -1 },
            { type: 'adjustEnergy', cardId: inHand!, delta: 1 },
            { type: 'adjustMarker', cardId: inHand!, markerId: shield, delta: 1 },
            { type: 'setTag', cardId: inHand!, markerId: stunned, on: true },
          ] as Action[]) {
            expect(applyAction(state, action, asP2)).toBe(state)
            const mine = applyAction(state, action, ctx())
            expect(mine).not.toBe(state)
            expect(lastText(mine, 'p2')).toMatch(/hidden character/)
          }
          expect(canMoveCard(state, inHand!, 'p1')).toBe(true)
        }
        // Own side only: the other player can't drop into it either; with it off, they can, like into a team.
        expect(canUseZone(markers, 'p1.pile1', 'p2')).toBe(false)
        const open = applyAction(markers, { type: 'setRule', rule: 'ownSideOnly', on: false }, ctx())
        expect(canUseZone(open, 'p1.pile1', 'p2')).toBe(true)
        const grull = open.zones.pool.at(-1)!
        const given = run(open, asP2, { type: 'move', cardId: grull, to: 'p2.team' }, { type: 'move', cardId: grull, to: 'p1.pile1' })
        expect(lastText(given, 'p1')).toBe(`moved ${cardName(given, grull)} to Josh's Hand`)
        expect(hidden(given, 'p2', grull)).toBe(true)
      })

      it('keeps a draft pick into it secret in every draft mode, without counting it as drafted', () => {
        // Take turns: from the pool.
        let state = pileOn(createGame(SAMPLE_CHARACTERS, { mode: 'sharedPool' }, () => 0), true)
        const cardId = firstPoolCard(state)
        state = applyAction(state, { type: 'move', cardId, to: 'p1.pile1' }, ctx())
        expect(lastText(state, 'p1')).toBe(`drafted ${cardName(state, cardId)} into Player 1's Hand`)
        expect(lastText(state, 'p2')).toBe('drafted a character')
        expect(state.draftTurn).toBe('p2')
        expect(draftedCount(state, 'p1')).toBe(0)
        // Draw & keep: from your choices.
        let keep = setup('drawKeep').state
        keep = applyAction(keep, { type: 'offer', seat: 'p1', count: 3 }, ctx())
        const kept = keep.zones['p1.offer'][0]
        keep = applyAction(keep, { type: 'move', cardId: kept, to: 'p1.pile1' }, ctx())
        expect(lastText(keep, 'p1')).toBe(`kept ${cardName(keep, kept)} into Josh's Hand (2 went back to their pool)`)
        expect(lastText(keep, 'p2')).toBe('kept a character (2 went back to their pool)')
        expect(hidden(keep, 'p2', kept)).toBe(true)
        expect(draftDone(keep, 'p1')).toBe(false)
        // Own deck: drawn into the team, then put in the pile.
        let decks = setup('ownDecks').state
        decks = applyAction(decks, { type: 'draw', seat: 'p1', count: 1 }, ctx())
        const drawn = decks.zones['p1.team'][0]
        decks = applyAction(decks, { type: 'move', cardId: drawn, to: 'p1.pile1' }, ctx())
        expect(lastText(decks, 'p2')).toBe("moved a character to Josh's Hand")
        expect(hidden(decks, 'p2', drawn)).toBe(true)
        // Back into the deck: still named to nobody but its owner, and as good as new.
        decks = applyAction(decks, { type: 'move', cardId: drawn, to: 'p1.deck' }, ctx())
        expect(lastText(decks, 'p2')).toBe("moved a character to Josh's Deck")
      })

      it("with own side only off, names a choice kept into the other player's pile to both, and only they see it after", () => {
        let state = setup('drawKeep').state
        state = applyAction(state, { type: 'setRule', rule: 'ownSideOnly', on: false }, ctx())
        state = applyAction(state, { type: 'offer', seat: 'p1', count: 2 }, ctx())
        const kept = state.zones['p1.offer'][0]
        state = applyAction(state, { type: 'move', cardId: kept, to: 'p2.pile1' }, ctx())
        const text = `kept ${cardName(state, kept)} into Sam's Hand (1 went back to their pool)`
        expect(lastText(state, 'p1')).toBe(text)
        expect(lastText(state, 'p2')).toBe(text)
        expect(hidden(state, 'p1', kept)).toBe(true)
        expect(hidden(state, 'p2', kept)).toBe(false)
      })

      it("taken away mid-game, sends its cards to their owner's team without naming them", () => {
        let { state, inHand } = setup()
        state = applyAction(state, { type: 'setScreen', screen: 'battle' }, ctx())
        state = applyAction(state, { type: 'setPile', pile: 'pile1', on: false }, asP2)
        expect(state.zones['p1.pile1']).toEqual([])
        expect(state.zones['p1.team']).toEqual([inHand])
        expect(hidden(state, 'p2', inHand!)).toBe(true)
        const text = "took away Hand (moved 1 character to Josh's Team)"
        expect(lastText(state, 'p1')).toBe(text)
        expect(lastText(state, 'p2')).toBe(text)
        expect(seatLayout(state, 'p1').piles).toEqual([])
        expect(applyAction(state, { type: 'move', cardId: inHand!, to: 'p1.pile1' }, ctx())).toBe(state)
      })

      it("made open mid-game, sends its cards to their owner's team first, so none turns face up", () => {
        let { state, inHand } = setup()
        state = applyAction(state, { type: 'setPile', pile: 'pile1', on: true, secret: false }, asP2)
        expect(state.piles.pile1).toEqual({ on: true, secret: false })
        expect(state.zones['p1.team']).toEqual([inHand])
        expect(hidden(state, 'p2', inHand!)).toBe(true)
        expect(lastText(state, 'p2')).toBe("made Hand open (moved 1 character to Josh's Team)")
        expect(viewFor(state, 'p2').log.every((entry) => !entry.text.includes(cardName(state, inHand!)))).toBe(true)
      })
    })

    describe('an open pile', () => {
      const setup = () => {
        let state = pileOn(named(), false, 'Discard')
        const [a, b] = state.zones.pool
        state = run(state, ctx(), { type: 'move', cardId: a, to: 'p1.vanguard' }, { type: 'move', cardId: a, to: 'p1.pile1' })
        return { state, a, b }
      }

      it('is face up to both, follows the own-side rule and keeps HP, energy and markers like the Defeated pile', () => {
        let { state, a } = setup()
        expect(hidden(state, 'p2', a)).toBe(false)
        expect(lastText(state, 'p2')).toBe(`moved ${cardName(state, a)} to Josh's Discard`)
        expect(canMoveCard(state, a, 'p2')).toBe(false)
        expect(applyAction(state, { type: 'adjustHp', cardId: a, delta: -2 }, asP2).cards[a].hp).toBe(state.cards[a].hp - 2)
        state = applyAction(state, { type: 'adjustEnergy', cardId: a, delta: 2 }, ctx())
        state = applyAction(state, { type: 'setSetting', setting: 'startEnergy', value: 4 }, ctx())
        expect(state.cards[a].energy).toBe(2)
        state = applyAction(state, { type: 'setRule', rule: 'ownSideOnly', on: false }, ctx())
        expect(findZone(applyAction(state, { type: 'move', cardId: a, to: 'p2.pile1' }, asP2), a)).toBe('p2.pile1')
      })

      it('made secret mid-game, keeps its cards and hides them from the other player', () => {
        let { state, a } = setup()
        state = applyAction(state, { type: 'setPile', pile: 'pile1', on: true, secret: true }, ctx())
        expect(state.zones['p1.pile1']).toEqual([a])
        expect(hidden(state, 'p2', a)).toBe(true)
        expect(state.log.at(-1)?.text).toBe('made Discard secret')
      })

      it('taken away mid-game, sends its cards to their owner\'s team, named since both saw them', () => {
        let { state, a } = setup()
        state = applyAction(state, { type: 'setPile', pile: 'pile1', on: false }, ctx())
        expect(state.zones['p1.team']).toEqual([a])
        expect(lastText(state, 'p2')).toBe(`took away Discard (moved ${cardName(state, a)} to Josh's Team)`)
      })
    })

    describe('a shared pile', () => {
      const setup = () => {
        let state = applyAction(named(), { type: 'setPile', pile: 'sharedPile1', on: true, name: 'Graveyard' }, ctx())
        const a = firstPoolCard(state)
        state = run(state, ctx(), { type: 'move', cardId: a, to: 'p1.vanguard' }, { type: 'move', cardId: a, to: 'sharedPile1' })
        return { state, a }
      }

      it('is open to both and either player can take from it, whatever the turn order, with own side only on', () => {
        let { state, a } = setup()
        expect(lastText(state, 'p2')).toBe(`moved ${cardName(state, a)} to Graveyard`)
        expect(hidden(state, 'p2', a)).toBe(false)
        state = applyAction(state, { type: 'setRule', rule: 'turnOrder', on: true }, ctx())
        expect(canMoveCard(state, a, 'p2')).toBe(true)
        expect(canChangeEnergy(state, a, 'p2')).toBe(true)
        const taken = applyAction(state, { type: 'move', cardId: a, to: 'p2.team' }, asP2)
        expect(findZone(taken, a)).toBe('p2.team')
        expect(taken.draftTurn).toBe(state.draftTurn)
        expect(lastText(taken, 'p1')).toBe(`moved ${cardName(state, a)} to Sam's Team`)
      })

      it('is taken away only once empty', () => {
        const { state, a } = setup()
        expect(applyAction(state, { type: 'setPile', pile: 'sharedPile1', on: false }, ctx())).toBe(state)
        const emptied = applyAction(state, { type: 'move', cardId: a, to: 'p1.defeated' }, ctx())
        const off = applyAction(emptied, { type: 'setPile', pile: 'sharedPile1', on: false }, ctx())
        expect(off.piles.sharedPile1.on).toBe(false)
        expect(off.log.at(-1)?.text).toBe('took away Graveyard')
      })
    })

    it('is kept, empty, by a new game and a card set, with the names', () => {
      let state = pileOn(named(), true)
      state = applyAction(state, { type: 'renameZone', kind: 'rearguard', name: 'Bench' }, ctx())
      state = applyAction(state, { type: 'move', cardId: firstPoolCard(state), to: 'p1.pile1' }, ctx())
      const quill: CharacterEdit = { name: 'Quill', role: 'Rogue', hp: 9, trait: '', abilities: [] }
      for (const action of [{ type: 'newGame', mode: 'drawKeep' }, { type: 'loadCharacters', name: 'Set', characters: [quill] }] as Action[]) {
        const fresh = applyAction(state, action, ctx())
        expect(fresh.piles).toEqual(state.piles)
        expect(fresh.zoneNames).toEqual(state.zoneNames)
        expect(fresh.zones['p1.pile1']).toEqual([])
      }
    })
  })

  it('fills in the layout and its zones for a game or undo snapshot saved before it existed', () => {
    const old = structuredClone(sharedGame()) as unknown as Record<string, unknown> & { zones: Record<string, unknown> }
    delete old.rowCount
    delete old.zoneNames
    delete old.piles
    for (const zone of ['p1.support', 'p2.support', 'p1.pile1', 'p1.pile2', 'p2.pile1', 'p2.pile2', 'sharedPile1', 'sharedPile2']) delete old.zones[zone]
    const state = upgradeGame(old as unknown as GameState)
    expect(state).toMatchObject({ rowCount: 2, zoneNames: DEFAULT_ZONE_NAMES, piles: DEFAULT_PILES })
    expect(state.zones['p1.support']).toEqual([])
    expect(state.zones.sharedPile2).toEqual([])
    expect(state.zones.pool).toEqual(sharedGame().zones.pool)
    const partly = structuredClone(sharedGame()) as unknown as { zoneNames: Record<string, string> }
    partly.zoneNames = { rearguard: 'Bench' }
    expect(upgradeGame(partly as unknown as GameState).zoneNames).toEqual({ ...DEFAULT_ZONE_NAMES, rearguard: 'Bench' })
    const current = pileOn(sharedGame(), true)
    expect(upgradeGame(current)).toBe(current)
  })
})

describe('loading a scenario', () => {
  it('is one log line, even when it lands both players on a finished draft', () => {
    // Both teams drafted: the scenario's players go straight to the battle, without "made the last pick".
    let drafted = sharedGame()
    for (let i = 0; i < 5; i++) {
      for (const seat of SEATS) drafted = applyAction(drafted, { type: 'randomPick', seat }, ctx({ seat, random: () => 0 }))
    }
    const scenario = scenarioFromState(drafted, 'Ready')!
    const before = sharedGame()
    const loaded = applyAction(before, { type: 'loadScenario', scenario }, ctx({ seat: 'p2' }))
    expect(loaded.log.map((entry) => entry.text)).toEqual(['loaded the scenario "Ready"'])
    expect([loaded.players.p1.screen, loaded.players.p2.screen]).toEqual(['battle', 'battle'])
    // Undo of a load is the room putting back the game before it, which loading left untouched.
    expect(before).toEqual(sharedGame())
  })
})
