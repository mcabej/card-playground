import { DurableObject } from 'cloudflare:workers'
import {
  applyAction,
  createGame,
  SEATS,
  upgradeGame,
  viewFor,
  type ActionContext,
  type GameState,
  type Seat,
} from '../shared/game.ts'
import { HISTORY_PREFIX, keyLegacyHistory, pushHistory, type StoredEntry } from '../shared/history.ts'
import { isRoomId, parseClientMessage, type ServerMessage } from '../shared/protocol.ts'
import { SAMPLE_CHARACTERS } from '../shared/sampleCharacters.ts'

const ROOM_SOCKET = /^\/api\/rooms\/([^/]+)\/ws$/

export default {
  async fetch(request, env) {
    const match = new URL(request.url).pathname.match(ROOM_SOCKET)
    if (!match) return new Response('Not found', { status: 404 })
    if (!isRoomId(match[1])) return new Response('Bad room id', { status: 400 })
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Expected a WebSocket', { status: 426 })
    }
    // Every request for the same room id reaches the same GameRoom instance.
    return env.ROOMS.get(env.ROOMS.idFromName(match[1])).fetch(request)
  },
} satisfies ExportedHandler<Env>

/** What we remember about each open socket (survives hibernation). */
interface SocketInfo {
  token: string | null
  seat: Seat | null
}

interface HistoryEntry {
  state: GameState
  by: Seat
}

/** A room nobody has connected to or played in for this long is deleted. */
const ROOM_IDLE_MS = 3 * 60 * 60 * 1000

/**
 * One game room. It owns the game state: browsers send actions, the room applies them
 * with the shared rules and sends the new state to everyone connected.
 */
