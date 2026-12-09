// The game model shared by the app (browser) and the room server (Cloudflare Worker).
//
// Everything that happens on the table is an Action. `applyAction` takes the current
// state and an action and returns the next state. It enforces no game rules: it only
// moves cards and changes counters, like hands on a real table would. The few limits it does
// keep (turns, the board limit, own side only) are table rules the players can switch off.

import type { Scenario } from './scenario.ts'

export type Seat = 'p1' | 'p2'
export const SEATS: readonly Seat[] = ['p1', 'p2']
export const otherSeat = (seat: Seat): Seat => (seat === 'p1' ? 'p2' : 'p1')

export interface Ability {
  name: string
  cost: number
  text: string
}

export interface CharacterDef {
  id: string
  name: string
  role: string
  hp: number
  trait: string
  abilities: Ability[]
  art?: string
}

/** The parts of a character players can rewrite during a game. */
export type CharacterEdit = Pick<CharacterDef, 'name' | 'role' | 'hp' | 'trait' | 'abilities'>

/** Longest text and biggest numbers a character can have. */
export const CHARACTER_LIMITS = { name: 30, role: 20, text: 300, hp: 99, cost: 20, abilities: 6 } as const

/** Most characters a game can have, so an open room can't be flooded with new ones. */
export const MAX_CHARACTERS = 60

/** Longest card set name, so a loaded set's name fits in one log line. */
export const CARD_SET_NAME_MAX = 40

/** Where a new character's card goes: where a new game would put it, or straight into your own team. */
export type NewCharacterPlace = 'reserve' | 'team'
export const NEW_CHARACTER_PLACES: readonly NewCharacterPlace[] = ['reserve', 'team']

/** A marker is a number (Shield 2) or simply on or off (Stunned). */
export type MarkerKind = 'counter' | 'tag'
export const MARKER_KINDS: readonly MarkerKind[] = ['counter', 'tag']

/** A kind of marker the players made up for this game. Any card can carry it. */
export interface MarkerType {
  id: string
  name: string
  kind: MarkerKind
  /** Which colour of the marker palette it shows in, 0 to MARKER_COLORS - 1. */
  color: number
}

/** Most marker types a game can have, the longest marker name and the biggest counter. */
export const MARKER_LIMITS = { types: 20, name: 20, max: 99 } as const

/** How many colours the marker palette has. The model hands them out so players never pick one. */
export const MARKER_COLORS = 8

/** A tracker keeps one value for each player (Life, Mana) or one for the table (Round). */
export type TrackerScope = 'perPlayer' | 'shared'
export const TRACKER_SCOPES: readonly TrackerScope[] = ['perPlayer', 'shared']

/** Which value of a tracker: a player's, or the one shared value. */
export type TrackerSide = Seat | 'shared'

/** The values a tracker of this scope has. */
export const trackerSides = (scope: TrackerScope): TrackerSide[] => (scope === 'shared' ? ['shared'] : [...SEATS])

/** A number the players track that lives on no card: a score, life, mana, the round. Nothing about it is secret. */
export interface Tracker {
  id: string
  name: string
  scope: TrackerScope
  /** What the values start at, and go back to for a new game. */
  start: number
  /** The value now, under 'p1' and 'p2' for a per-player tracker, or under 'shared'. */
  values: Partial<Record<TrackerSide, number>>
}

/**
 * Most trackers, the longest name, and the range of a value. Negatives are allowed: a life total
 * that goes below zero shows by how much, and some scores (debt, penalties) start or dip below zero.
 */
export const TRACKER_LIMITS = { trackers: 10, name: 20, min: -999, max: 999 } as const

/** Whose turn it is and the turn number, while the players have the turn marker on. Only a marker: nothing checks it. */
export interface TurnMarker {
  seat: Seat
  number: number
}

/** The highest turn number. */
export const MAX_TURN = 999

/** Who won a game, as the players say: the table has no win condition of its own. */
export type Winner = Seat | 'draw'
export const WINNERS: readonly Winner[] = ['p1', 'p2', 'draw']

/**
 * What one player had when a result was recorded, by character name, so it stays meaningful after
 * the cards are edited or a new card set is loaded. Only the board rows in use and the Defeated pile:
 * both are face up to both players, so recording a result reveals nothing. Open and shared piles are
 * public too, but are left out so "on the board" and "defeated" keep a simple meaning.
 */
export interface ResultSide {
  board: string[]
  defeated: string[]
}

/** The result of one game, for stats on which characters get picked and which win. */
export interface GameResult {
  /**
   * Taken from `nextId` when it is recorded or corrected, so no two results ever share one: undo never
   * takes `nextId` back, and unlike `at` it does not depend on the clock, which can stand still while
   * the room handles messages back to back. A result stored before it existed has 0, below any new one.
   */
  n: number
  at: number
  mode: DraftMode
  winner: Winner
  /** The players' names when it was recorded: names change, so stats count wins by seat and by these. */
  names: Record<Seat, string>
  /** The turn number, if the turn marker was on. */
  turn: number | null
  sides: Record<Seat, ResultSide>
}

/** How many results a room keeps. A new one past it drops the oldest. */
export const MAX_RESULTS = 50

/** Most dice in one roll, and the dice there are. */
export const MAX_DICE = 10
export const DIE_SIDES = [4, 6, 8, 10, 12, 20, 100] as const

/** Where a random pick looks: one player's board (every row in use), or both. */
export type PickFrom = Seat | 'both'

/**
 * The latest roll, coin flip or random pick, for a result banner both players see. The room makes
 * it with its own randomness, so neither player can steer it.
 */
export interface RandomResult {
  /**
   * A random id, never the last result's, so the UI can tell a new result from the last one. Not the
   * log line's id: that goes back on undo, so a roll made again after an undo would reuse it.
   */
  id: string
  /**
   * Taken from `nextId`, so a newer result always has a higher number: undo never takes `nextId` back,
   * and unlike `at` it does not depend on anyone's clock. A result stored before it existed has 0.
   */
  n: number
  at: number
  /** Who rolled, flipped or picked. */
  seat: Seat
  kind: 'dice' | 'coin' | 'pick'
  /** What happened, as in the log: "rolled 2d6: 3 + 5 = 8". */
  text: string
  /** A roll: each die and the total. */
  dice?: { sides: number; rolls: number[]; total: number }
  coin?: 'heads' | 'tails'
  /** A pick: the card, which was face up on a board for both players when it was picked. */
  cardId?: string
}

export interface CardInstance {
  id: string
  defId: string
  hp: number
  energy: number
  /** Marker type id → value: a counter's number, or 1 for a tag. Absent when the card has none. */
  markers?: Record<string, number>
  /** Which slot the card is locked into, while it sits in a Vanguard or Rearguard row. */
  slot?: number
  /** Set only in a player's view (`viewFor`): a face-down card whose character they may not know. */
  hidden?: true
}

/**
 * A player's board rows, front (nearest the other player) to back. Only the first `rowCount` are in
 * use; the rest stay empty.
 */
export const ROW_KINDS = ['vanguard', 'rearguard', 'support'] as const
export type RowKind = (typeof ROW_KINDS)[number]

/**
 * Extra loose piles the players can switch on (a hand, a discard pile): each player's own, and ones on
 * the table for both. All are off in a new room.
 */
export const SEAT_PILE_KINDS = ['pile1', 'pile2'] as const
export const SHARED_PILE_KINDS = ['sharedPile1', 'sharedPile2'] as const
export type SeatPileKind = (typeof SEAT_PILE_KINDS)[number]
export type SharedPileKind = (typeof SHARED_PILE_KINDS)[number]
export type PileKind = SeatPileKind | SharedPileKind
export const PILE_KINDS: readonly PileKind[] = [...SEAT_PILE_KINDS, ...SHARED_PILE_KINDS]

/** Whether an extra pile is in use, and for a player's own pile whether only its owner sees its cards. A shared pile is never secret. */
export interface PileSetup {
  on: boolean
  secret: boolean
}

export const SEAT_ZONE_KINDS = ['deck', 'offer', 'team', ...ROW_KINDS, 'defeated', ...SEAT_PILE_KINDS] as const
export type SeatZoneKind = (typeof SEAT_ZONE_KINDS)[number]
export type SharedZoneKind = 'pool' | SharedPileKind
export type ZoneKind = SharedZoneKind | SeatZoneKind
export type ZoneId = SharedZoneKind | `${Seat}.${SeatZoneKind}`

/** Every kind of zone, each with a name the players can change. */
export const ZONE_KINDS: readonly ZoneKind[] = ['pool', ...SHARED_PILE_KINDS, ...SEAT_ZONE_KINDS]

export const ALL_ZONES: readonly ZoneId[] = [
  'pool',
  ...SHARED_PILE_KINDS,
  ...SEATS.flatMap((seat) => SEAT_ZONE_KINDS.map((kind) => zoneId(seat, kind))),
]

/** What each zone is called in a new room. */
export const DEFAULT_ZONE_NAMES: Readonly<Record<ZoneKind, string>> = {
  pool: 'Pool',
  sharedPile1: 'Shared pile 1',
  sharedPile2: 'Shared pile 2',
  deck: 'Deck',
  offer: 'Choices',
  team: 'Team',
  vanguard: 'Vanguard',
  rearguard: 'Rearguard',
  support: 'Support',
  defeated: 'Defeated',
  pile1: 'Pile 1',
  pile2: 'Pile 2',
}

/** Every extra pile off and open: the table as it has always been. */
export const DEFAULT_PILES: Readonly<Record<PileKind, PileSetup>> = {
  pile1: { on: false, secret: false },
  pile2: { on: false, secret: false },
  sharedPile1: { on: false, secret: false },
  sharedPile2: { on: false, secret: false },
}

/** The longest zone name, and how many rows and extra piles there can be. */
export const LAYOUT_LIMITS = {
  name: 20,
  rows: ROW_KINDS.length,
  seatPiles: SEAT_PILE_KINDS.length,
  sharedPiles: SHARED_PILE_KINDS.length,
} as const

export function zoneId(seat: Seat, kind: SeatZoneKind): ZoneId {
  return `${seat}.${kind}`
}

export function zoneOwner(zone: ZoneId): Seat | null {
  return zone.includes('.') ? (zone.split('.')[0] as Seat) : null
}

export function zoneKind(zone: ZoneId): ZoneKind {
  return zone.includes('.') ? (zone.split('.')[1] as SeatZoneKind) : (zone as SharedZoneKind)
}

/** Whose name a zone goes by. In "Draw & keep" each player's deck is their own hidden pool, so it goes by the pool's. */
function nameKind(state: GameState, zone: ZoneId): ZoneKind {
  const kind = zoneKind(zone)
  return kind === 'deck' && state.mode === 'drawKeep' ? 'pool' : kind
}

/** What the players call this zone ("Rearguard", or "Bench" once renamed), in this draft mode. */
export function zoneName(state: GameState, zone: ZoneId): string {
  return state.zoneNames[nameKind(state, zone)]
}

/**
 * A zone's name inside a log line: a default name in lower case, as the log has always written it
 * ("their team", "the pool"), and a name the players chose as they wrote it.
 */
export function zoneWord(state: GameState, kind: ZoneKind): string {
  const name = state.zoneNames[kind]
  return name === DEFAULT_ZONE_NAMES[kind] ? name.toLowerCase() : name
}

/** Board rows have fixed slots; every other zone is a loose pile. True for a row kind even while it is not in use. */
export function isRowZone(zone: ZoneId): boolean {
  return (ROW_KINDS as readonly ZoneKind[]).includes(zoneKind(zone))
}

const isPileKind = (kind: ZoneKind): kind is PileKind => (PILE_KINDS as readonly ZoneKind[]).includes(kind)

/**
 * Whether this zone is on the table now: a row within the row count, a pile switched on, a draft zone
 * its draft mode has (`modeHasZone`), or any other zone. Cards go only where a screen shows them.
 */
export function zoneInUse(state: Pick<GameState, 'mode' | 'rowCount' | 'piles'>, zone: ZoneId): boolean {
  const kind = zoneKind(zone)
  if (isRowZone(zone)) return ROW_KINDS.indexOf(kind as RowKind) < state.rowCount
  if (isPileKind(kind)) return state.piles[kind].on
  return modeHasZone(state.mode, kind)
}

/**
 * The draft zones each mode deals into and shows: the shared pool only in "Take turns", decks only
 * in the other two, and choices only in "Draw & keep". Every other zone is in every mode.
 */
function modeHasZone(mode: DraftMode, kind: ZoneKind): boolean {
  if (kind === 'pool') return usesPool(mode)
  if (kind === 'deck') return !usesPool(mode)
  if (kind === 'offer') return mode === 'drawKeep'
  return true
}

/** One zone for the UI to draw: its id, kind, name, and whether only its owner sees its cards. */
export interface ZoneInfo {
  id: ZoneId
  kind: ZoneKind
  name: string
  /** Secret from the other player: their team, or a secret pile. Decks and choices are not listed here. */
  secret: boolean
}

function zoneInfo(state: GameState, zone: ZoneId): ZoneInfo {
  const kind = zoneKind(zone)
  return { id: zone, kind, name: zoneName(state, zone), secret: isPileKind(kind) && state.piles[kind].secret }
}

/** A player's rows in use, front to back, and their extra piles in use, in order. */
export function seatLayout(state: GameState, seat: Seat): { rows: ZoneInfo[]; piles: ZoneInfo[] } {
  const inUse = (kinds: readonly SeatZoneKind[]) =>
    kinds.map((kind) => zoneId(seat, kind)).filter((zone) => zoneInUse(state, zone)).map((zone) => zoneInfo(state, zone))
  return { rows: inUse(ROW_KINDS), piles: inUse(SEAT_PILE_KINDS) }
}

/** The shared piles in use, in order. */
export function sharedPiles(state: GameState): ZoneInfo[] {
  return SHARED_PILE_KINDS.filter((kind) => state.piles[kind].on).map((kind) => zoneInfo(state, kind))
}

/** The rows of `seat`'s board in use. */
function rowsInUse(state: GameState, seat: Seat): ZoneId[] {
  return ROW_KINDS.slice(0, state.rowCount).map((kind) => zoneId(seat, kind))
}

/** A zone name, trimmed. Null when it is not text, empty or too long. */
export function cleanZoneName(value: unknown): string | null {
  return cleanName(value, LAYOUT_LIMITS.name) || null
}

/** Whether another zone already has this name (in any case), which would make the log ambiguous. */
function zoneNameTaken(state: GameState, name: string, exceptKind: ZoneKind): boolean {
  return ZONE_KINDS.some((kind) => kind !== exceptKind && state.zoneNames[kind].toLowerCase() === name.toLowerCase())
}

/** Numbers a designer can turn without code. Each can be set for a new game, or mid-game by `setSetting`. */
export type GameSetting = 'slotsPerRow' | 'boardLimit' | 'teamSize' | 'startEnergy' | 'rowCount' | 'turnEnergy'
export const GAME_SETTINGS: readonly GameSetting[] = ['slotsPerRow', 'boardLimit', 'teamSize', 'startEnergy', 'rowCount', 'turnEnergy']

