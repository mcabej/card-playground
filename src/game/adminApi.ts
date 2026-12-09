import {
  isPracticeSessionId, MAX_PRACTICE_ARCHIVE_LENGTH, PRACTICE_ARCHIVE_TOO_LARGE,
  type AdminOverviewResponse, type ArchivedLogEntry, type ArchivedNote, type ArchivedResult, type ArchivedScenarioMeta, type ArchivedScenarioRecord,
  type PracticeArchivePayload, type SessionConfigSnapshot, type SessionDetail, type SessionSummary,
} from '../../shared/archive.ts'
import {
  DRAFT_MODES, SCREEN_SYNCS, SEATS, WINNERS,
  type Ability, type CharacterEdit, type DraftMode, type GameResult, type MarkerType, type PileSetup, type ResultSide, type Tracker,
} from '../../shared/game.ts'
import { isRoomId, type AiEntry } from '../../shared/protocol.ts'
import { parseScenario } from '../../shared/scenario.ts'

const PASSCODE_KEY = 'playground.adminPasscode'
let memoryPasscode: string | null = null

export function readAdminPasscode(): string | null {
  try {
    return window.localStorage.getItem(PASSCODE_KEY) ?? memoryPasscode
  } catch {
    return memoryPasscode
  }
}

export function saveAdminPasscode(passcode: string): void {
  memoryPasscode = passcode
  try {
    window.localStorage.setItem(PASSCODE_KEY, passcode)
  } catch {
    // Keep the passcode in this tab when browser storage is disabled.
  }
}

export function forgetAdminPasscode(): void {
  memoryPasscode = null
  try {
    window.localStorage.removeItem(PASSCODE_KEY)
  } catch {
    // The browser may block access to storage.
  }
}

export class AdminApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'AdminApiError'
    this.status = status
  }
}

type Guard<T> = (value: unknown) => value is T
type Fields<T> = { [K in keyof T]-?: Guard<T[K]> }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function object<T>(fields: Fields<T>): Guard<T> {
  const checks: [string, Guard<unknown>][] = Object.entries(fields)
  return (value): value is T => isRecord(value) && checks.every(([key, check]) => check(value[key]))
}

function array<T>(check: Guard<T>): Guard<T[]> {
  return (value): value is T[] => Array.isArray(value) && value.every(check)
}

function oneOf<T>(choices: readonly T[]): Guard<T> {
  return (value): value is T => choices.some((choice) => choice === value)
}

function nullable<T>(check: Guard<T>): Guard<T | null> {
  return (value): value is T | null => value === null || check(value)
}

function optional<T>(check: Guard<T>): Guard<T | undefined> {
  return (value): value is T | undefined => value === undefined || check(value)
}

const string = (value: unknown): value is string => typeof value === 'string'
const number = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const boolean = oneOf([true, false])
const yes = oneOf<true>([true])
const strings = array(string)
const time = (value: unknown): value is number => number(value) && Math.abs(value) <= 8.64e15
const mode = oneOf(DRAFT_MODES)
const seat = oneOf(SEATS)
const source = oneOf<SessionSummary['source']>(['room', 'practice'])
const players = object<SessionSummary['players']>({ p1: string, p2: string })
const location = { roomId: nullable(string), source }
const sessionReference = { ...location, id: string, sessionId: string }
const sessionFields = {
  ...location, id: string, status: oneOf<SessionSummary['status']>(['live', 'archived']),
  createdAt: time, updatedAt: time, archivedAt: nullable(time), players, mode, configBadges: strings,
  gameCount: number, noteCount: number, resultCount: number, scenarioCount: number, logCount: number, aiCount: number,
} satisfies Fields<SessionSummary>
const logFields = { logId: number, at: time, seat, author: string, text: string, turn: nullable(number), gameNumber: number }
const isLog = object<ArchivedLogEntry>({ ...logFields, note: optional(yes) })
const isNote = object<ArchivedNote>({ ...sessionReference, ...logFields, mode, configBadges: strings })
const isSide = object<ResultSide>({ board: strings, defeated: strings })
const isGameResult = object<GameResult>({
  n: number, at: time, mode, winner: oneOf(WINNERS), names: players, turn: nullable(number),
  sides: object({ p1: isSide, p2: isSide }),
})
const isResult = object<ArchivedResult>({ ...sessionReference, result: isGameResult, configBadges: strings })
const scenarioFields = {
  ...sessionReference, savedId: string, name: string, savedAt: time, by: optional(seat), byName: optional(string),
  mode, turn: nullable(number), characterCount: number,
} satisfies Fields<ArchivedScenarioMeta>
const isScenarioMeta = object<ArchivedScenarioMeta>(scenarioFields)
const isScenarioRecord = object<ArchivedScenarioRecord>({
  ...scenarioFields,
  scenario: (value): value is ArchivedScenarioRecord['scenario'] => parseScenario(value) !== null,
})
const isPile = object<PileSetup>({ on: boolean, secret: boolean })
const isCharacter = object<CharacterEdit & { id: string }>({
  id: string, name: string, role: string, hp: number, trait: string,
  abilities: array(object<Ability>({ name: string, cost: number, text: string })),
})
const isConfig = object<SessionConfigSnapshot>({
  mode, screenSync: oneOf(SCREEN_SYNCS),
  settings: object({ slotsPerRow: number, boardLimit: number, teamSize: nullable(number), startEnergy: number, rowCount: number, turnEnergy: number }),
  rules: object({ turnOrder: boolean, boardLimit: boolean, ownSideOnly: boolean, defeatAtZero: boolean }),
  zoneNames: object({
    pool: string, sharedPile1: string, sharedPile2: string, deck: string, offer: string, team: string,
    vanguard: string, rearguard: string, support: string, defeated: string, pile1: string, pile2: string,
  }),
  piles: object({ pile1: isPile, pile2: isPile, sharedPile1: isPile, sharedPile2: isPile }),
  characters: array(isCharacter),
  markerTypes: array(object<MarkerType>({ id: string, name: string, kind: oneOf<MarkerType['kind']>(['counter', 'tag']), color: number })),
  trackers: array(object<Tracker>({
    id: string, name: string, scope: oneOf<Tracker['scope']>(['shared', 'perPlayer']), start: number,
    values: object({ p1: optional(number), p2: optional(number), shared: optional(number) }),
  })),
})
const isAiEntry = object<AiEntry>({
  id: number, at: time, seat, from: oneOf<AiEntry['from']>(['ai', 'player']), text: string,
  error: optional(yes), notMade: optional(string), changed: optional(yes), saveFailed: optional(yes), requestId: optional(string),
  notMadeCounts: optional(object({ notMade: number, of: number })),
  lastLog: optional(object({ id: number, at: time })),
})
const isSession = object<SessionDetail>({
  ...sessionFields, config: isConfig, logs: array(isLog), notes: array(isNote), results: array(isGameResult),
  aiTranscript: array(isAiEntry), scenarios: array(isScenarioMeta),
})
const isOverview = object<AdminOverviewResponse>({
  counts: object({ sessions: number, liveSessions: number, notes: number, results: number, scenarios: number, aiPrompts: number }),
  sessions: array(object<SessionSummary>(sessionFields)),
})
const isOk = object({ ok: yes })

