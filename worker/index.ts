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
        // Saved by an older version as one list: give each entry its own key, all or nothing.
        // If this throws, the room fails to load and tries again next time, with the old list intact.
        history = keyLegacyHistory(legacy)
        ctx.storage.transactionSync(() => {
          for (const { key, value } of history) ctx.storage.kv.put(key, value)
          ctx.storage.kv.delete('history')
        })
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
      const saved = named !== this.game && this.save(() => this.ctx.storage.kv.put('game', named))
      if (saved) this.game = named
      this.broadcast()
      if (saved) await this.keepAliveAfterSave()
      return
    }

    // Everything else needs a seat.
    const seat = info.seat
    if (!seat) return

    if (message.type === 'undo') {
      const last = this.history.at(-1)
      if (!last || last.value.by !== seat) return
      // Storage first: if a write fails, the room keeps the game it has.
      const saved = this.save(() => {
        this.ctx.storage.kv.put('game', last.value.state)
        this.ctx.storage.kv.delete(last.key)
      })
      if (!saved) return
      this.history.pop()
      this.game = last.value.state
      this.broadcast()
      await this.keepAliveAfterSave()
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
    const saved = this.save(() => {
      this.ctx.storage.kv.put('game', next)
      this.ctx.storage.kv.put(added.key, added.value)
      for (const key of dropped) this.ctx.storage.kv.delete(key)
    })
    if (!saved) {
      this.sendState(ws)
      return
    }
    this.history = history
    this.game = next
    this.broadcast()
    await this.keepAliveAfterSave()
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
   * Runs the writes in one transaction, so they are all stored or none are. Returns false when
   * they failed, so the caller leaves the game in memory as it was. The sync kv API stores in the
   * same place as storage.get/put. A test keeps the biggest possible game far under the storage
   * limit on one value, so this is only a safety net.
   */
  private save(writes: () => void): boolean {
    try {
      this.ctx.storage.transactionSync(writes)
      return true
    } catch (error) {
      console.error('Saving the game failed', error)
      return false
    }
  }

  /** After a save is in memory: a failed alarm only delays the room's deletion, so the move stands. */
  private async keepAliveAfterSave() {
    try {
      await this.keepAlive()
    } catch (error) {
      console.error('Pushing back the room deletion failed', error)
    }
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