/**
 * What each setting is called, what it does, and its range. The model has no reason to limit the
 * rows or the board more than this; the caps only keep the table usable on a screen.
 */
export const GAME_SETTING_INFO: Record<GameSetting, { name: string; description: string; min: number; max: number }> = {
  slotsPerRow: {
    name: 'Slots per row',
    description: 'How many slots each row on the board has.',
    min: 1,
    max: 6,
  },
  boardLimit: {
    name: 'Characters on the board',
    description: 'Most characters one player can have on the board at once, while the board limit rule is on.',
    min: 1,
    max: 10,
  },
  teamSize: {
    name: 'Team size',
    description: 'How many characters each player drafts. Unset, it is the same as the board limit.',
    min: 1,
    max: 20,
  },
  startEnergy: {
    name: 'Starting energy',
    description: 'The energy every card starts with, and goes back to in a pool or deck.',
    min: 0,
    max: 10,
  },
  rowCount: {
    name: 'Rows',
    description: "How many rows each player's board has. Cards in a row that is taken away go to their owner's team.",
    min: 1,
    max: LAYOUT_LIMITS.rows,
  },
  turnEnergy: {
    name: 'Energy each turn',
    description:
      "When the turn marker passes to a player, every character on that player's board gains this much energy. 0 is off: players add energy by hand.",
    min: 0,
    max: 5,
  },
}

/** Every whole number a setting can take, for a picker. */
const settingChoices = (setting: GameSetting): readonly number[] => {
  const { min, max } = GAME_SETTING_INFO[setting]
  return Array.from({ length: max - min + 1 }, (_, i) => min + i)
}

export const SLOT_CHOICES = settingChoices('slotsPerRow')
export const DEFAULT_SLOTS_PER_ROW = 5

/** How many characters one player can have on the board (Vanguard + Rearguard) at once. */
export const BOARD_LIMIT_CHOICES = settingChoices('boardLimit')
export const DEFAULT_BOARD_LIMIT = 5

export const TEAM_SIZE_CHOICES = settingChoices('teamSize')
export const START_ENERGY_CHOICES = settingChoices('startEnergy')

/** How many rows each player's board has: the Vanguard and Rearguard, as the table has always had. */
export const ROW_COUNT_CHOICES = settingChoices('rowCount')
export const DEFAULT_ROW_COUNT = 2

/** Off (0) in a new room: the table adds no energy by itself. */
export const TURN_ENERGY_CHOICES = settingChoices('turnEnergy')

/** Each setting's choices, for a screen that lists them all. The team size can also be null (not in the list). */
export const SETTING_CHOICES: Record<GameSetting, readonly number[]> = {
  slotsPerRow: SLOT_CHOICES,
  boardLimit: BOARD_LIMIT_CHOICES,
  teamSize: TEAM_SIZE_CHOICES,
  startEnergy: START_ENERGY_CHOICES,
  rowCount: ROW_COUNT_CHOICES,
  turnEnergy: TURN_ENERGY_CHOICES,
}

/** Whether `value` is a value `setting` can take. A team size may also be null: the same as the board limit. */
export function isSettingValue(setting: GameSetting, value: unknown): value is number | null {
  if (value === null) return setting === 'teamSize'
  const { min, max } = GAME_SETTING_INFO[setting]
  return isIntBetween(value, min, max)
}

/** How the draft works for this game: one shared pool, or a full copy of every character per player. */
export type DraftMode = 'sharedPool' | 'drawKeep' | 'ownDecks'

export const DRAFT_MODES: readonly DraftMode[] = ['sharedPool', 'drawKeep', 'ownDecks']

export const DRAFT_MODE_INFO: Record<DraftMode, { name: string; description: string }> = {
  sharedPool: {
    name: 'Take turns',
    description: 'Every character is in one shared pool. Players take turns picking any card.',
  },
  drawKeep: {
    name: 'Draw & keep',
    description: 'Each player has their own hidden pool with every character. Draw a few, keep one, the rest go back.',
  },
  ownDecks: {
    name: 'Own deck',
    description: 'Each player gets a shuffled deck with every character and draws from the top.',
  },
}

/** Only "Take turns" has the one shared pool. The other modes give each player their own set of every character. */
export const usesPool = (mode: DraftMode) => mode === 'sharedPool'

/** Where a player's undrafted cards live: the shared pool, or their own (hidden) pool or deck. */
export const reserveZone = (mode: DraftMode, seat: Seat): ZoneId => (usesPool(mode) ? 'pool' : zoneId(seat, 'deck'))

/** What players call that place: a pool, unless it is an "Own deck" game. The first name only: `reserveWord` follows a rename. */
export const reserveName = (mode: DraftMode) => (mode === 'ownDecks' ? 'deck' : 'pool')

/** The name of the place undrafted cards live in this game, for running text: "pool", "deck", or the name the players gave it. */
export const reserveWord = (state: GameState) => zoneWord(state, reserveKind(state.mode))

/**
 * Limits the table keeps, each of which the players can switch off to try a different game, and
 * things it can do for the players (`defeatAtZero`), which are off until a designer turns them on.
 */
export type TableRule = 'turnOrder' | 'boardLimit' | 'ownSideOnly' | 'defeatAtZero'
export const TABLE_RULES: readonly TableRule[] = ['turnOrder', 'boardLimit', 'ownSideOnly', 'defeatAtZero']
export type TableRules = Record<TableRule, boolean>

/** Every limit on and nothing automated: the table as it has always played. */
export const DEFAULT_RULES: TableRules = { turnOrder: true, boardLimit: true, ownSideOnly: true, defeatAtZero: false }

export const TABLE_RULE_INFO: Record<TableRule, { name: string; description: string }> = {
  turnOrder: {
    name: 'Turn order',
    description: 'In a "Take turns" draft, players pick one at a time. Off: either player takes from the pool whenever they like.',
  },
  boardLimit: {
    name: 'Board limit',
    description: 'Caps how many characters each player has on the board. Off: only the free slots limit it.',
  },
  ownSideOnly: {
    name: 'Own side only',
    description: "Players move cards and change energy only on their own side. Off: anyone can move any card they can see, to either side.",
  },
  defeatAtZero: {
    name: 'Defeat at 0 HP',
    description: "A character on the board that drops to 0 HP moves to its owner's Defeated pile by itself. Off: it stays until a player moves it.",
  },
}

/** How the log names each rule: "turned off the board limit". */
const RULE_LOG_NAMES: Record<TableRule, string> = {
  turnOrder: 'the turn order',
  boardLimit: 'the board limit',
  ownSideOnly: 'the own-side rule',
  defeatAtZero: 'defeat at 0 HP',
}

/** Whether this draft has a pick order: only "Take turns", and only while the turn order rule is on. */
export const hasTurns = (state: GameState) => state.mode === 'sharedPool' && state.rules.turnOrder

/** Whether `seat` may take a card from the shared pool or their choices right now. */
export const canPick = (state: GameState, seat: Seat) => !hasTurns(state) || state.draftTurn === seat

/** Each player is either drafting characters or playing on the board. */
export type Screen = 'draft' | 'battle'
export const SCREENS: readonly Screen[] = ['draft', 'battle']

/** Whether both players change screen at the same moment, or each one on their own. */
export type ScreenSync = 'together' | 'separate'
export const SCREEN_SYNCS: readonly ScreenSync[] = ['together', 'separate']

export const SCREEN_SYNC_INFO: Record<ScreenSync, { name: string; description: string }> = {
  together: {
    name: 'Together',
    description: 'Both players move to the battle at the same moment, once both teams are drafted.',
  },
  separate: {
    name: 'Each on their own',
    description: 'Each player moves to the battle as soon as their own team is drafted.',
  },
}

export interface PlayerState {
  name: string
  /** Which screen this player is looking at. */
  screen: Screen
}

export interface LogEntry {
  id: number
  at: number
  seat: Seat
  /** What the player who did it sees. */
  text: string
  /** What the other player sees instead, when `text` names a character they may not know. */
  publicText?: string
  /** Lets repeated taps (HP -1, -1, -1) merge into one entry. */
  merge?: { key: string; from: number }
  /** A note a player wrote, not a move: `text` is the note itself. Both players see it. */
  note?: true
}

/** Longest note a player can add to the log. */
export const NOTE_MAX = 200

export interface GameState {
  mode: DraftMode
  /** Number of slots in each Vanguard and Rearguard row. */
  slotsPerRow: number
  /** Most characters one player can have in their Vanguard and Rearguard together. */
  boardLimit: number
  /** How many characters each player drafts, or null for the same as `boardLimit`. Use `draftSize`. */
  teamSize: number | null
  /** The energy every card starts with, and goes back to in a pool or deck. */
  startEnergy: number
  /** How many of `ROW_KINDS` each player's board uses, from the front. */
  rowCount: number
  /** Energy each character on a player's board gains when the turn marker passes to them. 0 is off. */
  turnEnergy: number
  /** What each zone is called. A new game or card set keeps them. */
  zoneNames: Record<ZoneKind, string>
  /** Which extra piles are in use, and which are secret. A new game or card set keeps them (empty). */
  piles: Record<PileKind, PileSetup>
  /** Whose pick it is in a "Take turns" draft. Only that player can take a card from the pool. */
  draftTurn: Seat
  screenSync: ScreenSync
  /** Which table rules are on. A new game or card set keeps them. */
  rules: TableRules
  /** Markers players can put on cards, in the order they were added. A new game or card set keeps them. */
  markerTypes: MarkerType[]
  /** Numbers off the cards, in the order they were added. A new game or card set keeps them at their start values. */
  trackers: Tracker[]
  /** Whose turn it is, or null while nobody has started the turn marker. A new game or card set turns it off. */
  turnMarker: TurnMarker | null
  /** The latest roll, coin flip or random pick, or null. A new game or card set clears it. */
  lastRandom: RandomResult | null
  /** Recorded results, oldest first, at most MAX_RESULTS. A new game or card set keeps them. */
  results: GameResult[]
  /** Whether this game's result is recorded: then it is the last one in `results`. A new game or card set clears it. */
  resultRecorded: boolean
  /**
   * Which game this is: 1 for a room's first, one more each time a new game, card set or scenario
   * starts. An action meant for "this game" carries it, so one sent just before the other player
   * started a new game is refused instead of landing on the new one. Undo brings back the old number.
   */
  gameNumber: number
  /**
   * The highest game number this room has given out. Like `nextId`, undo never takes it back, so a
   * game started after undoing a new game gets a number no game had, and an action meant for the
   * abandoned game can't land on it.
   */
  lastGameNumber: number
  defs: Record<string, CharacterDef>
  cards: Record<string, CardInstance>
  zones: Record<ZoneId, string[]>
  players: Record<Seat, PlayerState>
  log: LogEntry[]
  /** Highest log id a room has reached before an undo. Archived lines keep their ids. */
  lastLogId?: number
  nextId: number
}

export type Action =
  /** `slot` picks a row slot. `from` is the zone a dragged card must still be in. */
  | { type: 'move'; cardId: string; to: ZoneId; slot?: number; from?: ZoneId }
  | { type: 'adjustHp'; cardId: string; delta: number }
  | { type: 'adjustEnergy'; cardId: string; delta: number }
  | { type: 'randomPick'; seat: Seat }
  /** Own deck only: take `count` cards from the top of the player's deck into their team. */
  | { type: 'draw'; seat: Seat; count: number }
  /** Draw & keep: deal `count` random pool cards to the player's choices. */
  | { type: 'offer'; seat: Seat; count: number }
  | {
      type: 'newGame'
      mode: DraftMode
      slotsPerRow?: number
      boardLimit?: number
      teamSize?: number | null
      startEnergy?: number
      rowCount?: number
      turnEnergy?: number
      screenSync?: ScreenSync
    }
  /** Rename a kind of zone, on both sides of the table. */
  | { type: 'renameZone'; kind: ZoneKind; name: string }
  /**
   * Switch an extra pile on or off, and change whether it is secret (a player's own pile only) or its
   * name. Omitted fields keep their current values. `seen` guards a player’s decision to empty a pile.
   */
  | { type: 'setPile'; pile: PileKind; on?: boolean; secret?: boolean; name?: string; seen?: SeenPileChange }
  /** Change a setting mid-game. `seen` guards a player’s decision to remove rows. */
  | { type: 'setSetting'; setting: GameSetting; value: number | null; seen?: SeenRowChange }
  | { type: 'setName'; seat: Seat; name: string }
  /** Rewrite a character. Every card of that character changes, for both players. */
  | { type: 'editCharacter'; defId: string; def: CharacterEdit }
  /** Make a new character. Each player gets one card of it, except in a shared pool, which gets just one. */
  | { type: 'addCharacter'; def: CharacterEdit; to: NewCharacterPlace }
  /** Delete a character and every card of it, for both players. */
  | { type: 'removeCharacter'; defId: string }
  /** Replace every character with a saved card set and start a new game with the same settings. */
  | { type: 'loadCharacters'; name: string; characters: CharacterEdit[] }
  /**
   * Replace the whole table with a scenario, keeping the players, the log and the results. The
   * scenario must come from `parseScenario`: the room parses every action a browser sends.
   */
  | { type: 'loadScenario'; scenario: Scenario }
  /** Switch to the draft or the battle screen: both players, or just this one, depending on `screenSync`. */
  | { type: 'setScreen'; screen: Screen }
  | { type: 'setScreenSync'; sync: ScreenSync }
  | { type: 'setRule'; rule: TableRule; on: boolean }
  | { type: 'addMarkerType'; name: string; kind: MarkerKind }
  | { type: 'renameMarkerType'; markerId: string; name: string }
  /** Delete a marker type and take it off every card. */
  | { type: 'removeMarkerType'; markerId: string }
  /** Change a counter marker on a card. At 0 the card no longer has it. */
  | { type: 'adjustMarker'; cardId: string; markerId: string; delta: number }
  /** Put a tag marker on a card or take it off. */
  | { type: 'setTag'; cardId: string; markerId: string; on: boolean }
  | { type: 'addTracker'; name: string; scope: TrackerScope; start: number }
  | { type: 'renameTracker'; trackerId: string; name: string }
  | { type: 'removeTracker'; trackerId: string }
  /** Change one value of a tracker: either player may change any, including the other player's. */
  /**
   * With `gameNumber`, refused unless that is still this game: tracker ids live on into a new game,
   * so taps sent just before the other player started one would otherwise change the new game's value.
   */
  | { type: 'adjustTracker'; trackerId: string; side: TrackerSide; delta: number; gameNumber?: number }
  /** Turn the turn marker on at turn 1 (or start it over), for `first` or a player picked at random. */
  | { type: 'startTurns'; first: Seat | 'random' }
  /**
   * Pass the turn to the other player and count up. `turn` is the number the player saw, so two
   * quick presses (or both players at once) end that turn only once.
   */
  | { type: 'endTurn'; turn: number }
  /** Put the marker on any player and turn number, turning it on if it was off. */
  | { type: 'setTurn'; seat: Seat; number: number }
  | { type: 'stopTurns' }
  | { type: 'rollDice'; count: number; sides: number }
  | { type: 'flipCoin' }
  /** Pick one character at random from a board, e.g. for "hits a random enemy". */
  | { type: 'pickAtRandom'; from: PickFrom }
  /** Write a note in the log, e.g. what a playtester noticed. */
  | { type: 'addNote'; text: string }
  /**
   * Record who won this game. Again in the same game, another winner replaces this game's result and
   * the same winner changes nothing. With `gameNumber`, it is refused unless that is still this game.
   */
  | { type: 'recordResult'; winner: Winner; gameNumber?: number }
  /**
   * Take back the newest result, e.g. after a mis-tap. With `seen`, it is refused unless the results
   * are still the ones the player saw, so the second tap of a double tap removes nothing.
   */
  | { type: 'removeLastResult'; seen?: SeenResults }
  /** Delete every result. With `seen`, refused unless they are still the ones the player confirmed. */
  | { type: 'clearResults'; seen?: SeenResults }

