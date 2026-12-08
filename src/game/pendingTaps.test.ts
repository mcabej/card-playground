import { describe, expect, it } from 'vitest'
import { MARKER_LIMITS, TRACKER_LIMITS, type Action, type CardInstance, type GameState, type MarkerType, type ZoneId } from '../../shared/game.ts'
import {
  addTap,
  flushTaps,
  hasPendingTaps,
  NO_TAPS,
  noteOther,
  noteUndo,
  settleTaps,
  shownValue,
  toggleTag,
  undoAvailability,
  undoTaps,
  type TapState,
  type TapTarget,
  type Taps,
} from './pendingTaps.ts'
import type { ActionOutcome } from './useLocalGame.ts'

const life: TapTarget = { kind: 'tracker', trackerId: 'life', side: 'shared' }
const score: TapTarget = { kind: 'tracker', trackerId: 'score', side: 'shared' }
const shield = { kind: 'marker', cardId: 'c1', markerId: 'shield' } as const
const poison = { kind: 'marker', cardId: 'c1', markerId: 'poison' } as const
const stun = { kind: 'marker', cardId: 'c1', markerId: 'stun' } as const

/** What a tab sends: an action, or an undo, bare or naming one of its own actions. */
type Sent = Action | { undo: true; of?: number }
const isUndo = (sent: Sent): sent is { undo: true; of?: number } => 'undo' in sent

/**
 * One browser tab's connection to the room: its own numbers and answers, and its own queue of
 * messages on the way. Several tabs can sit on one seat, as they can in a real room.
 */
class Tab {
  queue: { message: Sent; id: number }[] = []
  outcomes = new Map<number, ActionOutcome>()
  waiting: number[] = []
  connected = true
  lastId = 0
  sent: Sent[] = []
  /** Practice: the game deals with each message as it is sent. */
  atOnce = false
  room: FakeRoom
  name: string
  constructor(room: FakeRoom, name: string) {
    this.room = room
    this.name = name
  }

  private put(message: Sent): number | null {
    if (!this.connected) return null
    const id = ++this.lastId
    this.queue.push({ message, id })
    this.sent.push(message)
    this.waiting.push(id)
    if (this.atOnce) this.deliverAll()
    return id
  }

  send = (action: Action) => this.put(action)
  undo = (of?: number) => this.put(of === undefined ? { undo: true } : { undo: true, of })
  outcomeOf = (id: number): ActionOutcome => (this.waiting.includes(id) ? 'waiting' : (this.outcomes.get(id) ?? 'unknown'))

  /** The room deals with this tab's next message. */
  deliver() {
    const { message, id } = this.queue.shift()!
    this.waiting = this.waiting.filter((waiting) => waiting !== id)
    this.outcomes.set(id, this.room.deal(this, message, id) ? 'changed' : 'unchanged')
  }

  deliverAll() {
    while (this.queue.length > 0) this.deliver()
  }

  /** The connection drops: unanswered messages are unknown, and the room never gets them. */
  drop() {
    this.connected = false
    for (const id of this.waiting) this.outcomes.set(id, 'unknown')
    this.waiting = []
    this.queue = []
  }
}

/** A change the room made, newest last in `changes`: what Undo takes back. */
interface Change {
  by: 'me' | 'other'
  /** The tab and number of the action that made it, when this seat made it. */
  tab?: string
  seq?: number
  label: string
  undo: () => void
}

/**
 * A room as this seat's tabs see it: each tab's messages queue until `deliver` lets the room deal with
 * the next one, the way the real room answers each numbered action. Undo works like the real room's:
 * a bare undo takes back the seat's latest change, whichever tab made it; an undo naming an action
 * takes it back only when it is on top and was made by that tab with that number.
 */
class FakeRoom {
  values: Record<string, number> = { life: 10, score: 0 }
  card: CardInstance = { id: 'c1', defId: 'd1', hp: 5, energy: 0 }
  cardZone: ZoneId = 'p1.team'
  markerTypes: MarkerType[] = [
    { id: 'shield', name: 'Shield', kind: 'counter', color: 0 },
    { id: 'poison', name: 'Poison', kind: 'counter', color: 1 },
    { id: 'stun', name: 'Stunned', kind: 'tag', color: 2 },
  ]
  gameNumber = 1
  changes: Change[] = []
  /** The tab most tests drive. Its changes are labelled without a tab name. */
  me = new Tab(this, 'A')

  /** Another tab on this seat. */
  tab(name: string) {
    return new Tab(this, name)
  }

  // The main tab's connection, for short tests.
  send = (action: Action) => this.me.send(action)
  outcomeOf = (id: number) => this.me.outcomeOf(id)
  get sent() {
    return this.me.sent
  }
  set connected(on: boolean) {
    this.me.connected = on
  }
  deliver() {
    this.me.deliver()
  }
  deliverAll() {
    this.me.deliverAll()
  }
  drop() {
    this.me.drop()
  }

