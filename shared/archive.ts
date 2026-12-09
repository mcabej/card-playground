import {
  CHARACTER_LIMITS,
  cleanNote,
  cleanPlayerName,
  cleanScenarioName,
  DEFAULT_BOARD_LIMIT,
  DEFAULT_ROW_COUNT,
  DEFAULT_RULES,
  DEFAULT_SLOTS_PER_ROW,
  DEFAULT_ZONE_NAMES,
  DRAFT_MODE_INFO,
  DRAFT_MODES,
  GAME_SETTINGS,
  GAME_SETTING_INFO,
  LOG_LINE_MAX,
  MAX_RESULTS,
  MAX_TURN,
  PILE_KINDS,
  SCREEN_SYNC_INFO,
  SEATS,
  TABLE_RULES,
  TABLE_RULE_INFO,
  trackerSides,
  WINNERS,
  ZONE_KINDS,
  type CharacterDef,
  type DraftMode,
  type GameResult,
  type GameSetting,
  type GameState,
  type LogEntry,
  type MarkerType,
  type PileKind,
  type PileSetup,
  type ResultSide,
  type ScreenSync,
  type Seat,
  type TableRules,
  type Tracker,
  type ZoneKind,
} from './game.ts'
import { MAX_AI_REPLY, MAX_TRANSCRIPT } from './aiHelper.ts'
import { isAiRequestId, MAX_AI_TEXT, type AiEntry } from './protocol.ts'
import { isSavedScenarioId, MAX_SAVED_SCENARIOS, type SavedScenarioInfo } from './savedScenarios.ts'
import { MAX_SCENARIO_CARDS, parseScenario, readScenario, SCENARIO_FORMAT, SCENARIO_VERSION, type Scenario } from './scenario.ts'

export type SessionSource = 'room' | 'practice'
export type SessionStatus = 'live' | 'archived'

export interface SessionConfigSnapshot {
  mode: DraftMode
  settings: Pick<GameState, GameSetting>
  screenSync: ScreenSync
  rules: TableRules
  zoneNames: Record<ZoneKind, string>
  piles: Record<PileKind, PileSetup>
  markerTypes: MarkerType[]
  trackers: Tracker[]
  characters: Omit<CharacterDef, 'art'>[]
}

interface SessionReference {
  sessionId: string
  roomId: string | null
  source: SessionSource
}

export interface ArchivedLogEntry {
  logId: number
  at: number
  seat: Seat
  author: string
  text: string
  note?: true
  turn: number | null
  gameNumber: number
}

export interface ArchivedLogWithConfig extends ArchivedLogEntry {
  mode: DraftMode
  configBadges: string[]
}

export interface PracticeArchivePayload {
  sessionId: string
  createdAt: number
  players: Record<Seat, string>
  config: SessionConfigSnapshot
  gameCount: number
  logs: ArchivedLogWithConfig[]
  results: GameResult[]
  scenarios?: { info: SavedScenarioInfo; scenario: Scenario }[]
  /** The AI helper chat, newest MAX_TRANSCRIPT entries. Merged with what the Hub already has, by entry id. */
  transcript?: AiEntry[]
}

/** What the browser sends to log a practice game as it is played: the session, and the key that lets this tab update it. */
export interface PracticeSyncRequest {
  key: string
  /** Counts up with each upload from the tab, so an older upload that arrives late is ignored. */
  revision: number
  session: PracticeArchivePayload
}

const PRACTICE_KEY = /^[a-f0-9]{32,64}$/

export function isPracticeKey(value: unknown): value is string {
  return typeof value === 'string' && PRACTICE_KEY.test(value)
}

export const MAX_PRACTICE_ARCHIVE_LENGTH = 6 * 1024 * 1024
export const MAX_PRACTICE_ARCHIVE_LOGS = 5000
/** The table being saved, plus every table an older version kept in the browser. */
export const MAX_PRACTICE_ARCHIVE_SCENARIOS = MAX_SAVED_SCENARIOS + 1
export const EMPTY_PRACTICE_ARCHIVE = 'Nothing to save yet. Make a move, write a note, record a result, or include a saved scenario first.'
export const PRACTICE_ARCHIVE_TOO_LARGE = `This practice session is too large to save. The upload limit is ${MAX_PRACTICE_ARCHIVE_LENGTH / (1024 * 1024)} MiB.`

