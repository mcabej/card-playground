import { useCallback, useEffect, useRef, useState } from 'react'
import type { Action, GameState, Seat } from '../../shared/game.ts'
import { newTabId, parseAiResult, type ClientMessage, type ServerMessage } from '../../shared/protocol.ts'
import type { SavedScenarioInfo } from '../../shared/savedScenarios.ts'
import type { Scenario } from '../../shared/scenario.ts'
import { useScenarioRequests, type SavedScenarios } from './savedScenarios.ts'
import {
  answer,
  busyOf,
  clearResult,
  errorOf,
  giveUp,
  NOT_CONNECTED,
  refuse,
  REQUEST_TIMEOUT_MS,
  startRequest,
  type ScenarioCall,
} from './scenarioRequests.ts'
import { noteOutcome, type ActionOutcome, type AiChat, type AiResult, type GameApi } from './useLocalGame.ts'

export type RoomStatus = 'connecting' | 'open' | 'reconnecting' | 'full'

export interface RoomConnection {
  status: RoomStatus
  /** Null until the room has sent the first state. */
  game: GameApi | null
  seat: Seat | null
  online: Seat[]
  taken: Seat[]
}

/**
 * Connects to a game room. The room holds the real game: this browser sends actions and
 * shows whatever state the room sends back. Reconnects by itself if the connection drops.
 */
