import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { archiveLogEntry, extractConfigSnapshot, type ArchivedLogWithConfig, type PracticeArchivePayload } from '../shared/archive.ts'
import { applyAction, createGame, MAX_LOG, type Action, type GameState } from '../shared/game.ts'
import { restoreSnapshot } from '../shared/history.ts'
import { scenarioFromState } from '../shared/scenario.ts'
import { ADMIN_LOCK_MS, ADMIN_MAX_FAILURES, ArchiveStore, type RoomSyncPayload, type SqlExecutor } from './archiveStore.ts'

const makeGame = () => createGame([{ id: 'mage', name: 'Mira', role: 'Mage', hp: 8, trait: '', abilities: [] }], { mode: 'sharedPool' }, () => 0.5)
const play = (state: GameState, action: Action, now: number) => applyAction(state, action, { seat: 'p1', random: () => 0.5, now })
const setup = (state = makeGame(), extra: Partial<RoomSyncPayload> = {}): RoomSyncPayload => ({
  sessionId: 'session-one', roomId: 'room1', source: 'room', status: 'live', now: 1000, state, transcript: [], ...extra,
})

function scenarioFor(state: GameState, id: string, name: string) {
  const scenario = scenarioFromState(state, name)
  if (!scenario) throw new Error('Expected a full scenario')
  return { info: { id, name, savedAt: 10, by: 'p1' as const }, scenario }
}

function practicePayload(state: GameState): PracticeArchivePayload {
  return {
    sessionId: 'practice-playtest1', createdAt: 1, players: { p1: state.players.p1.name, p2: state.players.p2.name },
    config: extractConfigSnapshot(state), gameCount: state.lastGameNumber,
    logs: state.log.map((entry) => archiveLogEntry(state, entry)), results: state.results,
  }
}