const PRACTICE_SESSION_ID = /^practice-[a-z0-9-]{8,64}$/

export function isPracticeSessionId(value: unknown): value is string {
  return typeof value === 'string' && PRACTICE_SESSION_ID.test(value)
}

type PracticeArchiveParseResult = { ok: true; payload: PracticeArchivePayload } | { ok: false; error: string }

export function parsePracticeArchivePayload(value: unknown): PracticeArchiveParseResult {
  const fail = (error: string): PracticeArchiveParseResult => ({ ok: false, error })
  if (!isRecord(value)) return fail('Invalid practice session.')
  const { sessionId, createdAt, gameCount } = value
  if (!isPracticeSessionId(sessionId)) return fail('Invalid practice session ID.')
  if (!isTimestamp(createdAt)) return fail('Invalid practice session creation time.')
  if (!isInteger(gameCount, 1)) return fail('Invalid number of games.')
  const players = readPlayerNames(value.players)
  if (!players) return fail('Invalid practice player names.')
  const config = readPracticeConfig(value.config)
  if (!config.ok) return fail(config.error)

  if (!Array.isArray(value.logs)) return fail('Invalid practice log.')
  if (value.logs.length > MAX_PRACTICE_ARCHIVE_LOGS) return fail(`A practice archive can hold up to ${MAX_PRACTICE_ARCHIVE_LOGS} log lines.`)
  const logs: ArchivedLogWithConfig[] = []
  const logIds = new Set<number>()
  for (const [index, entry] of value.logs.entries()) {
    const log = readPracticeLog(entry)
    if (!log || logIds.has(log.logId)) return fail(`Invalid practice log line ${index + 1}.`)
    logIds.add(log.logId)
    logs.push(log)
  }

  if (!Array.isArray(value.results) || value.results.length > MAX_RESULTS) return fail(`Expected a list of up to ${MAX_RESULTS} practice results.`)
  const results: GameResult[] = []
  const resultIds = new Set<number>()
  for (const [index, entry] of value.results.entries()) {
    const result = readPracticeResult(entry)
    if (!result || (result.n > 0 && resultIds.has(result.n))) return fail(`Invalid practice result ${index + 1}.`)
    resultIds.add(result.n)
    results.push(result)
  }

  let scenarios: PracticeArchivePayload['scenarios']
  if (value.scenarios !== undefined) {
    if (!Array.isArray(value.scenarios) || value.scenarios.length > MAX_PRACTICE_ARCHIVE_SCENARIOS) {
      return fail(`Expected a list of up to ${MAX_PRACTICE_ARCHIVE_SCENARIOS} saved practice scenarios.`)
    }
    scenarios = []
    const savedIds = new Set<string>()
    for (const [index, entry] of value.scenarios.entries()) {
      const saved = readPracticeScenario(entry)
      if (!saved || savedIds.has(saved.info.id)) return fail(`Invalid saved practice scenario ${index + 1}.`)
      savedIds.add(saved.info.id)
      scenarios.push(saved)
    }
  }

  let transcript: AiEntry[] | undefined
  if (value.transcript !== undefined) {
    if (!Array.isArray(value.transcript) || value.transcript.length > MAX_TRANSCRIPT) {
      return fail(`Expected an AI chat of up to ${MAX_TRANSCRIPT} entries.`)
    }
    transcript = []
    const entryIds = new Set<number>()
    for (const [index, item] of value.transcript.entries()) {
      const entry = readPracticeAiEntry(item)
      if (!entry || entryIds.has(entry.id)) return fail(`Invalid AI chat entry ${index + 1}.`)
      entryIds.add(entry.id)
      transcript.push(entry)
    }
  }

  if (!logs.length && !results.length && !scenarios?.length && !transcript?.length) return fail(EMPTY_PRACTICE_ARCHIVE)
  return {
    ok: true,
    payload: {
      sessionId, createdAt, players, config: config.value, gameCount, logs, results,
      ...(scenarios && { scenarios }), ...(transcript && { transcript }),
    },
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isInteger(value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
}

function isTimestamp(value: unknown): value is number {
  return isInteger(value, 0, 8.64e15)
}

function isTurn(value: unknown): value is number | null {
  return value === null || isInteger(value, 1, MAX_TURN)
}

function readPlayerNames(value: unknown): Record<Seat, string> | null {
  if (!isRecord(value)) return null
  const p1 = cleanPlayerName(value.p1)
  const p2 = cleanPlayerName(value.p2)
  return p1 && p2 ? { p1, p2 } : null
}

function isText(value: unknown, max: number): value is string {
  return typeof value === 'string' && !!value.trim() && value.length <= max
}

function readPracticeConfig(value: unknown): { ok: true; value: SessionConfigSnapshot } | { ok: false; error: string } {
  if (!isRecord(value)) return { ok: false, error: 'Invalid practice table setup.' }
  // A scenario holds the same setup plus card positions. Reuse its limits and cleaning rules.
  const setup = readScenario({
    format: SCENARIO_FORMAT, version: SCENARIO_VERSION, name: '', draftTurn: 'p1', turnMarker: null, zones: {},
    mode: value.mode, settings: value.settings, screenSync: value.screenSync, rules: value.rules, zoneNames: value.zoneNames,
    piles: value.piles, characters: value.characters, markerTypes: value.markerTypes, trackers: value.trackers,
  })
  if (!setup.ok) return { ok: false, error: `Invalid practice table setup. ${setup.error}.` }
  const { mode, settings, screenSync, rules, zoneNames, piles, characters, markerTypes } = setup.scenario
  const trackers: Tracker[] = []
  const ids = new Set<string>()
  for (const [index, tracker] of setup.scenario.trackers.entries()) {
    const input: unknown = Array.isArray(value.trackers) ? value.trackers[index] : undefined
    if (!isRecord(input) || typeof input.id !== 'string' || !/^[A-Za-z0-9_-]{1,32}$/.test(input.id) || ids.has(input.id)
      || !isRecord(input.values) || Object.keys(input.values).some((key) => !trackerSides(tracker.scope).some((side) => side === key))) {
      return { ok: false, error: `Invalid practice tracker ${index + 1}.` }
    }
    ids.add(input.id)
    trackers.push({ id: input.id, ...tracker })
  }
  return { ok: true, value: { mode, settings, screenSync, rules, zoneNames, piles, characters, markerTypes, trackers } }
}

function readPracticeLog(value: unknown): ArchivedLogWithConfig | null {
  if (!isRecord(value)) return null
  const { logId, at, text, note, turn, gameNumber, configBadges } = value
  const seat = SEATS.find((seat) => seat === value.seat)
  const mode = DRAFT_MODES.find((mode) => mode === value.mode)
  const author = cleanPlayerName(value.author)
  const maxBadges = TABLE_RULES.length + GAME_SETTINGS.length + PILE_KINDS.length + 3
  if (!isInteger(logId, 1) || !isTimestamp(at) || !isTurn(turn) || !isInteger(gameNumber, 1) || !seat || !mode || !author
    || !isText(text, LOG_LINE_MAX) || (note !== undefined && (note !== true || cleanNote(text) !== text))
    || !Array.isArray(configBadges) || configBadges.length < 1 || configBadges.length > maxBadges
    || !configBadges.every((badge: unknown) => isText(badge, 80))) return null
  return { logId, at, seat, author, text, ...(note === true ? { note } : {}), turn, gameNumber, mode, configBadges }
}

function readPracticeResult(value: unknown): GameResult | null {
  if (!isRecord(value)) return null
  const { n, at, turn, sides } = value
  const mode = DRAFT_MODES.find((mode) => mode === value.mode)
  const winner = WINNERS.find((winner) => winner === value.winner)
  const names = readPlayerNames(value.names)
  if (!isInteger(n, 0) || !isTimestamp(at) || !isTurn(turn) || !mode || !winner || !names || !isRecord(sides)) return null
  const p1 = readResultSide(sides.p1)
  const p2 = readResultSide(sides.p2)
  return p1 && p2 ? { n, at, mode, winner, names, turn, sides: { p1, p2 } } : null
}

function readResultSide(value: unknown): ResultSide | null {
  if (!isRecord(value)) return null
  const { board, defeated } = value
  if (!Array.isArray(board) || !Array.isArray(defeated) || board.length + defeated.length > MAX_SCENARIO_CARDS) return null
  const isCharacterName = (name: unknown): name is string => isText(name, CHARACTER_LIMITS.name)
  return board.every(isCharacterName) && defeated.every(isCharacterName) ? { board, defeated } : null
}

function readPracticeScenario(value: unknown): NonNullable<PracticeArchivePayload['scenarios']>[number] | null {
  if (!isRecord(value) || !isRecord(value.info)) return null
  const { id, savedAt, by: savedBy } = value.info
  const name = cleanScenarioName(value.info.name)
  const by = SEATS.find((seat) => seat === savedBy)
  if (!isSavedScenarioId(id) || !isTimestamp(savedAt) || !name || (savedBy !== undefined && !by)) return null
  const scenario = parseScenario(value.scenario)
  return scenario ? { info: { id, name, savedAt, ...(by && { by }) }, scenario: { ...scenario, name } } : null
}

/** An AI chat entry, rebuilt from only the fields the chat has. */
function readPracticeAiEntry(value: unknown): AiEntry | null {
  if (!isRecord(value)) return null
  const { id, at, text, error, notMade, notMadeCounts, saveFailed, requestId, changed, lastLog } = value
  const seat = SEATS.find((seat) => seat === value.seat)
  const from = value.from === 'player' || value.from === 'ai' ? value.from : null
  const maxText = from === 'player' ? MAX_AI_TEXT : MAX_AI_REPLY
  if (!isInteger(id, 1) || !isTimestamp(at) || !seat || !from || typeof text !== 'string' || text.length > maxText) return null
  if ((error !== undefined && error !== true) || (saveFailed !== undefined && saveFailed !== true) || (changed !== undefined && changed !== true)) return null
  if (notMade !== undefined && (typeof notMade !== 'string' || notMade.length > MAX_AI_REPLY)) return null
  if (requestId !== undefined && !isAiRequestId(requestId)) return null
  if (notMadeCounts !== undefined && (!isRecord(notMadeCounts) || !isInteger(notMadeCounts.notMade, 0) || !isInteger(notMadeCounts.of, 0))) return null
  if (lastLog !== undefined && (!isRecord(lastLog) || !isInteger(lastLog.id, 1) || !isTimestamp(lastLog.at))) return null
  return {
    id, at, seat, from, text,
    ...(error && { error }),
    ...(typeof notMade === 'string' && { notMade }),
    ...(isRecord(notMadeCounts) && { notMadeCounts: { notMade: notMadeCounts.notMade as number, of: notMadeCounts.of as number } }),
    ...(saveFailed && { saveFailed }),
    ...(typeof requestId === 'string' && { requestId }),
    ...(changed && { changed }),
    ...(isRecord(lastLog) && { lastLog: { id: lastLog.id as number, at: lastLog.at as number } }),
  }
}

export interface ArchivedNote extends SessionReference, Omit<ArchivedLogWithConfig, 'note'> {
  id: string
}

export interface ArchivedResult extends SessionReference {
  id: string
  result: GameResult
  configBadges: string[]
}

export interface ArchivedScenarioMeta extends SessionReference {
  id: string
  savedId: string
  name: string
  savedAt: number
  by?: Seat
  byName?: string
  mode: DraftMode
  turn: number | null
  characterCount: number
}

export interface ArchivedScenarioRecord extends ArchivedScenarioMeta {
  scenario: Scenario
}

export interface SessionSummary {
  id: string
  roomId: string | null
  source: SessionSource
  status: SessionStatus
  createdAt: number
  updatedAt: number
  archivedAt: number | null
  players: Record<Seat, string>
  mode: DraftMode
  configBadges: string[]
  gameCount: number
  noteCount: number
  resultCount: number
  scenarioCount: number
  logCount: number
  aiCount: number
}

export interface SessionDetail extends SessionSummary {
  config: SessionConfigSnapshot
  logs: ArchivedLogEntry[]
  notes: ArchivedNote[]
  results: GameResult[]
  aiTranscript: AiEntry[]
  scenarios: ArchivedScenarioMeta[]
}

export interface AdminOverviewResponse {
  counts: { sessions: number; liveSessions: number; notes: number; results: number; scenarios: number; aiPrompts: number }
  sessions: SessionSummary[]
}

function settingsFrom(state: GameState): SessionConfigSnapshot['settings'] {
  const { slotsPerRow, boardLimit, teamSize, startEnergy, rowCount, turnEnergy } = state
  return { slotsPerRow, boardLimit, teamSize, startEnergy, rowCount, turnEnergy }
}

export function extractConfigSnapshot(state: GameState): SessionConfigSnapshot {
  return structuredClone({
    mode: state.mode,
    settings: settingsFrom(state),
    screenSync: state.screenSync,
    rules: state.rules,
    zoneNames: state.zoneNames,
    piles: state.piles,
    markerTypes: state.markerTypes,
    trackers: state.trackers,
    characters: Object.values(state.defs).map(({ id, name, role, hp, trait, abilities }) => ({ id, name, role, hp, trait, abilities })),
  })
}

type ConfigForBadges = Pick<SessionConfigSnapshot, 'mode' | 'settings' | 'rules' | 'piles'>
  & { markerTypes: readonly unknown[]; trackers: readonly unknown[] }
  & Partial<Pick<SessionConfigSnapshot, 'zoneNames'>>

function counted(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`
}

export function summarizeConfig(config: ConfigForBadges): string[] {
  const { mode, rules, settings, piles, markerTypes, trackers } = config
  const { slotsPerRow, boardLimit, teamSize, startEnergy, rowCount, turnEnergy } = settings
  const badges = [DRAFT_MODE_INFO[mode].name]
  for (const rule of TABLE_RULES) {
    if (rules[rule] !== DEFAULT_RULES[rule]) badges.push(rules[rule] ? TABLE_RULE_INFO[rule].name : `No ${TABLE_RULE_INFO[rule].name.toLowerCase()}`)
  }
  if (slotsPerRow !== DEFAULT_SLOTS_PER_ROW) badges.push(`${counted(slotsPerRow, 'slot')}/row`)
  if (boardLimit !== DEFAULT_BOARD_LIMIT) badges.push(`${boardLimit} on board`)
  if (teamSize !== null) badges.push(`Teams of ${teamSize}`)
  if (startEnergy !== 0) badges.push(`${startEnergy} starting energy`)
  if (turnEnergy !== 0) badges.push(`${turnEnergy} energy/turn`)
  if (rowCount !== DEFAULT_ROW_COUNT) badges.push(counted(rowCount, 'row'))
  for (const pile of PILE_KINDS) {
    if (piles[pile].on) badges.push(`${config.zoneNames?.[pile] ?? DEFAULT_ZONE_NAMES[pile]}${piles[pile].secret ? ' (secret)' : ''}`)
  }
  if (markerTypes.length) badges.push(counted(markerTypes.length, 'marker type'))
  if (trackers.length) badges.push(counted(trackers.length, 'tracker'))
  return badges
}

/** Captures a line's context as the game writes it, before the room's log can trim it. */
export function archiveLogEntry(state: GameState, entry: LogEntry, configBadges = summarizeConfig({ ...state, settings: settingsFrom(state) })): ArchivedLogWithConfig {
  return {
    logId: entry.id,
    at: entry.at,
    seat: entry.seat,
    author: state.players[entry.seat].name,
    text: entry.text,
    ...(entry.note ? { note: true } : {}),
    turn: state.turnMarker?.number ?? null,
    gameNumber: state.gameNumber,
    mode: state.mode,
    configBadges,
  }
}

function markdownText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\\`*_[\]~#]/g, '\\$&')
}

function markdownTime(at: number): string {
  return new Date(at).toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC')
}

function locationLabel(item: Pick<SessionSummary, 'roomId' | 'source'>): string {
  return item.roomId ? `Room ${markdownText(item.roomId)}` : item.source === 'room' ? 'Room' : 'Practice'
}

function turnLabel(turn: number | null): string {
  return turn === null ? '' : ` · turn ${turn}`
}

function noteLines(notes: readonly ArchivedNote[], includeSession: boolean): string[] {
  if (!notes.length) return ['No playtest notes.']
  return notes.map((note) => {
    const session = includeSession ? ` · ${locationLabel(note)} · ${markdownText(note.sessionId)}` : ''
    return `- ${markdownTime(note.at)} · ${markdownText(note.author)} · game ${note.gameNumber}${turnLabel(note.turn)}${session} · ${note.configBadges.map(markdownText).join(', ')}\n  ${markdownText(note.text)}`
  })
}

export function formatNotesMarkdown(notes: readonly ArchivedNote[]): string {
  return ['# Playtest notes', '', ...noteLines(notes, true), ''].join('\n')
}

export function formatSessionMarkdown(detail: SessionDetail): string {
  const { config, players } = detail
  const lines = [
    `# Playtest session · ${locationLabel(detail)}`, '',
    `- Session ID · ${markdownText(detail.id)}`,
    `- Status · ${detail.status}`,
    `- Players · ${markdownText(players.p1)} and ${markdownText(players.p2)}`,
    `- Created · ${markdownTime(detail.createdAt)}`,
    `- Updated · ${markdownTime(detail.updatedAt)}`,
    ...(detail.archivedAt === null ? [] : [`- Archived · ${markdownTime(detail.archivedAt)}`]),
    `- Games started · ${detail.gameCount}`,
    '', '## Table setup', '',
    `- Draft mode · ${DRAFT_MODE_INFO[config.mode].name}`,
    `- Screen sync · ${SCREEN_SYNC_INFO[config.screenSync].name}`,
    ...GAME_SETTINGS.map((setting) => `- ${GAME_SETTING_INFO[setting].name} · ${config.settings[setting] ?? 'Matches the board limit'}`),
    ...TABLE_RULES.map((rule) => `- ${TABLE_RULE_INFO[rule].name} · ${config.rules[rule] ? 'On' : 'Off'}`),
    ...ZONE_KINDS.filter((zone) => config.zoneNames[zone] !== DEFAULT_ZONE_NAMES[zone])
      .map((zone) => `- ${DEFAULT_ZONE_NAMES[zone]} renamed to ${markdownText(config.zoneNames[zone])}`),
    ...PILE_KINDS.filter((pile) => config.piles[pile].on)
      .map((pile) => `- Extra pile · ${markdownText(config.zoneNames[pile])}${config.piles[pile].secret ? ' (secret)' : ''}`),
    ...config.markerTypes.map((marker) => `- Marker · ${markdownText(marker.name)} (${marker.kind})`),
    ...config.trackers.map((tracker) => `- Tracker · ${markdownText(tracker.name)} (${tracker.scope === 'shared' ? 'shared' : 'per player'}, starts at ${tracker.start})`),
    '', '### Character roster', '',
  ]
  if (!config.characters.length) lines.push('No characters.')
  for (const character of config.characters) {
    lines.push(`- **${markdownText(character.name)}** · ${markdownText(character.role)} · ${character.hp} HP`)
    if (character.trait) lines.push(`  - Trait · ${markdownText(character.trait)}`)
    for (const ability of character.abilities) {
      lines.push(`  - ${markdownText(ability.name)} · ${ability.cost} energy · ${markdownText(ability.text)}`)
    }
  }
  lines.push('', '## Playtest notes', '', ...noteLines(detail.notes, false), '', '## Recorded results', '')
  if (!detail.results.length) lines.push('No recorded results.')
  for (const result of detail.results) {
    const outcome = result.winner === 'draw' ? 'Draw' : `${markdownText(result.names[result.winner])} won`
    lines.push(`- ${markdownTime(result.at)} · ${outcome} · ${DRAFT_MODE_INFO[result.mode].name}${turnLabel(result.turn)}`)
    for (const seat of SEATS) {
      const { board, defeated } = result.sides[seat]
      lines.push(`  - ${markdownText(result.names[seat])} · board ${board.map(markdownText).join(', ') || 'empty'} · defeated ${defeated.map(markdownText).join(', ') || 'none'}`)
    }
  }
  lines.push('', '## AI helper', '')
  if (!detail.aiTranscript.length) lines.push('No AI helper requests.')
  for (const entry of detail.aiTranscript) {
    const author = markdownText(players[entry.seat])
    const speaker = entry.from === 'player' ? `${author} asked` : `AI replied to ${author}${entry.error ? ' (error)' : ''}`
    lines.push(`- ${markdownTime(entry.at)} · ${speaker}`)
    const reply = entry.notMade ? `${entry.text}\n\n${entry.notMade}` : entry.text
    for (const line of reply.split('\n')) lines.push(`  > ${markdownText(line)}`)
  }
  lines.push('', '## Game log', '')
  if (!detail.logs.length) lines.push('No log entries.')
  for (const entry of detail.logs) {
    lines.push(`- ${markdownTime(entry.at)} · ${markdownText(entry.author)} · game ${entry.gameNumber}${turnLabel(entry.turn)} · ${entry.note ? 'Note · ' : ''}${markdownText(entry.text)}`)
  }
  return [...lines, ''].join('\n')
}