const AUTH_ERRORS: Partial<Record<number, string>> = {
  401: 'Wrong admin passcode.',
  429: 'Too many wrong passcodes. Try again in a few minutes.',
  503: 'The playtest archive is unavailable. Check the admin passcode configuration or try again later.',
}

async function request<T>(passcode: string, path: string, check: Guard<T>, method = 'GET', body?: Blob): Promise<T> {
  const headers = { Authorization: `Bearer ${passcode}` }
  let response: Response
  try {
    response = await fetch(`/api/admin/${path}`, { method, headers, body, cache: 'no-store' })
  } catch {
    throw new AdminApiError(0, 'Could not reach the playtest archive. Check your connection and try again.')
  }

  const data: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const message = isRecord(data) && typeof data.error === 'string' && data.error.trim() ? data.error : AUTH_ERRORS[response.status]
    throw new AdminApiError(response.status, message ?? `The archive request failed (HTTP ${response.status}).`)
  }
  if (!check(data)) throw new AdminApiError(response.status, 'The playtest archive returned an unexpected response.')
  return data
}

function query(filters?: Record<string, string | undefined>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(filters ?? {})) {
    if (value) params.set(key, value)
  }
  const encoded = params.toString()
  return encoded ? `?${encoded}` : ''
}

interface ResultFilters { mode?: DraftMode; sessionId?: string }
interface NoteFilters extends ResultFilters { q?: string }

export async function verifyAdminPasscode(passcode: string): Promise<void> {
  await request(passcode, 'auth', isOk, 'POST')
}

export function fetchAdminOverview(passcode: string): Promise<AdminOverviewResponse> {
  return request(passcode, 'overview', isOverview)
}

export async function fetchAdminNotes(passcode: string, filters?: NoteFilters): Promise<ArchivedNote[]> {
  const { notes } = await request(passcode, `notes${query({ ...filters })}`, object({ notes: array(isNote) }))
  return notes
}

export async function fetchAdminResults(passcode: string, filters?: ResultFilters): Promise<ArchivedResult[]> {
  const { results } = await request(passcode, `results${query({ ...filters })}`, object({ results: array(isResult) }))
  return results
}

export async function fetchAdminScenarios(passcode: string, filters?: Pick<ResultFilters, 'sessionId'>): Promise<ArchivedScenarioMeta[]> {
  const { scenarios } = await request(passcode, `scenarios${query({ ...filters })}`, object({ scenarios: array(isScenarioMeta) }))
  return scenarios
}

export async function fetchAdminScenario(passcode: string, id: string): Promise<ArchivedScenarioRecord> {
  const { scenario } = await request(passcode, `scenarios/${encodeURIComponent(id)}`, object({ scenario: isScenarioRecord }))
  return scenario
}

export async function launchAdminScenarioRoom(passcode: string, id: string): Promise<string> {
  const room = object({ roomId: (value): value is string => string(value) && isRoomId(value) })
  const { roomId } = await request(passcode, `scenarios/${encodeURIComponent(id)}/launch-room`, room, 'POST')
  return roomId
}

export async function savePracticeSession(passcode: string, payload: PracticeArchivePayload): Promise<string> {
  const body = new Blob([JSON.stringify(payload)], { type: 'application/json' })
  if (body.size > MAX_PRACTICE_ARCHIVE_LENGTH) throw new AdminApiError(413, PRACTICE_ARCHIVE_TOO_LARGE)
  const { id } = await request(passcode, 'practice-sessions', object({ id: isPracticeSessionId }), 'POST', body)
  return id
}

export async function deleteAdminScenario(passcode: string, id: string): Promise<void> {
  await request(passcode, `scenarios/${encodeURIComponent(id)}`, isOk, 'DELETE')
}

export async function fetchAdminSession(passcode: string, id: string): Promise<SessionDetail> {
  const { session } = await request(passcode, `sessions/${encodeURIComponent(id)}`, object({ session: isSession }))
  return session
}

export async function deleteAdminSession(passcode: string, id: string): Promise<void> {
  await request(passcode, `sessions/${encodeURIComponent(id)}`, isOk, 'DELETE')
}
