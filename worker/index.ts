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
import { MAX_TRANSCRIPT, runAiRequest } from '../shared/aiHelper.ts'
import { HISTORY_PREFIX, keyLegacyHistory, pushHistory, pushOrExtendHistory, type StoredEntry } from '../shared/history.ts'
import { isRoomId, parseClientMessage, type AiEntry, type ServerMessage } from '../shared/protocol.ts'
import { SAMPLE_CHARACTERS } from '../shared/sampleCharacters.ts'
import { AI_REQUEST_TIMEOUT_MS, aiConfigured, claudeModel, passcodeMatches } from './ai.ts'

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

/** Most AI requests a room may make in an hour, to keep the API bill in check. */
const MAX_AI_REQUESTS_PER_HOUR = 20
/** Wrong passcodes in a row before the room stops checking them for a while. */
const MAX_PASSCODE_FAILS = 5
const PASSCODE_LOCK_MS = 10 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000

/** The room's AI limits, stored so they hold when the room sleeps and wakes up. */
interface AiGuard {
  /** Wrong passcodes in a row. */
  fails: number
  /** No passcode is checked until then, after too many wrong ones. */
  lockedUntil: number
  /** When the requests of the last hour started. */
  recent: number[]
}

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
  /** The AI helper chat. Kept apart from the game, so undo doesn't take the chat back. */
  private transcript: AiEntry[] = []
  private aiGuard: AiGuard = { fails: 0, lockedUntil: 0, recent: [] }
  /**
   * Who is waiting for the AI. Only in memory: a request runs inside this instance, so if the
   * instance restarts, the request is gone and the room must not stay "thinking".
   */
  private aiSeat: Seat | null = null

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.blockConcurrencyWhile(async () => {
      const stored = await ctx.storage.get(['game', 'history', 'seats', 'ai:transcript', 'ai:guard'])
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
      this.aiGuard = (stored.get('ai:guard') as AiGuard | undefined) ?? this.aiGuard
      const transcript = (stored.get('ai:transcript') as AiEntry[] | undefined) ?? []
      const last = transcript.at(-1)
      // A question with no answer: the room restarted while the AI was working on it.
      this.transcript =
        last?.from === 'player'
          ? addEntry(transcript, { seat: last.seat, from: 'ai', text: 'The AI helper was interrupted. Ask again.', error: true })
          : transcript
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
    this.transcript = []
    this.aiGuard = { fails: 0, lockedUntil: 0, recent: [] }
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
      this.sendAi(ws)
      if (saved) await this.keepAliveAfterSave()
      return
    }

    // Everything else needs a seat.
    const seat = info.seat
    if (!seat) return

    if (message.type === 'askAi') {
      await this.askAi(ws, seat, message.text, message.passcode)
      return
    }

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

  /**
   * Runs one request to the AI helper. The model takes seconds, and the room keeps handling moves
   * meanwhile: each batch of the AI's changes is applied to the game as it is at that moment.
   */
  private async askAi(ws: WebSocket, seat: Seat, text: string, passcode: string) {
    const answer = (ok: boolean, message: string) => this.send(ws, { type: 'aiResult', ok, message })
    if (!aiConfigured(this.env)) return answer(false, 'The AI helper is not set up for this game.')
    if (this.aiGuard.lockedUntil > Date.now()) return answer(false, 'Too many wrong passcodes. Try again in a few minutes.')
    const matches = await passcodeMatches(passcode, this.env.AI_PASSCODE)
    // From here on nothing waits until the request is marked as running, so two can't both start.
    const now = Date.now()
    if (!matches) {
      const fails = this.aiGuard.fails + 1
      const locked = fails >= MAX_PASSCODE_FAILS
      const guard = { ...this.aiGuard, fails: locked ? 0 : fails, lockedUntil: locked ? now + PASSCODE_LOCK_MS : this.aiGuard.lockedUntil }
      if (this.save(() => this.ctx.storage.kv.put('ai:guard', guard))) this.aiGuard = guard
      return answer(false, 'Wrong passcode.')
    }
    if (this.aiSeat) return answer(false, 'The AI is still working on a request. Wait for it to finish.')
    const recent = this.aiGuard.recent.filter((at) => at > now - HOUR_MS)
    if (recent.length >= MAX_AI_REQUESTS_PER_HOUR) return answer(false, 'This game has asked the AI a lot this hour. Try again later.')

    const guard = { fails: 0, lockedUntil: 0, recent: [...recent, now] }
    const before = this.transcript
    const asked = addEntry(before, { seat, from: 'player', text })
    const saved = this.save(() => {
      this.ctx.storage.kv.put('ai:guard', guard)
      this.ctx.storage.kv.put('ai:transcript', asked)
    })
    if (!saved) return answer(false, 'Something went wrong. Try again.')
    this.aiGuard = guard
    this.transcript = asked
    this.aiSeat = seat
    this.broadcastAi()

    // The request's undo entry, once it has changed something. Later changes join it while it is
    // still the newest entry, so the whole request is one undo step for the player who asked.
    let own: StoredEntry<HistoryEntry> | null = null
    let reply: AiEntry['text'] = 'Something went wrong. Try again.'
    let failed = true
    try {
      const result = await runAiRequest({
        model: claudeModel(this.env, AbortSignal.timeout(AI_REQUEST_TIMEOUT_MS)),
        seat,
        text,
        transcript: before,
        random: Math.random,
        now: Date.now,
        room: {
          current: () => this.game,
          commit: (next) => {
            const { history, dropped, added } = pushOrExtendHistory(this.history, own, { state: this.game, by: seat })
            const ok = this.save(() => {
              this.ctx.storage.kv.put('game', next)
              if (added) this.ctx.storage.kv.put(added.key, added.value)
              for (const key of dropped) this.ctx.storage.kv.delete(key)
            })
            if (!ok) return false
            this.history = history
            this.game = next
            if (added) own = added
            this.broadcast()
            return true
          },
        },
      })
      reply = result.reply
      failed = result.error
    } finally {
      this.aiSeat = null
      const answered = addEntry(this.transcript, { seat, from: 'ai', text: reply, ...(failed ? { error: true as const } : {}) })
      if (this.save(() => this.ctx.storage.kv.put('ai:transcript', answered))) this.transcript = answered
      this.broadcastAi()
      answer(!failed, failed ? reply : 'Done.')
      await this.keepAliveAfterSave()
    }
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

  private broadcastAi() {
    for (const ws of this.ctx.getWebSockets()) this.sendAi(ws)
  }

  private sendAi(ws: WebSocket) {
    if (!(ws.deserializeAttachment() as SocketInfo).seat) return
    this.send(ws, { type: 'ai', available: aiConfigured(this.env), thinking: this.aiSeat, transcript: this.transcript })
  }

  private send(ws: WebSocket, message: ServerMessage) {
    try {
      ws.send(JSON.stringify(message))
    } catch {
      // The socket closed in the meantime; it will be cleaned up.
    }
  }
}

/** The chat with one more entry, keeping the newest MAX_TRANSCRIPT. */
function addEntry(transcript: AiEntry[], entry: Omit<AiEntry, 'id' | 'at'>): AiEntry[] {
  const id = (transcript.at(-1)?.id ?? 0) + 1
  return [...transcript, { id, at: Date.now(), ...entry }].slice(-MAX_TRANSCRIPT)
}

function newGame(): GameState {
  return createGame(SAMPLE_CHARACTERS, { mode: 'sharedPool' }, Math.random)
}
