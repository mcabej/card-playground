import { DurableObject } from 'cloudflare:workers'
import { archiveLogEntry, type ArchivedLogWithConfig, type SessionStatus } from '../shared/archive.ts'
import {
  applyAction,
  createGame,
  SEATS,
  upgradeGame,
  viewFor,
  type Action,
  type ActionContext,
  type GameState,
  type Seat,
} from '../shared/game.ts'
import { runAiRequest } from '../shared/aiHelper.ts'
import { HISTORY_PREFIX, keyLegacyHistory, liftNextId, pushHistory, restoreSnapshot, type StoredEntry } from '../shared/history.ts'
import { isRoomId, parseClientMessage, seqOfUnreadable, type ActionAck, type AiEntry, type AiReason, type ServerMessage } from '../shared/protocol.ts'
import { SAMPLE_CHARACTERS } from '../shared/sampleCharacters.ts'
import {
  addSaved,
  checkNewSaved,
  readSavedList,
  removeSaved,
  renameSaved,
  SAVED_DONE,
  SAVED_SCENARIOS_KEY,
  findConfirmed,
  savedScenarioKey,
  newSavedScenarioId,
  type SavedListChange,
  type SavedScenarioInfo,
} from '../shared/savedScenarios.ts'
import { parseScenario, scenarioFromState, type Scenario } from '../shared/scenario.ts'
import { ackAfter, takesSeq, undoTakes, type UndoStepBy } from './acks.ts'
import { handleAdmin } from './admin.ts'
import { AI_REQUEST_TIMEOUT_MS, aiConfigured, claudeModel, passcodeMatches } from './ai.ts'
import { checkRequest, holdInFlight, lastLogOf, SEND_AGAIN, socketsOnSeat, whoHears, type Checking } from './aiRequests.ts'
import { archiveFor } from './archive.ts'
import { handlePractice } from './practice.ts'
import { addEntry, loadTranscript, withReply } from './transcript.ts'

export { PlaytestArchive } from './archive.ts'

const ROOM_SOCKET = /^\/api\/rooms\/([^/]+)\/ws$/

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (url.pathname === '/api/admin' || url.pathname.startsWith('/api/admin/')) return handleAdmin(request, env, url)
    if (url.pathname.startsWith('/api/ai/') || url.pathname.startsWith('/api/practice/')) return handlePractice(request, env, url)
    const match = url.pathname.match(ROOM_SOCKET)
    if (!match) return new Response('Not found', { status: 404 })
    if (!isRoomId(match[1])) return new Response('Bad room id', { status: 400 })
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Expected a WebSocket', { status: 426 })
    }
    // Every request for the same room id reaches the same GameRoom instance.
    return env.ROOMS.get(env.ROOMS.idFromName(match[1])).fetch(request)
  },
} satisfies ExportedHandler<Env>

/** Answers a saved-scenario request: done, or why not. */
type ScenarioReply = (ok: boolean, message: string) => void

/** What we remember about each open socket (survives hibernation). */
interface SocketInfo {
  token: string | null
  seat: Seat | null
  /** The answer to this connection's latest numbered action. Missing on a socket from before numbers. */
  ack?: ActionAck | null
  /** The page's tab id from hello. Missing for an older browser. */
  tab?: string
}

/**
 * An undo step: the game before a move, and who made it. A move a tab sent numbered also keeps the
 * tab and number, so an undo naming it can check it is still the latest (see undoTakes). Steps stored
 * before tabs existed have neither.
 */
interface HistoryEntry extends UndoStepBy {
  state: GameState
}

/** A room nobody has connected to or played in for this long is deleted. */
const ROOM_IDLE_MS = 3 * 60 * 60 * 1000
const ARCHIVE_RETRY_MS = 60 * 1000
const ARCHIVE_SESSION_KEY = 'archive:session'
const ARCHIVE_LOG_PREFIX = 'archive:log:'
const MOVES_PER_ARCHIVE_SYNC = 10

const ARCHIVE_ACTIONS = new Set<Action['type']>([
  'addNote', 'recordResult', 'removeLastResult', 'clearResults', 'newGame', 'loadCharacters', 'loadScenario',
  'setRule', 'setSetting', 'setPile', 'renameZone', 'setScreenSync', 'editCharacter', 'addCharacter', 'removeCharacter',
  'addMarkerType', 'renameMarkerType', 'removeMarkerType', 'addTracker', 'renameTracker', 'removeTracker',
  'startTurns', 'endTurn', 'setTurn', 'stopTurns', 'setName',
])