export class GameRoom extends DurableObject<Env> {
  private game!: GameState
  /** Oldest first. Each entry has its own storage key. */
  private history: StoredEntry<HistoryEntry>[] = []
  /** Which browser (by token) holds each seat. */
  private seats: Record<Seat, string | null> = { p1: null, p2: null }

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.blockConcurrencyWhile(async () => {
      const stored = await ctx.storage.get(['game', 'history', 'seats'])
      const saved = stored.get('game') as GameState | undefined
      this.game = saved ? upgradeGame(saved) : newGame()
      const legacy = stored.get('history') as HistoryEntry[] | undefined
      let history: StoredEntry<HistoryEntry>[]
      if (legacy) {
        // Saved by an older version as one list: give each entry its own key, in one atomic write.
        history = keyLegacyHistory(legacy)
        if (history.length > 0) ctx.storage.put(Object.fromEntries(history.map(({ key, value }) => [key, value])))
        ctx.storage.delete('history')
      } else {
        const listed = await ctx.storage.list<HistoryEntry>({ prefix: HISTORY_PREFIX })
        history = [...listed].map(([key, value]) => ({ key, value }))
      }
      // Undo restores old states, so they need the same upgrade.
      this.history = history.map(({ key, value }) => ({ key, value: { ...value, state: upgradeGame(value.state) } }))
      this.seats = (stored.get('seats') as Record<Seat, string | null> | undefined) ?? { p1: null, p2: null }
    })
  }

  async fetch(): Promise<Response> {
    const { 0: client, 1: server } = new WebSocketPair()
    // Hibernatable socket: the room can sleep between moves without dropping players.
    this.ctx.acceptWebSocket(server)
    server.serializeAttachment({ token: null, seat: null } satisfies SocketInfo)
    await this.keepAlive()
    return new Response(null, { status: 101, webSocket: client })
  }

  /** Runs once the room has been idle for ROOM_IDLE_MS. Deletes it unless someone is still connected. */
  async alarm() {
    if (this.ctx.getWebSockets().length > 0) {
      await this.keepAlive()
      return
    }
    // Removes the game, history and seats. The room code then opens a fresh game.
    await this.ctx.storage.deleteAll()
    this.game = newGame()
    this.history = []
    this.seats = { p1: null, p2: null }
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    const message = typeof raw === 'string' ? parseClientMessage(raw) : null
    if (!message) return
    const info = ws.deserializeAttachment() as SocketInfo

    if (message.type === 'hello') {
      const seat = await this.claimSeat(message.token)
      if (!seat) {
        this.send(ws, { type: 'full' })
        ws.close(4000, 'Room is full')
        return
      }
      ws.serializeAttachment({ token: message.token, seat } satisfies SocketInfo)
      const named = applyAction(this.game, { type: 'setName', seat, name: message.name }, this.context(seat))
      if (named !== this.game) {
        if (await this.save(this.ctx.storage.put('game', named))) this.game = named
      }
      this.broadcast()
      return
    }

    // Everything else needs a seat.
    const seat = info.seat
    if (!seat) return

    if (message.type === 'undo') {
      const last = this.history.at(-1)
      if (!last || last.value.by !== seat) return
      // Storage first: if a write fails, the room keeps the game it has.
      if (!(await this.save(this.ctx.storage.put('game', last.value.state), this.ctx.storage.delete(last.key)))) return
      this.history.pop()
      this.game = last.value.state
      this.broadcast()
      return
    }

    const next = applyAction(this.game, message.action, this.context(seat))
    if (next === this.game) {
      // Not allowed or no change. Resend the state so this browser is back in step.
      this.sendState(ws)
      return
    }
    const { history, dropped } = pushHistory(this.history, { state: this.game, by: seat })
    const added = history.at(-1)!
    // Only what changed: the game, the new entry and the one that fell off the end.
    const saved = await this.save(
      this.ctx.storage.put({ game: next, [added.key]: added.value }),
      ...(dropped.length > 0 ? [this.ctx.storage.delete(dropped)] : []),
    )
    if (!saved) {
      this.sendState(ws)
      return
    }
    this.history = history
    this.game = next
    this.broadcast()
  }

  async webSocketClose(ws: WebSocket) {
    this.broadcast(ws)
    await this.keepAlive()
  }

  async webSocketError(ws: WebSocket) {
    this.broadcast(ws)
    await this.keepAlive()
  }

  /** The seat this browser already holds, else the first free one, else null (room full). */
  private async claimSeat(token: string): Promise<Seat | null> {
    const held = SEATS.find((seat) => this.seats[seat] === token)
    if (held) return held
    const free = SEATS.find((seat) => this.seats[seat] === null)
    if (!free) return null
    this.seats[free] = token
    await this.ctx.storage.put('seats', this.seats)
    return free
  }

  private context(seat: Seat): ActionContext {
    return { seat, random: Math.random, now: Date.now() }
  }

  /**
   * Waits for writes started together (so they are stored together or not at all) and pushes back
   * the room's deletion. Returns false when they failed, so the caller leaves the game in memory as
   * it was. A test keeps the biggest possible game far under the storage limit on one value, so
   * this is only a safety net.
   */
  private async save(...writes: Promise<unknown>[]): Promise<boolean> {
    try {
      await Promise.all(writes)
    } catch (error) {
      console.error('Saving the game failed', error)
      return false
    }
    await this.keepAlive()
    return true
  }

  /** Pushes the room's deletion back to ROOM_IDLE_MS from now. */
  private async keepAlive() {
    await this.ctx.storage.setAlarm(Date.now() + ROOM_IDLE_MS)
  }

  /** Sends the current state to every connected browser, skipping one that is closing. */
  private broadcast(closing?: WebSocket) {
    for (const ws of this.ctx.getWebSockets()) {
      if (ws !== closing) this.sendState(ws, closing)
    }
  }

  private sendState(ws: WebSocket, closing?: WebSocket) {
    const { seat } = ws.deserializeAttachment() as SocketInfo
    if (!seat) return
    const online = new Set<Seat>()
    for (const other of this.ctx.getWebSockets()) {
      const otherSeat = (other.deserializeAttachment() as SocketInfo).seat
      if (other !== closing && otherSeat) online.add(otherSeat)
    }
    this.send(ws, {
      type: 'state',
      // Only what this player may see: the other player's secret cards stay on the server.
      state: viewFor(this.game, seat),
      seat,
      canUndo: this.history.at(-1)?.value.by === seat,
      online: [...online],
      taken: SEATS.filter((s) => this.seats[s] !== null),
    })
  }

  private send(ws: WebSocket, message: ServerMessage) {
    try {
      ws.send(JSON.stringify(message))
    } catch {
      // The socket closed in the meantime; it will be cleaned up.
    }
  }
}

function newGame(): GameState {
  return createGame(SAMPLE_CHARACTERS, { mode: 'sharedPool' }, Math.random)
}
