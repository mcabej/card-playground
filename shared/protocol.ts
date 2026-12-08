// Messages between a browser and its game room (a Durable Object), sent as JSON over a WebSocket.

import {
  ALL_ZONES,
  cleanCharacterEdit,
  cleanMarkerName,
  cleanNote,
  cleanSetName,
  cleanTrackerName,
  cleanZoneName,
  DIE_SIDES,
  DRAFT_MODES,
  GAME_SETTINGS,
  isSettingValue,
  MARKER_KINDS,
  MARKER_LIMITS,
  MAX_CHARACTERS,
  MAX_DICE,
  MAX_TURN,
  NEW_CHARACTER_PLACES,
  PILE_KINDS,
  SCREEN_SYNCS,
  SCREENS,
  SEATS,
  SHARED_PILE_KINDS,
  TABLE_RULES,
  TRACKER_LIMITS,
  TRACKER_SCOPES,
  WINNERS,
  ZONE_KINDS,
  MAX_RESULTS,
  type Action,
  type CharacterEdit,
  type GameSetting,
  type GameState,
  type Seat,
  type SeenResults,
  type ZoneId,
} from './game.ts'
import { MAX_SCENARIO_CARDS, parseScenario } from './scenario.ts'
import { isSavedScenarioId, MAX_SENT_SCENARIO_NAME, type SavedScenarioInfo } from './savedScenarios.ts'

export type ClientMessage =
  /**
   * Sent on every (re)connect. `token` identifies this browser, so it gets its seat back. `tab` is
   * made once per open page, so two tabs on one seat can be told apart (see `undo`). Optional: a
   * browser from before it existed sends none.
   */
  | { type: 'hello'; token: string; name: string; tab?: string }
  /**
   * `seq` numbers this browser's actions on one connection, each above the last, so the room's state
   * messages can say which it has dealt with. Optional: a browser from before it existed sends none.
   */
  | { type: 'action'; action: Action; seq?: number }
  /**
   * Takes back this seat's latest move. With `of`, only if that move is this tab's action numbered
   * `of`: otherwise it is refused, so an undo sent while that action was on its way can't take back a
   * move another tab on this seat made meanwhile. `seq` numbers it like an action, so it is answered.
   */
  | { type: 'undo'; seq?: number; of?: number }
  /**
   * Asks the AI helper to change the game. Only the player who sends it sees the passcode. `id` is
   * made by the browser, so it can tell its own request's question, reply and result from any other.
   */
  | { type: 'askAi'; id: string; text: string; passcode: string }
  /**
   * The room's saved scenarios. Save keeps the room's whole table under a name; load replaces the
   * table with a saved one, as this seat's move. The room checks the name and answers with `scenarioResult`,
   * which carries back the browser's `request` number so the answer can be matched to its request.
   * A load or delete carries the name the player confirmed, and is refused if the scenario has been
   * renamed since (see findConfirmed); one without a name (an older browser) goes on the id alone.
   */
  | { type: 'saveScenario'; name: string; request?: number }
  | { type: 'loadSavedScenario'; id: string; name?: string; request?: number }
  | { type: 'renameSavedScenario'; id: string; name: string; request?: number }
  | { type: 'deleteSavedScenario'; id: string; name?: string; request?: number }

/** Longest request to the AI helper a player may type. */
export const MAX_AI_TEXT = 500
/** Longest AI passcode a browser may send. */
export const MAX_AI_PASSCODE = 200

// Letters, digits, - and _ only: it is stored and sent to both players, so nothing else gets in.
const AI_REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/

export function isAiRequestId(value: unknown): value is string {
  return typeof value === 'string' && AI_REQUEST_ID.test(value)
}

/** A new request id. getRandomValues, unlike randomUUID, also works on a plain-http LAN address (an iPad in dev). */
export function newAiRequestId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/**
 * Why a request ended, for the browser to act on (the message is only for people). `ok` is the only
 * success; every reason but `failed` and `ok` comes before the room took the request.
 */