  state(): TapState {
    return {
      trackers: Object.entries(this.values).map(([id, value]) => ({ id, name: id, scope: 'shared', start: 0, values: { shared: value } })),
      cards: { c1: structuredClone(this.card) },
      zones: { [this.cardZone]: ['c1'] } as unknown as GameState['zones'],
      markerTypes: this.markerTypes,
      gameNumber: this.gameNumber,
    }
  }

  marker(id: string) {
    return this.card.markers?.[id] ?? 0
  }

  labels() {
    return this.changes.map((change) => change.label)
  }

  /** A change by the other player, which reaches the room first. */
  other(id: string, delta: number, label = `other ${id}`) {
    this.changeTracker(id, delta, { by: 'other', label })
  }

  otherMarker(markerId: string, value: number) {
    this.setMarker(markerId, value, { by: 'other', label: `other ${markerId}` })
  }

  /** The other player starts a new game: trackers keep their ids and go back to where they start. */
  otherNewGame() {
    const before = { values: { ...this.values }, gameNumber: this.gameNumber }
    this.values = { life: 10, score: 0 }
    this.gameNumber++
    this.changes.push({ by: 'other', label: 'other new game', undo: () => Object.assign(this, before) })
  }

  private changeTracker(id: string, delta: number, made: Omit<Change, 'undo'>): boolean {
    if (!(id in this.values)) return false
    const before = this.values[id]
    const after = Math.min(TRACKER_LIMITS.max, Math.max(TRACKER_LIMITS.min, before + delta))
    if (after === before) return false
    this.values[id] = after
    this.changes.push({ ...made, undo: () => (this.values[id] = before) })
    return true
  }

  private setMarker(markerId: string, after: number, made: Omit<Change, 'undo'>): boolean {
    if (this.card.hidden || !this.markerTypes.some((type) => type.id === markerId)) return false
    const before = this.marker(markerId)
    if (after === before) return false
    const put = (value: number) => (this.card.markers = { ...this.card.markers, [markerId]: value })
    put(after)
    this.changes.push({ ...made, undo: () => put(before) })
    return true
  }

  /** Deals with one message from a tab. True when it changed the table. */
  deal(tab: Tab, message: Sent, seq: number): boolean {
    if (isUndo(message)) {
      const last = this.changes.at(-1)
      const takes = last?.by === 'me' && (message.of === undefined || (last.tab === tab.name && last.seq === message.of))
      if (!last || !takes) return false
      last.undo()
      this.changes.pop()
      return true
    }
    const who = tab === this.me ? '' : `${tab.name} `
    const made = { by: 'me' as const, tab: tab.name, seq }
    switch (message.type) {
      case 'adjustTracker':
        // Meant for a game that has since been replaced: the room refuses it, as the real one does.
        if (message.gameNumber !== undefined && message.gameNumber !== this.gameNumber) return false
        return this.changeTracker(message.trackerId, message.delta, { ...made, label: `${who}taps ${message.trackerId}` })
      case 'adjustMarker': {
        const after = Math.min(MARKER_LIMITS.max, Math.max(0, this.marker(message.markerId) + message.delta))
        return this.setMarker(message.markerId, after, { ...made, label: `${who}taps ${message.markerId}` })
      }
      case 'setTag':
        return this.setMarker(message.markerId, message.on ? 1 : 0, { ...made, label: `${who}${message.markerId} ${message.on ? 'on' : 'off'}` })
      case 'rollDice':
      case 'move':
        this.changes.push({ ...made, label: `${who}${message.type === 'move' ? 'move' : 'roll'}`, undo: () => {} })
        return true
      default:
        return false
    }
  }
}

/** One tab's board, driven the way usePendingTaps drives the module. */
class Browser {
  taps: Taps = NO_TAPS
  room: FakeRoom
  tab: Tab
  constructor(room: FakeRoom, tab = room.me) {
    this.room = room
    this.tab = tab
  }
  tap(target: TapTarget, step: number, times = 1) {
    for (let i = 0; i < times; i++) this.taps = addTap(this.taps, this.room.state(), target, step, this.tab.outcomeOf)
  }
  toggle(target: typeof stun) {
    this.taps = toggleTag(this.taps, this.room.state(), target, this.tab.send, this.tab.outcomeOf)
  }
  shown(target: TapTarget) {
    return shownValue(this.taps, this.room.state(), target, this.tab.outcomeOf)
  }
  pending() {
    return hasPendingTaps(this.taps, this.tab.outcomeOf)
  }
  /** Whether Undo is enabled, given whether the room says this seat has a move to take back. */
  available(roomCanUndo = false) {
    return undoAvailability(this.taps, this.tab.outcomeOf, roomCanUndo).canUndo
  }
  flush() {
    this.taps = flushTaps(this.taps, this.room.state(), this.tab.send)
  }
  /** Another action through the board's dispatch: waiting taps first. */
  dispatch(action: Action) {
    this.flush()
    this.taps = noteOther(this.taps, this.tab.send(action))
  }
  settle() {
    this.taps = settleTaps(this.taps, this.tab.outcomeOf, this.room.state())
  }
  undo() {
    const next = undoTaps(this.taps, this.tab.outcomeOf)
    this.taps = next.taps
    if (next.undo) this.taps = noteUndo(this.taps, this.tab.undo(next.undo.of), next.undo)
  }
  /** The undos this tab sent: undefined for a bare one, else the number of the action it named. */
  undos() {
    return this.tab.sent.filter(isUndo).map((sent) => sent.of)
  }
  /** What this tab sent, in order: an action's type, `undo`, or `undo <n>` for one naming action n. */
  kinds() {
    return this.tab.sent.map((sent) => (isUndo(sent) ? (sent.of === undefined ? 'undo' : `undo ${sent.of}`) : sent.type))
  }
}

