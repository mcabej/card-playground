import {
  archiveLogEntry,
  extractConfigSnapshot,
  summarizeConfig,
  type AdminOverviewResponse,
  type ArchivedLogEntry,
  type ArchivedLogWithConfig,
  type ArchivedNote,
  type ArchivedResult,
  type ArchivedScenarioMeta,
  type ArchivedScenarioRecord,
  type PracticeArchivePayload,
  type SessionConfigSnapshot,
  type SessionDetail,
  type SessionSource,
  type SessionStatus,
  type SessionSummary,
} from '../shared/archive.ts'
import { DRAFT_MODES, SEATS, type DraftMode, type GameResult, type GameState, type Seat } from '../shared/game.ts'
import type { AiEntry } from '../shared/protocol.ts'
import type { SavedScenarioInfo } from '../shared/savedScenarios.ts'
import { parseScenario, type Scenario } from '../shared/scenario.ts'

type Row = Record<string, unknown>

type SessionWrite = Pick<SessionSummary, 'id' | 'roomId' | 'source' | 'status' | 'createdAt' | 'updatedAt' | 'players' | 'gameCount' | 'configBadges'>
  & { config: SessionConfigSnapshot; transcript: AiEntry[] }

export interface SqlExecutor {
  exec(query: string, ...bindings: unknown[]): { toArray(): Row[] }
}

export interface RoomSyncPayload {
  sessionId: string
  roomId: string | null
  source: SessionSource
  status: SessionStatus
  now: number
  createdAt?: number
  state: GameState
  transcript: AiEntry[]
  /** Committed changes waiting for the archive, including anything the room log has trimmed. */
  logs?: ArchivedLogWithConfig[]
  /** Omit the list to leave the archive's scenarios as they are. */
  scenarios?: { info: SavedScenarioInfo; scenario: Scenario }[]
  /** Full list of saved IDs when some contents couldn't be parsed. */
  savedScenarioIds?: string[]
}

/** A practice sync: stored, refused (another tab's key), or not stored because the session was deleted in the Hub. */
export type PracticeSyncResult = { ok: true; id: string; deleted?: true } | { ok: false }

export interface SessionFilters {
  sessionId?: string
  mode?: DraftMode
}