/** The card counts shown to each player. A secret pile needs only counts, never its contents. */
export interface LayoutCardCounts {
  p1: number
  p2: number
}

export interface SeenRowChange extends LayoutCardCounts {
  gameNumber: number
  rowCount: number
}

export interface SeenPileChange extends LayoutCardCounts, PileSetup {
  gameNumber: number
}

export interface ActionContext {
  /** Who did it. */
  seat: Seat
  /** Source of randomness (0 <= n < 1). Injected so tests are repeatable. */
  random: () => number
  now: number
  /** Observes full log changes, including lines that may be trimmed during a batch. */
  onLog?: (state: GameState, entry: LogEntry) => void
}

/** How many log lines a game keeps. Older ones are dropped. */
export const MAX_LOG = 200

/**
 * Longest log line, in each player's words, so a full log has a known size. A list of names shows the
 * first few (`nameList`), which keeps every line the game writes under it; anything longer is cut.
 */
export const LOG_LINE_MAX = 500

/** How many names a log line lists before "and 3 more". */
const LIST_NAMES_SHOWN = 5
const MERGE_WINDOW_MS = 8000

/** Longest player name. */
export const PLAYER_NAME_MAX = 20

export function cleanPlayerName(value: unknown): string {
  return typeof value === 'string' ? oneLine(value).trim().slice(0, PLAYER_NAME_MAX).trim() : ''
}

export interface GameOptions {
  mode: DraftMode
  slotsPerRow?: number
  boardLimit?: number
  teamSize?: number | null
  startEnergy?: number
  rowCount?: number
  turnEnergy?: number
  zoneNames?: Record<ZoneKind, string>
  piles?: Record<PileKind, PileSetup>
  screenSync?: ScreenSync
  rules?: TableRules
  markerTypes?: MarkerType[]
  /** Kept, but with every value back at its start. */
  trackers?: Tracker[]
  results?: GameResult[]
  names?: Record<Seat, { name: string }>
  /**
   * The first card id's number. A game that replaces another carries on from the old one's `nextId`,
   * so a stale move from the other browser can never reach a new card that reuses an old id.
   */
  nextId?: number
  /** The new game's number: a game that replaces another takes the next unused one (`nextGameNumber`). */
  gameNumber?: number
}

/** The number of a room's first game. */
export const FIRST_GAME_NUMBER = 1

/** The number for a game that replaces this one: one no game in this room has had. */
function nextGameNumber(state: GameState): number {
  return Math.max(state.lastGameNumber, state.gameNumber) + 1
}

/**
 * Whether an action meant for game `gameNumber` still applies: it does when it names this game, or
 * names no game at all (an older client, or the AI helper).
 */
export function isThisGame(state: GameState, gameNumber: number | undefined): boolean {
  return gameNumber === undefined || gameNumber === state.gameNumber
}

/**
 * The results a player saw when they tapped Remove last or Clear all. The count alone misses a
 * correction, and a new result once the list is full (the oldest drops). The newest one's number
 * catches both: a new or corrected result gets a number no result had before. The count stays, as
 * it is cheap and reads well when a request is refused.
 */
export interface SeenResults {
  count: number
  /** The newest result's `n`, or null with no results. */
  newest: number | null
  /** The public results for lists whose newest entry predates result numbers. */
  legacy?: string
}

export function seenResults(results: readonly GameResult[]): SeenResults {
  const count = results.length
  const newest = results.at(-1)?.n ?? null
  if (newest !== 0) return { count, newest }
  // Old entries all have the same number. Compare their public content in a fixed order so an undo
  // can bring back an old result without making it look identical to its correction.
  const legacy = JSON.stringify(results.map(({ n, at, mode, winner, names, turn, sides }) => [
    n, at, mode, winner, legacyResultName(names.p1), legacyResultName(names.p2), turn,
    sides.p1.board.map(legacyResultName), sides.p1.defeated.map(legacyResultName),
    sides.p2.board.map(legacyResultName), sides.p2.defeated.map(legacyResultName),
  ]))
  return { count, newest, legacy }
}

/** Encodes the exact UTF-16 units so even names with lone surrogates fit in a full results request. */
function legacyResultName(name: string): string {
  let bytes = ''
  for (let i = 0; i < name.length; i++) {
    const unit = name.charCodeAt(i)
    bytes += String.fromCharCode(unit >>> 8, unit & 0xff)
  }
  return btoa(bytes)
}

/** Whether the results are still the ones the player saw. Nothing seen (an older client) always is. */
function sawResults(state: GameState, seen: SeenResults | undefined): boolean {
  if (seen === undefined) return true
  const now = seenResults(state.results)
  return seen.count === now.count && seen.newest === now.newest && seen.legacy === now.legacy
}

export function createGame(defs: CharacterDef[], options: GameOptions, random: () => number): GameState {
  const { mode, slotsPerRow = DEFAULT_SLOTS_PER_ROW, boardLimit = DEFAULT_BOARD_LIMIT, screenSync = 'together' } = options
  const { teamSize = null, startEnergy = 0, rowCount = DEFAULT_ROW_COUNT, turnEnergy = 0 } = options
  const names = options.names ?? { p1: { name: 'Player 1' }, p2: { name: 'Player 2' } }
  const state: GameState = {
    mode,
    slotsPerRow,
    boardLimit,
    teamSize,
    startEnergy,
    rowCount,
    turnEnergy,
    zoneNames: { ...(options.zoneNames ?? DEFAULT_ZONE_NAMES) },
    piles: structuredClone(options.piles ?? DEFAULT_PILES),
    draftTurn: 'p1',
    screenSync,
    rules: { ...(options.rules ?? DEFAULT_RULES) },
    markerTypes: structuredClone(options.markerTypes ?? []),
    trackers: (options.trackers ?? []).map((tracker) => freshTracker(tracker)),
    turnMarker: null,
    lastRandom: null,
    results: structuredClone(options.results ?? []),
    resultRecorded: false,
    gameNumber: options.gameNumber ?? FIRST_GAME_NUMBER,
    lastGameNumber: options.gameNumber ?? FIRST_GAME_NUMBER,
    defs: Object.fromEntries(defs.map((def) => [def.id, def])),
    cards: {},
    zones: Object.fromEntries(ALL_ZONES.map((zone) => [zone, []])) as unknown as Record<ZoneId, string[]>,
    players: {
      p1: { name: names.p1.name, screen: 'draft' },
      p2: { name: names.p2.name, screen: 'draft' },
    },
    log: [],
    nextId: options.nextId ?? 1,
  }

  if (usesPool(mode)) {
    defs.forEach((def) => addCard(state, def, 'pool'))
  } else {
    for (const seat of SEATS) {
      // Shuffle before handing out ids, so a hidden card's id says nothing about its character.
      shuffle([...defs], random).forEach((def) => addCard(state, def, zoneId(seat, 'deck')))
    }
  }
  return state
}

/**
 * Fills in fields added since a game was saved, so a room created by an older version still loads,
 * cleans names stored before they were single lines, and places cards left in a zone the table does
 * not use. Returns the same object when there was nothing to do.
 */
export function upgradeGame(state: GameState): GameState {
  const old = state as Partial<GameState> & Pick<GameState, 'players'>
  const hasRules = old.rules && TABLE_RULES.every((rule) => typeof old.rules![rule] === 'boolean')
  const current =
    old.screenSync &&
    hasRules &&
    Array.isArray(old.markerTypes) &&
    Array.isArray(old.trackers) &&
    old.turnMarker !== undefined &&
    old.lastRandom !== undefined &&
    (old.lastRandom === null || typeof old.lastRandom.n === 'number') &&
    Array.isArray(old.results) &&
    old.results.every((result) => typeof result.n === 'number') &&
    old.resultRecorded !== undefined &&
    old.gameNumber !== undefined &&
    old.lastGameNumber !== undefined &&
    old.teamSize !== undefined &&
    old.startEnergy !== undefined &&
    old.rowCount !== undefined &&
    old.turnEnergy !== undefined &&
    ZONE_KINDS.every((kind) => typeof old.zoneNames?.[kind] === 'string') &&
    PILE_KINDS.every((kind) => old.piles?.[kind]) &&
    ALL_ZONES.every((zone) => Array.isArray(old.zones?.[zone]))
  // Names stored before they were single lines are cleaned too (`oneLine`), so none reaches the log
  // or the AI helper's summary, and the table still saves as a scenario.
  const namesClean = () => gameNames(state).every((name) => typeof name !== 'string' || oneLine(name) === name)
  if (current && SEATS.every((seat) => old.players[seat].screen) && namesClean() && !hasStrandedCards(state)) return state
  const next = structuredClone(state)
  next.screenSync ??= 'together'
  // Older games had the Vanguard and Rearguard, the zones' first names and no extra piles.
  next.rowCount ??= DEFAULT_ROW_COUNT
  next.zoneNames = { ...DEFAULT_ZONE_NAMES, ...next.zoneNames }
  next.piles = { ...structuredClone(DEFAULT_PILES), ...next.piles }
  for (const zone of ALL_ZONES) next.zones[zone] ??= []
  // Older games drafted as many as the board limit, and every card started with no energy.
  next.teamSize ??= null
  next.startEnergy ??= 0
  // Older games added no energy by themselves, and (through `rules` below) defeated nobody.
  next.turnEnergy ??= 0
  next.markerTypes ??= []
  next.trackers ??= []
  next.turnMarker ??= null
  next.lastRandom ??= null
  // A result from before they were numbered reads as older than any new one, so it never shows again.
  if (next.lastRandom) next.lastRandom.n ??= 0
  next.results ??= []
  // Results stored before they were numbered get 0: card ids start at 1, so no new result has it.
  // Their public content distinguishes them in confirmations, including after an undo.
  for (const result of next.results) result.n ??= 0
  next.resultRecorded ??= false
  // A room saved before games were numbered is on its first numbered game.
  next.gameNumber ??= FIRST_GAME_NUMBER
  // Saved before the counter: the highest number it knows of is its own (the room's wake lifts it
  // past its undo history's).
  next.lastGameNumber ??= next.gameNumber
  // Rooms saved before table rules played with every limit on, and before automations with none.
  next.rules = { ...DEFAULT_RULES, ...next.rules }
  for (const seat of SEATS) next.players[seat].screen ??= 'draft'
  cleanGameNames(next)
  // Cards a draft mode, row count or pile setup of an older version left in a zone the table does
  // not use come back to where players see them: no screen shows such a zone, and no move takes
  // cards out of one. Only the room's own state changes, so a reload finds nothing left to place.
  if (hasStrandedCards(next)) {
    next.zones = placeCards(next)
    for (const zone of ALL_ZONES) {
      if (!isRowZone(zone)) for (const id of next.zones[zone]) delete next.cards[id].slot
    }
  }
  return next
}

/** Whether any card is in a zone the table does not use, which only a room saved by an older version can have. */
function hasStrandedCards(state: GameState): boolean {
  return ALL_ZONES.some((zone) => state.zones[zone].length > 0 && !zoneInUse(state, zone))
}

/**
 * Each zone's card ids, with every card in a zone the table does not use placed where the game puts
 * cards it takes back: from a draft zone (pool, deck, choices) to their player's pool or deck, as
 * unkept choices go, unless that would show a player a card hidden from them (then to the owner's
 * team); from anywhere else to their owner's team, as from a row or pile taken away.
 * A card in the pool has no owner: with a set per player it goes to a player short of that character.
 * Placed cards go at the end, so a deck's top cards stay as they were. A card keeps any slot it had.
 */
export function placeCards(state: GameState): Record<ZoneId, string[]> {
  const zones = Object.fromEntries(ALL_ZONES.map((zone) => [zone, zoneInUse(state, zone) ? [...state.zones[zone]] : []])) as Record<ZoneId, string[]>
  for (const zone of ALL_ZONES) {
    if (zoneInUse(state, zone)) continue
    for (const id of state.zones[zone]) {
      const defId = state.cards[id].defId
      const held = (seat: Seat) =>
        ALL_ZONES.filter((z) => zoneOwner(z) === seat).reduce((n, z) => n + zones[z].filter((c) => state.cards[c].defId === defId).length, 0)
      const seat = zoneOwner(zone) ?? (held('p2') < held('p1') ? 'p2' : 'p1')
      const kind = zoneKind(zone)
      const draft = kind === 'pool' || kind === 'deck' || kind === 'offer'
      const team = zoneId(seat, 'team')
      const back = draft ? reserveZone(state.mode, seat) : team
      // Placing a card must not show a player one they could not see. In "Take turns" the reserve is
      // the open pool, which would show a seat's choices to the other player and a face-down deck card
      // to both: those go to the owner's team, hidden from the other player. That game has no zone
      // hidden from both, so a deck card's owner does see it: the least any place there shows.
      const reveals = SEATS.some((viewer) => isSecretFrom(state, zone, viewer) && !isSecretFrom(state, back, viewer))
      zones[reveals ? team : back].push(id)
    }
  }
  return zones
}

/** Returns the next state, or the same object when the action changes nothing. */
export function applyAction(state: GameState, action: Action, ctx: ActionContext): GameState {
  const next = structuredClone(state)
  const changed = reduce(next, action, ctx)
  if (!changed) return state
  if (!NOT_DRAFT_MOVES.has(action.type)) moveFinishedDrafters(state, next, ctx)
  passPickFromFinishedDrafter(next)
  return next
}

/**
 * A player whose draft is done must not hold the pick while the other still needs cards, or the
 * draft is stuck. Adding a card to your own team or deleting a character can cause that.
 */
function passPickFromFinishedDrafter(state: GameState) {
  const other = otherSeat(state.draftTurn)
  if (hasTurns(state) && draftDone(state, state.draftTurn) && !draftDone(state, other)) state.draftTurn = other
}

/**
 * Actions that change the setup or the characters rather than draft a card. They never end a
 * draft, so e.g. deleting the last pool card doesn't throw both players onto the battle screen.
 */