const roll: Action = { type: 'rollDice', count: 1, sides: 6 }
const move: Action = { type: 'move', cardId: 'c9', to: 'p1.team' }
const batch = (target: TapTarget, delta: number) => expect.objectContaining({ target, delta })

it('only offers to undo the acknowledged room move when nothing newer needs an answer', () => {
  const room = new FakeRoom()
  const strip = new Browser(room)
  const canUndoRoomMove = () => undoAvailability(strip.taps, room.outcomeOf, true).canUndoRoomMove

  expect(canUndoRoomMove()).toBe(true)
  strip.tap(life, 1)
  expect(canUndoRoomMove()).toBe(false)
  strip.flush()
  expect(canUndoRoomMove()).toBe(false)
  room.deliver()
  expect(canUndoRoomMove()).toBe(true)

  strip.dispatch({ type: 'setScreen', screen: 'battle' })
  expect(canUndoRoomMove()).toBe(false)
  room.deliver()
  expect(room.outcomeOf(2)).toBe('unchanged')
  expect(canUndoRoomMove()).toBe(true)

  strip.undo()
  expect(canUndoRoomMove()).toBe(false)
  room.deliver()
  expect(undoAvailability(strip.taps, room.outcomeOf, false).canUndoRoomMove).toBe(false)
})

describe('tracker taps', () => {
  it('batches quick taps into one action, for this game', () => {
    const room = new FakeRoom()
    const strip = new Browser(room)
    strip.tap(life, 1, 5)
    expect(strip.shown(life)).toBe(15)
    strip.flush()
    expect(room.sent).toEqual([{ type: 'adjustTracker', trackerId: 'life', side: 'shared', delta: 5, gameNumber: 1 }])
    room.deliverAll()
    strip.settle()
    expect(room.values.life).toBe(15)
    expect(strip.shown(life)).toBe(15)
    expect(strip.taps.sent).toEqual([])
  })

  it('fault 3: keeps adding a sent batch until the room answers it, not when another state arrives', () => {
    const room = new FakeRoom()
    const strip = new Browser(room)
    strip.tap(life, 1)
    strip.flush()
    // Both players tap + from 10; the other player's update reaches this browser first.
    room.other('life', 1)
    strip.settle()
    expect(strip.shown(life)).toBe(12)
    room.deliver()
    strip.settle()
    expect(room.values.life).toBe(12)
    expect(strip.shown(life)).toBe(12)
  })

  it('fault 3: never drops an accepted change on a timer: only the answer settles it', () => {
    const room = new FakeRoom()
    const strip = new Browser(room)
    strip.tap(life, 1)
    strip.flush()
    // However long the room takes, settling without its answer changes nothing.
    for (let i = 0; i < 10; i++) strip.settle()
    expect(strip.shown(life)).toBe(11)
    room.deliver()
    strip.settle()
    expect(strip.shown(life)).toBe(11)
  })

  it('shows a refused batch going back once the room says it changed nothing', () => {
    const room = new FakeRoom()
    room.values.life = TRACKER_LIMITS.max - 1
    const strip = new Browser(room)
    strip.tap(life, 1)
    strip.flush()
    room.other('life', 1)
    strip.settle()
    expect(strip.shown(life)).toBe(TRACKER_LIMITS.max)
    room.deliver()
    expect(room.outcomeOf(1)).toBe('unchanged')
    strip.settle()
    expect(strip.shown(life)).toBe(TRACKER_LIMITS.max)
    expect(strip.pending()).toBe(false)
  })

  it('measures new taps from where the sent ones will land, so a − at the limit counts', () => {
    const room = new FakeRoom()
    room.values.life = TRACKER_LIMITS.max - 1
    const strip = new Browser(room)
    strip.tap(life, 1)
    strip.flush()
    room.other('life', 1)
    strip.tap(life, -1)
    expect(strip.shown(life)).toBe(TRACKER_LIMITS.max - 1)
    room.deliver()
    strip.flush()
    room.deliver()
    strip.settle()
    expect(room.values.life).toBe(TRACKER_LIMITS.max - 1)
  })

  it('fault 4: a batch that could not be sent stays waiting and goes out after reconnecting', () => {
    const room = new FakeRoom()
    const strip = new Browser(room)
    room.connected = false
    strip.tap(life, 1, 3)
    strip.flush()
    expect(room.sent).toEqual([])
    expect(strip.taps.unsent).toEqual([batch(life, 3)])
    expect(strip.shown(life)).toBe(13)
    room.connected = true
    strip.flush()
    room.deliverAll()
    strip.settle()
    expect(room.values.life).toBe(13)
    expect(strip.shown(life)).toBe(13)
  })

  it('fault 4: when one batch cannot be sent, the later ones wait too, in order', () => {
    const room = new FakeRoom()
    const strip = new Browser(room)
    strip.tap(life, 1)
    strip.tap(score, 1)
    let calls = 0
    strip.taps = flushTaps(strip.taps, room.state(), (action) => (calls++ === 0 ? null : room.send(action)))
    expect(calls).toBe(1)
    expect(strip.taps.unsent).toEqual([batch(life, 1), batch(score, 1)])
  })

  it('drops a sent batch whose connection dropped before the answer: the room value is the truth', () => {
    const room = new FakeRoom()
    const strip = new Browser(room)
    strip.tap(life, 1)
    strip.flush()
    room.drop()
    strip.settle()
    expect(strip.shown(life)).toBe(10)
    expect(strip.pending()).toBe(false)
  })

  it('drops taps on a tracker that has gone', () => {
    const room = new FakeRoom()
    const strip = new Browser(room)
    strip.tap(score, 1)
    delete room.values.score
    strip.settle()
    expect(strip.taps.unsent).toEqual([])
  })

  it('sends waiting taps before any other action, in the order the player made them', () => {
    const room = new FakeRoom()
    const strip = new Browser(room)
    strip.tap(life, 1)
    strip.dispatch(roll)
    expect(strip.kinds()).toEqual(['adjustTracker', 'rollDice'])
  })
})

