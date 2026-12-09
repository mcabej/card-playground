import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { addEntry, AI_REQUEST_TIMEOUT_MS, runAiRequest } from '../../shared/aiHelper.ts'
import { archiveLogEntry, extractConfigSnapshot, type ArchivedLogWithConfig, type PracticeArchivePayload } from '../../shared/archive.ts'
import { applyAction, cleanScenarioName, createGame, type Action, type GameState, type LogEntry, type Seat } from '../../shared/game.ts'
import { restoreSnapshot } from '../../shared/history.ts'
import type { AiEntry, AiReason, ServerMessage } from '../../shared/protocol.ts'
import { SAMPLE_CHARACTERS } from '../../shared/sampleCharacters.ts'
import { newSavedScenarioId } from '../../shared/savedScenarios.ts'
import { scenarioFromState } from '../../shared/scenario.ts'
import { consumePracticeScenario } from './pendingScenario.ts'
import { checkAiPasscode, fetchAiAvailable, practiceModel, syncPracticeSession, type SyncOutcome } from './practiceApi.ts'
import { forgetBrowserScenarios, readBrowserScenarios } from './savedScenarios.ts'

/** What the board needs from a game, wherever the game actually runs. */
export interface GameApi {
  state: GameState
  /** Sends an action. Returns its number for `outcomeOf`, or null when it could not be sent (no connection). */
  dispatch: (action: Action) => number | null
  /** What became of the action `dispatch` numbered `id`. */
  outcomeOf: (id: number) => ActionOutcome
  /**
   * Takes back this seat's latest move, numbered like an action. With `of`, only if that move is the
   * action `dispatch` numbered `of` from this page: otherwise it changes nothing.
   */
  undo: (of?: number) => number | null
  canUndo: boolean
  /** The AI helper chat. Null in a room until the room has said whether the helper is set up. */
  ai: AiChat | null
}

/** How saving a practice table to the Playtest Hub ended: the Hub session it went to, or why not. */
export type SaveTableResult = { ok: true; sessionId: string } | { ok: false; error: string }

/** What a practice game adds to the board: its whole session as the Hub gets it, and saving the table there. */
export interface PracticeGame {
  buildSession: () => PracticeArchivePayload
  saveTable: (tableName: string) => Promise<SaveTableResult>
}

const SAVE_FAILED: Record<Exclude<SyncOutcome, 'saved'>, string> = {
  deleted: 'This practice game was deleted in the Playtest Hub, so it is not saved there any more. Start a new practice game to save again.',
  refused: 'The Playtest Hub would not take this practice game.',
  failed: 'Could not reach the Playtest Hub. Check the connection and try again.',
}

/** The AI helper, as the room tells this browser about it. */
export interface AiChat {
  /** False when the room has no API key or passcode set up. */
  available: boolean
  /** Who is waiting for an answer, if anyone. The room runs one request at a time. */
  thinking: Seat | null
  /** Shared by both players, oldest first. */
  transcript: AiEntry[]
  /** Whether the room's connection is up. A request sent while it is down would be lost. */
  connected: boolean
  /** The latest answer to a request from this seat: done, or what went wrong. Its id says which request. */
  lastResult: AiResult | null
  /** Sends a request with an id made by the browser. False when it could not be sent (no connection). */
  ask: (id: string, text: string, passcode: string) => boolean
}

export type AiResult = Omit<Extract<ServerMessage, { type: 'aiResult' }>, 'type'>

/**
 * What became of a sent action: still `waiting` for the room, `changed` the table, `unchanged` (refused
 * or nothing to do), or `unknown` (the connection dropped before the room answered, so it may or may not have happened).
 */
export type ActionOutcome = 'waiting' | 'changed' | 'unchanged' | 'unknown'

/** Answers kept per game: a component only asks about its own latest few actions. */
const KEPT_OUTCOMES = 200