const NOT_DRAFT_MOVES = new Set<Action['type']>([
  'newGame',
  'setSetting',
  'setScreen',
  'setScreenSync',
  'setRule',
  'editCharacter',
  'addCharacter',
  'removeCharacter',
  'loadCharacters',
  // A loaded table sets the screens itself.
  'loadScenario',
  // Taking a pile away can put cards in a team, which is a change of layout, not the last pick.
  'renameZone',
  'setPile',
])

/**
 * Sends players to the battle screen the moment their draft is done: both players once both
 * teams are done (when they switch together), or each player once their own team is done.
 * Only the action that finishes a draft does this, so going back to the draft afterwards sticks.
 */
function moveFinishedDrafters(before: GameState, after: GameState, ctx: ActionContext) {
  if (after.screenSync === 'together') {
    const wasDone = SEATS.every((seat) => draftDone(before, seat))
    const isDone = SEATS.every((seat) => draftDone(after, seat))
    if (wasDone || !isDone || SEATS.every((seat) => after.players[seat].screen === 'battle')) return
    for (const seat of SEATS) after.players[seat].screen = 'battle'
    log(after, ctx, 'made the last pick. On to the battle!')
    return
  }
  for (const seat of SEATS) {
    if (draftDone(before, seat) || !draftDone(after, seat) || after.players[seat].screen === 'battle') continue
    after.players[seat].screen = 'battle'
    log(after, { ...ctx, seat }, 'finished drafting and moved to the battle')
  }
}

