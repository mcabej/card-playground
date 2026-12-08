import { describe, expect, it } from 'vitest'
import { MARKER_LIMITS, TRACKER_LIMITS, type Action, type CardInstance, type GameState, type MarkerType, type ZoneId } from '../../shared/game.ts'
import {
  addTap,
  flushTaps,
  hasPendingTaps,
  NO_TAPS,
  noteOther,
  settleTaps,
  shownValue,
  toggleTag,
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

/**
 * A room as this browser sees it: actions queue until `deliver` lets the room deal with the next one,
 * in order, the way the real room answers each numbered action. Undo takes back this browser's latest
 * change, as the real room's does.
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
  /** Every change in order, newest last: what Undo takes back. */
  changes: { by: 'me' | 'other'; label: string; undo: () => void }[] = []
  queue: (Action | 'undo')[] = []
  outcomes = new Map<number, ActionOutcome>()
  waiting: number[] = []
  connected = true
  lastId = 0
  sent: (Action | 'undo')[] = []

  send = (action: Action): number | null => {
    if (!this.connected) return null
    this.queue.push(action)
    this.sent.push(action)
    this.waiting.push(++this.lastId)
    return this.lastId
  }

  undo = () => {
    this.queue.push('undo')
    this.sent.push('undo')
  }

  outcomeOf = (id: number): ActionOutcome => (this.waiting.includes(id) ? 'waiting' : (this.outcomes.get(id) ?? 'unknown'))

  state(): TapState {
    return {
      trackers: Object.entries(this.values).map(([id, value]) => ({ id, name: id, scope: 'shared', start: 0, values: { shared: value } })),
      cards: { c1: structuredClone(this.card) },
      zones: { [this.cardZone]: ['c1'] } as unknown as GameState['zones'],
      markerTypes: this.markerTypes,
    }
  }

  marker(id: string) {
    return this.card.markers?.[id] ?? 0
  }

  /** A change by the other player, which reaches the room first. */
  other(id: string, delta: number, label = `other ${id}`) {
    this.applyTracker(id, delta, 'other', label)
  }

  otherMarker(markerId: string, value: number) {
    this.setMarker(markerId, value, 'other', `other ${markerId}`)
  }

  private applyTracker(id: string, delta: number, by: 'me' | 'other', label: string): boolean {
    if (!(id in this.values)) return false
    const before = this.values[id]
    const after = Math.min(TRACKER_LIMITS.max, Math.max(TRACKER_LIMITS.min, before + delta))
    if (after === before) return false
    this.values[id] = after
    this.changes.push({ by, label, undo: () => (this.values[id] = before) })
    return true
  }

  private setMarker(markerId: string, after: number, by: 'me' | 'other', label: string): boolean {
    if (this.card.hidden || !this.markerTypes.some((type) => type.id === markerId)) return false
    const before = this.marker(markerId)
    if (after === before) return false
    const put = (value: number) => (this.card.markers = { ...this.card.markers, [markerId]: value })
    put(after)
    this.changes.push({ by, label, undo: () => put(before) })
    return true
  }

  /** The room deals with the next message from this browser. */
  deliver() {
    const message = this.queue.shift()!
    if (message === 'undo') {
      const last = this.changes.at(-1)
      if (last?.by === 'me') {
        last.undo()
        this.changes.pop()
      }
      return
    }
    const id = this.waiting.shift()!
    let changed = false
    if (message.type === 'adjustTracker') changed = this.applyTracker(message.trackerId, message.delta, 'me', `taps ${message.trackerId}`)
    if (message.type === 'adjustMarker') {
      const after = Math.min(MARKER_LIMITS.max, Math.max(0, this.marker(message.markerId) + message.delta))
      changed = this.setMarker(message.markerId, after, 'me', `taps ${message.markerId}`)
    }
    if (message.type === 'setTag') changed = this.setMarker(message.markerId, message.on ? 1 : 0, 'me', `tag ${message.on ? 'on' : 'off'}`)
    if (message.type === 'rollDice') {
      this.changes.push({ by: 'me', label: 'roll', undo: () => {} })
      changed = true
    }
    this.outcomes.set(id, changed ? 'changed' : 'unchanged')
  }

  deliverAll() {
    while (this.queue.length > 0) this.deliver()
  }

  /** The connection drops: unanswered actions are unknown, and the room never got them. */
  drop() {
    this.connected = false
    for (const id of this.waiting) this.outcomes.set(id, 'unknown')
    this.waiting = []
    this.queue = []
  }
}