export type AiReason =
  | 'ok'
  /** No API key, passcode or model on this Worker. */
  | 'notSetUp'
  /** Too many wrong passcodes from this seat lately. */
  | 'locked'
  /** This seat's previous passcode is still being checked. */
  | 'checking'
  | 'wrongPasscode'
  /** Another request is running. */
  | 'busy'
  | 'hourlyLimit'
  /** Storing the question, or the answer, failed: nothing changed. */
  | 'saveFailed'
  /** Taken, but the model call or storing its changes failed: nothing changed. */
  | 'failed'

// Every reason, as a record, so adding one to AiReason without adding it here fails to compile.
const AI_REASONS: Record<AiReason, true> = {
  ok: true,
  notSetUp: true,
  locked: true,
  checking: true,
  wrongPasscode: true,
  busy: true,
  hourlyLimit: true,
  saveFailed: true,
  failed: true,
}

/** Longest result message a browser shows. The room's longest is a 2,000-letter reply. */
export const MAX_AI_RESULT_MESSAGE = 2000

/**
 * Checks an AI result from the room before the browser acts on it. Null for anything malformed
 * (an unknown reason, a message that is not text...), so it can neither crash the panel nor settle
 * a request. A long message is cut short.
 */
export function parseAiResult(value: unknown): Omit<Extract<ServerMessage, { type: 'aiResult' }>, 'type'> | null {
  if (!isObject(value) || value.type !== 'aiResult' || !isAiRequestId(value.id) || typeof value.message !== 'string') return null
  const { ok, reason, changes } = value
  if (typeof reason !== 'string' || !Object.hasOwn(AI_REASONS, reason) || ok !== (reason === 'ok')) return null
  if (typeof changes !== 'number' || !Number.isInteger(changes) || changes < 0) return null
  const message = value.message.length > MAX_AI_RESULT_MESSAGE ? `${value.message.slice(0, MAX_AI_RESULT_MESSAGE - 1)}…` : value.message
  return { id: value.id, ok, reason: reason as AiReason, message, changes }
}

/** One line in the AI helper chat both players see. */
export interface AiEntry {
  id: number
  at: number
  /** Who asked. On an AI reply, the player it answered. */
  seat: Seat
  from: 'player' | 'ai'
  text: string
  /** Set on a reply that says something went wrong. */
  error?: true
  /**
   * On a reply where some changes could not be made: the room's note saying which, and to ask again.
   * Kept apart from `text`, the model's own words, so only those go back to the model later. Chats
   * stored before have the note inside `text`. Show a reply with aiEntryText.
   */
  notMade?: string
  /**
   * With `notMade`: how many of the reply's changes were not made, of how many it staged. Only
   * numbers, so the room can tell the model later without sending player-chosen names. Missing in
   * chats stored before.
   */
  notMadeCounts?: { notMade: number; of: number }
  /**
   * On a failed reply the room could not store: nothing changed. It stands in for the lost answer, so
   * no question is left unanswered, and goes into storage with the next chat the room stores.
   */
  saveFailed?: true
  /** The request this question or reply belongs to. Missing in chats stored before requests had ids. */
  requestId?: string
  /** Set on a reply whose request changed the table (one undo step for the player who asked). */
  changed?: true
  /**
   * On a reply that changed the table: the newest game log line the changes wrote. While it is still
   * the game's newest line, Undo takes back this request. Missing in chats stored before.
   */
  lastLog?: { id: number; at: number }
}

/**
 * A reply as the players see it: the model's words, then the room's note on changes not made. When
 * no change was made, the note alone: the model's words say what it meant to change.
 */
/** Why a reply's request ended, as an AI result says it. */
export function aiEntryReason(entry: Pick<AiEntry, 'error' | 'saveFailed'>): AiReason {
  return entry.saveFailed ? 'saveFailed' : entry.error ? 'failed' : 'ok'
}

export function aiEntryText(entry: Pick<AiEntry, 'text' | 'notMade' | 'changed'>): string {
  if (!entry.notMade) return entry.text
  return entry.changed ? `${entry.text}\n\n${entry.notMade}` : entry.notMade
}