function reduce(state: GameState, action: Action, ctx: ActionContext): boolean {
  switch (action.type) {
    case 'move': {
      const card = ownValue(state.cards, action.cardId)
      const from = findZone(state, action.cardId)
      const to = action.to
      if (!card || !from || !(to in state.zones) || (action.from !== undefined && action.from !== from)) return false
      // Your own side and the pool, or (own-side rule off) any card you can see, to either side.
      if (!canTakeFrom(state, from, ctx.seat) || !canUseZone(state, to, ctx.seat)) return false
      // Taking a card out of the pool or your choices is a draft pick, and only allowed on your pick,
      // wherever it goes: even into choices, where it would be hidden without the pick passing.
      if (isDraftSource(from) && !canPick(state, ctx.seat)) return false
      // Choices are dealt only by Draw & keep. A pool card parked in choices would be hidden without the pick passing.
      if (from === 'pool' && zoneKind(to) === 'offer') return false
      const drafting = isDraftSource(from) && !isDraftSource(to)
      // The other player learns the card only if they could see it before or after the move.
      const other = otherSeat(ctx.seat)
      const unseen = isSecretFrom(state, from, other) && isSecretFrom(state, to, other)

      if (!isRowZone(to)) {
        if (from === to) return false
        removeFrom(state.zones[from], card.id)
        delete card.slot
        if (to === 'pool' || zoneKind(to) === 'deck') putInReserve(state, card.id, to)
        else state.zones[to].push(card.id)
        if (drafting) {
          finishDraft(state, ctx, card.id, from, to)
        } else if (zoneKind(from) === 'team' && (to === 'pool' || to === zoneId(ctx.seat, 'deck'))) {
          const where = reserveLabel(state, to)
          log(state, ctx, `put ${cardName(state, card.id)} back in ${where}`, { publicText: `put a character back in ${where}` })
        } else {
          const where = zoneLabel(state, to)
          log(state, ctx, `moved ${cardName(state, card.id)} to ${where}`, unseen ? { publicText: `moved a character to ${where}` } : {})
        }
        return true
      }

      const slot = action.slot ?? firstFreeSlot(state, to)
      if (slot === null || !Number.isInteger(slot) || slot < 0 || slot >= state.slotsPerRow) return false
      if (from === to && card.slot === slot) return false
      const occupant = cardInSlot(state, to, slot)

      if (occupant) {
        // An occupied slot only takes a card coming from another slot: the two swap places.
        if (!isRowZone(from) || card.slot === undefined) return false
        const other = state.cards[occupant]
        other.slot = card.slot
        card.slot = slot
        if (from !== to) {
          removeFrom(state.zones[from], card.id)
          removeFrom(state.zones[to], other.id)
          state.zones[to].push(card.id)
          state.zones[from].push(other.id)
        }
        log(state, ctx, `swapped ${cardName(state, card.id)} and ${cardName(state, other.id)}`)
        return true
      }

      // A new arrival on a player's board (not a move between their own rows) must fit under the limit.
      const arriving = !isRowZone(from) || zoneOwner(from) !== zoneOwner(to)
      if (arriving && !boardHasRoom(state, zoneOwner(to)!, to)) return false
      if (from !== to) {
        removeFrom(state.zones[from], card.id)
        state.zones[to].push(card.id)
      }
      card.slot = slot
      if (drafting) finishDraft(state, ctx, card.id, from, to)
      else log(state, ctx, `moved ${cardName(state, card.id)} to ${zoneLabel(state, to)} slot ${slot + 1}`)
      return true
    }

    case 'adjustHp':
    case 'adjustEnergy': {
      const card = ownValue(state.cards, action.cardId)
      if (!card || action.delta === 0) return false
      // A card you can't see can't be edited: the log would name it.
      if (isSecretFrom(state, findZone(state, card.id)!, ctx.seat)) return false
      // Anyone can change HP (attacks hit the other side); energy belongs to the card's owner.
      if (action.type === 'adjustEnergy' && !canChangeEnergy(state, card.id, ctx.seat)) return false
      const field = action.type === 'adjustHp' ? 'hp' : 'energy'
      const before = card[field]
      const after = Math.max(0, before + action.delta)
      if (after === before) return false
      card[field] = after
      logCount(state, ctx, card.id, field, field === 'hp' ? 'HP' : 'energy', before, after)
      if (field === 'hp' && after === 0) defeatAtZero(state, card.id)
      return true
    }

    case 'adjustMarker':
    case 'setTag': {
      const card = ownValue(state.cards, action.cardId)
      const type = state.markerTypes.find((t) => t.id === action.markerId)
      if (!card || !type || type.kind !== (action.type === 'adjustMarker' ? 'counter' : 'tag')) return false
      // Like HP: either player, on any card they can see. A hidden card's log line would name it.
      const zone = findZone(state, card.id)!
      if (isSecretFrom(state, zone, ctx.seat)) return false
      const before = card.markers?.[type.id] ?? 0
      let after: number
      if (action.type === 'adjustMarker') {
        if (!Number.isInteger(action.delta)) return false
        after = Math.min(MARKER_LIMITS.max, Math.max(0, before + action.delta))
      } else {
        if (typeof action.on !== 'boolean') return false
        after = action.on ? 1 : 0
      }
      if (after === before) return false
      const markers = (card.markers ??= {})
      if (after > 0) markers[type.id] = after
      else delete markers[type.id]
      if (Object.keys(markers).length === 0) delete card.markers
      if (action.type === 'adjustMarker') {
        logCount(state, ctx, card.id, `marker:${type.id}`, type.name, before, after)
        return true
      }
      const name = cardName(state, card.id)
      const secret = isSecretFrom(state, zone, otherSeat(ctx.seat))
      const text = action.on ? `${name} is ${type.name}` : `${name} is no longer ${type.name}`
      const publicText = action.on ? `a hidden character is ${type.name}` : `a hidden character is no longer ${type.name}`
      log(state, ctx, text, secret ? { publicText } : {})
      return true
    }

    case 'addMarkerType': {
      const name = cleanMarkerName(action.name)
      if (!name || !MARKER_KINDS.includes(action.kind) || state.markerTypes.length >= MARKER_LIMITS.types) return false
      if (markerNameTaken(state, name)) return false
      const taken = Object.fromEntries(state.markerTypes.map((t) => [t.id, t]))
      // The first colour no marker has yet, so markers look different for as long as the palette lasts.
      const used = new Set(state.markerTypes.map((t) => t.color))
      const free = Array.from({ length: MARKER_COLORS }, (_, i) => i).find((i) => !used.has(i))
      const color = free ?? state.markerTypes.length % MARKER_COLORS
      state.markerTypes.push({ id: newRandomId('mk', taken, ctx.random), name, kind: action.kind, color })
      log(state, ctx, `added the marker ${name}`)
      return true
    }

    case 'renameMarkerType': {
      const type = state.markerTypes.find((t) => t.id === action.markerId)
      const name = cleanMarkerName(action.name)
      if (!type || !name || name === type.name || markerNameTaken(state, name, type.id)) return false
      log(state, ctx, `renamed the marker ${type.name} to ${name}`)
      type.name = name
      return true
    }

    case 'removeMarkerType': {
      const type = state.markerTypes.find((t) => t.id === action.markerId)
      if (!type) return false
      state.markerTypes = state.markerTypes.filter((t) => t !== type)
      for (const card of Object.values(state.cards)) {
        if (!card.markers) continue
        delete card.markers[type.id]
        if (Object.keys(card.markers).length === 0) delete card.markers
      }
      log(state, ctx, `removed the marker ${type.name}`)
      return true
    }

    case 'addTracker': {
      const name = cleanTrackerName(action.name)
      const { scope, start } = action
      if (!name || !TRACKER_SCOPES.includes(scope) || !isIntBetween(start, TRACKER_LIMITS.min, TRACKER_LIMITS.max)) return false
      if (state.trackers.length >= TRACKER_LIMITS.trackers || trackerNameTaken(state, name)) return false
      const taken = Object.fromEntries(state.trackers.map((t) => [t.id, t]))
      state.trackers.push(freshTracker({ id: newRandomId('tr', taken, ctx.random), name, scope, start, values: {} }))
      log(state, ctx, `added the tracker ${name} (${scope === 'shared' ? 'shared' : 'each player'}, starts at ${start})`)
      return true
    }

    case 'renameTracker': {
      const tracker = state.trackers.find((t) => t.id === action.trackerId)
      const name = cleanTrackerName(action.name)
      if (!tracker || !name || name === tracker.name || trackerNameTaken(state, name, tracker.id)) return false
      log(state, ctx, `renamed the tracker ${tracker.name} to ${name}`)
      tracker.name = name
      return true
    }

    case 'removeTracker': {
      const tracker = state.trackers.find((t) => t.id === action.trackerId)
      if (!tracker) return false
      state.trackers = state.trackers.filter((t) => t !== tracker)
      log(state, ctx, `removed the tracker ${tracker.name}`)
      return true
    }

    case 'adjustTracker': {
      const tracker = state.trackers.find((t) => t.id === action.trackerId)
      if (!tracker || !trackerSides(tracker.scope).includes(action.side) || !Number.isInteger(action.delta)) return false
      if (!isThisGame(state, action.gameNumber)) return false
      const before = tracker.values[action.side] ?? tracker.start
      const after = Math.min(TRACKER_LIMITS.max, Math.max(TRACKER_LIMITS.min, before + action.delta))
      if (after === before) return false
      tracker.values[action.side] = after
      const subject = action.side === 'shared' ? tracker.name : `${state.players[action.side].name}'s ${tracker.name}`
      logChange(state, ctx, `tracker:${tracker.id}:${action.side}`, subject, before, after)
      return true
    }

    case 'startTurns': {
      const { first } = action
      if (first !== 'random' && !SEATS.includes(first)) return false
      const seat = first === 'random' ? (ctx.random() < 0.5 ? 'p1' : 'p2') : first
      state.turnMarker = { seat, number: 1 }
      const how = first === 'random' ? 'picked who goes first at random' : 'started counting turns'
      // The first player's turn begins, so they gain the energy like anyone whose turn comes.
      log(state, ctx, `${how}. ${turnLabel(state)}${giveTurnEnergy(state)}`)
      return true
    }

    case 'endTurn': {
      const marker = state.turnMarker
      // Only the turn the player saw: a second press of the same button must not skip the next player.
      if (!marker || action.turn !== marker.number || marker.number >= MAX_TURN) return false
      // Either player may press it, so the log names whose turn it was when it wasn't their own.
      const whose = marker.seat === ctx.seat ? 'their' : `${state.players[marker.seat].name}'s`
      marker.seat = otherSeat(marker.seat)
      marker.number++
      log(state, ctx, `ended ${whose} turn. ${turnLabel(state)}${giveTurnEnergy(state)}`)
      return true
    }

    case 'setTurn': {
      const { seat, number } = action
      if (!SEATS.includes(seat) || !isIntBetween(number, 1, MAX_TURN)) return false
      if (state.turnMarker?.seat === seat && state.turnMarker.number === number) return false
      // A correction, not a turn passing: no energy, or fixing the marker would pay a player twice.
      state.turnMarker = { seat, number }
      log(state, ctx, `set the turn marker. ${turnLabel(state)}`)
      return true
    }

    case 'rollDice': {
      const { count, sides } = action
      if (!isIntBetween(count, 1, MAX_DICE) || !DIE_SIDES.some((n) => n === sides)) return false
      const rolls = Array.from({ length: count }, () => Math.floor(ctx.random() * sides) + 1)
      const total = rolls.reduce((sum, n) => sum + n, 0)
      const sum = count === 1 ? `${total}` : `${rolls.join(' + ')} = ${total}`
      showResult(state, ctx, { kind: 'dice', text: `rolled ${count}d${sides}: ${sum}`, dice: { sides, rolls, total } })
      return true
    }

    case 'flipCoin': {
      const coin = ctx.random() < 0.5 ? 'heads' : 'tails'
      showResult(state, ctx, { kind: 'coin', text: `flipped a coin: ${coin}`, coin })
      return true
    }

    case 'pickAtRandom': {
      const { from } = action
      if (from !== 'both' && !SEATS.includes(from)) return false
      // Only cards on a board: they are face up for both players, so the result names nothing secret.
      const seats = from === 'both' ? SEATS : [from]
      const zones = seats.flatMap((seat) => rowsInUse(state, seat))
      const candidates = zones.flatMap((zone) => state.zones[zone])
      if (candidates.length === 0) return false
      const cardId = candidates[Math.floor(ctx.random() * candidates.length)]
      const text = `picked at random: ${cardName(state, cardId)} (${zoneLabel(state, findZone(state, cardId)!)})`
      showResult(state, ctx, { kind: 'pick', text, cardId })
      return true
    }

    case 'addNote': {
      const text = cleanNote(action.text)
      if (!text) return false
      // No merge key, so a note never merges with a move, and a quick tap after it starts a new line.
      // It goes through the same log cap as every move, so notes can't grow the log past MAX_LOG.
      log(state, ctx, text, { note: true })
      return true
    }

    case 'recordResult': {
      const { winner } = action
      if (!WINNERS.includes(winner)) return false
      // Meant for a game that has since been replaced: recording it here would give the new game
      // the old one's winner.
      if (!isThisGame(state, action.gameNumber)) return false
      // One result per game. The same winner again keeps the result as it was recorded, even if
      // names or cards changed since; another winner corrects it, with the table as it is now.
      // A stored game could say a result is recorded with none left: then this is a first record.
      const last = state.resultRecorded ? state.results.at(-1) : undefined
      if (last?.winner === winner) return false
      const result: GameResult = {
        n: state.nextId++,
        at: ctx.now,
        mode: state.mode,
        winner,
        names: { p1: state.players.p1.name, p2: state.players.p2.name },
        turn: state.turnMarker?.number ?? null,
        sides: { p1: resultSide(state, 'p1'), p2: resultSide(state, 'p2') },
      }
      const again = last !== undefined
      if (again) state.results.pop()
      state.results.push(result)
      if (state.results.length > MAX_RESULTS) state.results.splice(0, state.results.length - MAX_RESULTS)
      state.resultRecorded = true
      log(state, ctx, `${again ? 'changed' : 'recorded'} the result: ${resultWords(result)}`)
      return true
    }

    case 'removeLastResult': {
      // Sent for results that have changed since, e.g. by its own first tap: it would remove one
      // the player never meant to.
      if (!sawResults(state, action.seen)) return false
      const last = state.results.pop()
      if (!last) return false
      // Whichever game it was from, this game's result (if any) was the newest, so it is gone now.
      state.resultRecorded = false
      log(state, ctx, `removed the last result (${resultWords(last)})`)
      return true
    }

    case 'clearResults': {
      const count = state.results.length
      if (count === 0) return false
      // The other player added or corrected one after this player confirmed: they never saw it.
      if (!sawResults(state, action.seen)) return false
      state.results = []
      state.resultRecorded = false
      log(state, ctx, `cleared ${count === 1 ? '1 result' : `${count} results`}`)
      return true
    }

    case 'stopTurns': {
      if (!state.turnMarker) return false
      state.turnMarker = null
      log(state, ctx, 'stopped counting turns')
      return true
    }

    case 'randomPick': {
      const pool = state.zones.pool
      if (pool.length === 0 || action.seat !== ctx.seat || !canPick(state, ctx.seat)) return false
      const [cardId] = pool.splice(Math.floor(ctx.random() * pool.length), 1)
      state.zones[zoneId(action.seat, 'team')].push(cardId)
      log(state, ctx, `randomly picked ${cardName(state, cardId)}`, { publicText: 'randomly picked a character' })
      if (hasTurns(state)) state.draftTurn = otherSeat(action.seat)
      return true
    }

    case 'offer': {
      const choices = state.zones[zoneId(action.seat, 'offer')]
      // Each player draws from their own pool, so neither can run the other out of characters.
      const pool = state.zones[reserveZone(state.mode, action.seat)]
      // One set of choices at a time: keep one before drawing again.
      // Dealing from the shared pool takes cards out of it, so like any pick it waits for your turn.
      if (action.seat !== ctx.seat || !canPick(state, ctx.seat)) return false
      // Only "Draw & keep" shows choices: anywhere else the dealt cards would be out of reach.
      if (!zoneInUse(state, zoneId(action.seat, 'offer'))) return false
      if (choices.length > 0 || pool.length === 0 || action.count < 1) return false
      const count = Math.min(action.count, pool.length)
      for (let i = 0; i < count; i++) {
        choices.push(...pool.splice(Math.floor(ctx.random() * pool.length), 1))
      }
      log(state, ctx, `drew ${count} to choose from`)
      return true
    }

    case 'draw': {
      if (action.seat !== ctx.seat) return false
      // Draw is "Own deck"'s. In "Draw & keep" the deck is a hidden pool, reached only by `offer`:
      // drawing straight into the team would skip choosing. "Take turns" uses no deck at all.
      if (state.mode !== 'ownDecks') return false
      const deck = state.zones[zoneId(action.seat, 'deck')]
      const drawn = deck.splice(0, Math.max(0, action.count))
      if (drawn.length === 0) return false
      state.zones[zoneId(action.seat, 'team')].push(...drawn)
      log(state, ctx, `drew ${nameList(drawn.map((id) => cardName(state, id)))}`, {
        publicText: `drew ${drawn.length === 1 ? 'a character' : `${drawn.length} characters`}`,
      })
      return true
    }

    case 'newGame': {
      const slotsPerRow = SLOT_CHOICES.find((n) => n === action.slotsPerRow) ?? state.slotsPerRow
      const boardLimit = BOARD_LIMIT_CHOICES.find((n) => n === action.boardLimit) ?? state.boardLimit
      const screenSync = SCREEN_SYNCS.find((sync) => sync === action.screenSync) ?? state.screenSync
      // Left out or out of range keeps the current value, like the others. Null is a team size of "same as the board limit".
      const teamSize = action.teamSize !== undefined && isSettingValue('teamSize', action.teamSize) ? action.teamSize : state.teamSize
      const startEnergy = isSettingValue('startEnergy', action.startEnergy) ? (action.startEnergy as number) : state.startEnergy
      const rowCount = isSettingValue('rowCount', action.rowCount) ? (action.rowCount as number) : state.rowCount
      const turnEnergy = isSettingValue('turnEnergy', action.turnEnergy) ? (action.turnEnergy as number) : state.turnEnergy
      const fresh = createGame(
        Object.values(state.defs),
        {
          mode: action.mode,
          slotsPerRow,
          boardLimit,
          teamSize,
          startEnergy,
          rowCount,
          turnEnergy,
          zoneNames: state.zoneNames,
          piles: state.piles,
          screenSync,
          rules: state.rules,
          markerTypes: state.markerTypes,
          trackers: state.trackers,
          results: state.results,
          names: state.players,
          nextId: state.nextId,
          gameNumber: nextGameNumber(state),
        },
        ctx.random,
      )
      Object.assign(state, fresh, { log: state.log })
      const modeName = DRAFT_MODE_INFO[action.mode].name.toLowerCase()
      // Settings still at their defaults go unmentioned, so the usual line stays short.
      const extras = [
        ...(rowCount !== DEFAULT_ROW_COUNT ? [rowCount === 1 ? '1 row' : `${rowCount} rows`] : []),
        ...(teamSize !== null ? [`teams of ${teamSize}`] : []),
        ...(startEnergy > 0 ? [`${startEnergy} starting energy`] : []),
        ...(turnEnergy > 0 ? [`${turnEnergy} energy each turn`] : []),
      ]
      const settings = [`${slotsPerRow} slots per row`, `${boardLimit} on the board`, ...extras].join(', ')
      log(state, ctx, `started a new game (${modeName}, ${settings})`)
      return true
    }

    case 'setSetting': {
      const { setting, value, seen } = action
      if (!GAME_SETTINGS.includes(setting) || !isSettingValue(setting, value) || state[setting] === value) return false
      if (seen && (setting !== 'rowCount' || value === null || !sawRowChange(state, value, seen))) return false
      if (setting === 'teamSize') {
        // Only where the draft ends moves. Nobody loses a character when it goes down, and a player
        // already in the battle can go back to the draft for more when it goes up.
        state.teamSize = value
        log(state, ctx, value === null ? `made the team size match the board limit (${state.boardLimit})` : `set the team size to ${value}`)
        return true
      }
      const number = value as number
      if (setting === 'boardLimit') {
        // Like turning the board limit rule back on: nobody over the new limit is taken off the board,
        // only new arrivals wait for a place. With no team size set, the draft now ends at the new limit too.
        state.boardLimit = number
        log(state, ctx, `set the board limit to ${number}`)
      } else if (setting === 'startEnergy') {
        // Cards not drafted yet are as good as new, so those still at the old start take the new one.
        // A drafted card keeps its energy: its game has started. Like a full-HP card when a character's HP is edited.
        for (const zone of ALL_ZONES) {
          if (!isDraftSource(zone) && zoneKind(zone) !== 'deck') continue
          for (const id of state.zones[zone]) {
            if (state.cards[id].energy === state.startEnergy) state.cards[id].energy = number
          }
        }
        state.startEnergy = number
        log(state, ctx, `set the starting energy to ${number}`)
      } else if (setting === 'turnEnergy') {
        // Only from the next time the turn passes: nobody gains energy now.
        state.turnEnergy = number
        log(state, ctx, number === 0 ? 'turned off energy each turn' : `set energy each turn to ${number}`)
      } else if (setting === 'rowCount') {
        const benched = setRowCount(state, number)
        // Like slots: cards in a row are face up to both players, so naming them gives nothing away.
        const moved = benched.map((id) => `${cardName(state, id)} to ${zoneLabel(state, findZone(state, id)!)}`)
        const rows = number === 1 ? '1 row' : `${number} rows`
        log(state, ctx, `set the board to ${rows}${moved.length > 0 ? ` (row taken away: moved ${nameList(moved)})` : ''}`)
      } else {
        const benched = setSlotsPerRow(state, number)
        // Cards in a row are face up to both players, so naming them gives nothing away.
        const moved = benched.map((id) => `${cardName(state, id)} to ${zoneLabel(state, findZone(state, id)!)}`)
        log(state, ctx, `set slots per row to ${number}${moved.length > 0 ? ` (no room left: moved ${nameList(moved)})` : ''}`)
      }
      return true
    }

    case 'setName': {
      // You can only name yourself.
      if (action.seat !== ctx.seat) return false
      const name = cleanPlayerName(action.name)
      if (!name || state.players[action.seat].name === name) return false
      state.players[action.seat].name = name
      return true
    }

    case 'editCharacter': {
      const def = ownValue(state.defs, action.defId)
      const edit = cleanCharacterEdit(action.def)
      if (!def || !edit) return false
      const changes = characterChanges(def, edit)
      if (changes.length === 0) return false
      // A card at full HP stays at full HP. A damaged card keeps the HP it has.
      for (const card of Object.values(state.cards)) {
        if (card.defId === def.id && card.hp === def.hp) card.hp = edit.hp
      }
      const oldName = def.name
      Object.assign(def, edit)
      log(state, ctx, `edited ${oldName}: ${changes.join(', ')}`)
      return true
    }

    case 'addCharacter': {
      const edit = cleanCharacterEdit(action.def)
      if (!edit || !NEW_CHARACTER_PLACES.includes(action.to)) return false
      if (Object.keys(state.defs).length >= MAX_CHARACTERS) return false
      const id = newRandomId('def', state.defs, ctx.random)
      const def: CharacterDef = { id, ...edit }
      state.defs[id] = def
      const team = zoneId(ctx.seat, 'team')
      const toTeam = action.to === 'team'
      if (usesPool(state.mode)) {
        addCard(state, def, toTeam ? team : 'pool')
        log(state, ctx, `added ${def.name} to ${toTeam ? `their ${zoneWord(state, 'team')}` : `the ${zoneWord(state, 'pool')}`}`)
        return true
      }
      for (const seat of SEATS) {
        if (toTeam && seat === ctx.seat) addCard(state, def, team)
        else addFaceDown(state, def, zoneId(seat, 'deck'), ctx.random)
      }
      const other = zoneLabel(state, zoneId(otherSeat(ctx.seat), 'deck'))
      const kind = reserveKind(state.mode)
      // "both players' decks" for the first names; a name the players chose isn't made plural by guesswork.
      const both = state.zoneNames[kind] === DEFAULT_ZONE_NAMES[kind] ? `both players' ${zoneWord(state, kind)}s` : `each player's ${state.zoneNames[kind]}`
      log(state, ctx, toTeam ? `added ${def.name} to their ${zoneWord(state, 'team')}, and one to ${other}` : `added ${def.name} to ${both}`)
      return true
    }

    case 'removeCharacter': {
      const def = ownValue(state.defs, action.defId)
      if (!def) return false
      for (const zone of ALL_ZONES) {
        state.zones[zone] = state.zones[zone].filter((cardId) => state.cards[cardId].defId !== def.id)
      }
      for (const card of Object.values(state.cards)) {
        if (card.defId === def.id) delete state.cards[card.id]
      }
      delete state.defs[def.id]
      log(state, ctx, `deleted ${def.name}`)
      return true
    }

    case 'loadCharacters': {
      const { characters } = action
      if (!Array.isArray(characters) || characters.length === 0 || characters.length > MAX_CHARACTERS) return false
      const edits = characters.map(cleanCharacterEdit)
      // All or nothing: half a set would be a confusing game to play.
      if (edits.some((edit) => edit === null)) return false
      const defs: CharacterDef[] = []
      const taken: Record<string, CharacterDef> = {}
      for (const edit of edits as CharacterEdit[]) {
        const def = { id: newRandomId('def', taken, ctx.random), ...edit }
        taken[def.id] = def
        defs.push(def)
      }
      const { mode, slotsPerRow, boardLimit, teamSize, startEnergy, rowCount, turnEnergy, zoneNames, piles, screenSync, rules, markerTypes, trackers, results } = state
      // Results are by character name, so they still mean something with another card set.
      const options = { mode, slotsPerRow, boardLimit, teamSize, startEnergy, rowCount, turnEnergy, zoneNames, piles, screenSync, rules, markerTypes, trackers, results }
      const fresh = createGame(defs, { ...options, names: state.players, nextId: state.nextId, gameNumber: nextGameNumber(state) }, ctx.random)
      Object.assign(state, fresh, { log: state.log })
      const name = cleanSetName(action.name)
      const count = defs.length === 1 ? '1 character' : `${defs.length} characters`
      log(state, ctx, `loaded ${name ? `the card set "${name}"` : 'a card set'} (${count})`)
      return true
    }

    case 'loadScenario':
      return loadScenario(state, action.scenario, ctx)

    case 'setScreen': {
      if (!SCREENS.includes(action.screen)) return false
      const together = state.screenSync === 'together'
      const seats = together ? SEATS : [ctx.seat]
      if (seats.every((seat) => state.players[seat].screen === action.screen)) return false
      for (const seat of seats) state.players[seat].screen = action.screen
      const battle = action.screen === 'battle'
      if (together) log(state, ctx, battle ? 'started the battle for both players' : 'took both players back to the draft')
      else log(state, ctx, battle ? 'moved to the battle' : 'went back to the draft')
      return true
    }

    case 'setScreenSync': {
      if (!SCREEN_SYNCS.includes(action.sync) || state.screenSync === action.sync) return false
      state.screenSync = action.sync
      if (action.sync === 'together') {
        // From now on both players share one screen: the one whoever switched is looking at.
        const screen = state.players[ctx.seat].screen
        for (const seat of SEATS) state.players[seat].screen = screen
        log(state, ctx, 'made both players switch screens together')
      } else {
        log(state, ctx, 'let each player switch screens on their own')
      }
      return true
    }

    case 'renameZone': {
      const { kind } = action
      const name = cleanZoneName(action.name)
      if (!ZONE_KINDS.includes(kind) || !name || name === state.zoneNames[kind] || zoneNameTaken(state, name, kind)) return false
      log(state, ctx, `renamed ${state.zoneNames[kind]} to ${name}`)
      state.zoneNames[kind] = name
      return true
    }

    case 'setPile': {
      const { pile, seen } = action
      if (!PILE_KINDS.includes(pile)) return false
      const shared = pile === 'sharedPile1' || pile === 'sharedPile2'
      const before = state.piles[pile]
      const on = action.on === undefined ? before.on : action.on
      const secret = action.secret === undefined ? before.secret : action.secret
      // Only a player's own pile can be secret: a shared one would hide cards from both players.
      if (typeof on !== 'boolean' || typeof secret !== 'boolean' || (shared && secret)) return false
      const after = { on, secret }
      if (seen && (shared || !sawPileChange(state, pile, after, seen))) return false
      const oldName = state.zoneNames[pile]
      const name = action.name === undefined ? oldName : cleanZoneName(action.name)
      if (!name || zoneNameTaken(state, name, pile)) return false
      if (on === before.on && secret === before.secret && name === oldName) return false
      // A shared pile has no owner to give its cards back to, so it is taken away only once it is empty.
      if (shared && before.on && !on && state.zones[pile].length > 0) return false
      // Cards leave a pile that is taken away, and a secret pile made open, which would otherwise turn
      // them face up. They go to their owner's team, still secret, as cards in a row taken away do.
      const moved: string[] = []
      if (!shared && pileEmpties(before, after)) {
        for (const seat of SEATS) {
          const ids = state.zones[zoneId(seat, pile)].splice(0)
          if (ids.length === 0) continue
          state.zones[zoneId(seat, 'team')].push(...ids)
          const team = zoneLabel(state, zoneId(seat, 'team'))
          // Only a pile both players could see has its cards named, so nothing secret is named to anyone.
          const what = before.secret ? (ids.length === 1 ? '1 character' : `${ids.length} characters`) : nameList(ids.map((id) => cardName(state, id)))
          moved.push(`${what} to ${team}`)
        }
      }
      state.piles[pile] = after
      state.zoneNames[pile] = name
      const parts: string[] = []
      if (name !== oldName) parts.push(`renamed ${oldName} to ${name}`)
      const visibility = secret ? 'secret' : 'open'
      if (on !== before.on) {
        if (!on) parts.push(`took away ${name}`)
        else parts.push(shared ? `added the shared pile ${name}` : `added ${name} for each player (${visibility})`)
      }
      if (secret !== before.secret && !(on && !before.on)) parts.push(`made ${name} ${visibility}`)
      log(state, ctx, `${parts.join(', ')}${moved.length > 0 ? ` (moved ${moved.join(', ')})` : ''}`)
      return true
    }

    case 'setRule': {
      const { rule, on } = action
      if (!TABLE_RULES.includes(rule) || typeof on !== 'boolean' || state.rules[rule] === on) return false
      state.rules[rule] = on
      // Picks don't pass while the turn order is off, so when it comes back on the pick goes to
      // whoever has fewer characters (a tie leaves it where it was), and never to a finished drafter.
      if (rule === 'turnOrder' && on) {
        const [mine, theirs] = [draftedCount(state, state.draftTurn), draftedCount(state, otherSeat(state.draftTurn))]
        if (theirs < mine) state.draftTurn = otherSeat(state.draftTurn)
        passPickFromFinishedDrafter(state)
      }
      const pick = rule === 'turnOrder' && hasTurns(state) ? `. It's ${state.players[state.draftTurn].name}'s pick` : ''
      log(state, ctx, `turned ${on ? 'on' : 'off'} ${RULE_LOG_NAMES[rule]}${pick}`)
      return true
    }
  }
}