/** Notes an action's answer, forgetting the oldest past KEPT_OUTCOMES. A forgotten one reads as `unknown`. */
export function noteOutcome(outcomes: Map<number, ActionOutcome>, id: number, outcome: ActionOutcome) {
  outcomes.set(id, outcome)
  for (const old of outcomes.keys()) {
    if (outcomes.size <= KEPT_OUTCOMES) break
    outcomes.delete(old)
  }
}

const MAX_UNDO = 50

interface History {
  present: GameState
  /** The game before each move, and the number of the action that made it. */
  past: { state: GameState; id: number }[]
}

function captureLog(logs: Map<number, ArchivedLogWithConfig>, state: GameState, entry: LogEntry) {
  const saved = logs.get(entry.id)
  logs.set(entry.id, saved ? { ...saved, at: entry.at, text: entry.text } : archiveLogEntry(state, entry))
}

function randomHex(bytes: number): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function startPracticeSession() {
  const createdAt = Date.now()
  const randomId = randomHex(16)
  const logs = new Map<number, ArchivedLogWithConfig>()
  const game = createGame(SAMPLE_CHARACTERS, { mode: 'sharedPool' }, Math.random)
  const scenario = consumePracticeScenario()
  const present = scenario ? applyAction(game, { type: 'loadScenario', scenario }, {
    seat: 'p1', random: Math.random, now: createdAt, onLog: (state, entry) => captureLog(logs, state, entry),
  }) : game
  // Only this tab knows the key, so only this tab can log to its session in the Playtest Hub.
  return { sessionId: `practice-${randomId}`, key: randomHex(16), createdAt, logs, present }
}

/** How long practice waits after a change before logging it to the Playtest Hub, so a burst of taps is one upload. */
const SYNC_DELAY_MS = 2000
/** How long practice waits to log again after the Playtest Hub could not be reached. */
const RETRY_DELAY_MS = 30_000

/** What the AI panel hears when a practice request is refused before it runs. */
const REFUSED: Record<'wrongPasscode' | 'notSetUp' | 'failed', string> = {
  wrongPasscode: 'Wrong passcode.',
  notSetUp: 'The AI helper is not set up for this game.',
  failed: 'Could not reach the AI helper. Check the connection and try again.',
}