interface ArchiveSession {
  id: string
  roomId: string | null
  createdAt: number
}

/** Most AI requests a room may make in an hour, to keep the API bill in check. */
const MAX_AI_REQUESTS_PER_HOUR = 20
/** Wrong passcodes in a row from one seat before the room stops checking that seat's for a while. */
const MAX_PASSCODE_FAILS = 5
const PASSCODE_LOCK_MS = 10 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000

/** The room's AI limits, stored so they hold when the room sleeps and wakes up. */
interface AiGuard {
  /**
   * Wrong passcodes in a row, per seat. Per seat, so one player (or a stranger in the free seat)
   * can't lock the other out by guessing.
   */
  fails: Record<Seat, number>
  /** No passcode from that seat is checked until then, after too many wrong ones. */
  lockedUntil: Record<Seat, number>
  /** When the room's requests of the last hour started. Shared by both seats: it guards the bill. */
  recent: number[]
}

function newAiGuard(): AiGuard {
  return { fails: { p1: 0, p2: 0 }, lockedUntil: { p1: 0, p2: 0 }, recent: [] }
}

/** A stored guard, including one saved before the limits were per seat (that lock then holds for both). */
function loadAiGuard(stored: unknown): AiGuard {
  const guard = stored as { fails: unknown; lockedUntil: unknown; recent: number[] } | undefined
  if (!guard) return newAiGuard()
  if (typeof guard.lockedUntil === 'number') {
    const until = guard.lockedUntil
    return { fails: { p1: 0, p2: 0 }, lockedUntil: { p1: until, p2: until }, recent: guard.recent }
  }
  return guard as AiGuard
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
  private aiGuard: AiGuard = newAiGuard()
  /**
   * Who is waiting for the AI. Only in memory: a request runs inside this instance, so if the
   * instance restarts, the request is gone and the room must not stay "thinking".
   */
  private aiSeat: Seat | null = null
  /** The id of the request running now, so a resend of it neither runs it again nor ends it. In memory, like aiSeat. */
  private aiRequestId: string | null = null
  /**
   * Seats whose passcode is being checked, with the request's id and the sockets that sent it. Only
   * one check per seat at a time, so a burst can't race the lock.
   */
  private checking = new Map<Seat, Checking<WebSocket>>()
  /**
   * The saved scenarios' names and dates. Each one's contents are stored under its own key and read
   * only to load it, so waking the room never reads them, and they never go to a browser.
   */
  private savedScenarios: SavedScenarioInfo[] = []
  private archiveSession: ArchiveSession | null = null
  private archiveSync = Promise.resolve()
  private archiveSyncQueued = false
  private unsyncedMoves = 0

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.blockConcurrencyWhile(async () => {
      const stored = await ctx.storage.get(['game', 'history', 'seats', 'ai:transcript', 'ai:guard', SAVED_SCENARIOS_KEY])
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
      // A room stored before card ids stopped going back may be behind one of its snapshots.
      this.game = liftNextId(this.game, this.history.map(({ value }) => value.state))
      this.seats = (stored.get('seats') as Record<Seat, string | null> | undefined) ?? { p1: null, p2: null }
      this.aiGuard = loadAiGuard(stored.get('ai:guard'))
      this.savedScenarios = readSavedList(stored.get(SAVED_SCENARIOS_KEY))
      // A question with no answer gets one: the room restarted while the AI was working on it.
      this.transcript = loadTranscript(stored.get('ai:transcript') as AiEntry[] | undefined)
      this.archiveSession = ctx.storage.kv.get<ArchiveSession>(ARCHIVE_SESSION_KEY) ?? null
      if (!this.archiveSession && (saved || this.savedScenarios.length || this.transcript.length)) {
        const name = ctx.id.name
        const session = this.newArchiveSession(name && isRoomId(name) ? name : null)
        // Seed the pending log before the first post-upgrade action can trim the old game log.
        ctx.storage.transactionSync(() => {
          ctx.storage.kv.put(ARCHIVE_SESSION_KEY, session)
          this.saveArchiveLogs(this.game.log.map((entry) => archiveLogEntry(this.game, entry)))
        })
        this.archiveSession = session
      }
    })
  }

  async seedScenario(roomId: string, scenario: Scenario): Promise<boolean> {
    const parsed = parseScenario(scenario)
    if (!parsed || !isRoomId(roomId)) return false
    if (this.ctx.getWebSockets().length || this.seats.p1 !== null || this.seats.p2 !== null || this.game.log.length
      || this.game.results.length || this.savedScenarios.length || this.transcript.length || this.history.length || this.archiveSession) return false

    const logs: ArchivedLogWithConfig[] = []
    const next = applyAction(this.game, { type: 'loadScenario', scenario: parsed }, {
      ...this.context('p1'),
      onLog: (state, entry) => logs.push(archiveLogEntry(state, entry)),
    })
    if (next === this.game) return false
    const session = this.newArchiveSession(roomId)
    if (!this.save(() => {
      this.ctx.storage.kv.put('game', next)
      this.ctx.storage.kv.put(ARCHIVE_SESSION_KEY, session)
      this.saveArchiveLogs(logs)
    })) return false
    this.game = next
    this.archiveSession = session
    await this.keepAliveAfterSave()
    return true
  }

  async fetch(request: Request): Promise<Response> {
    const roomId = new URL(request.url).pathname.match(ROOM_SOCKET)?.[1]
    if (!roomId || !isRoomId(roomId)) return new Response('Bad room id', { status: 400 })
    if (!this.archiveSession?.roomId) {
      const session = this.archiveSession ? { ...this.archiveSession, roomId } : this.newArchiveSession(roomId)
      if (this.save(() => this.ctx.storage.kv.put(ARCHIVE_SESSION_KEY, session))) this.archiveSession = session
    }
    const { 0: client, 1: server } = new WebSocketPair()
    // Hibernatable socket: the room can sleep between moves without dropping players.
    this.ctx.acceptWebSocket(server)
    server.serializeAttachment({ token: null, seat: null } satisfies SocketInfo)
    if (this.game.log.length || this.game.results.length || this.savedScenarios.length || this.transcript.length) this.scheduleArchiveSync()
    await this.keepAlive()
    return new Response(null, { status: 101, webSocket: client })
  }

  /** Runs once the room has been idle for ROOM_IDLE_MS. Deletes it unless someone is still connected. */
  async alarm() {
    // Finish the archive and room deletion together before a socket can join this room code again.
    await this.ctx.blockConcurrencyWhile(async () => {
      if (this.ctx.getWebSockets().length > 0 || this.aiSeat) {
        await this.keepAlive()
        return
      }
      await this.archiveSync
      if (!await this.syncArchive('archived')) {
        // Keep the source data until the archive has received it.
        await this.ctx.storage.setAlarm(Date.now() + ARCHIVE_RETRY_MS)
        return
      }
      await this.ctx.storage.deleteAll()
      this.game = newGame()
      this.history = []
      this.seats = { p1: null, p2: null }
      this.transcript = []
      this.aiGuard = newAiGuard()
      this.savedScenarios = []
      this.archiveSession = null
      this.unsyncedMoves = 0
    })
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    const message = typeof raw === 'string' ? parseClientMessage(raw) : null
    const info = ws.deserializeAttachment() as SocketInfo
    if (!message) {
      // A numbered message the room can't read (from a newer browser, say) is answered as changing
      // nothing, so the browser isn't left waiting on it until the connection drops.
      const seq = typeof raw === 'string' ? seqOfUnreadable(raw) : null
      if (seq === null || !info.seat || !takesSeq(info.ack, seq)) return
      this.answer(ws, seq, false)
      return this.sendState(ws)
    }

    if (message.type === 'hello') {
      const seat = await this.claimSeat(message.token)
      if (!seat) {
        this.send(ws, { type: 'full' })
        ws.close(4000, 'Room is full')
        return
      }
      // Keeps the answer to the numbered actions, in case a browser says hello twice on one connection.
      ws.serializeAttachment({ ...info, token: message.token, seat, tab: message.tab } satisfies SocketInfo)
      const named = applyAction(this.game, { type: 'setName', seat, name: message.name }, this.context(seat))
      const saved = named !== this.game && this.save(() => this.ctx.storage.kv.put('game', named))
      if (saved) this.game = named
      this.broadcast()
      this.sendAi(ws)
      this.sendScenarios(ws)
      if (saved) await this.keepAliveAfterSave()
      return
    }

    // Everything else needs a seat.
    const seat = info.seat
    if (!seat) return

    if (message.type === 'askAi') {
      await this.askAi(ws, seat, message.id, message.text, message.passcode)
      return
    }

    if (message.type === 'undo') {
      const { seq } = message
      // A replayed number: refused, and the state resent so this browser is back in step.
      if (!takesSeq(info.ack, seq)) return this.sendState(ws)
      // Refused, numbered or not, the state goes back so a numbered undo is answered.
      const refuse = () => {
        if (seq === undefined) return
        this.answer(ws, seq, false)
        this.sendState(ws)
      }
      const last = this.history.at(-1)
      if (!last || !undoTakes(last.value, seat, info.tab, message.of)) return refuse()
      const lastLogId = Math.max(this.game.lastLogId ?? 0, this.game.log.at(-1)?.id ?? 0)
      const restored = { ...restoreSnapshot(this.game, last.value.state), lastLogId }
      const currentLogs = new Map(this.game.log.map((entry) => [entry.id, entry]))
      const changedLogs = restored.log.filter((entry) => {
        const current = currentLogs.get(entry.id)
        return current && (entry.text !== current.text || entry.at !== current.at)
      })
      // Storage first: if a write fails, the room keeps the game it has.
      const saved = this.save(() => {
        this.ctx.storage.kv.put('game', restored)
        this.ctx.storage.kv.delete(last.key)
        this.saveArchiveLogs(changedLogs.map((entry) => archiveLogEntry(restored, entry)))
      })
      if (!saved) return refuse()
      this.history.pop()
      this.game = restored
      if (seq !== undefined) this.answer(ws, seq, true)
      this.broadcast()
      await this.keepAliveAfterSave()
      return
    }

    switch (message.type) {
      case 'saveScenario':
        return this.saveScenario(this.scenarioReply(ws, message.request), seat, message.name)
      case 'loadSavedScenario':
        return this.loadSavedScenario(ws, this.scenarioReply(ws, message.request), seat, message.id, message.name)
      case 'renameSavedScenario': {
        const change = renameSaved(this.savedScenarios, message.id, message.name)
        const name = change.ok ? change.list.find((saved) => saved.id === message.id)!.name : ''
        return this.changeSavedList(this.scenarioReply(ws, message.request), change, SAVED_DONE.renamed(name))
      }
      case 'deleteSavedScenario': {
        const reply = this.scenarioReply(ws, message.request)
        // Only the scenario the player confirmed, under the name they read.
        const found = findConfirmed(this.savedScenarios, message.id, message.name, 'Delete')
        if (!found.ok) return reply(false, found.error)
        return this.changeSavedList(reply, removeSaved(this.savedScenarios, message.id), SAVED_DONE.deleted(found.info.name), message.id)
      }
    }

    // A replayed number: refused, and the state resent so this browser is back in step.
    if (!takesSeq(info.ack, message.seq)) return this.sendState(ws)
    await this.play(ws, seat, message.action, message.seq)
  }

  /**
   * Applies a seat's move, stores it with an undo step, and sends the new game to everyone. False
   * when nothing changed. `seq` is the move's number from this browser: the state sent back to it
   * says the room dealt with it, and whether it changed the table.
   */
  private async play(ws: WebSocket, seat: Seat, action: Action, seq?: number): Promise<boolean> {
    const answer = (changed: boolean) => {
      if (seq !== undefined) this.answer(ws, seq, changed)
    }
    const logs: ArchivedLogWithConfig[] = []
    const next = applyAction(this.game, action, { ...this.context(seat), onLog: (state, entry) => logs.push(archiveLogEntry(state, entry)) })
    if (next === this.game) {
      // Not allowed or no change. Resend the state so this browser is back in step.
      answer(false)
      this.sendState(ws)
      return false
    }
    // A numbered move from a tab keeps which, so only that tab's undo naming it can take it back by name.
    const { tab } = ws.deserializeAttachment() as SocketInfo
    const step: HistoryEntry = tab !== undefined && seq !== undefined ? { state: this.game, by: seat, tab, seq } : { state: this.game, by: seat }
    const { history, dropped } = pushHistory(this.history, step)
    const added = history.at(-1)!
    // Only what changed: the game, the new entry and the one that fell off the end.
    const saved = this.save(() => {
      this.ctx.storage.kv.put('game', next)
      this.ctx.storage.kv.put(added.key, added.value)
      for (const key of dropped) this.ctx.storage.kv.delete(key)
      this.saveArchiveLogs(logs)
    })
    if (!saved) {
      answer(false)
      this.sendState(ws)
      return false
    }
    this.history = history
    this.game = next
    answer(true)
    this.broadcast()
    await this.keepAliveAfterSave(ARCHIVE_ACTIONS.has(action.type) || ++this.unsyncedMoves >= MOVES_PER_ARCHIVE_SYNC)
    return true
  }

  /**
   * Saves the room's whole table (never a player's view, which has hidden cards blanked) under a
   * name. The contents get a key of their own and the list another, written together.
   */
  private async saveScenario(reply: ScenarioReply, seat: Seat, name: string) {
    const checked = checkNewSaved(this.savedScenarios, name)
    if (!checked.ok) return reply(false, checked.error)
    const scenario = scenarioFromState(this.game, checked.name)
    if (!scenario) return reply(false, 'This table could not be saved as a scenario.')
    const info: SavedScenarioInfo = { id: newSavedScenarioId(), name: checked.name, savedAt: Date.now(), by: seat }
    const added = addSaved(this.savedScenarios, info)
    if (!added.ok) return reply(false, added.error)
    const saved = this.save(() => {
      this.ctx.storage.kv.put(savedScenarioKey(info.id), scenario)
      this.ctx.storage.kv.put(SAVED_SCENARIOS_KEY, added.list)
    })
    if (!saved) return reply(false, 'Saving went wrong. Try again.')
    this.savedScenarios = added.list
    this.broadcastScenarios()
    reply(true, SAVED_DONE.saved(info.name))
    await this.keepAliveAfterSave()
  }

  /** Loads a saved scenario as this seat's move, so it is in the log and this seat can undo it. */
  private async loadSavedScenario(ws: WebSocket, reply: ScenarioReply, seat: Seat, id: string, confirmed: string | undefined) {
    // Only the scenario the player confirmed, under the name they read.
    const found = findConfirmed(this.savedScenarios, id, confirmed, 'Load')
    if (!found.ok) return reply(false, found.error)
    const info = found.info
    // Checked again, so one stored by an older version that no longer fits is refused, not half loaded.
    const scenario = parseScenario(this.ctx.storage.kv.get(savedScenarioKey(id)))
    if (!scenario) return reply(false, 'This saved scenario can no longer be loaded. Delete it and save it again.')
    // Under its name in the list, which a rename may have changed since it was saved.
    const loaded = await this.play(ws, seat, { type: 'loadScenario', scenario: { ...scenario, name: info.name } })
    reply(loaded, loaded ? SAVED_DONE.loaded(info.name) : 'Loading went wrong. Try again.')
  }

  /** Stores a renamed or shorter list (and drops a deleted scenario's contents) and tells both players. */
  private async changeSavedList(reply: ScenarioReply, change: SavedListChange, done: string, deleted?: string) {
    if (!change.ok) return reply(false, change.error)
    const saved = this.save(() => {
      this.ctx.storage.kv.put(SAVED_SCENARIOS_KEY, change.list)
      if (deleted) this.ctx.storage.kv.delete(savedScenarioKey(deleted))
    })
    if (!saved) return reply(false, 'Something went wrong. Try again.')
    this.savedScenarios = change.list
    this.broadcastScenarios()
    reply(true, done)
    await this.keepAliveAfterSave()
  }

  /**
   * Answers one request, only to the browser that asked (the other player sees the list change, not
   * why), with the browser's request number so it can tell this answer from a late one.
   */
  private scenarioReply(ws: WebSocket, request: number | undefined): ScenarioReply {
    return (ok, message) => this.send(ws, { type: 'scenarioResult', ok, message, ...(request !== undefined ? { request } : {}) })
  }

  async webSocketClose(ws: WebSocket) {
    this.broadcast(ws)
    this.scheduleArchiveSync()
    await this.keepAlive()
  }

  async webSocketError(ws: WebSocket) {
    this.broadcast(ws)
    this.scheduleArchiveSync()
    await this.keepAlive()
  }

  /**
   * Runs one request to the AI helper. The model takes seconds, and the room keeps handling moves
   * meanwhile. The AI works on its own copy of the game; when it is done, its changes are made on
   * the game as it is then, all at once, as one undo step for the player who asked.
   */
  private async askAi(ws: WebSocket, seat: Seat, id: string, text: string, passcode: string) {
    const seatOf = (socket: WebSocket) => (socket.deserializeAttachment() as SocketInfo).seat
    // A request answered before it ran: only the sockets that sent it hear, and only while they are
    // still on the seat. No other tab does, so a resent id can't make the tab that is waiting for
    // that request stop waiting. The outcome goes only to this socket, whose passcode was checked; a
    // tab that resent the id during the check (held, see holdInFlight) is told to send again, so
    // its own passcode is checked (see whoHears).
    const askers = [ws]
    const toAsker = (result: ServerMessage) => {
      const { outcome, sendAgain } = whoHears(ws, askers, seatOf, seat)
      for (const socket of outcome) this.send(socket, result)
      const retry: ServerMessage = { type: 'aiResult', id, ok: false, reason: 'checking', message: SEND_AGAIN, changes: 0 }
      for (const socket of sendAgain) this.send(socket, retry)
    }
    const refuse = (reason: AiReason, message: string) => toAsker({ type: 'aiResult', id, ok: false, reason, message, changes: 0 })
    // A request that ran: every socket on the seat now, not just the one that asked, since after a
    // reconnect the asker is on a new one. Not a socket that has moved to the other seat.
    const answer = (reason: AiReason, message: string, changes: number) => {
      const result: ServerMessage = { type: 'aiResult', id, ok: reason === 'ok', reason, message, changes }
      for (const socket of socketsOnSeat(this.ctx.getWebSockets(), seatOf, seat)) this.send(socket, result)
    }
    // This seat's own request already on its way (being checked or running): dropped before any
    // reply, so a resend can't settle the tab waiting for it. See holdInFlight for why this tells nothing.
    const running = this.aiSeat && this.aiRequestId ? { seat: this.aiSeat, id: this.aiRequestId } : null
    if (holdInFlight({ checking: this.checking.get(seat), running }, seat, id, ws)) return
    const locked = () => this.aiGuard.lockedUntil[seat] > Date.now()
    if (!aiConfigured(this.env)) return refuse('notSetUp', 'The AI helper is not set up for this game.')
    if (locked()) return refuse('locked', 'Too many wrong passcodes. Try again in a few minutes.')
    // One check per seat at a time, so a burst of guesses can't all start before the lock is set.
    if (this.checking.has(seat)) return refuse('checking', 'Still checking your last passcode. Wait a moment.')
    this.checking.set(seat, { id, askers })
    let matches: boolean
    try {
      matches = await passcodeMatches(passcode, this.env.AI_PASSCODE)
    } finally {
      this.checking.delete(seat)
    }
    // From here on nothing waits until the request is marked as running, so two can't both start.
    // The lock may have been set while the check waited, so look again.
    if (locked()) return refuse('locked', 'Too many wrong passcodes. Try again in a few minutes.')
    const now = Date.now()
    const { fails, lockedUntil } = this.aiGuard
    if (!matches) {
      const count = fails[seat] + 1
      const lock = count >= MAX_PASSCODE_FAILS
      const guard: AiGuard = {
        ...this.aiGuard,
        fails: { ...fails, [seat]: lock ? 0 : count },
        lockedUntil: lock ? { ...lockedUntil, [seat]: now + PASSCODE_LOCK_MS } : lockedUntil,
      }
      if (this.save(() => this.ctx.storage.kv.put('ai:guard', guard))) this.aiGuard = guard
      return refuse('wrongPasscode', 'Wrong passcode.')
    }
    // Only past the passcode does the id count, so a wrong passcode learns nothing about ids. An id
    // runs once: the running one is left to end by itself, and a finished one gets its stored outcome.
    const check = checkRequest(this.transcript, this.aiRequestId, seat, id)
    if (check.kind === 'ignore') return
    if (check.kind === 'resend') return toAsker(check.result)
    if (this.aiSeat) return refuse('busy', 'The AI is still working on a request. Wait for it to finish.')
    const recent = this.aiGuard.recent.filter((at) => at > now - HOUR_MS)
    if (recent.length >= MAX_AI_REQUESTS_PER_HOUR) return refuse('hourlyLimit', 'This game has asked the AI a lot this hour. Try again later.')

    const guard: AiGuard = { fails: { ...fails, [seat]: 0 }, lockedUntil: { ...lockedUntil, [seat]: 0 }, recent: [...recent, now] }
    const before = this.transcript
    const asked = addEntry(before, { seat, from: 'player', text, requestId: id })
    const saved = this.save(() => {
      this.ctx.storage.kv.put('ai:guard', guard)
      this.ctx.storage.kv.put('ai:transcript', asked)
    })
    if (!saved) return refuse('saveFailed', 'Something went wrong. Try again.')
    this.aiGuard = guard
    this.transcript = asked
    this.aiSeat = seat
    this.aiRequestId = id
    this.broadcastAi()
    this.scheduleArchiveSync()

    // What players see, and what the chat stores: the model's words apart from the room's note.
    let reply = 'Something went wrong, so nothing was changed. Try again.'
    let said = reply
    let notMade: string | undefined
    let notMadeCounts: AiEntry['notMadeCounts']
    let failed = true
    let skipped = 0
    let changes = 0
    // Set once the reply is stored with the changes, so it isn't added again below.
    let answered = false
    // Cleared when the request ends, so a finished request leaves no timer keeping the room awake.
    const deadline = new AbortController()
    const timer = setTimeout(() => deadline.abort(), AI_REQUEST_TIMEOUT_MS)
    const logs: ArchivedLogWithConfig[] = []
    try {
      const result = await runAiRequest({
        model: claudeModel(this.env, deadline.signal),
        seat,
        text,
        transcript: before,
        random: Math.random,
        now: Date.now,
        onLog: (state, entry) => logs.push(archiveLogEntry(state, entry)),
        room: {
          current: () => this.game,
          commit: (next, reply) => {
            // One snapshot, of the game just before the request's changes: undo takes back the
            // whole request and nothing the other player did meanwhile.
            const { history, dropped } = pushHistory(this.history, { state: this.game, by: seat })
            const added = history.at(-1)!
            // The reply goes in the same transaction: changes never land next to an unanswered question.
            // With the newest log line the changes wrote, so the browser can tell whether Undo still takes them back.
            const lastLog = lastLogOf(next)
            const { text: said, notMade, notMadeCounts } = reply
            const chat = addEntry(this.transcript, {
              seat,
              from: 'ai',
              text: said,
              ...(notMade ? { notMade } : {}),
              ...(notMadeCounts ? { notMadeCounts } : {}),
              requestId: id,
              changed: true,
              ...(lastLog ? { lastLog } : {}),
            })
            const ok = this.save(() => {
              this.ctx.storage.kv.put('game', next)
              this.ctx.storage.kv.put(added.key, added.value)
              for (const key of dropped) this.ctx.storage.kv.delete(key)
              this.ctx.storage.kv.put('ai:transcript', chat)
              this.saveArchiveLogs(logs)
            })
            if (!ok) return false
            this.history = history
            this.game = next
            this.transcript = chat
            answered = true
            this.broadcast()
            return true
          },
        },
      })
      reply = result.reply
      said = result.text
      notMade = result.notMade
      notMadeCounts = result.notMadeCounts
      failed = result.error
      skipped = result.skipped
      changes = result.changes
    } finally {
      clearTimeout(timer)
      this.aiSeat = null
      this.aiRequestId = null
      let lost = false
      if (!answered) {
        const entry = {
          seat,
          from: 'ai' as const,
          text: said,
          ...(notMade ? { notMade } : {}),
          ...(notMadeCounts ? { notMadeCounts } : {}),
          requestId: id,
          ...(failed ? { error: true as const } : {}),
        }
        // A failed save leaves a failed reply in memory, never an unanswered question.
        const replied = withReply(this.transcript, entry, (chat) => this.save(() => this.ctx.storage.kv.put('ai:transcript', chat)))
        this.transcript = replied.transcript
        lost = !replied.saved
      }
      this.broadcastAi()
      // The asker hears which changes could not be made, not just "Done."
      if (lost) answer('saveFailed', this.transcript.at(-1)!.text, 0)
      else answer(failed ? 'failed' : 'ok', failed || skipped > 0 ? reply : 'Done.', changes)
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
  private async keepAliveAfterSave(sync = true) {
    if (sync) this.scheduleArchiveSync()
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

  private newArchiveSession(roomId: string | null): ArchiveSession {
    const now = Date.now()
    return {
      id: `sess-${crypto.randomUUID()}`,
      roomId,
      createdAt: Math.min(now, this.game.log[0]?.at ?? now, this.game.results[0]?.at ?? now, this.transcript[0]?.at ?? now,
        ...this.savedScenarios.map((scenario) => scenario.savedAt)),
    }
  }

  /** In the game transaction, so a move can survive a hibernation or an archive outage. */
  private saveArchiveLogs(logs: ArchivedLogWithConfig[]) {
    const { kv } = this.ctx.storage
    for (const entry of logs) {
      const key = `${ARCHIVE_LOG_PREFIX}${entry.logId}`
      const saved = kv.get<ArchivedLogWithConfig>(key)
      kv.put(key, saved ? { ...saved, text: entry.text, at: entry.at } : entry)
    }
  }

  private scheduleArchiveSync() {
    this.unsyncedMoves = 0
    if (this.archiveSyncQueued) return
    this.archiveSyncQueued = true
    // Coalesce waiting updates and read the current room when the previous sync finishes.
    this.archiveSync = this.archiveSync.then(async () => {
      this.archiveSyncQueued = false
      await this.syncArchive('live')
    })
    this.ctx.waitUntil(this.archiveSync)
  }

  private async syncArchive(status: SessionStatus): Promise<boolean> {
    try {
      const { kv } = this.ctx.storage
      if (!this.archiveSession) {
        const session = this.newArchiveSession(this.ctx.id.name ?? null)
        kv.put(ARCHIVE_SESSION_KEY, session)
        this.archiveSession = session
      }
      const { id, roomId, createdAt } = this.archiveSession
      const logs = [...kv.list<ArchivedLogWithConfig>({ prefix: ARCHIVE_LOG_PREFIX })]
      const scenarios = this.savedScenarios.flatMap((info) => {
        const scenario = parseScenario(kv.get(savedScenarioKey(info.id)))
        return scenario ? [{ info, scenario }] : []
      })
      await archiveFor(this.env).syncSession({
        sessionId: id, roomId, createdAt, source: 'room', status, now: Date.now(), state: this.game, transcript: this.transcript,
        logs: logs.map(([, entry]) => entry), scenarios, savedScenarioIds: this.savedScenarios.map(({ id }) => id),
      })
      this.ctx.storage.transactionSync(() => {
        for (const [key, sent] of logs) {
          // A further HP or energy tap can update this line while the request is running.
          const current = kv.get<ArchivedLogWithConfig>(key)
          if (current?.text === sent.text && current.at === sent.at) kv.delete(key)
        }
      })
      return true
    } catch (error) {
      console.error('Syncing playtest archive failed', error)
      return false
    }
  }

  /** Sends the current state to every connected browser, skipping one that is closing. */
  private broadcast(closing?: WebSocket) {
    for (const ws of this.ctx.getWebSockets()) {
      if (ws !== closing) this.sendState(ws, closing)
    }
  }

  /** Notes the answer to this connection's message numbered `seq`. On the socket, so it holds while the room sleeps. */
  private answer(ws: WebSocket, seq: number, changed: boolean) {
    const info = ws.deserializeAttachment() as SocketInfo
    ws.serializeAttachment({ ...info, ack: ackAfter(info.ack, seq, changed) } satisfies SocketInfo)
  }

  private sendState(ws: WebSocket, closing?: WebSocket) {
    const { seat, ack } = ws.deserializeAttachment() as SocketInfo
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
      ack: ack ?? null,
    })
  }

  private broadcastAi() {
    for (const ws of this.ctx.getWebSockets()) this.sendAi(ws)
  }

  private broadcastScenarios() {
    for (const ws of this.ctx.getWebSockets()) this.sendScenarios(ws)
  }

  private sendScenarios(ws: WebSocket) {
    if (!(ws.deserializeAttachment() as SocketInfo).seat) return
    this.send(ws, { type: 'scenarios', list: this.savedScenarios })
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

function newGame(): GameState {
  return createGame(SAMPLE_CHARACTERS, { mode: 'sharedPool' }, Math.random)
}