/**
 * Replaces the table with a scenario: its characters, settings, layout, markers, trackers, turn
 * marker and every card where it was. The players keep their names, the log and the results.
 *
 * Every id is new. The file's ids are only how its cards point at their character and markers, and
 * could clash with this game's or be crafted. New ids also never match one this game had, so a stale
 * edit or move from the other browser can't reach a loaded part: card ids carry on from `nextId`, and
 * go in table order after face-down piles are shuffled, so a face-down card's id says nothing about its character.
 */
function loadScenario(state: GameState, scenario: Scenario, ctx: ActionContext): boolean {
  const takenDefs: Record<string, unknown> = { ...state.defs }
  const defs: Record<string, CharacterDef> = {}
  // Maps from the file's ids, so an id like __proto__ is only a key.
  const defIds = new Map<string, string>()
  for (const { id, name, role, hp, trait, abilities } of scenario.characters) {
    const def: CharacterDef = { id: newRandomId('def', takenDefs, ctx.random), name, role, hp, trait, abilities: structuredClone(abilities) }
    takenDefs[def.id] = def
    defs[def.id] = def
    defIds.set(id, def.id)
  }
  const takenMarkers: Record<string, unknown> = Object.fromEntries(state.markerTypes.map((type) => [type.id, type]))
  const markerIds = new Map<string, string>()
  const markerTypes = scenario.markerTypes.map(({ id, name, kind, color }): MarkerType => {
    const type = { id: newRandomId('mk', takenMarkers, ctx.random), name, kind, color }
    takenMarkers[type.id] = type
    markerIds.set(id, type.id)
    return type
  })
  const takenTrackers: Record<string, unknown> = Object.fromEntries(state.trackers.map((tracker) => [tracker.id, tracker]))
  const trackers = scenario.trackers.map(({ name, scope, start, values }): Tracker => {
    const tracker = {
      id: newRandomId('tr', takenTrackers, ctx.random),
      name,
      scope,
      start,
      values: Object.fromEntries(trackerSides(scope).map((side) => [side, values[side] ?? start])),
    }
    takenTrackers[tracker.id] = tracker
    return tracker
  })
  const cards: Record<string, CardInstance> = {}
  const zones = Object.fromEntries(ALL_ZONES.map((zone) => [zone, []])) as unknown as Record<ZoneId, string[]>
  let nextId = state.nextId
  const layout = { ...state, piles: scenario.piles }
  for (const zone of ALL_ZONES) {
    const list = [...(scenario.zones[zone] ?? [])]
    // A pile face down to both players (a deck) is shuffled. A scenario can be saved, played on and
    // loaded again, and whoever saw the draws in between would otherwise know what comes next.
    // Zones a player can see keep their order: that is the position the scenario is for.
    if (SEATS.every((seat) => isSecretFrom(layout, zone, seat))) shuffle(list, ctx.random)
    // Ids are handed out after the shuffle, so they say nothing about a face-down card.
    for (const { character, hp, energy, markers, slot } of list) {
      const defId = defIds.get(character)
      // Only a scenario that skipped parseScenario can point at something it doesn't have.
      if (defId === undefined) return false
      const card: CardInstance = { id: `c${nextId++}`, defId, hp, energy }
      if (markers) {
        const entries: [string, number][] = []
        for (const [id, value] of Object.entries(markers)) {
          const markerId = markerIds.get(id)
          if (markerId === undefined) return false
          entries.push([markerId, value])
        }
        if (entries.length > 0) card.markers = Object.fromEntries(entries)
      }
      if (slot !== undefined) card.slot = slot
      cards[card.id] = card
      zones[zone].push(card.id)
    }
  }
  Object.assign(state, {
    mode: scenario.mode,
    ...scenario.settings,
    screenSync: scenario.screenSync,
    rules: { ...scenario.rules },
    zoneNames: { ...scenario.zoneNames },
    piles: structuredClone(scenario.piles),
    draftTurn: scenario.draftTurn,
    markerTypes,
    trackers,
    turnMarker: scenario.turnMarker ? { ...scenario.turnMarker } : null,
    // A different game from here on, like a new game: no latest roll, no result recorded for it yet,
    // and the next game number, so a result meant for the table before it is refused.
    lastRandom: null,
    resultRecorded: false,
    gameNumber: nextGameNumber(state),
    lastGameNumber: nextGameNumber(state),
    defs,
    cards,
    zones,
    nextId,
  })
  // Each player sees what a game at this point would show: the battle once the draft is done
  // (both players' drafts, when they switch together), else the draft.
  const done = (seat: Seat) => draftDone(state, seat)
  for (const seat of SEATS) {
    const battle = state.screenSync === 'together' ? SEATS.every(done) : done(seat)
    state.players[seat].screen = battle ? 'battle' : 'draft'
  }
  const name = cleanSetName(scenario.name)
  log(state, ctx, `loaded ${name ? `the scenario "${name}"` : 'a scenario'}`)
  return true
}

/**
 * Checks and tidies an edited character from a form or an untrusted browser: trims the text
 * and drops unknown fields. Returns null when something is missing, too long or out of range.
 */
export function cleanCharacterEdit(value: unknown): CharacterEdit | null {
  if (typeof value !== 'object' || value === null) return null
  const { name, role, hp, trait, abilities } = value as Record<string, unknown>
  const limits = CHARACTER_LIMITS
  // The name and role are one-line labels; the trait and ability texts may run over several lines.
  const tidyName = cleanName(name, limits.name)
  const cleanRole = cleanName(role, limits.role)
  const cleanTrait = cleanText(trait, limits.text)
  if (!tidyName || !cleanRole || cleanTrait === null) return null
  if (!isIntBetween(hp, 1, limits.hp)) return null
  if (!Array.isArray(abilities) || abilities.length > limits.abilities) return null
  const cleanAbilities: Ability[] = []
  for (const ability of abilities) {
    if (typeof ability !== 'object' || ability === null) return null
    const abilityName = cleanName(ability.name, limits.name)
    const text = cleanText(ability.text, limits.text)
    if (!abilityName || text === null || !isIntBetween(ability.cost, 0, limits.cost)) return null
    cleanAbilities.push({ name: abilityName, cost: ability.cost, text })
  }
  return { name: tidyName, role: cleanRole, hp, trait: cleanTrait, abilities: cleanAbilities }
}

/** A marker's name, trimmed. Null when it is not text, empty or too long. */
export function cleanMarkerName(value: unknown): string | null {
  return cleanName(value, MARKER_LIMITS.name) || null
}

/** Whether another marker type already has this name (in any case), which would make the log ambiguous. */
function markerNameTaken(state: GameState, name: string, exceptId?: string): boolean {
  return state.markerTypes.some((t) => t.id !== exceptId && t.name.toLowerCase() === name.toLowerCase())
}

/** A tracker's name, trimmed. Null when it is not text, empty or too long. */
export function cleanTrackerName(value: unknown): string | null {
  return cleanName(value, TRACKER_LIMITS.name) || null
}

/** Whether another tracker already has this name (in any case), which would make the log ambiguous. */
function trackerNameTaken(state: GameState, name: string, exceptId?: string): boolean {
  return state.trackers.some((t) => t.id !== exceptId && t.name.toLowerCase() === name.toLowerCase())
}

/** A copy of the tracker with every value at its start. */
function freshTracker(tracker: Tracker): Tracker {
  const values = Object.fromEntries(trackerSides(tracker.scope).map((side) => [side, tracker.start]))
  return { ...structuredClone(tracker), values }
}

/**
 * Logs a roll, flip or pick and keeps it as the latest result, under a fresh id. The id is drawn
 * after the result, so it never changes what was rolled.
 */
function showResult(state: GameState, ctx: ActionContext, result: Omit<RandomResult, 'id' | 'n' | 'at' | 'seat'>) {
  log(state, ctx, result.text)
  const taken = state.lastRandom ? { [state.lastRandom.id]: true } : {}
  state.lastRandom = { id: newRandomId('rr', taken, ctx.random), n: state.nextId++, at: ctx.now, seat: ctx.seat, ...result }
}

/**
 * With the defeat rule on, moves a card that just dropped to 0 HP from a board row to its owner's
 * Defeated pile, and says so in the HP line just logged (merged taps too). That line then stops
 * merging, so a later tap on the card starts a line of its own. A card on a row is face up and the
 * Defeated pile is open, so the line names nothing secret.
 */
function defeatAtZero(state: GameState, cardId: string) {
  const zone = findZone(state, cardId)!
  const owner = zoneOwner(zone)
  if (!state.rules.defeatAtZero || !owner || !rowsInUse(state, owner).includes(zone)) return
  removeFrom(state.zones[zone], cardId)
  delete state.cards[cardId].slot
  const defeated = zoneId(owner, 'defeated')
  state.zones[defeated].push(cardId)
  const line = state.log.at(-1)!
  line.text = capLine(`${line.text}, moved to ${zoneLabel(state, defeated)}`)
  delete line.merge
}

/**
 * Gives every character on the board of the player whose turn it now is the energy each turn, and
 * returns what to add to the turn line: " (+1 energy: Aldric, Marla)", or nothing. Cards on rows are
 * face up to both players, so naming them gives nothing away. Energy has no cap, as by hand.
 */
function giveTurnEnergy(state: GameState): string {
  const amount = state.turnEnergy
  const ids = rowsInUse(state, state.turnMarker!.seat).flatMap((zone) => state.zones[zone])
  if (amount === 0 || ids.length === 0) return ''
  for (const id of ids) state.cards[id].energy += amount
  return ` (+${amount} energy: ${nameList(ids.map((id) => cardName(state, id)))})`
}

/** What `seat` has on the board rows in use and in their Defeated pile, by character name. */
function resultSide(state: GameState, seat: Seat): ResultSide {
  const names = (zones: ZoneId[]) => zones.flatMap((zone) => state.zones[zone]).map((id) => cardName(state, id))
  return { board: names(rowsInUse(state, seat)), defeated: names([zoneId(seat, 'defeated')]) }
}

/** "Josh won" (by the name at the time), or "a draw". */
function resultWords(result: GameResult): string {
  return result.winner === 'draw' ? 'a draw' : `${result.names[result.winner]} won`
}

/** One character's record over the results: a game counts once per side it was on. */
export interface CharacterStats {
  name: string
  games: number
  wins: number
  losses: number
  draws: number
  /** How many of its cards were in the Defeated pile at the end, over all games. */
  defeated: number
}

export interface ResultStats {
  games: number
  draws: number
  winsBySeat: Record<Seat, number>
  /** Wins by the winner's name at the time, most first. */
  winsByName: { name: string; wins: number }[]
  /** Every character that played, most games first, then by name. */
  characters: CharacterStats[]
}

/**
 * Stats for a stats screen. A character counts in a game for a side that had it on the board or in
 * Defeated, once however many copies; a mirror match counts it for both sides. To see one draft mode
 * or a stretch of time, pass only those results.
 */
export function resultStats(results: readonly GameResult[]): ResultStats {
  const characters = new Map<string, CharacterStats>()
  const winsByName = new Map<string, number>()
  const winsBySeat: Record<Seat, number> = { p1: 0, p2: 0 }
  let draws = 0
  for (const result of results) {
    if (result.winner === 'draw') draws++
    else {
      winsBySeat[result.winner]++
      const name = result.names[result.winner]
      winsByName.set(name, (winsByName.get(name) ?? 0) + 1)
    }
    for (const seat of SEATS) {
      const side = result.sides[seat]
      const outcome = result.winner === 'draw' ? 'draws' : result.winner === seat ? 'wins' : 'losses'
      for (const name of new Set([...side.board, ...side.defeated])) {
        const stats = characters.get(name) ?? { name, games: 0, wins: 0, losses: 0, draws: 0, defeated: 0 }
        stats.games++
        stats[outcome]++
        characters.set(name, stats)
      }
      for (const name of side.defeated) characters.get(name)!.defeated++
    }
  }
  return {
    games: results.length,
    draws,
    winsBySeat,
    winsByName: [...winsByName].map(([name, wins]) => ({ name, wins })).sort((a, b) => b.wins - a.wins || a.name.localeCompare(b.name)),
    characters: [...characters.values()].sort((a, b) => b.games - a.games || a.name.localeCompare(b.name)),
  }
}

