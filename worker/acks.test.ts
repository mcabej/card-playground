import { describe, expect, it } from 'vitest'
import { ackAfter, takesSeq, undoTakes } from './acks.ts'

describe('room action answers', () => {
  it('takes the first numbered action on a new or older socket, and any unnumbered one', () => {
    expect(takesSeq(null, 1)).toBe(true)
    expect(takesSeq(undefined, 57)).toBe(true)
    expect(takesSeq({ seq: 9, changed: true }, undefined)).toBe(true)
  })

  it('refuses a repeated or older number on the same socket', () => {
    expect(takesSeq({ seq: 5, changed: true }, 6)).toBe(true)
    expect(takesSeq({ seq: 5, changed: true }, 5)).toBe(false)
    expect(takesSeq({ seq: 5, changed: false }, 4)).toBe(false)
  })

  it('records the number and whether it changed the table, refused or not', () => {
    expect(ackAfter(null, 3, true)).toEqual({ seq: 3, changed: true })
    expect(ackAfter({ seq: 3, changed: true }, 4, false)).toEqual({ seq: 4, changed: false })
  })

  it('leaves the answer alone for an unnumbered action, so an older browser sees no answers', () => {
    expect(ackAfter(undefined, undefined, true)).toBeNull()
    expect(ackAfter({ seq: 3, changed: false }, undefined, true)).toEqual({ seq: 3, changed: false })
  })
})

describe('which undo the room takes', () => {
  const mine = { by: 'p1' as const, tab: 'tab-aaaaaaaa', seq: 5 }

  it('a bare undo takes back the seat\'s latest move, whichever tab or helper made it', () => {
    expect(undoTakes(mine, 'p1', 'tab-bbbbbbbb', undefined)).toBe(true)
    expect(undoTakes({ by: 'p1' }, 'p1', undefined, undefined)).toBe(true)
    expect(undoTakes(mine, 'p2', 'tab-aaaaaaaa', undefined)).toBe(false)
    expect(undoTakes(undefined, 'p1', 'tab-aaaaaaaa', undefined)).toBe(false)
  })

  it('S1: an undo naming an action takes back only that action, made by the same tab', () => {
    expect(undoTakes(mine, 'p1', 'tab-aaaaaaaa', 5)).toBe(true)
    // Two tabs on one seat can both be at number 5.
    expect(undoTakes(mine, 'p1', 'tab-bbbbbbbb', 5)).toBe(false)
    // Something else is on top now: the named action is no longer the latest.
    expect(undoTakes(mine, 'p1', 'tab-aaaaaaaa', 4)).toBe(false)
    expect(undoTakes({ ...mine, by: 'p2' }, 'p1', 'tab-aaaaaaaa', 5)).toBe(false)
  })

  it('an undo naming an action never takes an untagged one: older history, the AI helper, a saved scenario', () => {
    expect(undoTakes({ by: 'p1' }, 'p1', 'tab-aaaaaaaa', 5)).toBe(false)
    // An older browser with no tab id can't name anything.
    expect(undoTakes(mine, 'p1', undefined, 5)).toBe(false)
  })
})