/** One browser's board, driven the way usePendingTaps drives the module. */
class Browser {
  taps: Taps = NO_TAPS
  room: FakeRoom
  constructor(room: FakeRoom) {
    this.room = room
  }
  tap(target: TapTarget, step: number, times = 1) {
    for (let i = 0; i < times; i++) this.taps = addTap(this.taps, this.room.state(), target, step, this.room.outcomeOf)
  }
  toggle(target: typeof stun) {
    this.taps = toggleTag(this.taps, this.room.state(), target, this.room.send, this.room.outcomeOf)
  }
  shown(target: TapTarget) {
    return shownValue(this.taps, this.room.state(), target, this.room.outcomeOf)
  }
  flush() {
    this.taps = flushTaps(this.taps, this.room.state(), this.room.send)
  }
  /** Another action through the board's dispatch: waiting taps first. */
  dispatch(action: Action) {
    this.flush()
    this.taps = noteOther(this.taps, this.room.send(action))
  }
  settle() {
    const settled = settleTaps(this.taps, this.room.outcomeOf, this.room.state())
    this.taps = settled.taps
    if (settled.undo) this.room.undo()
  }
  undo() {
    const next = undoTaps(this.taps, this.room.outcomeOf)
    this.taps = next.taps
    if (next.undo) this.room.undo()
  }
  undos() {
    return this.room.sent.filter((action) => action === 'undo').length
  }
}

const roll: Action = { type: 'rollDice', count: 1, sides: 6 }
const batch = (target: TapTarget, delta: number) => expect.objectContaining({ target, delta })