/** A game that lives only in this browser tab. */
export function useLocalGame(seat: Seat): GameApi & PracticeGame {
  const [initial] = useState(startPracticeSession)
  const [history, setHistory] = useState<History>(() => ({ present: initial.present, past: [] }))
  const archivedLogs = useRef(initial.logs)
  // The same history, up to date between renders: each action is applied at once, so its answer is
  // known before dispatch returns, and a second dispatch in the same tap builds on the first.
  const current = useRef(history)
  const outcomes = useRef(new Map<number, ActionOutcome>())
  const lastId = useRef(0)
  const commit = useCallback((next: History) => {
    current.current = next
    setHistory(next)
  }, [])

  const dispatch = useCallback(
    (action: Action) => {
      const history = current.current
      const next = applyAction(history.present, action, {
        seat, random: Math.random, now: Date.now(),
        onLog: (state, entry) => captureLog(archivedLogs.current, state, entry),
      })
      const id = ++lastId.current
      noteOutcome(outcomes.current, id, next === history.present ? 'unchanged' : 'changed')
      if (next !== history.present) commit({ present: next, past: [...history.past.slice(-(MAX_UNDO - 1)), { state: history.present, id }] })
      return id
    },
    [seat, commit],
  )

  const outcomeOf = useCallback((id: number) => outcomes.current.get(id) ?? 'unknown', [])

  const undo = useCallback(
    (of?: number) => {
      const history = current.current
      const last = history.past.at(-1)
      const id = ++lastId.current
      const takes = last !== undefined && (of === undefined || last.id === of)
      noteOutcome(outcomes.current, id, takes ? 'changed' : 'unchanged')
      if (takes) {
        const lastLogId = Math.max(history.present.lastLogId ?? 0, history.present.log.at(-1)?.id ?? 0)
        const present = { ...restoreSnapshot(history.present, last.state), lastLogId }
        for (const entry of present.log) {
          const logged = archivedLogs.current.get(entry.id)
          if (logged && (logged.text !== entry.text || logged.at !== entry.at)) captureLog(archivedLogs.current, present, entry)
        }
        commit({ present, past: history.past.slice(0, -1) })
      }
      return id
    },
    [commit],
  )

  const readState = useCallback(() => current.current.present, [])
  const { sessionId, key, createdAt } = initial

  // The AI helper, run here on the practice game. Each model call goes through the Worker, which holds the key.
  const [transcript, setTranscriptState] = useState<AiEntry[]>([])
  const transcriptRef = useRef(transcript)
  const setTranscript = useCallback((next: AiEntry[]) => {
    transcriptRef.current = next
    setTranscriptState(next)
  }, [])
  const [thinking, setThinking] = useState<Seat | null>(null)
  const [lastResult, setLastResult] = useState<AiResult | null>(null)
  const [aiAvailable, setAiAvailable] = useState(true)
  const aiBusy = useRef(false)
  const aiAbort = useRef<AbortController | null>(null)

  useEffect(() => {
    let live = true
    void fetchAiAvailable().then((available) => live && setAiAvailable(available))
    return () => {
      live = false
      aiAbort.current?.abort()
    }
  }, [])

  const runAi = useCallback(async (id: string, text: string, passcode: string, asker: Seat) => {
    const settle = (reason: AiReason, message: string, changes: number) => setLastResult({ id, ok: reason === 'ok', reason, message, changes })
    const check = await checkAiPasscode(passcode)
    if (check !== 'ok') {
      if (check === 'notSetUp') setAiAvailable(false)
      settle(check, REFUSED[check], 0)
      return
    }
    const before = transcriptRef.current
    setTranscript(addEntry(before, { seat: asker, from: 'player', text, requestId: id }))
    setThinking(asker)
    const controller = new AbortController()
    aiAbort.current = controller
    const timer = window.setTimeout(() => controller.abort(), AI_REQUEST_TIMEOUT_MS)
    let answered = false
    // The replay's log lines, kept for the Hub only if its changes are stored, as a room does.
    const replayLogs: [GameState, LogEntry][] = []
    try {
      const result = await runAiRequest({
        model: practiceModel(passcode, controller.signal),
        seat: asker,
        text,
        transcript: before,
        random: Math.random,
        now: Date.now,
        onLog: (state, entry) => replayLogs.push([state, entry]),
        room: {
          current: () => current.current.present,
          commit: (next, { text: said, notMade, notMadeCounts }) => {
            for (const [state, entry] of replayLogs) captureLog(archivedLogs.current, state, entry)
            // One undo step for the whole request, as in a room.
            const history = current.current
            const stepId = ++lastId.current
            noteOutcome(outcomes.current, stepId, 'changed')
            commit({ present: next, past: [...history.past.slice(-(MAX_UNDO - 1)), { state: history.present, id: stepId }] })
            const last = next.log.at(-1)
            setTranscript(addEntry(transcriptRef.current, {
              seat: asker, from: 'ai', text: said, ...(notMade && { notMade }), ...(notMadeCounts && { notMadeCounts }),
              requestId: id, changed: true, ...(last && { lastLog: { id: last.id, at: last.at } }),
            }))
            answered = true
            return true
          },
        },
      })
      if (!answered) {
        const { text: said, notMade, notMadeCounts, error } = result
        setTranscript(addEntry(transcriptRef.current, {
          seat: asker, from: 'ai', text: said, ...(notMade && { notMade }), ...(notMadeCounts && { notMadeCounts }),
          requestId: id, ...(error && { error: true as const }),
        }))
      }
      settle(result.error ? 'failed' : 'ok', result.error || result.skipped > 0 ? result.reply : 'Done.', result.changes)
    } finally {
      window.clearTimeout(timer)
      if (aiAbort.current === controller) aiAbort.current = null
      setThinking(null)
    }
  }, [commit, setTranscript])

  const ask = useCallback((id: string, text: string, passcode: string) => {
    // One request at a time, as in a room.
    if (aiBusy.current) return false
    aiBusy.current = true
    void runAi(id, text, passcode, seat).finally(() => {
      aiBusy.current = false
    })
    return true
  }, [runAi, seat])

  const ai = useMemo<AiChat>(
    () => ({ available: aiAvailable, thinking, transcript, connected: true, lastResult, ask }),
    [aiAvailable, thinking, transcript, lastResult, ask],
  )

  /** The whole session as it is now: every log line and chat entry this tab kept. */
  const buildSession = useCallback((): PracticeArchivePayload => {
    const state = readState()
    return {
      sessionId, createdAt,
      players: { p1: state.players.p1.name, p2: state.players.p2.name },
      config: extractConfigSnapshot(state),
      gameCount: state.lastGameNumber,
      logs: [...archivedLogs.current.values()],
      results: state.results,
      ...(transcriptRef.current.length > 0 && { transcript: transcriptRef.current }),
    }
  }, [sessionId, createdAt, readState])

  const upload = usePracticeLogging(key, buildSession, history.present, transcript)

  /**
   * Adds a snapshot of the table as it is now to this game's Playtest Hub session, with any tables an
   * older version saved in this browser, which are then removed from it. Goes the same way as the logging.
   */
  const saveTable = useCallback(async (tableName: string): Promise<SaveTableResult> => {
    const name = cleanScenarioName(tableName)
    if (!name) return { ok: false, error: 'Give the table a name.' }
    const table = scenarioFromState(readState(), name)
    if (!table) return { ok: false, error: 'This table could not be saved.' }
    const browserTables = readBrowserScenarios()
    const info = { id: newSavedScenarioId(), name, savedAt: Date.now() }
    // The table as it is now, with the session as it is when the upload goes.
    const outcome = await upload(() => ({ ...buildSession(), scenarios: [{ info, scenario: table }, ...browserTables] }))
    if (outcome !== 'saved') return { ok: false, error: SAVE_FAILED[outcome] }
    if (browserTables.length > 0) forgetBrowserScenarios()
    return { ok: true, sessionId }
  }, [buildSession, readState, sessionId, upload])

  return { state: history.present, dispatch, outcomeOf, undo, canUndo: history.past.length > 0, ai, buildSession, saveTable }
}

