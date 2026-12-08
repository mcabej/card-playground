import { useCallback, useEffect, useRef, useState } from 'react'
import type { Action, GameState, Seat } from '../../shared/game.ts'
import { parseAiResult, type ClientMessage, type ServerMessage } from '../../shared/protocol.ts'
import { checkNewSaved, renameSaved as renameSavedInList, type SavedScenarioInfo } from '../../shared/savedScenarios.ts'
import type { Scenario } from '../../shared/scenario.ts'
import { useScenarioRequests, type SavedScenarios } from './savedScenarios.ts'
import { answer, begin, busyOf, clearResult, errorOf, giveUp, NOT_CONNECTED, refuse, REQUEST_TIMEOUT_MS, WAIT_FOR_LAST } from './scenarioRequests.ts'
import type { AiChat, AiResult, GameApi } from './useLocalGame.ts'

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
  const socket = useRef<WebSocket | null>(null)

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
        ws.send(JSON.stringify({ type: 'hello', token, name } satisfies ClientMessage))
      }
      ws.onmessage = (event) => {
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
          updateRequests(answer(requestsRef.current, message))
          return
        }
        if (message.type === 'aiResult') {
          // Checked, so a malformed result can neither crash the panel nor settle a request.
          const result = parseAiResult(message)
          if (result) setAiResult(result)
          return
        }
        setLatest(message)
        setStatus('open')
      }
      ws.onclose = () => {
        // An answer to a request on this socket will never come.
        updateRequests(giveUp(requestsRef.current, requestsRef.current.waiting))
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
  }, [roomId, token, name, requestsRef, updateRequests])

  /** False when the socket is not open, so the message was not sent. */
  const send = useCallback((message: ClientMessage) => {
    if (socket.current?.readyState !== WebSocket.OPEN) return false
    socket.current.send(JSON.stringify(message))
    return true
  }, [])
  const dispatch = useCallback((action: Action) => send({ type: 'action', action }), [send])
  const undo = useCallback(() => send({ type: 'undo' }), [send])
  const ask = useCallback((id: string, text: string, passcode: string) => send({ type: 'askAi', id, text, passcode }), [send])

  /** A request refused before it was sent: null, with the reason in `result`. */
  const refuseRequest = useCallback(
    (message: string) => {
      updateRequests(refuse(requestsRef.current, message))
      return null
    },
    [requestsRef, updateRequests],
  )
  /**
   * Sends a saved-scenario request with its number, which the room's scenarioResult carries back.
   * One at a time, and given up on after REQUEST_TIMEOUT_MS: the room drops a message it can't read
   * without an answer.
   */
  const request = useCallback(
    (message: (request: number) => ClientMessage): number | null => {
      if (busyOf(requestsRef.current)) return refuseRequest(WAIT_FOR_LAST)
      const started = begin(requestsRef.current)
      if (!send(message(started.id))) return refuseRequest(NOT_CONNECTED)
      updateRequests(started.requests)
      clearTimeout(requestTimer.current)
      requestTimer.current = setTimeout(() => updateRequests(giveUp(requestsRef.current, started.id)), REQUEST_TIMEOUT_MS)
      return started.id
    },
    [send, requestsRef, updateRequests, refuseRequest],
  )
  // Names are checked here first, with practice mode's rule, and the cleaned name is sent: one the
  // room would drop (too long to send) gets a reason too, instead of a request that never hears back.
  const saveScenario = useCallback(
    (name: string) => {
      const checked = checkNewSaved(savedList, name)
      return checked.ok ? request((n) => ({ type: 'saveScenario', name: checked.name, request: n })) : refuseRequest(checked.error)
    },
    [request, refuseRequest, savedList],
  )
  const loadSaved = useCallback((id: string) => request((n) => ({ type: 'loadSavedScenario', id, request: n })), [request])
  const renameSaved = useCallback(
    (id: string, name: string) => {
      const change = renameSavedInList(savedList, id, name)
      if (!change.ok) return refuseRequest(change.error)
      const cleaned = change.list.find((saved) => saved.id === id)!.name
      return request((n) => ({ type: 'renameSavedScenario', id, name: cleaned, request: n }))
    },
    [request, refuseRequest, savedList],
  )
  const removeSaved = useCallback((id: string) => request((n) => ({ type: 'deleteSavedScenario', id, request: n })), [request])
  // An imported file is an ordinary move, not a numbered request. The room checks it like any message and sends back no answer.
  const loadFile = useCallback(
    (scenario: Scenario) => {
      if (send({ type: 'action', action: { type: 'loadScenario', scenario } })) updateRequests(clearResult(requestsRef.current))
      else refuseRequest(NOT_CONNECTED)
    },
    [send, requestsRef, updateRequests, refuseRequest],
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
    ? { state: latest.state as GameState, dispatch, undo, canUndo: latest.canUndo, ai, scenarios }
    : null

  return {
    status,
    game,
    seat: latest?.seat ?? null,
    online: latest?.online ?? [],
    taken: latest?.taken ?? [],
  }
}