describe('taps and a new game', () => {
  it('S4: taps waiting while disconnected are dropped when the other player starts a new game meanwhile', () => {
    const room = new FakeRoom()
    const strip = new Browser(room)
    room.connected = false
    strip.tap(life, 1)
    strip.flush()
    expect(strip.shown(life)).toBe(11)
    room.other('life', -3)
    room.otherNewGame()
    // Reconnected: the new game's tracker keeps its id, but the taps were for the old game.
    room.connected = true
    strip.settle()
    expect(strip.shown(life)).toBe(10)
    strip.flush()
    expect(room.sent).toEqual([])
    expect(strip.taps.unsent).toEqual([])
    expect(strip.pending()).toBe(false)
  })

  it('S4: a batch already on the wire when the new game lands is refused by the room, and not shown on the new game', () => {
    const room = new FakeRoom()
    const strip = new Browser(room)
    strip.tap(life, 1)
    strip.flush()
    room.otherNewGame()
    room.values.life = 7
    // The new game has arrived here before the answer: the batch can't land on it.
    expect(strip.shown(life)).toBe(7)
    room.deliver()
    expect(room.outcomeOf(1)).toBe('unchanged')
    strip.settle()
    expect(room.values.life).toBe(7)
    expect(strip.shown(life)).toBe(7)
  })

  it('S4: taps made after the new game go out for it', () => {
    const room = new FakeRoom()
    const strip = new Browser(room)
    room.connected = false
    strip.tap(life, 1)
    room.otherNewGame()
    room.connected = true
    strip.tap(life, -1)
    expect(strip.shown(life)).toBe(9)
    strip.flush()
    expect(room.sent).toEqual([{ type: 'adjustTracker', trackerId: 'life', side: 'shared', delta: -1, gameNumber: 2 }])
    room.deliverAll()
    expect(room.values.life).toBe(9)
  })
})

