import { useCallback, useRef, useState } from 'react'
import { archiveLogEntry, extractConfigSnapshot, type ArchivedLogWithConfig, type PracticeArchivePayload } from '../../shared/archive.ts'
import { applyAction, createGame, type Action, type GameState, type LogEntry, type Seat } from '../../shared/game.ts'
import { restoreSnapshot } from '../../shared/history.ts'
import type { AiEntry, ServerMessage } from '../../shared/protocol.ts'
import { SAMPLE_CHARACTERS } from '../../shared/sampleCharacters.ts'
import { consumePracticeScenario } from './pendingScenario.ts'
import { readLocalSavedScenarios, useLocalScenarios, type SavedScenarios } from './savedScenarios.ts'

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
  /** The AI helper chat. Null where there is no room to run it (a practice game). */
  ai: AiChat | null
  /** Saved scenarios: the room's in a room, this browser's in practice. */
  scenarios: SavedScenarios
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

function startPracticeSession() {
  const createdAt = Date.now()
  const randomId = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('')
  const logs = new Map<number, ArchivedLogWithConfig>()
  const game = createGame(SAMPLE_CHARACTERS, { mode: 'sharedPool' }, Math.random)
  const scenario = consumePracticeScenario()
  const present = scenario ? applyAction(game, { type: 'loadScenario', scenario }, {
    seat: 'p1', random: Math.random, now: createdAt, onLog: (state, entry) => captureLog(logs, state, entry),
  }) : game
  return { sessionId: `practice-${randomId}`, createdAt, logs, present }
}

/** A game that lives only in this browser tab. */
export function useLocalGame(seat: Seat): GameApi & { buildPracticeArchive: (includeScenarios: boolean) => PracticeArchivePayload } {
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
  const scenarios = useLocalScenarios(readState, dispatch)
  const { sessionId, createdAt } = initial
  const buildPracticeArchive = useCallback((includeScenarios: boolean): PracticeArchivePayload => {
    const state = readState()
    return {
      sessionId, createdAt,
      players: { p1: state.players.p1.name, p2: state.players.p2.name },
      config: extractConfigSnapshot(state),
      gameCount: state.lastGameNumber,
      logs: [...archivedLogs.current.values()],
      results: state.results,
      ...(includeScenarios && { scenarios: readLocalSavedScenarios() }),
    }
  }, [sessionId, createdAt, readState])

  return { state: history.present, dispatch, outcomeOf, undo, canUndo: history.past.length > 0, ai: null, scenarios, buildPracticeArchive }
}
