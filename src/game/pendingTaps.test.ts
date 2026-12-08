import { describe, expect, it } from 'vitest'
import { TRACKER_LIMITS, type Action, type Tracker } from '../../shared/game.ts'
import { addTap, flushTaps, hasPendingTaps, NO_TAPS, noteOther, settleTaps, shownValue, undoTaps, type Taps } from './pendingTaps.ts'
import type { ActionOutcome } from './useLocalGame.ts'

/**
 * A room as this browser sees it: actions queue until `deliver` lets the room deal with the next one,
 * in order, the way the real room answers each numbered action. Undo takes back this browser's latest
 * change, as the real room's does.
 */
class FakeRoom {
  values: Record<string, number> = { life: 10, score: 0 }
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

  trackers(): Tracker[] {
    return Object.entries(this.values).map(([id, value]) => ({ id, name: id, scope: 'shared', start: 0, values: { shared: value } }))
  }

  tracker(id: string) {
    return this.trackers().find((tracker) => tracker.id === id)!
  }

  /** A change by the other player, which reaches the room first. */
  other(id: string, delta: number, label = `other ${id}`) {
    this.apply(id, delta, 'other', label)
  }

  roll() {
    this.changes.push({ by: 'me', label: 'roll', undo: () => {} })
  }

  private apply(id: string, delta: number, by: 'me' | 'other', label: string): boolean {
    const before = this.values[id]
    const after = Math.min(TRACKER_LIMITS.max, Math.max(TRACKER_LIMITS.min, before + delta))
    if (after === before) return false
    this.values[id] = after
    this.changes.push({ by, label, undo: () => (this.values[id] = before) })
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
    if (message.type === 'adjustTracker') changed = this.apply(message.trackerId, message.delta, 'me', `taps ${message.trackerId}`)
    if (message.type === 'rollDice') {
      this.roll()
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

/** One browser's strip, driven the way TableStrip drives the module. */
class Strip {
  taps: Taps = NO_TAPS
  room: FakeRoom
  constructor(room: FakeRoom) {
    this.room = room
  }
  tap(id: string, step: number, times = 1) {
    for (let i = 0; i < times; i++) this.taps = addTap(this.taps, this.room.tracker(id), 'shared', step, this.room.outcomeOf)
  }
  shown(id: string) {
    return shownValue(this.taps, this.room.tracker(id), 'shared', this.room.outcomeOf)
  }
  flush() {
    this.taps = flushTaps(this.taps, this.room.trackers(), this.room.send)
  }
  /** Another action through the board's dispatch: waiting taps first. */
  dispatch(action: Action) {
    this.flush()
    this.taps = noteOther(this.taps, this.room.send(action))
  }
  settle() {
    const settled = settleTaps(this.taps, this.room.outcomeOf, this.room.trackers())
    this.taps = settled.taps
    if (settled.undo) this.room.undo()
  }
  undo() {
    const next = undoTaps(this.taps, this.room.outcomeOf)
    this.taps = next.taps
    if (next.undo) this.room.undo()
  }
}

const roll: Action = { type: 'rollDice', count: 1, sides: 6 }

describe('tracker taps', () => {
  it('batches quick taps into one action', () => {
    const room = new FakeRoom()
    const strip = new Strip(room)
    strip.tap('life', 1, 5)
    expect(strip.shown('life')).toBe(15)
    strip.flush()
    expect(room.sent).toEqual([{ type: 'adjustTracker', trackerId: 'life', side: 'shared', delta: 5 }])
    room.deliverAll()
    strip.settle()
    expect(room.values.life).toBe(15)
    expect(strip.shown('life')).toBe(15)
    expect(strip.taps.sent).toEqual([])
  })

  it('fault 3: keeps adding a sent batch until the room answers it, not when another state arrives', () => {
    const room = new FakeRoom()
    const strip = new Strip(room)
    strip.tap('life', 1)
    strip.flush()
    // Both players tap + from 10; the other player's update reaches this browser first.
    room.other('life', 1)
    strip.settle()
    expect(strip.shown('life')).toBe(12)
    room.deliver()
    strip.settle()
    expect(room.values.life).toBe(12)
    expect(strip.shown('life')).toBe(12)
  })

  it('fault 3: never drops an accepted change on a timer: only the answer settles it', () => {
    const room = new FakeRoom()
    const strip = new Strip(room)
    strip.tap('life', 1)
    strip.flush()
    // However long the room takes, settling without its answer changes nothing.
    for (let i = 0; i < 10; i++) strip.settle()
    expect(strip.shown('life')).toBe(11)
    room.deliver()
    strip.settle()
    expect(strip.shown('life')).toBe(11)
  })

  it('shows a refused batch going back once the room says it changed nothing', () => {
    const room = new FakeRoom()
    room.values.life = TRACKER_LIMITS.max - 1
    const strip = new Strip(room)
    strip.tap('life', 1)
    strip.flush()
    room.other('life', 1)
    strip.settle()
    expect(strip.shown('life')).toBe(TRACKER_LIMITS.max)
    room.deliver()
    expect(room.outcomeOf(1)).toBe('unchanged')
    strip.settle()
    expect(strip.shown('life')).toBe(TRACKER_LIMITS.max)
    expect(hasPendingTaps(strip.taps, room.outcomeOf)).toBe(false)
  })

  it('measures new taps from where the sent ones will land, so a − at the limit counts', () => {
    const room = new FakeRoom()
    room.values.life = TRACKER_LIMITS.max - 1
    const strip = new Strip(room)
    strip.tap('life', 1)
    strip.flush()
    room.other('life', 1)
    strip.tap('life', -1)
    expect(strip.shown('life')).toBe(TRACKER_LIMITS.max - 1)
    room.deliver()
    strip.flush()
    room.deliver()
    strip.settle()
    expect(room.values.life).toBe(TRACKER_LIMITS.max - 1)
  })

  it('fault 4: a batch that could not be sent stays waiting and goes out after reconnecting', () => {
    const room = new FakeRoom()
    const strip = new Strip(room)
    room.connected = false
    strip.tap('life', 1, 3)
    strip.flush()
    expect(room.sent).toEqual([])
    expect(strip.taps.unsent).toEqual([{ trackerId: 'life', side: 'shared', delta: 3 }])
    expect(strip.shown('life')).toBe(13)
    room.connected = true
    strip.flush()
    room.deliverAll()
    strip.settle()
    expect(room.values.life).toBe(13)
    expect(strip.shown('life')).toBe(13)
  })

  it('fault 4: when one batch cannot be sent, the later ones wait too, in order', () => {
    const room = new FakeRoom()
    const strip = new Strip(room)
    strip.tap('life', 1)
    strip.tap('score', 1)
    let calls = 0
    strip.taps = flushTaps(strip.taps, room.trackers(), (action) => (calls++ === 0 ? null : room.send(action)))
    expect(calls).toBe(1)
    expect(strip.taps.unsent.map((batch) => batch.trackerId)).toEqual(['life', 'score'])
  })

  it('drops a sent batch whose connection dropped before the answer: the room value is the truth', () => {
    const room = new FakeRoom()
    const strip = new Strip(room)
    strip.tap('life', 1)
    strip.flush()
    room.drop()
    strip.settle()
    expect(strip.shown('life')).toBe(10)
    expect(hasPendingTaps(strip.taps, room.outcomeOf)).toBe(false)
  })

  it('drops taps on a tracker that has gone', () => {
    const room = new FakeRoom()
    const strip = new Strip(room)
    strip.tap('score', 1)
    delete room.values.score
    strip.settle()
    expect(strip.taps.unsent).toEqual([])
  })

  it('sends waiting taps before any other action, in the order the player made them', () => {
    const room = new FakeRoom()
    const strip = new Strip(room)
    strip.tap('life', 1)
    strip.dispatch(roll)
    expect(room.sent.map((action) => (action === 'undo' ? action : action.type))).toEqual(['adjustTracker', 'rollDice'])
  })
})

describe('Undo with tracker taps', () => {
  it('fault 1: takes back taps not sent yet here, and sends nothing', () => {
    const room = new FakeRoom()
    const strip = new Strip(room)
    strip.dispatch(roll)
    room.deliverAll()
    room.values.life = TRACKER_LIMITS.max
    // The other player already got the counter to its limit, so these taps would change nothing at the room.
    strip.tap('life', -1, 2)
    strip.undo()
    expect(room.sent.filter((action) => action === 'undo')).toEqual([])
    expect(strip.taps.unsent).toEqual([])
    expect(strip.shown('life')).toBe(TRACKER_LIMITS.max)
    // The roll is still there.
    expect(room.changes.map((change) => change.label)).toEqual(['roll'])
  })

  it('fault 1: tap, then another move, then Undo takes back the other move, not the taps', () => {
    const room = new FakeRoom()
    const strip = new Strip(room)
    strip.tap('life', 1)
    strip.dispatch(roll)
    strip.undo()
    room.deliverAll()
    expect(room.changes.map((change) => change.label)).toEqual(['taps life'])
    expect(room.values.life).toBe(11)
  })

  it('fault 2: taps waiting on two trackers: Undo takes back only the most recently tapped, the other is sent', () => {
    const room = new FakeRoom()
    const strip = new Strip(room)
    strip.tap('life', 1, 2)
    strip.tap('score', 1, 3)
    strip.undo()
    expect(strip.taps.unsent).toEqual([{ trackerId: 'life', side: 'shared', delta: 2 }])
    expect(strip.shown('score')).toBe(0)
    strip.flush()
    room.deliverAll()
    expect(room.values).toEqual({ life: 12, score: 0 })
    expect(room.sent.filter((action) => action === 'undo')).toEqual([])
  })

  it('fault 2: the most recently tapped is the one taken back, even when it was tapped first before', () => {
    const room = new FakeRoom()
    const strip = new Strip(room)
    strip.tap('life', 1)
    strip.tap('score', 1)
    strip.tap('life', 1)
    strip.undo()
    expect(strip.taps.unsent).toEqual([{ trackerId: 'score', side: 'shared', delta: 1 }])
  })

  it('a sent batch not answered yet: Undo waits, then undoes it once the room says it changed the table', () => {
    const room = new FakeRoom()
    const strip = new Strip(room)
    strip.tap('life', 1)
    strip.flush()
    strip.undo()
    expect(room.sent.filter((action) => action === 'undo')).toEqual([])
    expect(hasPendingTaps(strip.taps, room.outcomeOf)).toBe(true)
    // A second press while waiting is the same press.
    strip.undo()
    room.deliver()
    strip.settle()
    expect(room.sent.filter((action) => action === 'undo')).toEqual(['undo'])
    room.deliverAll()
    expect(room.values.life).toBe(10)
    expect(hasPendingTaps(strip.taps, room.outcomeOf)).toBe(false)
  })

  it('a sent batch not answered yet: Undo does nothing when the room says it changed nothing', () => {
    const room = new FakeRoom()
    room.values.life = TRACKER_LIMITS.max - 1
    const strip = new Strip(room)
    strip.dispatch(roll)
    room.deliverAll()
    strip.tap('life', 1)
    strip.flush()
    strip.undo()
    // The other player got there first, so the batch changes nothing.
    room.other('life', 1)
    room.deliver()
    strip.settle()
    expect(room.sent.filter((action) => action === 'undo')).toEqual([])
    // The roll was not taken back by surprise.
    expect(room.changes.map((change) => change.label)).toEqual(['roll', 'other life'])
  })

  it('a waiting Undo does nothing when the connection drops before the answer', () => {
    const room = new FakeRoom()
    const strip = new Strip(room)
    strip.tap('life', 1)
    strip.flush()
    strip.undo()
    room.drop()
    strip.settle()
    expect(room.sent.filter((action) => action === 'undo')).toEqual([])
    expect(strip.taps.undoAfter).toBeNull()
  })

  it('a waiting Undo is dropped when the player sends another move meanwhile', () => {
    const room = new FakeRoom()
    const strip = new Strip(room)
    strip.tap('life', 1)
    strip.flush()
    strip.undo()
    strip.dispatch(roll)
    expect(strip.taps.undoAfter).toBeNull()
  })

  it('otherwise Undo is the ordinary undo', () => {
    const room = new FakeRoom()
    const strip = new Strip(room)
    strip.undo()
    expect(room.sent).toEqual(['undo'])
    strip.tap('life', 1)
    strip.flush()
    room.deliverAll()
    strip.settle()
    strip.undo()
    room.deliverAll()
    expect(room.values.life).toBe(10)
  })

  it('a sent batch older than another unanswered move: Undo is the ordinary undo, for that move', () => {
    const room = new FakeRoom()
    const strip = new Strip(room)
    strip.tap('life', 1)
    strip.flush()
    strip.dispatch(roll)
    strip.undo()
    expect(room.sent.at(-1)).toBe('undo')
  })

  it('keeps Undo enabled while taps wait', () => {
    const room = new FakeRoom()
    const strip = new Strip(room)
    expect(hasPendingTaps(strip.taps, room.outcomeOf)).toBe(false)
    strip.tap('life', 1)
    expect(hasPendingTaps(strip.taps, room.outcomeOf)).toBe(true)
    strip.flush()
    expect(hasPendingTaps(strip.taps, room.outcomeOf)).toBe(true)
  })
})

describe('tracker taps in practice', () => {
  it('works with a game that answers every action at once', () => {
    // Practice: applied as it is sent, so nothing is ever waiting.
    const room = new FakeRoom()
    const send = room.send
    room.send = (action) => {
      const id = send(action)
      room.deliverAll()
      return id
    }
    const strip = new Strip(room)
    strip.tap('life', 1, 2)
    strip.flush()
    expect(strip.shown('life')).toBe(12)
    strip.settle()
    expect(hasPendingTaps(strip.taps, room.outcomeOf)).toBe(false)
    strip.undo()
    room.deliverAll()
    expect(room.values.life).toBe(10)
  })
})