describe('Undo with tracker taps', () => {
  it('fault 1: takes back taps not sent yet here, and sends nothing', () => {
    const room = new FakeRoom()
    const strip = new Browser(room)
    strip.dispatch(roll)
    room.deliverAll()
    room.values.life = TRACKER_LIMITS.max
    // The other player already got the counter to its limit, so these taps would change nothing at the room.
    strip.tap(life, -1, 2)
    strip.undo()
    expect(strip.undos()).toEqual([])
    expect(strip.taps.unsent).toEqual([])
    expect(strip.shown(life)).toBe(TRACKER_LIMITS.max)
    // The roll is still there.
    expect(room.labels()).toEqual(['roll'])
  })

  it('fault 1: tap, then another move, then Undo takes back the other move, not the taps', () => {
    const room = new FakeRoom()
    const strip = new Browser(room)
    strip.tap(life, 1)
    strip.dispatch(roll)
    strip.undo()
    room.deliverAll()
    expect(room.labels()).toEqual(['taps life'])
    expect(room.values.life).toBe(11)
  })

  it('fault 2: taps waiting on two trackers: Undo takes back only the most recently tapped, the other is sent', () => {
    const room = new FakeRoom()
    const strip = new Browser(room)
    strip.tap(life, 1, 2)
    strip.tap(score, 1, 3)
    strip.undo()
    expect(strip.taps.unsent).toEqual([batch(life, 2)])
    expect(strip.shown(score)).toBe(0)
    strip.flush()
    room.deliverAll()
    expect(room.values).toEqual({ life: 12, score: 0 })
    expect(strip.undos()).toEqual([])
  })

  it('fault 2: the most recently tapped is the one taken back, even when it was tapped first before', () => {
    const room = new FakeRoom()
    const strip = new Browser(room)
    strip.tap(life, 1)
    strip.tap(score, 1)
    strip.tap(life, 1)
    strip.undo()
    expect(strip.taps.unsent).toEqual([batch(score, 1)])
  })

  it('a sent batch not answered yet: Undo names it at once; the value shows the room\'s once the batch is answered', () => {
    const room = new FakeRoom()
    const strip = new Browser(room)
    strip.tap(life, 1, 3)
    strip.flush()
    expect(strip.shown(life)).toBe(13)
    strip.undo()
    expect(strip.kinds()).toEqual(['adjustTracker', 'undo 1'])
    // The batch and its undo are both on the way: they cancel out, so the room's value shows.
    expect(strip.shown(life)).toBe(10)
    expect(strip.pending()).toBe(true)
    room.deliver()
    strip.settle()
    // S3: the batch has landed and its undo hasn't yet. No guess at what the undo will leave: the room's value.
    expect(room.values.life).toBe(13)
    expect(strip.shown(life)).toBe(13)
    expect(strip.pending()).toBe(true)
    room.deliver()
    strip.settle()
    expect(room.values.life).toBe(10)
    expect(strip.shown(life)).toBe(10)
    expect(strip.pending()).toBe(false)
  })

  it('a named Undo of a batch that changed nothing is refused, and the roll before it stays', () => {
    const room = new FakeRoom()
    room.values.life = TRACKER_LIMITS.max - 1
    const strip = new Browser(room)
    strip.dispatch(roll)
    room.deliverAll()
    strip.tap(life, 1)
    strip.flush()
    strip.undo()
    expect(strip.undos()).toEqual([2])
    // The other player got there first, so the batch changes nothing.
    room.other('life', 1)
    strip.settle()
    expect(strip.shown(life)).toBe(TRACKER_LIMITS.max)
    room.deliverAll()
    expect(room.outcomeOf(3)).toBe('unchanged')
    strip.settle()
    // The roll was not taken back by surprise.
    expect(room.labels()).toEqual(['roll', 'other life'])
    expect(strip.shown(life)).toBe(TRACKER_LIMITS.max)
    expect(strip.pending()).toBe(false)
  })

  it('a named Undo whose connection drops before the answer: the room value is the truth', () => {
    const room = new FakeRoom()
    const strip = new Browser(room)
    strip.tap(life, 1)
    strip.flush()
    strip.undo()
    room.drop()
    strip.settle()
    expect(strip.shown(life)).toBe(10)
    expect(strip.pending()).toBe(false)
  })

  it('S2: tap, Undo, roll: all three reach the room in that order, and the Undo still happens', () => {
    const room = new FakeRoom()
    const strip = new Browser(room)
    strip.tap(life, 1)
    strip.flush()
    strip.undo()
    strip.dispatch(roll)
    expect(strip.kinds()).toEqual(['adjustTracker', 'undo 1', 'rollDice'])
    expect(strip.shown(life)).toBe(10)
    room.deliverAll()
    strip.settle()
    expect(room.labels()).toEqual(['roll'])
    expect(room.values.life).toBe(10)
    expect(strip.shown(life)).toBe(10)
  })

  it('S2: taps after a named Undo go out after it, and are not cancelled by it', () => {
    const room = new FakeRoom()
    const strip = new Browser(room)
    strip.tap(life, 1)
    strip.flush()
    strip.undo()
    strip.tap(life, 1, 2)
    expect(strip.shown(life)).toBe(12)
    strip.flush()
    expect(strip.kinds()).toEqual(['adjustTracker', 'undo 1', 'adjustTracker'])
    room.deliverAll()
    strip.settle()
    expect(room.values.life).toBe(12)
    expect(strip.shown(life)).toBe(12)
  })

  it('a sent batch older than another unanswered move: Undo names that move', () => {
    const room = new FakeRoom()
    const strip = new Browser(room)
    strip.tap(life, 1)
    strip.flush()
    strip.dispatch(roll)
    strip.undo()
    expect(strip.kinds()).toEqual(['adjustTracker', 'rollDice', 'undo 2'])
    expect(strip.shown(life)).toBe(11)
    room.deliverAll()
    expect(room.labels()).toEqual(['taps life'])
  })

  it('S1: a second Undo press while the first is on its way does nothing; once it is answered, the next press is the ordinary undo', () => {
    const room = new FakeRoom()
    const strip = new Browser(room)
    strip.dispatch(roll)
    room.deliverAll()
    strip.tap(life, 1)
    strip.flush()
    strip.undo()
    expect(strip.available()).toBe(false)
    strip.undo()
    expect(strip.undos()).toEqual([2])
    room.deliverAll()
    strip.settle()
    expect(room.labels()).toEqual(['roll'])
    expect(strip.available(true)).toBe(true)
    strip.undo()
    expect(strip.undos()).toEqual([2, undefined])
    room.deliverAll()
    expect(room.labels()).toEqual([])
  })

  it('keeps Undo held while a later action or unsent taps arrive', () => {
    const room = new FakeRoom()
    const strip = new Browser(room)
    strip.dispatch(roll)
    strip.undo()
    strip.dispatch(move)
    expect(strip.available()).toBe(false)
    strip.undo()
    expect(strip.undos()).toEqual([1])
    strip.tap(life, 1)
    expect(strip.available()).toBe(false)
    strip.undo()
    room.deliverAll()
    strip.settle()
    strip.flush()
    room.deliverAll()
    expect(room.labels()).toEqual(['move', 'taps life'])
  })

  it('S1: a bare Undo on its way holds a second press too', () => {
    const room = new FakeRoom()
    const strip = new Browser(room)
    strip.dispatch(roll)
    strip.dispatch(move)
    room.deliverAll()
    strip.undo()
    strip.undo()
    expect(strip.undos()).toEqual([undefined])
    room.deliverAll()
    strip.settle()
    expect(room.labels()).toEqual(['roll'])
  })

  it('S2: Undo is available at once after a move the room has not answered, with nothing of this seat in its history yet', () => {
    const room = new FakeRoom()
    const strip = new Browser(room)
    expect(strip.available()).toBe(false)
    strip.dispatch(roll)
    // The room's own "can undo" is still false: it hasn't seen the roll.
    expect(strip.available()).toBe(true)
    strip.undo()
    expect(strip.undos()).toEqual([1])
    room.deliverAll()
    expect(room.labels()).toEqual([])
  })

  it('S2: Undo availability: taps not sent, a waiting action, or else whatever the room says', () => {
    const room = new FakeRoom()
    const strip = new Browser(room)
    strip.tap(life, 1)
    expect(strip.available()).toBe(true)
    strip.flush()
    expect(strip.available()).toBe(true)
    room.deliverAll()
    strip.settle()
    // Answered: an ordinary undo, which the room's own answer decides.
    expect(strip.available()).toBe(false)
    expect(strip.available(true)).toBe(true)
  })

  it('otherwise Undo is the ordinary, bare undo', () => {
    const room = new FakeRoom()
    const strip = new Browser(room)
    strip.undo()
    expect(room.sent).toEqual([{ undo: true }])
    strip.tap(life, 1)
    strip.flush()
    room.deliverAll()
    strip.settle()
    strip.undo()
    expect(strip.undos()).toEqual([undefined, undefined])
    room.deliverAll()
    expect(room.values.life).toBe(10)
  })

  it('keeps Undo enabled while taps wait', () => {
    const room = new FakeRoom()
    const strip = new Browser(room)
    expect(strip.pending()).toBe(false)
    strip.tap(life, 1)
    expect(strip.pending()).toBe(true)
    strip.flush()
    expect(strip.pending()).toBe(true)
  })
})

