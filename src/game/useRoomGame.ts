import { useCallback, useEffect, useRef, useState } from 'react'
import type { Action, GameState, Seat } from '../../shared/game.ts'
import type { ClientMessage, ServerMessage } from '../../shared/protocol.ts'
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
        if (message.type === 'aiResult') {
          setAiResult({ id: message.id, ok: message.ok, reason: message.reason, message: message.message, changes: message.changes })
          return
        }
        setLatest(message)
        setStatus('open')
      }
      ws.onclose = () => {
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
  }, [roomId, token, name])

  /** False when the socket is not open, so the message was not sent. */
  const send = useCallback((message: ClientMessage) => {
    if (socket.current?.readyState !== WebSocket.OPEN) return false
    socket.current.send(JSON.stringify(message))
    return true
  }, [])
  const dispatch = useCallback((action: Action) => send({ type: 'action', action }), [send])
  const undo = useCallback(() => send({ type: 'undo' }), [send])
  const ask = useCallback((id: string, text: string, passcode: string) => send({ type: 'askAi', id, text, passcode }), [send])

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
    ? { state: latest.state as GameState, dispatch, undo, canUndo: latest.canUndo, ai }
    : null

  return {
    status,
    game,
    seat: latest?.seat ?? null,
    online: latest?.online ?? [],
    taken: latest?.taken ?? [],
  }
}