export type ServerMessage =
  | {
      type: 'state'
      state: GameState
      /** This browser's seat. */
      seat: Seat
      /** Whether this player's own last move can be undone. */
      canUndo: boolean
      /** Seats with a browser connected right now. */
      online: Seat[]
      /** Seats someone has joined (online or not). */
      taken: Seat[]
      /** The latest numbered action from this connection the room has dealt with. Null before the first. */
      ack: ActionAck | null
    }
  | { type: 'full' }
  /** The AI helper chat, shared by both players. Sent on joining and whenever it changes. */
  | {
      type: 'ai'
      /** False when the room has no API key or passcode set up: the helper can't be used. */
      available: boolean
      /** Who is waiting for an answer right now, if anyone. One request runs at a time. */
      thinking: Seat | null
      transcript: AiEntry[]
    }
  /** The answer to this browser's own request (`id` is the request's): done, or why it failed. */
  | { type: 'aiResult'; id: string; ok: boolean; reason: AiReason; message: string; changes: number }
  /** The room's saved scenarios, newest first: names and dates only, never what is in them. Sent on joining and whenever it changes. */
  | { type: 'scenarios'; list: SavedScenarioInfo[] }
  /** The answer to this browser's last save, load, rename or delete of a saved scenario: done, or why not, in plain words. */
  | { type: 'scenarioResult'; ok: boolean; message: string; request?: number }

/**
 * The room's answer to a connection's numbered actions. The room deals with them in order, so every
 * action numbered up to `seq` has been dealt with too.
 */
export interface ActionAck {
  seq: number
  /** Whether action `seq` changed the table. False when it was refused or changed nothing. */
  changed: boolean
}

/** Whether a value can be an action's `seq`. */
export function isActionSeq(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 1
}

const TAB_ID = /^[A-Za-z0-9_-]{8,64}$/

/** Whether a value can be a tab id (see `hello`). */
export function isTabId(value: unknown): value is string {
  return typeof value === 'string' && TAB_ID.test(value)
}

/** A new random tab id, made once when a page opens. */
export function newTabId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/**
 * The `seq` of a message `parseClientMessage` refused, or null when it has no usable one. The room
 * still answers such a message as "changed nothing", so the browser that sent it (a newer one, say)
 * isn't left waiting for an answer until the connection drops.
 */
export function seqOfUnreadable(raw: string): number | null {
  if (raw.length > MAX_MESSAGE_LENGTH) return null
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }
  return isObject(value) && isActionSeq(value.seq) ? value.seq : null
}

const ROOM_ID = /^[a-z0-9]{4,12}$/

export function isRoomId(value: string): boolean {
  return ROOM_ID.test(value)
}

/** Room ids skip look-alike characters (0/o, 1/l/i) so they are easy to read out. */
export function newRoomId(): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789'
  const bytes = crypto.getRandomValues(new Uint8Array(6))
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join('')
}

/**
 * Longest message a browser may send. The biggest is a full card set: 60 characters with every
 * field at its limit come to about 140,000 letters, and JSON writes some letters (control
 * characters) as six characters each, so about 840,000 characters at worst.
 */
export const MAX_MESSAGE_LENGTH = 1024 * 1024

/** Validates an untrusted message from a browser. Returns null for anything malformed. */
export function parseClientMessage(raw: string): ClientMessage | null {
  // Checked before parsing, so a huge message costs the room nothing.
  if (raw.length > MAX_MESSAGE_LENGTH) return null
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isObject(value)) return null
  switch (value.type) {
    case 'hello': {
      if (!isShortString(value.token, 64) || typeof value.name !== 'string') return null
      const hello = { type: 'hello' as const, token: value.token, name: value.name.slice(0, 40) }
      if (value.tab === undefined) return hello
      return isTabId(value.tab) ? { ...hello, tab: value.tab } : null
    }
    case 'undo': {
      // A bad number is refused rather than dropped: dropped, a named undo would become a bare one.
      if ((value.seq !== undefined && !isActionSeq(value.seq)) || (value.of !== undefined && !isActionSeq(value.of))) return null
      return { type: 'undo', ...(value.seq !== undefined ? { seq: value.seq as number } : {}), ...(value.of !== undefined ? { of: value.of as number } : {}) }
    }
    case 'action': {
      const action = parseAction(value.action)
      if (!action) return null
      if (value.seq === undefined) return { type: 'action', action }
      return isActionSeq(value.seq) ? { type: 'action', action, seq: value.seq } : null
    }
    case 'saveScenario':
    case 'loadSavedScenario':
    case 'renameSavedScenario':
    case 'deleteSavedScenario': {
      const request = value.request
      if (request !== undefined && !isInt(request, 1, Number.MAX_SAFE_INTEGER)) return null
      const numbered = request !== undefined ? { request: request as number } : {}
      if (value.type === 'saveScenario') return isName(value.name) ? { type: 'saveScenario', name: value.name, ...numbered } : null
      if (!isSavedScenarioId(value.id)) return null
      if (value.type === 'renameSavedScenario') return isName(value.name) ? { type: 'renameSavedScenario', id: value.id, name: value.name, ...numbered } : null
      if (value.name !== undefined && !isName(value.name)) return null
      const named = value.name !== undefined ? { name: value.name as string } : {}
      return { type: value.type, id: value.id, ...named, ...numbered }
    }
    case 'askAi': {
      const text = typeof value.text === 'string' ? value.text.trim() : ''
      if (!text || text.length > MAX_AI_TEXT || !isShortString(value.passcode, MAX_AI_PASSCODE) || !isAiRequestId(value.id)) return null
      return { type: 'askAi', id: value.id, text, passcode: value.passcode }
    }
    default:
      return null
  }
}