export function useRoomGame(roomId: string, token: string, name: string): RoomConnection {
  const [status, setStatus] = useState<RoomStatus>('connecting')
  const [latest, setLatest] = useState<Extract<ServerMessage, { type: 'state' }> | null>(null)
  const [aiChat, setAiChat] = useState<Extract<ServerMessage, { type: 'ai' }> | null>(null)
  const [aiResult, setAiResult] = useState<AiResult | null>(null)
  const [savedList, setSavedList] = useState<SavedScenarioInfo[]>([])
  const { requests, ref: requestsRef, update: updateRequests } = useScenarioRequests()
  const requestTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  /** Stores an answer or a give-up. Once nothing waits, the time limit is cleared, so it can't outlive its request. */
  const settleRequests = useCallback(
    (next: ReturnType<typeof answer>) => {
      updateRequests(next)
      if (!busyOf(next)) clearTimeout(requestTimer.current)
    },
    [updateRequests],
  )
  const socket = useRef<WebSocket | null>(null)
  // This page, as the room tells it apart from another tab on the same seat: its undo can name its
  // own action. Made once, so it holds across reconnects.
  const [tab] = useState(newTabId)
  // Actions are numbered for the room's answers. Never reset, so a number is never reused, even
  // across connections (the room only needs them to go up on each one).
  const lastSeq = useRef(0)
  // Numbered actions sent on the open connection that the room hasn't answered yet, oldest first.
  const waiting = useRef<number[]>([])
  const [outcomes, setOutcomes] = useState<ReadonlyMap<number, ActionOutcome>>(() => new Map())

  /** Settles the waiting actions numbered up to `upTo`: that one has `outcome`, any before it no answer of its own. */
  const settle = useCallback((upTo: number, outcome: ActionOutcome) => {
    const done = waiting.current.filter((seq) => seq <= upTo)
    if (done.length === 0) return
    waiting.current = waiting.current.filter((seq) => seq > upTo)
    setOutcomes((outcomes) => {
      const next = new Map(outcomes)
      for (const seq of done) noteOutcome(next, seq, seq === upTo ? outcome : 'unknown')
      return next
    })
  }, [])

  useEffect(() => {
    let closed = false
    let retry: ReturnType<typeof setTimeout> | undefined
    let attempt = 0

    const connect = () => {
      const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws'
      const ws = new WebSocket(`${protocol}://${window.location.host}/api/rooms/${roomId}/ws`)
      socket.current = ws
      ws.onopen = () => {
        attempt = 0
        ws.send(JSON.stringify({ type: 'hello', token, name, tab } satisfies ClientMessage))
      }
      ws.onmessage = (event) => {
        // A socket this hook has already replaced speaks for nothing now.
        if (socket.current !== ws) return
        const message = JSON.parse(event.data as string) as ServerMessage
        if (message.type === 'full') {
          closed = true
          setStatus('full')
          return
        }
        if (message.type === 'ai') {
          setAiChat(message)
          return
        }
        if (message.type === 'scenarios') {
          setSavedList(message.list)
          return
        }
        if (message.type === 'scenarioResult') {
          settleRequests(answer(requestsRef.current, message))
          return
        }
        if (message.type === 'aiResult') {
          // Checked, so a malformed result can neither crash the panel nor settle a request.
          const result = parseAiResult(message)
          if (result) setAiResult(result)
          return
        }
        // In the same render as the state it came with, so the answer and the table it led to show together.
        if (message.ack) settle(message.ack.seq, message.ack.changed ? 'changed' : 'unchanged')
        setLatest(message)
        setStatus('open')
      }
      ws.onclose = () => {
        // A replaced socket closing late must not fail a request sent on the new one.
        if (socket.current !== ws) return
        // An answer to a request on this socket will never come.
        settleRequests(giveUp(requestsRef.current, requestsRef.current.waiting))
        // Nor to its numbered actions: the room may or may not have dealt with them.
        settle(Infinity, 'unknown')
        if (closed) return
        setStatus('reconnecting')
        // Back off a little more each time, up to 5 seconds.
        retry = setTimeout(connect, Math.min(5000, 500 * 2 ** attempt++))
      }
    }

    connect()
    return () => {
      closed = true
      clearTimeout(retry)
      clearTimeout(requestTimer.current)
      socket.current?.close()
    }
  }, [roomId, token, name, tab, requestsRef, settleRequests, settle])

  /** False when the socket is not open, so the message was not sent. */
  const send = useCallback((message: ClientMessage) => {
    if (socket.current?.readyState !== WebSocket.OPEN) return false
    socket.current.send(JSON.stringify(message))
    return true
  }, [])
  /** Sends a message numbered `seq` for the room's answer. Returns the number, or null when it was not sent. */
  const sendNumbered = useCallback(
    (message: (seq: number) => ClientMessage) => {
      const seq = lastSeq.current + 1
      if (!send(message(seq))) return null
      lastSeq.current = seq
      waiting.current.push(seq)
      return seq
    },
    [send],
  )
  const dispatch = useCallback((action: Action) => sendNumbered((seq) => ({ type: 'action', action, seq })), [sendNumbered])
  const outcomeOf = useCallback(
    (seq: number): ActionOutcome => (waiting.current.includes(seq) ? 'waiting' : (outcomes.get(seq) ?? 'unknown')),
    [outcomes],
  )
  const undo = useCallback(
    (of?: number) => sendNumbered((seq) => (of === undefined ? { type: 'undo', seq } : { type: 'undo', seq, of })),
    [sendNumbered],
  )
  const ask = useCallback((id: string, text: string, passcode: string) => send({ type: 'askAi', id, text, passcode }), [send])

  /** A refusal before sending (no connection). Only when nothing waits, so a waiting request's result stays null. */
  const refuseRequest = useCallback(
    (message: string) => {
      if (!busyOf(requestsRef.current)) updateRequests(refuse(requestsRef.current, message))
      return null
    },
    [requestsRef, updateRequests],
  )
  /**
   * Sends exactly the message startRequest builds (names cleaned, numbered), which the room's
   * scenarioResult carries back. One at a time, and given up on after REQUEST_TIMEOUT_MS: the room
   * drops a message it can't read without an answer.
   */
  const request = useCallback(
    (call: ScenarioCall): number | null => {
      const started = startRequest(requestsRef.current, savedList, call)
      if (!started.message || started.id === null) {
        updateRequests(started.requests)
        return null
      }
      if (!send(started.message)) return refuseRequest(NOT_CONNECTED)
      const id = started.id
      updateRequests(started.requests)
      clearTimeout(requestTimer.current)
      requestTimer.current = setTimeout(() => settleRequests(giveUp(requestsRef.current, id)), REQUEST_TIMEOUT_MS)
      return id
    },
    [send, savedList, requestsRef, updateRequests, settleRequests, refuseRequest],
  )
  const saveScenario = useCallback((name: string) => request({ type: 'save', name }), [request])
  const loadSaved = useCallback((id: string, name?: string) => request({ type: 'load', id, name }), [request])
  const renameSaved = useCallback((id: string, name: string) => request({ type: 'rename', id, name }), [request])
  const removeSaved = useCallback((id: string, name?: string) => request({ type: 'remove', id, name }), [request])
  // An imported file is an ordinary move, not a numbered request: it goes out numbered like any
  // action, so the room's ack says whether the table changed (see outcomeOf).
  const loadFile = useCallback(
    (scenario: Scenario) => {
      const id = dispatch({ type: 'loadScenario', scenario })
      if (id === null) return refuseRequest(NOT_CONNECTED)
      updateRequests(clearResult(requestsRef.current))
      return id
    },
    [dispatch, requestsRef, updateRequests, refuseRequest],
  )
  const scenarios: SavedScenarios = {
    list: savedList,
    save: saveScenario,
    load: loadSaved,
    rename: renameSaved,
    remove: removeSaved,
    loadFile,
    // Never in a room: its scenarios hold both players' hidden cards, and the room never sends them.
    exportFile: null,
    result: requests.result,
    error: errorOf(requests),
    busy: busyOf(requests),
  }

  const ai: AiChat | null = aiChat
    ? {
        available: aiChat.available,
        thinking: aiChat.thinking,
        transcript: aiChat.transcript,
        // Open once the room has sent the state on this connection, so a request can't go to a socket that is gone.
        connected: status === 'open',
        lastResult: aiResult,
        ask,
      }
    : null

  const game: GameApi | null = latest
    ? { state: latest.state as GameState, dispatch, outcomeOf, undo, canUndo: latest.canUndo, ai, scenarios }
    : null

  return {
    status,
    game,
    seat: latest?.seat ?? null,
    online: latest?.online ?? [],
    taken: latest?.taken ?? [],
  }
}
