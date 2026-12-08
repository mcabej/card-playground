import { describe, expect, it } from 'vitest'
import { ackAfter, takesSeq } from './acks.ts'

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
