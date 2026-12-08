import { useCallback, useEffect, useRef, useState } from 'react'
import type { Action, GameState, Seat } from '../../shared/game.ts'
import { parseAiResult, type ClientMessage, type ServerMessage } from '../../shared/protocol.ts'
import { checkNewSaved, renameSaved as renameSavedInList, type SavedScenarioInfo } from '../../shared/savedScenarios.ts'
import type { Scenario } from '../../shared/scenario.ts'
import type { SavedScenarios } from './savedScenarios.ts'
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
  const [scenarioError, setScenarioError] = useState<string | null>(null)
  const [scenarioBusy, setScenarioBusyState] = useState(false)
  // Also in a ref, so a second request in the same moment (before a render) is refused too.
  const scenarioBusyRef = useRef(false)
  const setScenarioBusy = useCallback((busy: boolean) => {
    scenarioBusyRef.current = busy
    setScenarioBusyState(busy)
  }, [])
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
          setScenarioBusy(false)
          setScenarioError(message.ok ? null : message.message)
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
        setScenarioBusy(false)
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
      socket.current?.close()
    }
  }, [roomId, token, name, setScenarioBusy])

  /** False when the socket is not open, so the message was not sent. */
  const send = useCallback((message: ClientMessage) => {
    if (socket.current?.readyState !== WebSocket.OPEN) return false
    socket.current.send(JSON.stringify(message))
    return true
  }, [])
  const dispatch = useCallback((action: Action) => send({ type: 'action', action }), [send])
  const undo = useCallback(() => send({ type: 'undo' }), [send])
  const ask = useCallback((id: string, text: string, passcode: string) => send({ type: 'askAi', id, text, passcode }), [send])

  /**
   * Sends a saved-scenario request; the room answers with scenarioResult. One at a time: an answer
   * doesn't say which request it is for, so a second one waits until the first is answered.
   */
  const request = useCallback(
    (message: ClientMessage) => {
      if (scenarioBusyRef.current) return setScenarioError('Wait for the last change to the saved scenarios to finish.')
      if (send(message)) setScenarioBusy(true)
      else setScenarioError('Not connected to the game. Try again in a moment.')
    },
    [send, setScenarioBusy],
  )
  // Names are checked here first, with practice mode's rule: one the room would drop (too long to
  // send) gets a reason too, instead of a request that never hears back.
  const saveScenario = useCallback(
    (name: string) => {
      const checked = checkNewSaved(savedList, name)
      if (checked.ok) request({ type: 'saveScenario', name: checked.name })
      else setScenarioError(checked.error)
    },
    [request, savedList],
  )
  const loadSaved = useCallback((id: string) => request({ type: 'loadSavedScenario', id }), [request])
  const renameSaved = useCallback(
    (id: string, name: string) => {
      const checked = renameSavedInList(savedList, id, name)
      if (checked.ok) request({ type: 'renameSavedScenario', id, name })
      else setScenarioError(checked.error)
    },
    [request, savedList],
  )
  const removeSaved = useCallback((id: string) => request({ type: 'deleteSavedScenario', id }), [request])
  // An imported file is an ordinary move. The room checks it like any message and sends back no answer.
  const loadFile = useCallback(
    (scenario: Scenario) => {
      if (send({ type: 'action', action: { type: 'loadScenario', scenario } })) setScenarioError(null)
      else setScenarioError('Not connected to the game. Try again in a moment.')
    },
    [send],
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
    error: scenarioError,
    busy: scenarioBusy,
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