/**
 * Logs the practice game to the Playtest Hub as it is played, as a room logs itself: a moment after
 * each change, and once more when the tab is hidden or closed. Only log lines and chat entries new or
 * changed since the last upload are sent, as the Hub keeps the rest; the results and setup are small
 * and go in full. It stops for good once the Hub refuses the session or says it was deleted there.
 * Returns how to send a whole session as the newest upload, for a save.
 */
function usePracticeLogging(key: string, build: () => PracticeArchivePayload, state: GameState, transcript: AiEntry[]) {
  // Each log line's time and text as last sent, the chat entries sent, and everything else as last sent,
  // each with the revision that sent it: a slower reply to an older upload must not overwrite a newer one.
  const sentLogs = useRef(new Map<number, { revision: number; signature: string }>())
  const sentChat = useRef(new Set<number>())
  // The log lines of each upload under way, by revision: a line is sent again if it has changed since.
  const inFlight = useRef(new Map<number, Map<number, string>>())
  const sentRest = useRef({ revision: 0, rest: '' })
  const revision = useRef(0)
  // Why the Hub stopped taking this session, once it has.
  const stopped = useRef<'deleted' | 'refused' | null>(null)
  const running = useRef(false)
  const again = useRef(false)
  // A save is waiting for the lock: logging lets it go first, and catches up after it.
  const saveWaiting = useRef(false)
  // Bumped a while after an upload fails, to try again even if nothing else changes.
  const [retry, setRetry] = useState(0)

  /** Sends an upload as the newest revision, and notes what the Hub then has. */
  const send = useCallback(async (session: PracticeArchivePayload, closing: boolean): Promise<SyncOutcome> => {
    const upload = ++revision.current
    inFlight.current.set(upload, new Map(session.logs.map((entry) => [entry.logId, signature(entry)])))
    const outcome = await syncPracticeSession(key, upload, session, closing)
    inFlight.current.delete(upload)
    if (outcome === 'saved') {
      for (const entry of session.logs) {
        if ((sentLogs.current.get(entry.logId)?.revision ?? 0) < upload) sentLogs.current.set(entry.logId, { revision: upload, signature: signature(entry) })
      }
      for (const entry of session.transcript ?? []) sentChat.current.add(entry.id)
      if (sentRest.current.revision < upload) sentRest.current = { revision: upload, rest: restOf(session) }
    }
    if (outcome === 'deleted' || outcome === 'refused') stopped.current = outcome
    return outcome
  }, [key])

  const sync = useCallback(async (closing = false) => {
    if (running.current && !closing) {
      // The upload under way read the game before this change: send again once it is done.
      again.current = true
      return
    }
    // A closing upload goes at once, alongside any under way.
    if (!closing) running.current = true
    try {
      do {
        if (saveWaiting.current && !closing) {
          again.current = true
          return
        }
        again.current = false
        if (stopped.current) return
        const full = build()
        const logs = full.logs.filter((entry) => {
          const now = signature(entry)
          if (sentLogs.current.get(entry.logId)?.signature !== now) return true
          return [...inFlight.current.values()].some((upload) => upload.has(entry.logId) && upload.get(entry.logId) !== now)
        })
        // A chat entry never changes once it is in the chat.
        const chat = (full.transcript ?? []).filter((entry) => !sentChat.current.has(entry.id))
        const rest = restOf(full)
        if (logs.length === 0 && chat.length === 0 && rest === sentRest.current.rest) return
        // The Hub takes an upload only with something in it. A change with nothing else (a new name) goes with the next one.
        if (logs.length === 0 && chat.length === 0 && full.results.length === 0) return
        const { transcript: _all, ...session } = full
        const outcome = await send({ ...session, logs, ...(chat.length > 0 && { transcript: chat }) }, closing)
        if (outcome === 'failed') window.setTimeout(() => setRetry((n) => n + 1), RETRY_DELAY_MS)
      } while (again.current)
    } finally {
      if (!closing) running.current = false
    }
  }, [build, send])

  useEffect(() => {
    const timer = window.setTimeout(() => void sync(), SYNC_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [sync, state, transcript, retry])

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') void sync(true)
    }
    const onLeave = () => void sync(true)
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', onLeave)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', onLeave)
    }
  }, [sync])

  // A save holds the whole session. It waits for a logging upload under way and holds logging until it
  // is answered, so the two never overlap. (The Hub keeps its tables even if a tab-close upload gets there first.)
  return useCallback(async (buildSave: () => PracticeArchivePayload): Promise<SyncOutcome> => {
    saveWaiting.current = true
    while (running.current) await new Promise((resolve) => window.setTimeout(resolve, 100))
    saveWaiting.current = false
    if (stopped.current) return stopped.current
    running.current = true
    try {
      return await send(buildSave(), false)
    } finally {
      running.current = false
      // A change made meanwhile was left for after the save.
      if (again.current) void sync()
    }
  }, [send, sync])
}

function signature(entry: { at: number; text: string }): string {
  return `${entry.at}|${entry.text}`
}

/** What an upload sends in full each time: names, setup, game count and results. */
function restOf(session: PracticeArchivePayload): string {
  return JSON.stringify([session.players, session.config, session.gameCount, session.results])
}