/** "Turn 3: Josh". */
function turnLabel(state: GameState): string {
  const marker = state.turnMarker!
  return `Turn ${marker.number}: ${state.players[marker.seat].name}`
}

/** A card set's name, trimmed and cut to fit. Any text goes, including none. */
export function cleanSetName(value: unknown): string {
  return typeof value === 'string' ? oneLine(value).trim().slice(0, CARD_SET_NAME_MAX).trim() : ''
}

/**
 * A saved scenario's name, on one line and trimmed. Null when it is not text, empty or longer than
 * CARD_SET_NAME_MAX, the most a scenario file keeps, so the list and the file never disagree.
 */
export function cleanScenarioName(value: unknown): string | null {
  return cleanName(value, CARD_SET_NAME_MAX) || null
}

/**
 * A note, on one line (line breaks and runs of spaces become one space) so an exported log keeps
 * one line per entry. Null when it is not text, empty or longer than NOTE_MAX.
 */
export function cleanNote(value: unknown): string | null {
  if (typeof value !== 'string') return null
  return cleanText(value.replace(/\s+/g, ' '), NOTE_MAX) || null
}

/**
 * A name or other short label on one printable line, as the log, the exported log and the AI
 * helper's summary print it: a run of spaces with a line break or tab in it becomes one space, and
 * other control characters go. Names stored before this are cleaned when they are read back
 * (`storedName`, `upgradeGame`).
 */
function oneLine(text: string): string {
  return text.replace(/\s+/g, (run) => (/^ +$/.test(run) ? run : ' ')).replace(/\p{Cc}/gu, '')
}

/** A name on one line (`oneLine`), trimmed. Null when it is not text or is longer than `max`. */
function cleanName(value: unknown, max: number): string | null {
  return typeof value === 'string' ? cleanText(oneLine(value), max) : null
}

/**
 * A name read from stored or imported data (a saved room, card set or scenario), which may predate
 * `oneLine`: cleaned, or `fallback` when cleaning leaves nothing (a name of only control characters),
 * so what loaded before still loads. A value that was never a valid name (not text, blank, too long)
 * is given back as it is, for the usual checks to refuse.
 */
function storedName<T>(value: T, max: number, fallback: string): T | string {
  const name = cleanText(value, max)
  return name ? cleanName(name, max) || fallback : value
}

/**
 * The names of a list whose names differ in any case (zones, markers, trackers), read from stored or
 * imported data: each as `storedName`, and one that only cleaning made a repeat of another gets a
 * number ("Shield 2"). Null for an entry that is not a valid name or repeats an earlier one as
 * written, which the game never makes.
 */
export function storedNames(values: readonly unknown[], max: number, fallback: (index: number) => string): (string | null)[] {
  const written = new Set<string>()
  const taken = new Set<string>()
  return values.map((value, i) => {
    const name = cleanText(value, max)
    if (!name || written.has(name.toLowerCase())) return null
    written.add(name.toLowerCase())
    const clean = cleanName(name, max) || fallback(i)
    let unique = clean
    for (let n = 2; taken.has(unique.toLowerCase()); n++) unique = `${clean.slice(0, max - String(n).length - 1).trim()} ${n}`
    taken.add(unique.toLowerCase())
    return unique
  })
}

/**
 * A character from stored or imported data, checked as `cleanCharacterEdit`, but with names cleaned
 * as `storedName`: one that cleans to nothing becomes "Character 2", "Unknown" (a role) or "Ability 1".
 * `index` is its place in its list, from 0.
 */
export function cleanStoredCharacter(value: unknown, index: number): CharacterEdit | null {
  if (typeof value !== 'object' || value === null) return null
  const { name, role, abilities } = value as Record<string, unknown>
  const limits = CHARACTER_LIMITS
  return cleanCharacterEdit({
    ...value,
    name: storedName(name, limits.name, `Character ${index + 1}`),
    role: storedName(role, limits.role, 'Unknown'),
    abilities: Array.isArray(abilities)
      ? abilities.map((ability, i) =>
          typeof ability === 'object' && ability !== null ? { ...ability, name: storedName(ability.name, limits.name, `Ability ${i + 1}`) } : ability,
        )
      : abilities,
  })
}

/** Every name a game keeps, as it is stored. */
function gameNames(state: GameState): unknown[] {
  return [
    ...Object.values(state.defs).flatMap((def) => [def.name, def.role, ...def.abilities.map((ability) => ability.name)]),
    ...state.markerTypes.map((type) => type.name),
    ...state.trackers.map((tracker) => tracker.name),
    ...Object.values(state.zoneNames),
    ...SEATS.map((seat) => state.players[seat].name),
  ]
}

/** Cleans every name of a stored game as `storedName` and `storedNames` do, in place. */
function cleanGameNames(state: GameState) {
  const limits = CHARACTER_LIMITS
  Object.values(state.defs).forEach((def, i) => {
    def.name = storedName(def.name, limits.name, `Character ${i + 1}`)
    def.role = storedName(def.role, limits.role, 'Unknown')
    def.abilities.forEach((ability, j) => (ability.name = storedName(ability.name, limits.name, `Ability ${j + 1}`)))
  })
  const markers = storedNames(state.markerTypes.map((type) => type.name), MARKER_LIMITS.name, (i) => `Marker ${i + 1}`)
  state.markerTypes.forEach((type, i) => (type.name = markers[i] ?? type.name))
  const trackers = storedNames(state.trackers.map((tracker) => tracker.name), TRACKER_LIMITS.name, (i) => `Tracker ${i + 1}`)
  state.trackers.forEach((tracker, i) => (tracker.name = trackers[i] ?? tracker.name))
  const zones = storedNames(ZONE_KINDS.map((kind) => state.zoneNames[kind]), LAYOUT_LIMITS.name, (i) => DEFAULT_ZONE_NAMES[ZONE_KINDS[i]])
  ZONE_KINDS.forEach((kind, i) => (state.zoneNames[kind] = zones[i] ?? state.zoneNames[kind]))
  SEATS.forEach((seat, i) => (state.players[seat].name = storedName(state.players[seat].name, PLAYER_NAME_MAX, `Player ${i + 1}`)))
}

/** The trimmed text, or null when it is not text or is longer than `max`. */
function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  return text.length <= max ? text : null
}

function isIntBetween(value: unknown, min: number, max: number): value is number {
  return Number.isInteger(value) && (value as number) >= min && (value as number) <= max
}

/** What an edit changes, in the words the log uses. Empty when the edit changes nothing. */
function characterChanges(def: CharacterDef, edit: CharacterEdit): string[] {
  const changes: string[] = []
  if (edit.name !== def.name) changes.push(`renamed to ${edit.name}`)
  if (edit.role !== def.role) changes.push(`role ${def.role} → ${edit.role}`)
  if (edit.hp !== def.hp) changes.push(`HP ${def.hp} → ${edit.hp}`)
  if (edit.trait !== def.trait) changes.push('trait')
  if (!sameAbilities(edit.abilities, def.abilities)) changes.push('abilities')
  return changes
}

function sameAbilities(a: Ability[], b: Ability[]): boolean {
  return a.length === b.length && a.every((ability, i) => ability.name === b[i].name && ability.cost === b[i].cost && ability.text === b[i].text)
}

/**
 * The edit to send for a form that opened on `original`: fields the player left alone take the
 * character's `current` value, so saving doesn't undo what someone else changed meanwhile.
 * The abilities list counts as one field.
 */
export function mergeCharacterEdit(original: CharacterEdit, edit: CharacterEdit, current: CharacterEdit): CharacterEdit {
  return {
    name: edit.name === original.name ? current.name : edit.name,
    role: edit.role === original.role ? current.role : edit.role,
    hp: edit.hp === original.hp ? current.hp : edit.hp,
    trait: edit.trait === original.trait ? current.trait : edit.trait,
    abilities: sameAbilities(edit.abilities, original.abilities) ? current.abilities : edit.abilities,
  }
}

/** Zones a draft pick comes out of: the shared pool and each player's choices. */
function isDraftSource(zone: ZoneId): boolean {
  return zone === 'pool' || zoneKind(zone) === 'offer'
}

/** Logs a draft pick, returns unkept choices to the pool and passes the pick to the other player. */
function finishDraft(state: GameState, ctx: ActionContext, cardId: string, from: ZoneId, to: ZoneId) {
  const returned = zoneKind(from) === 'offer' ? state.zones[from].splice(0) : []
  const back = reserveZone(state.mode, ctx.seat)
  returned.forEach((id) => putInReserve(state, id, back))
  const rest = returned.length > 0 ? ` (${returned.length} went back to ${reserveLabel(state, back)})` : ''
  const card = state.cards[cardId]
  // "drafted Aldric" means into your own team; anywhere else (the other player's team too) is named.
  const where =
    to === zoneId(ctx.seat, 'team') ? '' : ` into ${zoneLabel(state, to)}${card.slot !== undefined ? ` slot ${card.slot + 1}` : ''}`
  const verb = from === 'pool' ? 'drafted' : 'kept'
  // A pick that goes straight onto the board is face up; one that goes where the other player can't see stays secret.
  const publicText = isSecretFrom(state, to, otherSeat(ctx.seat)) ? `${verb} a character${rest}` : undefined
  log(state, ctx, `${verb} ${cardName(state, cardId)}${where}${rest}`, publicText ? { publicText } : {})
  if (hasTurns(state)) state.draftTurn = otherSeat(ctx.seat)
}

/** "the pool", or "their pool" / "their deck" for a player's own one (the log already names who did it). */
function reserveLabel(state: GameState, zone: ZoneId): string {
  return zone === 'pool' ? `the ${zoneWord(state, 'pool')}` : `their ${reserveWord(state)}`
}

/** Which zone's name a player's own reserve goes by: their deck in an "Own deck" game, otherwise a pool (as `nameKind`). */
const reserveKind = (mode: DraftMode): ZoneKind => (mode === 'ownDecks' ? 'deck' : 'pool')

/**
 * Whether `viewer` must not see which characters are in this zone. Decks (and "Draw & keep"
 * pools) are face down for everyone; a player's team, choices and secret piles are secret from the
 * other player. Shared piles are open to both.
 */
export function isSecretFrom(state: GameState, zone: ZoneId, viewer: Seat): boolean {
  const kind = zoneKind(zone)
  if (kind === 'deck') return true
  const owner = zoneOwner(zone)
  if (owner === null || owner === viewer) return false
  return kind === 'team' || kind === 'offer' || (isPileKind(kind) && state.piles[kind].secret)
}

/**
 * The game as one player may see it: secret cards turned face down and the log in the words
 * meant for them. The room sends each player only this, so the browser never has the secrets.
 */
export function viewFor(state: GameState, viewer: Seat): GameState {
  const view = structuredClone(state)
  for (const zone of ALL_ZONES) {
    if (!isSecretFrom(state, zone, viewer)) continue
    for (const id of view.zones[zone]) view.cards[id] = { id, defId: '', hp: 0, energy: 0, hidden: true }
  }
  // `merge` is only for the room's own bookkeeping, and names the card by id.
  view.log = view.log.map(({ publicText, merge: _merge, ...entry }) =>
    publicText !== undefined && entry.seat !== viewer ? { ...entry, text: publicText } : entry,
  )
  return view
}

/**
 * Whether `seat` may drop cards into this zone. Only a zone in use takes cards. The shared pool and
 * shared piles are open to everyone and every other zone belongs to one player, unless the own-side rule is off.
 */
export function canUseZone(state: GameState, zone: ZoneId, seat: Seat): boolean {
  if (!zoneInUse(state, zone)) return false
  const owner = zoneOwner(zone)
  return owner === null || owner === seat || !state.rules.ownSideOnly
}

/**
 * Whether `seat` may take cards out of this zone: as `canUseZone`, but never a card face down to
 * them, not even from their own deck. Cards leave a deck only by Draw or Draw & keep. A zone not in
 * use holds no cards (`upgradeGame` places any an older room left there), so it gives none either.
 */
function canTakeFrom(state: GameState, zone: ZoneId, seat: Seat): boolean {
  return canUseZone(state, zone, seat) && !isSecretFrom(state, zone, seat)
}

/**
 * Whether `seat` may pick up this card: it is on their own side (or any card they can see, with the
 * own-side rule off), and a pool card only on their pick.
 */
export function canMoveCard(state: GameState, cardId: string, seat: Seat): boolean {
  const zone = findZone(state, cardId)
  if (zone === null || !canTakeFrom(state, zone, seat)) return false
  return !isDraftSource(zone) || canPick(state, seat)
}

/** Whether `seat` may change this card's energy: a card they can move, or any card they can see with the own-side rule off. */
export function canChangeEnergy(state: GameState, cardId: string, seat: Seat): boolean {
  const zone = findZone(state, cardId)
  if (zone === null || isSecretFrom(state, zone, seat)) return false
  return !state.rules.ownSideOnly || canMoveCard(state, cardId, seat)
}

export function findZone(state: GameState, cardId: string): ZoneId | null {
  for (const zone of ALL_ZONES) {
    if (state.zones[zone].includes(cardId)) return zone
  }
  return null
}

/** How many characters `seat` has in the rows of their board in use. */
export function boardCount(state: GameState, seat: Seat): number {
  return rowsInUse(state, seat).reduce((sum, zone) => sum + state.zones[zone].length, 0)
}

/** Whether `seat` can't put another character on the board. Never, with the board limit rule off. */
export function boardFull(state: GameState, seat: Seat): boolean {
  return state.rules.boardLimit && boardCount(state, seat) >= state.boardLimit
}

/**
 * Whether a new character can join `seat`'s board now: under the board limit (while its rule is on)
 * and with a free slot, in `row` or else in any row in use. The move reducer asks this, so a preview
 * that asks it too can't disagree with it.
 */
export function boardHasRoom(state: GameState, seat: Seat, row?: ZoneId): boolean {
  if (boardFull(state, seat)) return false
  return (row ? [row] : rowsInUse(state, seat)).some((zone) => firstFreeSlot(state, zone) !== null)
}

/**
 * Characters `seat` has drafted so far and not lost: their team plus the board. Like the Defeated
 * pile, an extra pile doesn't count: it may be a discard pile as well as a hand.
 */
export function draftedCount(state: GameState, seat: Seat): number {
  return boardCount(state, seat) + state.zones[zoneId(seat, 'team')].length
}

/** How many characters each player drafts: the team size, or the board limit while no team size is set. */
export function draftSize(state: GameState): number {
  return state.teamSize ?? state.boardLimit
}