describe('tracker taps', () => {
  it('batches quick taps into one action', () => {
    const room = new FakeRoom()
    const strip = new Browser(room)
    strip.tap(life, 1, 5)
    expect(strip.shown(life)).toBe(15)
    strip.flush()
    expect(room.sent).toEqual([{ type: 'adjustTracker', trackerId: 'life', side: 'shared', delta: 5 }])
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
    expect(hasPendingTaps(strip.taps, room.outcomeOf)).toBe(false)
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
    expect(hasPendingTaps(strip.taps, room.outcomeOf)).toBe(false)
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
    expect(room.sent.map((action) => (action === 'undo' ? action : action.type))).toEqual(['adjustTracker', 'rollDice'])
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
    expect(strip.undos()).toBe(0)
    expect(strip.taps.unsent).toEqual([])
    expect(strip.shown(life)).toBe(TRACKER_LIMITS.max)
    // The roll is still there.
    expect(room.changes.map((change) => change.label)).toEqual(['roll'])
  })

  it('fault 1: tap, then another move, then Undo takes back the other move, not the taps', () => {
    const room = new FakeRoom()
    const strip = new Browser(room)
    strip.tap(life, 1)
    strip.dispatch(roll)
    strip.undo()
    room.deliverAll()
    expect(room.changes.map((change) => change.label)).toEqual(['taps life'])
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
    expect(strip.undos()).toBe(0)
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

  it('a sent batch not answered yet: Undo waits, then undoes it once the room says it changed the table', () => {
    const room = new FakeRoom()
    const strip = new Browser(room)
    strip.tap(life, 1)
    strip.flush()
    strip.undo()
    expect(strip.undos()).toBe(0)
    expect(hasPendingTaps(strip.taps, room.outcomeOf)).toBe(true)
    // A second press while waiting is the same press.
    strip.undo()
    room.deliver()
    strip.settle()
    expect(strip.undos()).toBe(1)
    room.deliverAll()
    expect(room.values.life).toBe(10)
    expect(hasPendingTaps(strip.taps, room.outcomeOf)).toBe(false)
  })

  it('a sent batch not answered yet: Undo does nothing when the room says it changed nothing', () => {
    const room = new FakeRoom()
    room.values.life = TRACKER_LIMITS.max - 1
    const strip = new Browser(room)
    strip.dispatch(roll)
    room.deliverAll()
    strip.tap(life, 1)
    strip.flush()
    strip.undo()
    // The other player got there first, so the batch changes nothing.
    room.other('life', 1)
    room.deliver()
    strip.settle()
    expect(strip.undos()).toBe(0)
    // The roll was not taken back by surprise.
    expect(room.changes.map((change) => change.label)).toEqual(['roll', 'other life'])
  })

  it('a waiting Undo does nothing when the connection drops before the answer', () => {
    const room = new FakeRoom()
    const strip = new Browser(room)
    strip.tap(life, 1)
    strip.flush()
    strip.undo()
    room.drop()
    strip.settle()
    expect(strip.undos()).toBe(0)
    expect(strip.taps.undoAfter).toBeNull()
  })

  it('a waiting Undo is dropped when the player sends another move meanwhile', () => {
    const room = new FakeRoom()
    const strip = new Browser(room)
    strip.tap(life, 1)
    strip.flush()
    strip.undo()
    strip.dispatch(roll)
    expect(strip.taps.undoAfter).toBeNull()
  })

  it('otherwise Undo is the ordinary undo', () => {
    const room = new FakeRoom()
    const strip = new Browser(room)
    strip.undo()
    expect(room.sent).toEqual(['undo'])
    strip.tap(life, 1)
    strip.flush()
    room.deliverAll()
    strip.settle()
    strip.undo()
    room.deliverAll()
    expect(room.values.life).toBe(10)
  })

  it('a sent batch older than another unanswered move: Undo is the ordinary undo, for that move', () => {
    const room = new FakeRoom()
    const strip = new Browser(room)
    strip.tap(life, 1)
    strip.flush()
    strip.dispatch(roll)
    strip.undo()
    expect(room.sent.at(-1)).toBe('undo')
  })

  it('keeps Undo enabled while taps wait', () => {
    const room = new FakeRoom()
    const strip = new Browser(room)
    expect(hasPendingTaps(strip.taps, room.outcomeOf)).toBe(false)
    strip.tap(life, 1)
    expect(hasPendingTaps(strip.taps, room.outcomeOf)).toBe(true)
    strip.flush()
    expect(hasPendingTaps(strip.taps, room.outcomeOf)).toBe(true)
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
    expect(hasPendingTaps(sheet.taps, room.outcomeOf)).toBe(true)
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
    expect(room.sent.map((action) => (action === 'undo' ? action : action.type))).toEqual(['adjustMarker', 'setTag', 'setTag', 'setTag'])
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
    expect(hasPendingTaps(sheet.taps, room.outcomeOf)).toBe(false)
  })

  it('marker fault 3: Undo with marker taps not sent takes them back, not the action before them', () => {
    const room = new FakeRoom()
    const sheet = new Browser(room)
    sheet.dispatch(roll)
    room.deliverAll()
    sheet.tap(shield, 1, 2)
    sheet.undo()
    expect(sheet.undos()).toBe(0)
    expect(sheet.shown(shield)).toBe(0)
    room.deliverAll()
    expect(room.changes.map((change) => change.label)).toEqual(['roll'])
  })

  it('marker fault 3: Undo after a tag switch the room has not answered waits for it', () => {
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
    room.deliver()
    sheet.settle()
    expect(sheet.undos()).toBe(0)
    expect(room.changes.map((change) => change.label)).toEqual(['roll', 'other stun'])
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
  it('works with a game that answers every action at once', () => {
    // Practice: applied as it is sent, so nothing is ever waiting.
    const room = new FakeRoom()
    const send = room.send
    room.send = (action) => {
      const id = send(action)
      room.deliverAll()
      return id
    }
    const strip = new Browser(room)
    strip.tap(life, 1, 2)
    strip.flush()
    expect(strip.shown(life)).toBe(12)
    strip.settle()
    expect(hasPendingTaps(strip.taps, room.outcomeOf)).toBe(false)
    strip.undo()
    room.deliverAll()
    expect(room.values.life).toBe(10)
  })
})