function parseAction(value: unknown): Action | null {
  if (!isObject(value)) return null
  switch (value.type) {
    case 'move':
      if (!isShortString(value.cardId, 32) || !isZone(value.to)) return null
      if (value.slot !== undefined && !isInt(value.slot, 0, 20)) return null
      if (value.from !== undefined && !isZone(value.from)) return null
      return {
        type: 'move',
        cardId: value.cardId,
        to: value.to,
        ...(value.slot !== undefined ? { slot: value.slot } : {}),
        ...(value.from !== undefined ? { from: value.from } : {}),
      }
    case 'adjustHp':
    case 'adjustEnergy':
      return isShortString(value.cardId, 32) && isInt(value.delta, -99, 99)
        ? { type: value.type, cardId: value.cardId, delta: value.delta as number }
        : null
    case 'randomPick':
      return isSeat(value.seat) ? { type: 'randomPick', seat: value.seat } : null
    case 'draw':
    case 'offer':
      return isSeat(value.seat) && isInt(value.count, 1, 20)
        ? { type: value.type, seat: value.seat, count: value.count as number }
        : null
    case 'newGame': {
      const mode = DRAFT_MODES.find((m) => m === value.mode)
      if (!mode) return null
      const settings: Partial<Record<GameSetting, number | null>> = {}
      for (const setting of GAME_SETTINGS) {
        if (value[setting] === undefined) continue
        if (!isSettingValue(setting, value[setting])) return null
        settings[setting] = value[setting]
      }
      const screenSync = SCREEN_SYNCS.find((sync) => sync === value.screenSync)
      if (value.screenSync !== undefined && !screenSync) return null
      return {
        type: 'newGame',
        mode,
        ...(settings as Omit<Extract<Action, { type: 'newGame' }>, 'type' | 'mode'>),
        ...(screenSync ? { screenSync } : {}),
      }
    }
    case 'setSetting': {
      const setting = GAME_SETTINGS.find((s) => s === value.setting)
      if (!setting || !isSettingValue(setting, value.value)) return null
      if (value.seen === undefined) return { type: 'setSetting', setting, value: value.value }
      if (setting !== 'rowCount' || !isObject(value.seen)) return null
      const { rowCount } = value.seen
      const counts = parseSeenLayoutCounts(value.seen)
      if (!counts || rowCount === null || !isSettingValue('rowCount', rowCount)) return null
      return { type: 'setSetting', setting, value: value.value, seen: { ...counts, rowCount } }
    }
    case 'setScreen': {
      const screen = SCREENS.find((s) => s === value.screen)
      return screen ? { type: 'setScreen', screen } : null
    }
    case 'setScreenSync': {
      const sync = SCREEN_SYNCS.find((s) => s === value.sync)
      return sync ? { type: 'setScreenSync', sync } : null
    }
    case 'setRule': {
      const rule = TABLE_RULES.find((r) => r === value.rule)
      return rule && typeof value.on === 'boolean' ? { type: 'setRule', rule, on: value.on } : null
    }
    case 'renameZone': {
      const kind = ZONE_KINDS.find((k) => k === value.kind)
      const name = cleanZoneName(value.name)
      return kind && name ? { type: 'renameZone', kind, name } : null
    }
    case 'setPile': {
      const pile = PILE_KINDS.find((p) => p === value.pile)
      if (!pile || (value.on !== undefined && typeof value.on !== 'boolean')) return null
      if (value.secret !== undefined && typeof value.secret !== 'boolean') return null
      const shared = SHARED_PILE_KINDS.some((p) => p === pile)
      if (value.secret === true && shared) return null
      const name = value.name === undefined ? undefined : cleanZoneName(value.name)
      if (name === null || (value.on === undefined && value.secret === undefined && name === undefined)) return null
      const change = {
        type: 'setPile',
        pile,
        ...(value.on !== undefined ? { on: value.on } : {}),
        ...(value.secret !== undefined ? { secret: value.secret } : {}),
        ...(name !== undefined ? { name } : {}),
      } satisfies Action
      if (value.seen === undefined) return change
      if (shared || !isObject(value.seen) || (value.on !== false && value.secret !== false)) return null
      const { on, secret } = value.seen
      const counts = parseSeenLayoutCounts(value.seen)
      return counts && typeof on === 'boolean' && typeof secret === 'boolean' ? { ...change, seen: { ...counts, on, secret } } : null
    }
    case 'addMarkerType': {
      const name = cleanMarkerName(value.name)
      const kind = MARKER_KINDS.find((k) => k === value.kind)
      return name && kind ? { type: 'addMarkerType', name, kind } : null
    }
    case 'renameMarkerType': {
      const name = cleanMarkerName(value.name)
      return isShortString(value.markerId, 64) && name ? { type: 'renameMarkerType', markerId: value.markerId, name } : null
    }
    case 'removeMarkerType':
      return isShortString(value.markerId, 64) ? { type: 'removeMarkerType', markerId: value.markerId } : null
    case 'adjustMarker':
      return isShortString(value.cardId, 32) && isShortString(value.markerId, 64) && isInt(value.delta, -MARKER_LIMITS.max, MARKER_LIMITS.max)
        ? { type: 'adjustMarker', cardId: value.cardId, markerId: value.markerId, delta: value.delta as number }
        : null
    case 'setTag':
      return isShortString(value.cardId, 32) && isShortString(value.markerId, 64) && typeof value.on === 'boolean'
        ? { type: 'setTag', cardId: value.cardId, markerId: value.markerId, on: value.on }
        : null
    case 'addTracker': {
      const name = cleanTrackerName(value.name)
      const scope = TRACKER_SCOPES.find((s) => s === value.scope)
      return name && scope && isInt(value.start, TRACKER_LIMITS.min, TRACKER_LIMITS.max)
        ? { type: 'addTracker', name, scope, start: value.start as number }
        : null
    }
    case 'renameTracker': {
      const name = cleanTrackerName(value.name)
      return isShortString(value.trackerId, 64) && name ? { type: 'renameTracker', trackerId: value.trackerId, name } : null
    }
    case 'removeTracker':
      return isShortString(value.trackerId, 64) ? { type: 'removeTracker', trackerId: value.trackerId } : null
    case 'adjustTracker': {
      const side = (['p1', 'p2', 'shared'] as const).find((s) => s === value.side)
      // Enough to go from one end of the range to the other in one step.
      const most = TRACKER_LIMITS.max - TRACKER_LIMITS.min
      if (!isShortString(value.trackerId, 64) || !side || !isInt(value.delta, -most, most)) return null
      const adjust = { type: 'adjustTracker' as const, trackerId: value.trackerId, side, delta: value.delta as number }
      if (value.gameNumber === undefined) return adjust
      // Refused rather than dropped, as for recordResult: dropped, it would change any game.
      return isInt(value.gameNumber, 1, Number.MAX_SAFE_INTEGER) ? { ...adjust, gameNumber: value.gameNumber as number } : null
    }
    case 'startTurns':
      return isSeat(value.first) || value.first === 'random' ? { type: 'startTurns', first: value.first } : null
    case 'endTurn':
      return isInt(value.turn, 1, MAX_TURN) ? { type: 'endTurn', turn: value.turn as number } : null
    case 'setTurn':
      return isSeat(value.seat) && isInt(value.number, 1, MAX_TURN)
        ? { type: 'setTurn', seat: value.seat, number: value.number as number }
        : null
    case 'stopTurns':
      return { type: 'stopTurns' }
    case 'rollDice': {
      const sides = DIE_SIDES.find((n) => n === value.sides)
      return sides && isInt(value.count, 1, MAX_DICE) ? { type: 'rollDice', count: value.count as number, sides } : null
    }
    case 'flipCoin':
      return { type: 'flipCoin' }
    case 'pickAtRandom':
      return isSeat(value.from) || value.from === 'both' ? { type: 'pickAtRandom', from: value.from } : null
    case 'addNote': {
      const text = cleanNote(value.text)
      return text ? { type: 'addNote', text } : null
    }
    case 'recordResult': {
      const winner = WINNERS.find((w) => w === value.winner)
      if (!winner) return null
      if (value.gameNumber === undefined) return { type: 'recordResult', winner }
      // A bad game number is refused rather than dropped: dropped, it would record on any game.
      return isInt(value.gameNumber, 1, Number.MAX_SAFE_INTEGER) ? { type: 'recordResult', winner, gameNumber: value.gameNumber as number } : null
    }
    case 'removeLastResult':
    case 'clearResults': {
      if (value.seen === undefined) return { type: value.type }
      // A bad list is refused rather than dropped: dropped, it would remove whatever the table has.
      const seen = parseSeenResults(value.seen)
      return seen ? { type: value.type, seen } : null
    }
    case 'setName':
      return isSeat(value.seat) && typeof value.name === 'string'
        ? { type: 'setName', seat: value.seat, name: value.name.slice(0, 40) }
        : null
    case 'editCharacter': {
      const def = cleanCharacterEdit(value.def)
      return isShortString(value.defId, 64) && def ? { type: 'editCharacter', defId: value.defId, def } : null
    }
    case 'addCharacter': {
      const def = cleanCharacterEdit(value.def)
      const to = NEW_CHARACTER_PLACES.find((place) => place === value.to)
      return def && to ? { type: 'addCharacter', def, to } : null
    }
    case 'removeCharacter':
      return isShortString(value.defId, 64) ? { type: 'removeCharacter', defId: value.defId } : null
    case 'loadCharacters': {
      const list = value.characters
      if (typeof value.name !== 'string' || value.name.length > 200) return null
      if (!Array.isArray(list) || list.length === 0 || list.length > MAX_CHARACTERS) return null
      const characters = list.map(cleanCharacterEdit)
      if (characters.some((def) => def === null)) return null
      return { type: 'loadCharacters', name: cleanSetName(value.name), characters: characters as CharacterEdit[] }
    }
    case 'loadScenario': {
      const scenario = parseScenario(value.scenario)
      return scenario ? { type: 'loadScenario', scenario } : null
    }
    default:
      return null
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A scenario name as typed. The room cleans it and says what is wrong with it, so only its type and a generous length are checked here. */
function isName(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_SENT_SCENARIO_NAME
}

function isShortString(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max
}

function parseSeenResults(value: unknown): SeenResults | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const { count, newest } = value as Record<string, unknown>
  if (!isInt(count, 0, MAX_RESULTS)) return null
  // No results has no newest one, and any result has one: 0 (stored before results were numbered) or more.
  if (count === 0 ? newest !== null : !isInt(newest, 0, Number.MAX_SAFE_INTEGER)) return null
  return { count: count as number, newest: newest as number | null }
}

function parseSeenLayoutCounts(value: Record<string, unknown>) {
  const { gameNumber, p1, p2 } = value
  return isInt(gameNumber, 1, Number.MAX_SAFE_INTEGER) && isInt(p1, 0, MAX_SCENARIO_CARDS) && isInt(p2, 0, MAX_SCENARIO_CARDS)
    ? { gameNumber, p1, p2 }
    : null
}

function isInt(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
}

function isSeat(value: unknown): value is Seat {
  return SEATS.includes(value as Seat)
}

function isZone(value: unknown): value is ZoneId {
  return ALL_ZONES.includes(value as ZoneId)
}