/**
 * A player's draft is done once they have a full team (`draftSize`), or nothing is left to take.
 * The board limit rule doesn't change it: with the rule off and no team size set, the limit still
 * sets the size of the draft, so it ends as it always did; players who want more can go back to the
 * draft and keep taking cards. A team bigger than the board limit simply keeps the rest off the board.
 */
export function draftDone(state: GameState, seat: Seat): boolean {
  const left = state.zones[reserveZone(state.mode, seat)].length + state.zones[zoneId(seat, 'offer')].length
  return draftedCount(state, seat) >= draftSize(state) || left === 0
}

/** What changing a setting would do to the cards and players right now. See `settingPreview`. */
export interface SettingPreview {
  /** Cards that would leave each player's board for their team (fewer slots or rows). */
  benched: Record<Seat, number>
  /** Cards that would stay on each player's board but in another slot (fewer slots packs a row). */
  moved: Record<Seat, number>
  /** Players whose draft would be done who still need cards now. */
  draftsDone: Seat[]
  /** Players who can put another character on the board now and could not after: the limit, or no free slot. */
  boardsFull: Seat[]
  /** Face-up cards whose energy would change now (a new starting energy). */
  energy: number
  /**
   * Face-down cards the change may reach, which a player's view can't tell about: decks, and the
   * other player's choices. Their energy is blanked in a view. Always 0 on a full state.
   */
  energyUnseen: number
}

/**
 * Dry-runs `setSetting` on a copy and compares the table before and after with the engine's own
 * checks (`draftDone`, `boardHasRoom`), so it can't drift from the reducer. Null when the
 * engine would refuse the change (out of range, or the value it already has).
 *
 * Works on a player's view too. Row, team and pile sizes are all known there, so everything is exact
 * except the energy of face-down cards: those are counted in `energyUnseen` instead of `energy`.
 */
export function settingPreview(state: GameState, setting: GameSetting, value: number | null): SettingPreview | null {
  // The log is the biggest part of the table and nothing here reads it: a setting only adds a line.
  // Leaving it out spares copying it on every dry run; the reducer runs the same either way.
  const input = state.log.length > 0 ? { ...state, log: [] } : state
  // Who acts doesn't matter to a setting, and it draws nothing at random.
  const after = applyAction(input, { type: 'setSetting', setting, value }, { seat: 'p1', random: () => 0, now: 0 })
  if (after === input) return null
  const benched = { p1: 0, p2: 0 }
  const moved = { p1: 0, p2: 0 }
  for (const seat of SEATS) {
    for (const zone of rowsInUse(state, seat)) {
      for (const id of state.zones[zone]) {
        const where = findZone(after, id)
        if (!where || !rowsInUse(after, seat).includes(where)) benched[seat]++
        else if (where !== zone || after.cards[id].slot !== state.cards[id].slot) moved[seat]++
      }
    }
  }
  let energy = 0
  let energyUnseen = 0
  for (const zone of ALL_ZONES) {
    for (const id of state.zones[zone]) {
      if (state.cards[id].hidden) {
        // A blanked card can still be one the engine changes: count every one in a zone it touches.
        if (isDraftSource(zone) || zoneKind(zone) === 'deck') energyUnseen += setting === 'startEnergy' ? 1 : 0
      } else if (after.cards[id] && after.cards[id].energy !== state.cards[id].energy) energy++
    }
  }
  return {
    benched,
    moved,
    draftsDone: SEATS.filter((seat) => !draftDone(state, seat) && draftDone(after, seat)),
    boardsFull: SEATS.filter((seat) => boardHasRoom(state, seat) && !boardHasRoom(after, seat)),
    energy,
    energyUnseen,
  }
}

/** The card locked into a row slot, if any. */
export function cardInSlot(state: GameState, zone: ZoneId, slot: number): string | null {
  return state.zones[zone].find((id) => state.cards[id].slot === slot) ?? null
}

export function firstFreeSlot(state: GameState, zone: ZoneId): number | null {
  for (let slot = 0; slot < state.slotsPerRow; slot++) {
    if (!cardInSlot(state, zone, slot)) return slot
  }
  return null
}

export function rowsRemoved(state: GameState, count: number): readonly RowKind[] {
  return ROW_KINDS.slice(count, state.rowCount)
}

function layoutCardCounts(state: GameState, kinds: readonly SeatZoneKind[]): LayoutCardCounts {
  const count = (seat: Seat) => kinds.reduce((total, kind) => total + state.zones[zoneId(seat, kind)].length, 0)
  return { p1: count('p1'), p2: count('p2') }
}

export function seenRowChange(state: GameState, count: number): SeenRowChange {
  return { gameNumber: state.gameNumber, rowCount: state.rowCount, ...layoutCardCounts(state, rowsRemoved(state, count)) }
}

export function sawRowChange(state: GameState, count: number, seen: SeenRowChange): boolean {
  const current = seenRowChange(state, count)
  return current.gameNumber === seen.gameNumber && current.rowCount === seen.rowCount && current.p1 === seen.p1 && current.p2 === seen.p2
}

function pileEmpties(before: PileSetup, after: PileSetup): boolean {
  return before.on && (!after.on || (before.secret && !after.secret))
}

export function seenPileChange(state: GameState, pile: SeatPileKind, change: Partial<PileSetup>): SeenPileChange {
  const before = state.piles[pile]
  const kinds = pileEmpties(before, { ...before, ...change }) ? [pile] : []
  return { gameNumber: state.gameNumber, ...before, ...layoutCardCounts(state, kinds) }
}

export function sawPileChange(state: GameState, pile: SeatPileKind, change: Partial<PileSetup>, seen: SeenPileChange): boolean {
  const current = seenPileChange(state, pile, change)
  return current.gameNumber === seen.gameNumber && current.on === seen.on && current.secret === seen.secret && current.p1 === seen.p1 && current.p2 === seen.p2
}

/** Adds empty rows or sends the removed rows' cards to their owner's team in row and slot order. */
function setRowCount(state: GameState, count: number): string[] {
  const removed = rowsRemoved(state, count)
  state.rowCount = count
  const benched: string[] = []
  for (const seat of SEATS) {
    for (const kind of removed) {
      const zone = zoneId(seat, kind)
      const ids = state.zones[zone].splice(0).sort((a, b) => state.cards[a].slot! - state.cards[b].slot!)
      for (const id of ids) delete state.cards[id].slot
      state.zones[zoneId(seat, 'team')].push(...ids)
      benched.push(...ids)
    }
  }
  return benched
}

/**
 * Gives every row `count` slots. More slots just adds empty ones. With fewer, each card left past
 * the end of a row takes the row's first free slot, in their order, so the board keeps as many as
 * it can; one that no longer fits goes to its owner's team, where they can play it again.
 * Returns the cards that went to a team.
 */
function setSlotsPerRow(state: GameState, count: number): string[] {
  state.slotsPerRow = count
  const benched: string[] = []
  for (const zone of ALL_ZONES.filter(isRowZone)) {
    const outside = state.zones[zone].filter((id) => state.cards[id].slot! >= count)
    outside.sort((a, b) => state.cards[a].slot! - state.cards[b].slot!)
    for (const id of outside) {
      const slot = firstFreeSlot(state, zone)
      if (slot !== null) {
        state.cards[id].slot = slot
        continue
      }
      removeFrom(state.zones[zone], id)
      delete state.cards[id].slot
      state.zones[zoneId(zoneOwner(zone)!, 'team')].push(id)
      benched.push(id)
    }
  }
  return benched
}

export function cardName(state: GameState, cardId: string): string {
  const card = state.cards[cardId]
  return card ? state.defs[card.defId]?.name ?? 'Unknown' : 'Unknown'
}

export function zoneLabel(state: GameState, zone: ZoneId): string {
  const owner = zoneOwner(zone)
  // A player's own pool reads "Josh's pool", in lower case as the log has always written it, unless renamed.
  const name = owner && nameKind(state, zone) === 'pool' ? zoneWord(state, 'pool') : zoneName(state, zone)
  return owner ? `${state.players[owner].name}'s ${name}` : name
}

/** Makes a fresh card of a character at the end of a zone. */
function addCard(state: GameState, def: CharacterDef, zone: ZoneId): string {
  const id = `c${state.nextId++}`
  state.cards[id] = { id, defId: def.id, hp: def.hp, energy: state.startEnergy }
  state.zones[zone].push(id)
  return id
}

/**
 * Puts a card at the end of the pool or a deck as good as new: full HP, starting energy, no markers.
 * Every way back into a pool or deck goes through here, so nothing carries over to whoever draws it next.
 */
function putInReserve(state: GameState, cardId: string, zone: ZoneId) {
  const card = state.cards[cardId]
  card.hp = state.defs[card.defId].hp
  card.energy = state.startEnergy
  delete card.markers
  delete card.slot
  state.zones[zone].push(cardId)
}

/**
 * Shuffles a new card into a face-down pile. Every card in the pile then gets a fresh id, in pile
 * order: the new card can't be spotted by its id, and an old id (say, of a card a player put back)
 * now names nothing, never a different card.
 */
function addFaceDown(state: GameState, def: CharacterDef, zone: ZoneId, random: () => number) {
  const ids = state.zones[zone]
  const at = Math.floor(random() * (ids.length + 1))
  const cards = ids.map((id) => state.cards[id])
  cards.splice(at, 0, { id: '', defId: def.id, hp: def.hp, energy: state.startEnergy })
  for (const id of ids) delete state.cards[id]
  state.zones[zone] = cards.map((card) => {
    const id = `c${state.nextId++}`
    state.cards[id] = { ...card, id }
    return id
  })
}

/**
 * A new character's or marker type's id. Random, not from the name, so two characters can share a
 * name. Random also means an id that comes back on undo is never handed out again: a reused id
 * would send a stale Delete or edit from the other browser to the wrong character or marker.
 */
function newRandomId(prefix: string, taken: Record<string, unknown>, random: () => number): string {
  const base = `${prefix}-${Math.floor(random() * 36 ** 8).toString(36)}`
  let id = base
  // Only a fixed test random repeats itself; a suffix still keeps those ids apart.
  for (let n = 2; Object.hasOwn(taken, id); n++) id = `${base}-${n}`
  return id
}

/** A record entry by an id from an action. Only its own keys, so 'constructor' or 'toString' find nothing. */
function ownValue<T>(record: Record<string, T>, id: string): T | undefined {
  return Object.hasOwn(record, id) ? record[id] : undefined
}

/**
 * Logs a number on a card going from `before` to `after` ("Aldric HP 12 → 9"), merging quick
 * repeated taps. The other player gets no name for a card hidden from them.
 */
function logCount(state: GameState, ctx: ActionContext, cardId: string, field: string, label: string, before: number, after: number) {
  const secret = isSecretFrom(state, findZone(state, cardId)!, otherSeat(ctx.seat))
  const publicText = secret ? `changed a hidden character's ${label}` : undefined
  logChange(state, ctx, `${field}:${cardId}`, `${cardName(state, cardId)} ${label}`, before, after, publicText)
}

/**
 * Logs a number going from `before` to `after` ("Josh's Life 20 → 17"). Quick repeated taps on the
 * same `key` by the same player merge into one line, so -1, -1, -1 reads as one change.
 */
function logChange(state: GameState, ctx: ActionContext, key: string, subject: string, before: number, after: number, publicText?: string) {
  const last = state.log.at(-1)
  if (last?.merge?.key === key && last.seat === ctx.seat && ctx.now - last.at < MERGE_WINDOW_MS) {
    last.text = capLine(`${subject} ${last.merge.from} → ${after}`)
    last.at = ctx.now
    ctx.onLog?.(state, last)
    return
  }
  log(state, ctx, `${subject} ${before} → ${after}`, { merge: { key, from: before }, ...(publicText ? { publicText } : {}) })
}

/** The game with one more log line, by `ctx.seat`. For a note that is not an action of its own, like a request to the AI helper. */
export function withLogLine(state: GameState, ctx: ActionContext, text: string): GameState {
  const next = structuredClone(state)
  log(next, ctx, text)
  return next
}

/** "2026-12-08 14:03:21" in the local time zone. */
function localTime(at: number): string {
  const date = new Date(at)
  const two = (n: number) => String(n).padStart(2, '0')
  const day = `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
  return `${day} ${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`
}

/**
 * The log as plain text for `viewer` to copy or download, oldest first: one line per entry with
 * the time, who did it and what, and "NOTE:" before a note. A line by the other player has the
 * words meant for `viewer`, so it never names a card hidden from them. Players go by their name now.
 */
export function logToText(state: GameState, viewer: Seat, formatTime: (at: number) => string = localTime): string {
  return state.log
    .map((entry) => {
      const text = entry.seat !== viewer && entry.publicText !== undefined ? entry.publicText : entry.text
      // A character or zone name could hold a line break; it must not start a line of its own.
      const line = `${state.players[entry.seat].name} ${entry.note ? 'NOTE: ' : ''}${text}`.replace(/\s+/g, ' ')
      return `${formatTime(entry.at)}  ${line}`
    })
    .join('\n')
}

/** "Aldric, Marla, Bo", or the first few and "and 7 more" for a long list, so a log line stays short. */
function nameList(names: readonly string[]): string {
  const shown = names.slice(0, LIST_NAMES_SHOWN).join(', ')
  return names.length > LIST_NAMES_SHOWN ? `${shown} and ${names.length - LIST_NAMES_SHOWN} more` : shown
}

/** A log line cut to `LOG_LINE_MAX`, ending in "…" when cut, never in half a character. */
function capLine(text: string): string {
  if (text.length <= LOG_LINE_MAX) return text
  const cut = text.slice(0, LOG_LINE_MAX - 1)
  return `${/[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut}…`
}

function log(state: GameState, ctx: ActionContext, text: string, extra: Pick<LogEntry, 'merge' | 'publicText' | 'note'> = {}) {
  const id = Math.max(state.lastLogId ?? 0, state.log.at(-1)?.id ?? 0) + 1
  // Both players' words are capped, so neither can grow the stored game past its known size.
  const publicText = extra.publicText === undefined ? {} : { publicText: capLine(extra.publicText) }
  const entry = { id, at: ctx.now, seat: ctx.seat, text: capLine(text), ...extra, ...publicText }
  state.log.push(entry)
  ctx.onLog?.(state, entry)
  // Notes are the playtest's record, so moves go first: the oldest line that is not a note, or the
  // oldest note once every older line is one. Never the line just added, or a move made while the
  // log is all notes would vanish at once. What stays keeps its order, so ids still only go up.
  while (state.log.length > MAX_LOG) {
    const move = state.log.findIndex((entry, i) => !entry.note && i < state.log.length - 1)
    state.log.splice(move >= 0 ? move : 0, 1)
  }
}

function removeFrom(list: string[], id: string) {
  const index = list.indexOf(id)
  if (index >= 0) list.splice(index, 1)
}

function shuffle<T>(list: T[], random: () => number): T[] {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[list[i], list[j]] = [list[j], list[i]]
  }
  return list
}