describe('two tabs on one seat', () => {
  it('S1: a named Undo never takes back the other tab\'s move that reached the room first', () => {
    const room = new FakeRoom()
    const a = new Browser(room)
    const b = new Browser(room, room.tab('B'))
    a.tap(life, 1)
    a.flush()
    a.undo()
    expect(a.shown(life)).toBe(10)
    // Tab B on the same seat moves a card; it reaches the room between A's batch and A's Undo. The
    // move is B's first action, number 1, the same number A's Undo names: the tab tells them apart.
    room.me.deliver()
    b.dispatch(move)
    b.tab.deliverAll()
    a.settle()
    // A's batch landed and A's Undo is still on the way: A shows the room's value, not a guess.
    expect(a.shown(life)).toBe(11)
    // S1: a second press while the first Undo is on its way sends nothing, so B's move can't be taken.
    a.undo()
    expect(a.kinds()).toEqual(['adjustTracker', 'undo 1'])
    room.me.deliver()
    a.settle()
    // The room refused the Undo: the batch is no longer on top. B's move stays, and A shows the truth.
    expect(room.me.outcomeOf(2)).toBe('unchanged')
    expect(room.labels()).toEqual(['taps life', 'B move'])
    expect(room.values.life).toBe(11)
    expect(a.shown(life)).toBe(11)
    expect(a.pending()).toBe(false)
  })

  it('S1: a bare undo from the other tab can still take back this tab\'s move, as before', () => {
    const room = new FakeRoom()
    const a = new Browser(room)
    const b = new Browser(room, room.tab('B'))
    a.dispatch(roll)
    room.me.deliverAll()
    b.undo()
    expect(b.undos()).toEqual([undefined])
    b.tab.deliverAll()
    expect(room.labels()).toEqual([])
  })

  it('S1: a named Undo that arrives before the other tab\'s move takes back its batch, and the move stays', () => {
    const room = new FakeRoom()
    const a = new Browser(room)
    const b = new Browser(room, room.tab('B'))
    a.tap(life, 1)
    a.flush()
    a.undo()
    b.dispatch(move)
    room.me.deliverAll()
    b.tab.deliverAll()
    a.settle()
    expect(room.labels()).toEqual(['B move'])
    expect(room.values.life).toBe(10)
    expect(a.shown(life)).toBe(10)
  })
})