export interface NoteFilters extends SessionFilters {
  q?: string
  limit?: number
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY, room_id TEXT, source TEXT NOT NULL, status TEXT NOT NULL,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, archived_at INTEGER,
    p1_name TEXT NOT NULL, p2_name TEXT NOT NULL, mode TEXT NOT NULL,
    config_json TEXT NOT NULL, config_badges_json TEXT NOT NULL, game_count INTEGER NOT NULL,
    ai_transcript_json TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS session_logs (
    session_id TEXT NOT NULL, log_id INTEGER NOT NULL, at INTEGER NOT NULL, seat TEXT NOT NULL,
    author TEXT NOT NULL, text TEXT NOT NULL, is_note INTEGER NOT NULL, turn INTEGER,
    game_number INTEGER NOT NULL, mode TEXT NOT NULL, config_badges_json TEXT NOT NULL,
    PRIMARY KEY (session_id, log_id)
  )`,
  `CREATE TABLE IF NOT EXISTS session_results (
    session_id TEXT NOT NULL, result_key TEXT NOT NULL, idx INTEGER NOT NULL, at INTEGER NOT NULL,
    mode TEXT NOT NULL, winner TEXT NOT NULL, result_json TEXT NOT NULL, config_badges_json TEXT NOT NULL,
    PRIMARY KEY (session_id, result_key)
  )`,
  `CREATE TABLE IF NOT EXISTS session_scenarios (
    id TEXT PRIMARY KEY, session_id TEXT NOT NULL, saved_id TEXT NOT NULL, name TEXT NOT NULL,
    saved_at INTEGER NOT NULL, by_seat TEXT, by_name TEXT, mode TEXT NOT NULL, turn INTEGER,
    character_count INTEGER NOT NULL, scenario_json TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS admin_guard (
    id INTEGER PRIMARY KEY CHECK (id = 1), fails INTEGER NOT NULL, locked_until INTEGER NOT NULL
  )`,
  // Remember explicit admin deletions so the next sync from a live room cannot restore them.
  'CREATE TABLE IF NOT EXISTS deleted_sessions (id TEXT PRIMARY KEY)',
  'CREATE TABLE IF NOT EXISTS deleted_scenarios (id TEXT PRIMARY KEY, session_id TEXT NOT NULL)',
  // The key a practice tab logs its session with: the first sync claims the session, and only that key updates it.
  'CREATE TABLE IF NOT EXISTS practice_keys (session_id TEXT PRIMARY KEY, key_hash TEXT NOT NULL, revision INTEGER NOT NULL)',
  'CREATE INDEX IF NOT EXISTS logs_notes_at ON session_logs(is_note, at DESC)',
  'CREATE INDEX IF NOT EXISTS results_at ON session_results(at DESC)',
  'CREATE INDEX IF NOT EXISTS scenarios_at ON session_scenarios(saved_at DESC)',
  'CREATE INDEX IF NOT EXISTS scenarios_session ON session_scenarios(session_id)',
  'CREATE INDEX IF NOT EXISTS sessions_updated_at ON sessions(updated_at DESC)',
]

const SESSION_SUMMARY = `
    s.id, s.room_id, s.source, s.status, s.created_at, s.updated_at, s.archived_at,
    s.p1_name, s.p2_name, s.mode, s.config_badges_json, s.game_count,
    (SELECT COUNT(*) FROM session_logs WHERE session_id = s.id) AS log_count,
    (SELECT COUNT(*) FROM session_logs WHERE session_id = s.id AND is_note = 1) AS note_count,
    (SELECT COUNT(*) FROM session_results WHERE session_id = s.id) AS result_count,
    (SELECT COUNT(*) FROM session_scenarios WHERE session_id = s.id) AS scenario_count,
    json_array_length(s.ai_transcript_json) AS ai_count`

export const ADMIN_MAX_FAILURES = 10
export const ADMIN_LOCK_MS = 5 * 60 * 1000

interface AdminGuard {
  fails: number
  lockedUntil: number
}

function readText(row: Row, key: string): string {
  const value = row[key]
  if (typeof value !== 'string') throw new Error(`Invalid archive text in ${key}`)
  return value
}

function readNumber(row: Row, key: string): number {
  const value = row[key]
  if (typeof value !== 'number') throw new Error(`Invalid archive number in ${key}`)
  return value
}

function readEnum<T extends string>(row: Row, key: string, allowed: readonly T[]): T {
  const value = allowed.find((candidate) => candidate === row[key])
  if (value === undefined) throw new Error(`Invalid archive value in ${key}`)
  return value
}

/** JSON documents in these columns are written from typed data by this store. */
function readJson<T>(row: Row, key: string): T {
  return JSON.parse(readText(row, key))
}

function roomIdFrom(row: Row): string | null {
  return row.room_id === null ? null : readText(row, 'room_id')
}

function sourceFrom(row: Row): SessionSource {
  return readEnum(row, 'source', ['room', 'practice'])
}

function sessionReference(row: Row) {
  return { sessionId: readText(row, 'session_id'), roomId: roomIdFrom(row), source: sourceFrom(row) }
}

function sessionSummary(row: Row): SessionSummary {
  return {
    id: readText(row, 'id'),
    roomId: roomIdFrom(row),
    source: sourceFrom(row),
    status: readEnum(row, 'status', ['live', 'archived']),
    createdAt: readNumber(row, 'created_at'),
    updatedAt: readNumber(row, 'updated_at'),
    archivedAt: row.archived_at === null ? null : readNumber(row, 'archived_at'),
    players: { p1: readText(row, 'p1_name'), p2: readText(row, 'p2_name') },
    mode: readEnum(row, 'mode', DRAFT_MODES),
    configBadges: readJson(row, 'config_badges_json'),
    gameCount: readNumber(row, 'game_count'),
    noteCount: readNumber(row, 'note_count'),
    resultCount: readNumber(row, 'result_count'),
    scenarioCount: readNumber(row, 'scenario_count'),
    logCount: readNumber(row, 'log_count'),
    aiCount: readNumber(row, 'ai_count'),
  }
}

function logEntry(row: Row): ArchivedLogEntry {
  return {
    logId: readNumber(row, 'log_id'),
    at: readNumber(row, 'at'),
    seat: readEnum(row, 'seat', SEATS),
    author: readText(row, 'author'),
    text: readText(row, 'text'),
    ...(row.is_note === 1 ? { note: true } : {}),
    turn: row.turn === null ? null : readNumber(row, 'turn'),
    gameNumber: readNumber(row, 'game_number'),
  }
}

function noteFrom(row: Row): ArchivedNote {
  const { logId, at, seat, author, text, turn, gameNumber } = logEntry(row)
  const session = sessionReference(row)
  return {
    ...session, id: `${session.sessionId}:${logId}`, logId, at, seat, author, text, turn, gameNumber,
    mode: readEnum(row, 'mode', DRAFT_MODES),
    configBadges: readJson(row, 'config_badges_json'),
  }
}

function scenarioMeta(row: Row): ArchivedScenarioMeta {
  return {
    ...sessionReference(row),
    id: readText(row, 'id'),
    savedId: readText(row, 'saved_id'),
    name: readText(row, 'name'),
    savedAt: readNumber(row, 'saved_at'),
    ...(row.by_seat === null ? {} : { by: readEnum(row, 'by_seat', SEATS) }),
    ...(row.by_name === null ? {} : { byName: readText(row, 'by_name') }),
    mode: readEnum(row, 'mode', DRAFT_MODES),
    turn: row.turn === null ? null : readNumber(row, 'turn'),
    characterCount: readNumber(row, 'character_count'),
  }
}

function resultKey(result: GameResult, index: number): string {
  // Older stored results all have n = 0. Their array positions keep them distinct.
  return result.n > 0 ? String(result.n) : `legacy-${index}-${result.at}`
}

export class ArchiveStore {
  private readonly sql: SqlExecutor
  private readonly transact: (write: () => void) => void

  constructor(sql: SqlExecutor, transact?: (write: () => void) => void) {
    this.sql = sql
    // Durable Object storage supplies transactionSync. Standalone SQLite uses SQL transactions.
    this.transact = transact ?? ((write) => {
      sql.exec('BEGIN')
      try {
        write()
        sql.exec('COMMIT')
      } catch (error) {
        sql.exec('ROLLBACK')
        throw error
      }
    })
    for (const statement of SCHEMA) sql.exec(statement)
  }

  syncSession(payload: RoomSyncPayload): boolean {
    const { sessionId, roomId, source, status, now, state, scenarios, transcript, logs = [] } = payload
    if (this.sql.exec('SELECT id FROM deleted_sessions WHERE id = ?', sessionId).toArray().length) return true
    const existing = this.sql.exec('SELECT status, ai_transcript_json FROM sessions WHERE id = ?', sessionId).toArray()[0]
    if (existing?.status === 'archived') return true
    if (!existing && !state.log.length && !logs.length && !state.results.length && !scenarios?.length && !transcript.length) return false

    const config = extractConfigSnapshot(state)
    const badges = summarizeConfig(config)
    const savedTranscript = existing ? readJson<AiEntry[]>(existing, 'ai_transcript_json') : []
    const chat = new Map(savedTranscript.map((entry) => [entry.id, entry]))
    for (const entry of transcript) chat.set(entry.id, entry)
    const createdAt = payload.createdAt ?? Math.min(now, ...state.log.map((entry) => entry.at), ...logs.map((entry) => entry.at),
      ...state.results.map((result) => result.at), ...transcript.map((entry) => entry.at), ...(scenarios ?? []).map(({ info }) => info.savedAt))
    const players = { p1: state.players.p1.name, p2: state.players.p2.name }

    this.transact(() => {
      this.upsertSession({
        id: sessionId, roomId, source, status, createdAt, updatedAt: now, players, config, configBadges: badges,
        gameCount: state.lastGameNumber, transcript: [...chat.values()].sort((a, b) => a.id - b.id),
      })

      // Captured lines supply their original context. The current log supplies the latest text and
      // timestamp, including when undo takes back part of a merged change.
      const entries = new Map(logs.map((entry) => [entry.logId, entry]))
      for (const line of state.log) {
        const captured = entries.get(line.id)
        entries.set(line.id, captured ? { ...captured, at: line.at, text: line.text } : archiveLogEntry(state, line, badges))
      }
      for (const entry of entries.values()) this.upsertLog(sessionId, entry)
      this.syncResults(sessionId, state.results, badges)
      if (scenarios) {
        const savedIds = payload.savedScenarioIds ?? (status === 'live' ? scenarios.map(({ info }) => info.id) : undefined)
        if (savedIds) this.pruneScenarios(sessionId, savedIds)
        this.upsertScenarios(sessionId, players, scenarios)
      }
    })
    return true
  }

  savePracticeSession(payload: PracticeArchivePayload, now: number): { id: string } {
    this.transact(() => {
      // An explicit save may restore a deleted Practice session.
      this.sql.exec('DELETE FROM deleted_sessions WHERE id = ?', payload.sessionId)
      this.writePractice(payload, now)
    })
    return { id: payload.sessionId }
  }

  /**
   * Logs a practice game while it is played. The first sync for a session claims it with `keyHash`,
   * and only the same key may update it. A session deleted in the Hub stays deleted. An upload older
   * than one already stored (`revision`) changes nothing: the newer one holds everything it had.
   */
  syncPracticeSession(payload: PracticeArchivePayload, keyHash: string, revision: number, now: number): PracticeSyncResult {
    const { sessionId } = payload
    let result: PracticeSyncResult = { ok: true, id: sessionId }
    this.transact(() => {
      if (this.sql.exec('SELECT id FROM deleted_sessions WHERE id = ?', sessionId).toArray().length) {
        result = { ok: true, id: sessionId, deleted: true }
        return
      }
      const claimed = this.sql.exec('SELECT key_hash, revision FROM practice_keys WHERE session_id = ?', sessionId).toArray()[0]
      if (claimed && readText(claimed, 'key_hash') !== keyHash) {
        result = { ok: false }
        return
      }
      if (claimed && readNumber(claimed, 'revision') >= revision) {
        // A newer upload holds the rest, but only a save sends tables, and a table never changes once saved.
        if (payload.scenarios) this.upsertScenarios(sessionId, payload.players, payload.scenarios)
        return
      }
      this.sql.exec(`
        INSERT INTO practice_keys VALUES (?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET revision = excluded.revision
      `, sessionId, keyHash, revision)
      this.writePractice(payload, now)
    })
    return result
  }

  private writePractice(payload: PracticeArchivePayload, now: number) {
    const { sessionId, createdAt, players, config, gameCount, logs, results, scenarios, transcript = [] } = payload
    const badges = summarizeConfig(config)
    // The browser keeps only the newest entries, and an admin save sends none: keep what the Hub has.
    const existing = this.sql.exec('SELECT ai_transcript_json FROM sessions WHERE id = ?', sessionId).toArray()[0]
    const chat = new Map((existing ? readJson<AiEntry[]>(existing, 'ai_transcript_json') : []).map((entry) => [entry.id, entry]))
    for (const entry of transcript) chat.set(entry.id, entry)
    this.upsertSession({
      id: sessionId, roomId: null, source: 'practice', status: 'archived', createdAt, updatedAt: now, players,
      config, configBadges: badges, gameCount, transcript: [...chat.values()].sort((a, b) => a.id - b.id),
    })
    for (const entry of logs) this.upsertLog(sessionId, entry)
    this.syncResults(sessionId, results, badges)
    if (scenarios) this.upsertScenarios(sessionId, players, scenarios)
  }

  private upsertSession({ id, roomId, source, status, createdAt, updatedAt, players, config, configBadges, gameCount, transcript }: SessionWrite) {
    this.sql.exec(`
      INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET room_id = COALESCE(excluded.room_id, sessions.room_id),
        status = excluded.status, updated_at = excluded.updated_at, archived_at = excluded.archived_at,
        p1_name = excluded.p1_name, p2_name = excluded.p2_name, mode = excluded.mode, config_json = excluded.config_json,
        config_badges_json = excluded.config_badges_json, game_count = excluded.game_count, ai_transcript_json = excluded.ai_transcript_json
    `, id, roomId, source, status, createdAt, updatedAt, status === 'archived' ? updatedAt : null,
    players.p1, players.p2, config.mode, JSON.stringify(config), JSON.stringify(configBadges), gameCount, JSON.stringify(transcript))
  }

  private upsertLog(sessionId: string, entry: ArchivedLogWithConfig) {
    this.sql.exec(`
      INSERT INTO session_logs VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(session_id, log_id) DO UPDATE SET text = excluded.text, at = excluded.at
      WHERE session_logs.text <> excluded.text OR session_logs.at <> excluded.at
    `, sessionId, entry.logId, entry.at, entry.seat, entry.author, entry.text, entry.note ? 1 : 0, entry.turn,
    entry.gameNumber, entry.mode, JSON.stringify(entry.configBadges))
  }

  private syncResults(sessionId: string, results: GameResult[], badges: string[]) {
    const stored = this.sql.exec('SELECT result_key, config_badges_json FROM session_results WHERE session_id = ?', sessionId).toArray()
    const previousBadges = new Map(stored.map((row) => [readText(row, 'result_key'), readText(row, 'config_badges_json')]))
    const currentKeys = new Set<string>()
    for (const [idx, result] of results.entries()) {
      const key = resultKey(result, idx)
      currentKeys.add(key)
      this.sql.exec(`
        INSERT INTO session_results VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(session_id, result_key) DO UPDATE SET idx = excluded.idx, at = excluded.at,
          mode = excluded.mode, winner = excluded.winner, result_json = excluded.result_json
        WHERE session_results.idx <> excluded.idx OR session_results.result_json <> excluded.result_json
      `, sessionId, key, idx, result.at, result.mode, result.winner, JSON.stringify(result),
      previousBadges.get(key) ?? JSON.stringify(badges))
    }
    for (const key of previousBadges.keys()) {
      if (!currentKeys.has(key)) this.sql.exec('DELETE FROM session_results WHERE session_id = ? AND result_key = ?', sessionId, key)
    }
  }

  private pruneScenarios(sessionId: string, savedIds: string[]) {
    const saved = new Set(savedIds)
    for (const row of this.sql.exec('SELECT saved_id FROM session_scenarios WHERE session_id = ?', sessionId).toArray()) {
      const id = readText(row, 'saved_id')
      if (!saved.has(id)) this.sql.exec('DELETE FROM session_scenarios WHERE id = ?', `${sessionId}:${id}`)
    }
  }

  private upsertScenarios(sessionId: string, players: Record<Seat, string>, scenarios: NonNullable<PracticeArchivePayload['scenarios']>) {
    for (const { info, scenario } of scenarios) {
      const id = `${sessionId}:${info.id}`
      this.sql.exec(`
        INSERT INTO session_scenarios
        SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        WHERE NOT EXISTS (SELECT 1 FROM deleted_scenarios WHERE id = ?)
        ON CONFLICT(id) DO UPDATE SET name = excluded.name, scenario_json = excluded.scenario_json
        WHERE session_scenarios.name <> excluded.name OR session_scenarios.scenario_json <> excluded.scenario_json
      `, id, sessionId, info.id, info.name, info.savedAt, info.by ?? null, info.by ? players[info.by] : null,
      scenario.mode, scenario.turnMarker?.number ?? null, scenario.characters.length, JSON.stringify({ ...scenario, name: info.name }), id)
    }
  }

  getOverview(): AdminOverviewResponse {
    const rows = this.sql.exec(`
      SELECT ${SESSION_SUMMARY},
        (SELECT COUNT(*) FROM json_each(s.ai_transcript_json) WHERE value ->> 'from' = 'player') AS prompt_count
      FROM sessions AS s ORDER BY s.updated_at DESC, s.id
    `).toArray()
    const sessions = rows.map(sessionSummary)
    const counts = { sessions: sessions.length, liveSessions: 0, notes: 0, results: 0, scenarios: 0, aiPrompts: 0 }
    for (const session of sessions) {
      if (session.status === 'live') counts.liveSessions++
      counts.notes += session.noteCount
      counts.results += session.resultCount
      counts.scenarios += session.scenarioCount
    }
    for (const row of rows) counts.aiPrompts += readNumber(row, 'prompt_count')
    return { counts, sessions }
  }

  listNotes({ q, mode, sessionId, limit }: NoteFilters = {}): ArchivedNote[] {
    const search = q?.trim() || null
    return this.sql.exec(`
      SELECT l.*, s.room_id, s.source
      FROM session_logs AS l JOIN sessions AS s ON s.id = l.session_id
      WHERE l.is_note = 1 AND (? IS NULL OR l.mode = ?) AND (? IS NULL OR l.session_id = ?)
        AND (? IS NULL OR instr(lower(l.text), lower(?)) > 0 OR instr(lower(l.author), lower(?)) > 0)
      ORDER BY l.at DESC, l.session_id, l.log_id DESC LIMIT ?
    `, mode ?? null, mode ?? null, sessionId ?? null, sessionId ?? null,
    search, search, search, limit ?? -1).toArray().map(noteFrom)
  }

  listResults({ mode, sessionId }: SessionFilters = {}): ArchivedResult[] {
    return this.sql.exec(`
      SELECT r.*, s.room_id, s.source
      FROM session_results AS r JOIN sessions AS s ON s.id = r.session_id
      WHERE (? IS NULL OR r.mode = ?) AND (? IS NULL OR r.session_id = ?)
      ORDER BY r.at DESC, r.session_id, r.idx DESC
    `, mode ?? null, mode ?? null, sessionId ?? null, sessionId ?? null).toArray().map((row) => {
      const session = sessionReference(row)
      return {
        ...session,
        id: `${session.sessionId}:${readText(row, 'result_key')}`,
        result: readJson(row, 'result_json'),
        configBadges: readJson(row, 'config_badges_json'),
      }
    })
  }

  listScenarios({ sessionId }: Pick<SessionFilters, 'sessionId'> = {}): ArchivedScenarioMeta[] {
    return this.sql.exec(`
      SELECT c.id, c.session_id, c.saved_id, c.name, c.saved_at, c.by_seat, c.by_name, c.mode, c.turn,
        c.character_count, s.room_id, s.source
      FROM session_scenarios AS c JOIN sessions AS s ON s.id = c.session_id
      WHERE (? IS NULL OR c.session_id = ?) ORDER BY c.saved_at DESC, c.id
    `, sessionId ?? null, sessionId ?? null).toArray().map(scenarioMeta)
  }

  getScenario(id: string): ArchivedScenarioRecord | null {
    const row = this.sql.exec(`
      SELECT c.*, s.room_id, s.source
      FROM session_scenarios AS c JOIN sessions AS s ON s.id = c.session_id WHERE c.id = ?
    `, id).toArray()[0]
    if (!row) return null
    const scenario = parseScenario(readJson(row, 'scenario_json'))
    if (!scenario) throw new Error('Invalid archived scenario')
    return { ...scenarioMeta(row), scenario }
  }

  getSession(id: string): SessionDetail | null {
    const row = this.sql.exec(`
      SELECT ${SESSION_SUMMARY}, s.config_json, s.ai_transcript_json FROM sessions AS s WHERE s.id = ?
    `, id).toArray()[0]
    if (!row) return null
    const logRows = this.sql.exec(`
      SELECT l.*, s.room_id, s.source
      FROM session_logs AS l JOIN sessions AS s ON s.id = l.session_id
      WHERE l.session_id = ? ORDER BY l.log_id
    `, id).toArray()
    return {
      ...sessionSummary(row),
      config: readJson<SessionConfigSnapshot>(row, 'config_json'),
      logs: logRows.map(logEntry),
      notes: logRows.filter((row) => row.is_note === 1).map(noteFrom),
      results: this.sql.exec('SELECT result_json FROM session_results WHERE session_id = ? ORDER BY idx', id)
        .toArray().map((row) => readJson(row, 'result_json')),
      aiTranscript: readJson(row, 'ai_transcript_json'),
      scenarios: this.listScenarios({ sessionId: id }),
    }
  }

  deleteSession(id: string): boolean {
    if (!this.sql.exec('SELECT id FROM sessions WHERE id = ?', id).toArray().length) return false
    this.transact(() => {
      this.sql.exec('INSERT INTO deleted_sessions VALUES (?)', id)
      this.sql.exec('DELETE FROM session_logs WHERE session_id = ?', id)
      this.sql.exec('DELETE FROM session_results WHERE session_id = ?', id)
      this.sql.exec('DELETE FROM session_scenarios WHERE session_id = ?', id)
      this.sql.exec('DELETE FROM deleted_scenarios WHERE session_id = ?', id)
      this.sql.exec('DELETE FROM practice_keys WHERE session_id = ?', id)
      this.sql.exec('DELETE FROM sessions WHERE id = ?', id)
    })
    return true
  }

  deleteScenario(id: string): boolean {
    const row = this.sql.exec('SELECT session_id FROM session_scenarios WHERE id = ?', id).toArray()[0]
    if (!row) return false
    this.transact(() => {
      this.sql.exec('INSERT INTO deleted_scenarios VALUES (?, ?)', id, readText(row, 'session_id'))
      this.sql.exec('DELETE FROM session_scenarios WHERE id = ?', id)
    })
    return true
  }

  getGuard(): AdminGuard {
    const row = this.sql.exec('SELECT fails, locked_until FROM admin_guard WHERE id = 1').toArray()[0]
    return row ? { fails: readNumber(row, 'fails'), lockedUntil: readNumber(row, 'locked_until') } : { fails: 0, lockedUntil: 0 }
  }

  recordPasscodeResult(matched: boolean, now: number): AdminGuard {
    const guard = this.getGuard()
    if (guard.lockedUntil > now) return guard
    const fails = matched ? 0 : guard.fails + 1
    const next = fails >= ADMIN_MAX_FAILURES ? { fails: 0, lockedUntil: now + ADMIN_LOCK_MS } : { fails, lockedUntil: 0 }
    this.sql.exec(`
      INSERT INTO admin_guard VALUES (1, ?, ?)
      ON CONFLICT(id) DO UPDATE SET fails = excluded.fails, locked_until = excluded.locked_until
    `, next.fails, next.lockedUntil)
    return next
  }
}