describe('ArchiveStore with SQLite', () => {
  let db: DatabaseSync
  let sql: SqlExecutor
  let store: ArchiveStore

  beforeEach(() => {
    db = new DatabaseSync(':memory:')
    sql = {
      exec(query, ...bindings) {
        const values = bindings.map((value) => {
          if (value === null || typeof value === 'string' || typeof value === 'number') return value
          throw new Error('Unexpected SQLite binding')
        })
        const rows = db.prepare(query).all(...values)
        return { toArray: () => rows }
      },
    }
    store = new ArchiveStore(sql)
  })

  afterEach(() => db.close())

  it('saves a Practice session and makes its notes, results, and scenarios available in the Hub', () => {
    let state = play(makeGame(), { type: 'startTurns', first: 'p1' }, 1)
    state = play(state, { type: 'addNote', text: 'Opening was too fast' }, 2)
    state = play(state, { type: 'recordResult', winner: 'p1' }, 3)
    const saved = scenarioFor(state, 'sc-opening1', 'Opening')
    const payload = { ...practicePayload(state), scenarios: [saved] }
    const { id } = store.savePracticeSession(payload, 10)
    expect(id).toBe(payload.sessionId)
    expect(store.getSession(id)).toMatchObject({
      id, source: 'practice', status: 'archived', roomId: null, createdAt: 1, updatedAt: 10, archivedAt: 10,
      players: payload.players, gameCount: 1, logCount: 3, noteCount: 1, resultCount: 1, scenarioCount: 1, aiCount: 0,
      config: payload.config, results: payload.results, aiTranscript: [],
    })
    expect(store.listNotes({ sessionId: id })[0]).toMatchObject({
      text: 'Opening was too fast', source: 'practice', turn: 1, mode: 'sharedPool', configBadges: ['Take turns'],
    })
    expect(store.listResults({ sessionId: id })[0]).toMatchObject({ source: 'practice', result: state.results[0] })
    expect(store.getScenario(`${id}:${saved.info.id}`)?.scenario).toEqual(saved.scenario)
  })

  it('updates the same Practice session with new notes and corrected results, while keeping earlier scenarios', () => {
    let state = play(makeGame(), { type: 'addNote', text: 'Opening note' }, 1)
    state = play(state, { type: 'recordResult', winner: 'p1' }, 2)
    const saved = scenarioFor(state, 'sc-opening1', 'Opening')
    const { id } = store.savePracticeSession({ ...practicePayload(state), scenarios: [saved] }, 10)

    state = play(state, { type: 'setName', seat: 'p1', name: 'Ada' }, 3)
    state = play(state, { type: 'addNote', text: 'Follow-up note' }, 4)
    state = play(state, { type: 'recordResult', winner: 'draw' }, 5)
    const payload = practicePayload(state)
    expect(store.savePracticeSession(payload, 20)).toEqual({ id })
    expect(store.savePracticeSession(payload, 21)).toEqual({ id })
    expect(store.getOverview().counts).toMatchObject({ sessions: 1, notes: 2, results: 1, scenarios: 1 })
    expect(store.getSession(id)).toMatchObject({
      createdAt: 1, updatedAt: 21, archivedAt: 21, players: { p1: 'Ada' },
      logCount: 4, results: [{ winner: 'draw' }], notes: [{ text: 'Opening note', author: 'Player 1' }, { text: 'Follow-up note', author: 'Ada' }],
    })
  })

  it('restores a deleted Practice session on explicit re-save', () => {
    const state = play(makeGame(), { type: 'addNote', text: 'Restore this note' }, 1)
    const payload = practicePayload(state)
    const { id } = store.savePracticeSession(payload, 10)
    expect(store.deleteSession(id)).toBe(true)
    expect(store.getSession(id)).toBeNull()

    store.syncSession(setup(state, { sessionId: id }))
    expect(store.getSession(id)).toBeNull()
    expect(store.savePracticeSession(payload, 20)).toEqual({ id })
    expect(store.getSession(id)).toMatchObject({ source: 'practice', archivedAt: 20, noteCount: 1 })
    expect(store.deleteSession(id)).toBe(true)
  })

  it('logs a Practice session as it is played, sending only new lines, for the tab that holds its key', () => {
    let state = play(makeGame(), { type: 'addNote', text: 'First note' }, 1)
    const first = practicePayload(state)
    const question = { id: 1, at: 2, seat: 'p1' as const, from: 'player' as const, text: 'Give the Mage 6 HP', requestId: 'req-practice-1' }
    expect(store.syncPracticeSession({ ...first, transcript: [question] }, 'key-a', 1, 10)).toEqual({ ok: true, id: first.sessionId })

    state = play(state, { type: 'addNote', text: 'Second note' }, 3)
    const reply = { id: 2, at: 4, seat: 'p1' as const, from: 'ai' as const, text: 'Done.', requestId: 'req-practice-1', changed: true as const }
    const newLines = practicePayload(state).logs.filter((entry) => entry.text === 'Second note')
    expect(store.syncPracticeSession({ ...practicePayload(state), logs: newLines, transcript: [reply] }, 'key-a', 2, 20)).toMatchObject({ ok: true })
    expect(store.getSession(first.sessionId)).toMatchObject({
      source: 'practice', updatedAt: 20, noteCount: 2, aiTranscript: [question, reply],
    })

    // Another tab, or anyone else who learns the id, can't write to it.
    expect(store.syncPracticeSession({ ...practicePayload(state), logs: [], results: [], transcript: [] }, 'key-b', 3, 30)).toEqual({ ok: false })
    expect(store.getSession(first.sessionId)).toMatchObject({ updatedAt: 20 })

    // An admin save without the chat keeps it.
    store.savePracticeSession(practicePayload(state), 40)
    expect(store.getSession(first.sessionId)?.aiTranscript).toEqual([question, reply])
  })

  it('ignores an older upload from the tab that arrives after a newer one', () => {
    let state = play(makeGame(), { type: 'recordResult', winner: 'p1' }, 1)
    const older = practicePayload(state)
    state = play(state, { type: 'recordResult', winner: 'draw' }, 2)
    store.syncPracticeSession(practicePayload(state), 'key-a', 2, 20)
    expect(store.syncPracticeSession(older, 'key-a', 1, 30)).toEqual({ ok: true, id: older.sessionId })
    expect(store.getSession(older.sessionId)).toMatchObject({ updatedAt: 20, results: [{ winner: 'draw' }] })
  })

  it('keeps the table of a save that arrives after a newer upload, and nothing else from it', () => {
    let state = play(makeGame(), { type: 'recordResult', winner: 'p1' }, 1)
    const save = { ...practicePayload(state), scenarios: [scenarioFor(state, 'sc-opening1', 'Opening')] }
    state = play(state, { type: 'recordResult', winner: 'draw' }, 2)
    store.syncPracticeSession(practicePayload(state), 'key-a', 2, 20)
    expect(store.syncPracticeSession(save, 'key-a', 1, 30)).toEqual({ ok: true, id: save.sessionId })
    expect(store.getSession(save.sessionId)).toMatchObject({ updatedAt: 20, results: [{ winner: 'draw' }], scenarioCount: 1 })
    expect(store.getScenario(`${save.sessionId}:sc-opening1`)?.name).toBe('Opening')
  })

  it('does not bring back a Practice session deleted in the Hub when its tab logs again', () => {
    const state = play(makeGame(), { type: 'addNote', text: 'Delete me' }, 1)
    const payload = practicePayload(state)
    store.syncPracticeSession(payload, 'key-a', 1, 10)
    expect(store.deleteSession(payload.sessionId)).toBe(true)
    expect(store.syncPracticeSession(payload, 'key-a', 2, 20)).toEqual({ ok: true, id: payload.sessionId, deleted: true })
    expect(store.getSession(payload.sessionId)).toBeNull()
  })

  it('keeps full logs after the room trims them and keeps the original note context', () => {
    let state = play(makeGame(), { type: 'startTurns', first: 'p1' }, 1)
    state = play(state, { type: 'setRule', rule: 'defeatAtZero', on: true }, 2)
    state = play(state, { type: 'addNote', text: 'Too much energy' }, 3)
    const note = state.log.at(-1)!
    store.syncSession(setup(state))

    state = play(state, { type: 'newGame', mode: 'ownDecks', turnEnergy: 2 }, 4)
    state = play(state, { type: 'setName', seat: 'p1', name: 'Ada' }, 5)
    state = play(state, { type: 'draw', seat: 'p1', count: 1 }, 6)
    const draw = state.log.find((entry) => entry.publicText)!
    for (let i = 0; i < MAX_LOG + 10; i++) {
      state = play(state, { type: 'flipCoin' }, 10 + i)
      if (i % 10 === 0) store.syncSession(setup(state, { now: 1010 + i }))
    }
    store.syncSession(setup(state, { now: 1500 }))

    const detail = store.getSession('session-one')
    expect(state.log).toHaveLength(MAX_LOG)
    expect(detail?.logs).toHaveLength(draw.id + MAX_LOG + 10)
    expect(detail?.logs.map(({ logId }) => logId)).toEqual(Array.from({ length: draw.id + MAX_LOG + 10 }, (_, i) => i + 1))
    expect(detail?.logs.find(({ logId }) => logId === draw.id)?.text).toBe(draw.text)
    expect(draw.publicText).not.toBe(draw.text)
    expect(detail).toMatchObject({ createdAt: 1, updatedAt: 1500, gameCount: 2, players: { p1: 'Ada' }, noteCount: 1 })
    expect(detail?.notes).toEqual([expect.objectContaining({
      id: `session-one:${note.id}`, author: 'Player 1', turn: 1, gameNumber: 1, mode: 'sharedPool',
      configBadges: ['Take turns', 'Defeat at 0 HP'],
    })])
  })

  it('updates merged log text and time without overwriting the initial context', () => {
    let state = makeGame()
    const cardId = state.zones.pool[0]
    state = play(state, { type: 'adjustHp', cardId, delta: -1 }, 10)
    store.syncSession(setup(state))
    const first = state.log.at(-1)!

    state = play(state, { type: 'setName', seat: 'p1', name: 'Ada' }, 11)
    state = play(state, { type: 'adjustHp', cardId, delta: -1 }, 12)
    expect(state.log.at(-1)).toMatchObject({ id: first.id, at: 12, text: 'Mira HP 8 → 6' })
    store.syncSession(setup(state))
    expect(store.getSession('session-one')?.logs).toEqual([{
      logId: first.id, at: 12, seat: 'p1', author: 'Player 1', text: 'Mira HP 8 → 6', turn: null, gameNumber: 1,
    }])
  })

  it('receives lines trimmed before a sync and keeps archived notes distinct after undo', () => {
    let state = makeGame()
    const captured: ArchivedLogWithConfig[] = []
    const onLog = (state: GameState, entry: GameState['log'][number]) => captured.push(archiveLogEntry(state, entry))
    for (let i = 0; i < MAX_LOG; i++) {
      state = applyAction(state, { type: 'addNote', text: `Note ${i}` }, { seat: 'p1', random: () => 0.5, now: i, onLog })
    }
    const before = state
    state = applyAction(state, { type: 'flipCoin' }, { seat: 'p1', random: () => 0.5, now: 201, onLog })
    const discarded = state.log.at(-1)!
    state = applyAction(state, { type: 'addNote', text: 'Abandoned note' }, { seat: 'p1', random: () => 0.5, now: 202, onLog })
    const undone = state.log.at(-1)!
    expect(state.log.some((entry) => entry.id === discarded.id)).toBe(false)
    state = { ...restoreSnapshot(state, before), lastLogId: undone.id }
    state = applyAction(state, { type: 'addNote', text: 'Replacement note' }, { seat: 'p1', random: () => 0.5, now: 203, onLog })
    store.syncSession(setup(state, { logs: captured }))

    const detail = store.getSession('session-one')
    expect(detail?.logs).toHaveLength(MAX_LOG + 3)
    expect(detail?.logs.at(-3)).toMatchObject({ logId: discarded.id, text: discarded.text })
    expect(detail?.notes.slice(-2).map(({ text }) => text)).toEqual(['Abandoned note', 'Replacement note'])
    expect(detail?.logs.at(-1)?.logId).toBe(undone.id + 1)
  })

  it('uses captured note metadata even if rules and turn changed before the first sync', () => {
    let state = play(makeGame(), { type: 'startTurns', first: 'p1' }, 1)
    state = play(state, { type: 'addNote', text: 'Opening turn' }, 2)
    const log = archiveLogEntry(state, state.log.at(-1)!)
    state = play(state, { type: 'newGame', mode: 'ownDecks', turnEnergy: 2 }, 3)
    store.syncSession(setup(state, { logs: [log] }))
    expect(store.listNotes({ mode: 'sharedPool' })[0]).toMatchObject({
      turn: 1, gameNumber: 1, mode: 'sharedPool', configBadges: ['Take turns'],
    })
    expect(store.listNotes({ mode: 'ownDecks' })).toEqual([])
  })

  it('reconciles result corrections, removals, and clears while keeping earlier result badges', () => {
    let state = play(makeGame(), { type: 'recordResult', winner: 'p1' }, 1)
    store.syncSession(setup(state))
    const first = store.listResults()[0]
    state = play(state, { type: 'newGame', mode: 'ownDecks', rowCount: 3 }, 2)
    state = play(state, { type: 'recordResult', winner: 'draw' }, 3)
    store.syncSession(setup(state))
    expect(store.listResults({ mode: 'ownDecks', sessionId: 'session-one' })[0]).toMatchObject({ result: { winner: 'draw' } })
    state = play(state, { type: 'recordResult', winner: 'p2' }, 4)
    store.syncSession(setup(state))
    expect(store.listResults()).toEqual([expect.objectContaining({ result: expect.objectContaining({ winner: 'p2' }) }), first])
    expect(store.getSession('session-one')?.results.map(({ winner }) => winner)).toEqual(['p1', 'p2'])
    state = play(state, { type: 'removeLastResult' }, 5)
    store.syncSession(setup(state))
    expect(store.listResults()).toEqual([first])
    state = play(state, { type: 'clearResults' }, 6)
    store.syncSession(setup(state))
    expect(store.getSession('session-one')?.resultCount).toBe(0)
    expect(store.listResults()).toEqual([])
  })

  it('renames and removes scenarios from a live list and retains scenarios after archive', () => {
    const state = play(makeGame(), { type: 'startTurns', first: 'p1' }, 1)
    const saved = scenarioFor(state, 'sc-opening1', 'Opening')
    const other = scenarioFor(state, 'sc-another1', 'Another')
    store.syncSession(setup(state, { scenarios: [saved, other] }))
    store.syncSession(setup(state, { scenarios: [saved], savedScenarioIds: [saved.info.id, other.info.id] }))
    expect(store.listScenarios()).toHaveLength(2)
    store.syncSession(setup(state, { scenarios: [{ ...saved, info: { ...saved.info, name: 'Turn one' } }] }))
    expect(store.listScenarios({ sessionId: 'session-one' })).toEqual([expect.objectContaining({
      id: 'session-one:sc-opening1', name: 'Turn one', by: 'p1', byName: 'Player 1', turn: 1, characterCount: 1,
    })])
    expect(store.getScenario('session-one:sc-another1')).toBeNull()
    expect(store.getScenario('session-one:sc-opening1')?.scenario.name).toBe('Turn one')

    store.syncSession(setup(state, { status: 'archived', scenarios: [], now: 2000 }))
    store.syncSession(setup(state, { status: 'live', scenarios: [], now: 3000 }))
    expect(store.getSession('session-one')).toMatchObject({ status: 'archived', archivedAt: 2000, updatedAt: 2000, scenarioCount: 1 })
    expect(store.getScenario('session-one:sc-opening1')).not.toBeNull()
  })

  it('skips empty rooms but keeps scenario-only, result-only, and AI-only sessions', () => {
    const state = makeGame()
    expect(store.syncSession(setup(state))).toBe(false)
    expect(store.syncSession(setup(state, { status: 'archived', scenarios: [] }))).toBe(false)
    expect(store.getOverview().counts.sessions).toBe(0)
    expect(store.syncSession(setup(state, { scenarios: [scenarioFor(state, 'sc-opening1', 'Opening')] }))).toBe(true)
    const recorded = play(state, { type: 'recordResult', winner: 'p1' }, 1)
    expect(store.syncSession(setup({ ...recorded, log: [] }, { sessionId: 'result-only' }))).toBe(true)
    expect(store.syncSession(setup(state, { sessionId: 'ai-only', transcript: [{ id: 1, at: 1, seat: 'p1', from: 'player', text: 'Help' }] }))).toBe(true)
    expect(store.getOverview().counts).toEqual({ sessions: 3, liveSessions: 3, notes: 0, results: 1, scenarios: 1, aiPrompts: 1 })
  })

  it('filters notes by literal query, original mode, session and limit', () => {
    const first = play(makeGame(), { type: 'addNote', text: 'Spark is 50% stronger' }, 10)
    const second = play(first, { type: 'addNote', text: 'Spark scales quickly' }, 20)
    store.syncSession(setup(second))
    const other = play(createGame([], { mode: 'ownDecks' }, () => 0.5), { type: 'addNote', text: 'spark feels fine' }, 30)
    store.syncSession(setup(other, { sessionId: 'practice-1', roomId: null, source: 'practice', status: 'archived', now: 2000 }))

    expect(store.listNotes({ q: ' SPARK ' }).map(({ text }) => text)).toEqual(['spark feels fine', 'Spark scales quickly', 'Spark is 50% stronger'])
    expect(store.listNotes({ q: '%' })).toHaveLength(1)
    expect(store.listNotes({ q: "' OR 1=1 --" })).toHaveLength(0)
    expect(store.listNotes({ mode: 'sharedPool', q: 'spark', limit: 1 })[0]?.text).toBe('Spark scales quickly')
    expect(store.listNotes({ sessionId: 'practice-1', mode: 'ownDecks' })[0]).toMatchObject({ source: 'practice', roomId: null })
    expect(store.listNotes({ sessionId: 'practice-1', mode: 'sharedPool' })).toEqual([])
    expect(store.getOverview().sessions.map(({ id }) => id)).toEqual(['practice-1', 'session-one'])
  })

  it('merges AI exchanges across room transcript windows and reports prompt counts', () => {
    const state = makeGame()
    const prompt = { id: 1, at: 10, seat: 'p2', from: 'player', text: 'Try a larger team' } as const
    const reply = { id: 2, at: 11, seat: 'p2', from: 'ai', text: 'Done' } as const
    const next = { ...prompt, id: 3, at: 20, text: 'Try starting energy' }
    store.syncSession(setup(state, { transcript: [prompt, reply] }))
    store.syncSession(setup(state, { transcript: [reply, next] }))
    expect(store.getSession('session-one')?.aiTranscript).toEqual([prompt, reply, next])
    expect(store.getSession('session-one')?.aiCount).toBe(3)
    expect(store.getOverview().counts.aiPrompts).toBe(2)
  })

  it('deletes scenarios and sessions with their children and prevents later room syncs from restoring them', () => {
    const initial = play(makeGame(), { type: 'addNote', text: 'A note' }, 1)
    const state = play(initial, { type: 'recordResult', winner: 'draw' }, 2)
    const first = scenarioFor(state, 'sc-opening1', 'Opening')
    const second = scenarioFor(state, 'sc-another1', 'Another')
    const payload = setup(state, { scenarios: [first, second] })
    store.syncSession(payload)
    store.syncSession(setup(initial, { sessionId: 'other', scenarios: [first] }))

    expect(store.deleteScenario('session-one:sc-opening1')).toBe(true)
    expect(store.deleteScenario('session-one:sc-opening1')).toBe(false)
    store.syncSession(payload)
    expect(store.listScenarios({ sessionId: 'session-one' }).map(({ savedId }) => savedId)).toEqual([second.info.id])
    expect(store.deleteSession('session-one')).toBe(true)
    expect(store.deleteSession('session-one')).toBe(false)
    store.syncSession(payload)
    expect(store.getSession('session-one')).toBeNull()
    for (const table of ['session_logs', 'session_results', 'session_scenarios', 'deleted_scenarios']) {
      expect(sql.exec(`SELECT * FROM ${table} WHERE session_id = ?`, 'session-one').toArray()).toEqual([])
    }
    expect(store.getSession('other')).toMatchObject({ noteCount: 1, scenarioCount: 1 })
  })

  it('rolls back a sync if a later write fails, and can retry it', () => {
    const state = play(makeGame(), { type: 'addNote', text: 'Preserved after retry' }, 1)
    db.exec("CREATE TRIGGER fail_log BEFORE INSERT ON session_logs BEGIN SELECT RAISE(ABORT, 'failed log write'); END")
    expect(() => store.syncSession(setup(state))).toThrow('failed log write')
    expect(store.getSession('session-one')).toBeNull()
    db.exec('DROP TRIGGER fail_log')
    expect(store.syncSession(setup(state))).toBe(true)
    expect(store.getSession('session-one')?.notes[0]?.text).toBe('Preserved after retry')
  })

  it('persists guard failures, expires the lock and resets on success', () => {
    expect(store.getGuard()).toEqual({ fails: 0, lockedUntil: 0 })
    for (let i = 1; i < ADMIN_MAX_FAILURES; i++) expect(store.recordPasscodeResult(false, 100)).toEqual({ fails: i, lockedUntil: 0 })
    store = new ArchiveStore(sql)
    expect(store.getGuard().fails).toBe(ADMIN_MAX_FAILURES - 1)
    const until = 100 + ADMIN_LOCK_MS
    expect(store.recordPasscodeResult(false, 100)).toEqual({ fails: 0, lockedUntil: until })
    expect(store.recordPasscodeResult(true, until - 1)).toEqual({ fails: 0, lockedUntil: until })
    expect(store.recordPasscodeResult(false, until)).toEqual({ fails: 1, lockedUntil: 0 })
    expect(store.recordPasscodeResult(true, until + 1)).toEqual({ fails: 0, lockedUntil: 0 })
  })
})