describe('marker taps', () => {
  it('batches quick taps on a counter into one adjustMarker', () => {
    const room = new FakeRoom()
    const sheet = new Browser(room)
    sheet.tap(shield, 1, 3)
    expect(sheet.shown(shield)).toBe(3)
    sheet.flush()
    expect(room.sent).toEqual([{ type: 'adjustMarker', cardId: 'c1', markerId: 'shield', delta: 3 }])
    room.deliverAll()
    sheet.settle()
    expect(sheet.shown(shield)).toBe(3)
  })

  it('marker fault 1: at 98, tap +, the other seat sends −1 first: shows the room\'s 98 as soon as the answer comes, with + free', () => {
    const room = new FakeRoom()
    room.card.markers = { shield: 98 }
    const sheet = new Browser(room)
    sheet.tap(shield, 1)
    expect(sheet.shown(shield)).toBe(99)
    sheet.flush()
    room.otherMarker('shield', 97)
    sheet.settle()
    // The other seat's change counts at once: 97 plus the waiting +1.
    expect(sheet.shown(shield)).toBe(98)
    room.deliver()
    sheet.settle()
    expect(room.marker('shield')).toBe(98)
    expect(sheet.shown(shield)).toBe(98)
    expect(sheet.shown(shield)).toBeLessThan(MARKER_LIMITS.max)
  })

  it('marker fault 1: an unrelated update that matches the target does not clear the waiting state', () => {
    const room = new FakeRoom()
    const sheet = new Browser(room)
    sheet.tap(shield, 1, 2)
    sheet.flush()
    // The other seat happens to set it to 2, the value this sheet is heading for.
    room.otherMarker('shield', 2)
    sheet.settle()
    expect(sheet.pending()).toBe(true)
    expect(sheet.shown(shield)).toBe(4)
    room.deliver()
    sheet.settle()
    expect(room.marker('shield')).toBe(4)
    expect(sheet.shown(shield)).toBe(4)
  })

  it('marker fault 2: a tag keeps its final setting when the other seat switches it meanwhile', () => {
    const room = new FakeRoom()
    const sheet = new Browser(room)
    sheet.toggle(stun)
    expect(room.sent).toEqual([{ type: 'setTag', cardId: 'c1', markerId: 'stun', on: true }])
    expect(sheet.shown(stun)).toBe(1)
    room.otherMarker('stun', 1)
    sheet.settle()
    // Tapped Off before the room answered the On: sent at once, as Off.
    sheet.toggle(stun)
    expect(room.sent.at(-1)).toEqual({ type: 'setTag', cardId: 'c1', markerId: 'stun', on: false })
    expect(sheet.shown(stun)).toBe(0)
    room.deliverAll()
    sheet.settle()
    expect(room.marker('stun')).toBe(0)
    expect(sheet.shown(stun)).toBe(0)
  })

  it('a tag switch follows the room plus unanswered switches, and sends waiting taps first', () => {
    const room = new FakeRoom()
    const sheet = new Browser(room)
    sheet.tap(shield, 1)
    sheet.toggle(stun)
    sheet.toggle(stun)
    sheet.toggle(stun)
    expect(sheet.shown(stun)).toBe(1)
    expect(sheet.kinds()).toEqual(['adjustMarker', 'setTag', 'setTag', 'setTag'])
    room.deliverAll()
    sheet.settle()
    expect(room.marker('stun')).toBe(1)
    expect(room.marker('shield')).toBe(1)
  })

  it('a tag switch that cannot be sent changes nothing', () => {
    const room = new FakeRoom()
    room.connected = false
    const sheet = new Browser(room)
    sheet.toggle(stun)
    expect(sheet.shown(stun)).toBe(0)
    expect(sheet.pending()).toBe(false)
  })

  it('marker fault 3: Undo with marker taps not sent takes them back, not the action before them', () => {
    const room = new FakeRoom()
    const sheet = new Browser(room)
    sheet.dispatch(roll)
    room.deliverAll()
    sheet.tap(shield, 1, 2)
    sheet.undo()
    expect(sheet.undos()).toEqual([])
    expect(sheet.shown(shield)).toBe(0)
    room.deliverAll()
    expect(room.labels()).toEqual(['roll'])
  })

  it('marker fault 3: Undo after a tag switch the room has not answered names it, and is refused if the switch changed nothing', () => {
    const room = new FakeRoom()
    room.card.markers = { stun: 1 }
    const sheet = new Browser(room)
    sheet.dispatch(roll)
    room.deliverAll()
    room.otherMarker('stun', 0)
    // This browser hasn't seen the other seat's Off, so it switches to Off too: a no-op at the room.
    const stale = room.card.markers
    room.card.markers = { stun: 1 }
    sheet.toggle(stun)
    room.card.markers = stale
    sheet.undo()
    expect(sheet.undos()).toEqual([2])
    room.deliverAll()
    sheet.settle()
    expect(room.labels()).toEqual(['roll', 'other stun'])
    expect(sheet.shown(stun)).toBe(0)
  })

  it('a named Undo of a tag switch: off while both are on the way, the room\'s setting once the switch is answered', () => {
    const room = new FakeRoom()
    const sheet = new Browser(room)
    sheet.toggle(stun)
    sheet.undo()
    expect(sheet.shown(stun)).toBe(0)
    room.deliver()
    sheet.settle()
    expect(room.marker('stun')).toBe(1)
    expect(sheet.shown(stun)).toBe(1)
    room.deliver()
    sheet.settle()
    expect(room.marker('stun')).toBe(0)
    expect(sheet.shown(stun)).toBe(0)
    expect(sheet.pending()).toBe(false)
  })

  it('S3: never shows a guess of what a waiting Undo will leave: at 97, +2, Undo, the other seat makes it 98 first', () => {
    const room = new FakeRoom()
    room.card.markers = { shield: 97 }
    const sheet = new Browser(room)
    sheet.tap(shield, 1, 2)
    sheet.flush()
    sheet.undo()
    room.otherMarker('shield', 98)
    sheet.settle()
    // Batch and Undo both on the way: the room's value.
    expect(sheet.shown(shield)).toBe(98)
    room.deliver()
    sheet.settle()
    // The batch took it to the limit, 99. The Undo will bring back 98, not 97: show the room's 99 until it does.
    expect(room.marker('shield')).toBe(MARKER_LIMITS.max)
    expect(sheet.shown(shield)).toBe(MARKER_LIMITS.max)
    room.deliver()
    sheet.settle()
    expect(room.marker('shield')).toBe(98)
    expect(sheet.shown(shield)).toBe(98)
  })

  it('taps on two cards\' markers and a tracker: Undo takes back only the latest', () => {
    const room = new FakeRoom()
    const sheet = new Browser(room)
    sheet.tap(life, 1)
    sheet.tap(shield, 1)
    sheet.tap(poison, 1)
    sheet.undo()
    expect(sheet.taps.unsent).toEqual([batch(life, 1), batch(shield, 1)])
  })

  it('drops waiting taps when the card is removed', () => {
    const room = new FakeRoom()
    const sheet = new Browser(room)
    sheet.tap(shield, 1)
    const state = room.state()
    delete state.cards.c1
    sheet.taps = flushTaps(sheet.taps, state, room.send)
    expect(room.sent).toEqual([])
    expect(sheet.taps.unsent).toEqual([])
  })

  it('drops waiting taps when the card becomes hidden from this player', () => {
    const room = new FakeRoom()
    const sheet = new Browser(room)
    sheet.tap(shield, 1)
    room.card.hidden = true
    sheet.settle()
    expect(sheet.taps.unsent).toEqual([])
    sheet.flush()
    expect(room.sent).toEqual([])
  })

  it('drops waiting taps when the marker type is removed, keeps them when it is renamed', () => {
    const room = new FakeRoom()
    const sheet = new Browser(room)
    sheet.tap(shield, 1)
    sheet.tap(poison, 1)
    room.markerTypes = [{ ...room.markerTypes[0], name: 'Ward' }, room.markerTypes[2]]
    sheet.flush()
    expect(room.sent).toEqual([{ type: 'adjustMarker', cardId: 'c1', markerId: 'shield', delta: 1 }])
  })

  it('keeps waiting taps when the card moves along the table, drops them when it goes back to the pool', () => {
    const room = new FakeRoom()
    const sheet = new Browser(room)
    sheet.tap(shield, 1)
    room.cardZone = 'p1.defeated'
    sheet.settle()
    expect(sheet.taps.unsent).toEqual([batch(shield, 1)])
    room.cardZone = 'pool'
    sheet.flush()
    expect(room.sent).toEqual([])
    expect(sheet.taps.unsent).toEqual([])
  })

  it('taps made on a pool card still go out', () => {
    const room = new FakeRoom()
    room.cardZone = 'pool'
    const sheet = new Browser(room)
    sheet.tap(shield, 1)
    sheet.flush()
    expect(room.sent).toEqual([{ type: 'adjustMarker', cardId: 'c1', markerId: 'shield', delta: 1 }])
  })

  it('stays within 0 and the marker limit', () => {
    const room = new FakeRoom()
    const sheet = new Browser(room)
    sheet.tap(shield, -1)
    expect(sheet.taps.unsent).toEqual([])
    room.card.markers = { shield: MARKER_LIMITS.max }
    sheet.tap(shield, 1)
    expect(sheet.taps.unsent).toEqual([])
  })
})

describe('taps in practice', () => {
  it('works with a game that answers every action at once, a named Undo included', () => {
    // Practice: applied as it is sent, so nothing is ever waiting.
    const room = new FakeRoom()
    room.me.atOnce = true
    const strip = new Browser(room)
    strip.tap(life, 1, 2)
    strip.flush()
    expect(strip.shown(life)).toBe(12)
    strip.settle()
    expect(strip.pending()).toBe(false)
    strip.undo()
    expect(strip.undos()).toEqual([undefined])
    expect(room.values.life).toBe(10)
  })
})
