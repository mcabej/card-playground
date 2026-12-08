import { describe, expect, it } from 'vitest'
import {
  answer,
  begin,
  busyOf,
  clearResult,
  errorOf,
  giveUp,
  NO_ANSWER,
  NO_REQUESTS,
  refuse,
  settle,
  WAIT_FOR_LAST,
} from './scenarioRequests.ts'

describe('saved scenario requests', () => {
  it('number each request, clear the last result when one starts, and settle it by its own answer', () => {
    const first = begin(NO_REQUESTS)
    expect(first.id).toBe(1)
    expect(busyOf(first.requests)).toBe(true)
    const answered = answer(first.requests, { request: 1, ok: true, message: 'Saved "A".' })
    expect(answered.result).toEqual({ id: 1, ok: true, message: 'Saved "A".' })
    expect(busyOf(answered)).toBe(false)
    expect(errorOf(answered)).toBeNull()
    const second = begin(answered)
    expect(second.id).toBe(2)
    expect(second.requests.result).toBeNull()
  })

  it('refuse a second request while one is out, without losing the first', () => {
    const { requests } = begin(NO_REQUESTS)
    const refused = refuse(requests, WAIT_FOR_LAST)
    expect(refused.waiting).toBe(1)
    expect(refused.result).toMatchObject({ ok: false, message: WAIT_FOR_LAST })
    expect(errorOf(refused)).toBe(WAIT_FOR_LAST)
    // The first one's answer still lands.
    expect(answer(refused, { request: 1, ok: true, message: 'Loaded "A".' }).result).toEqual({ id: 1, ok: true, message: 'Loaded "A".' })
  })

  it('give up on a request the room never answers, or whose socket dropped, and say so', () => {
    const { requests, id } = begin(NO_REQUESTS)
    const gaveUp = giveUp(requests, id)
    expect(gaveUp.result).toEqual({ id, ok: false, message: NO_ANSWER })
    expect(busyOf(gaveUp)).toBe(false)
    expect(errorOf(gaveUp)).toBe(NO_ANSWER)
    // A timer for a request that was answered meanwhile changes nothing.
    const answered = answer(requests, { request: id, ok: true, message: 'Done' })
    expect(giveUp(answered, id)).toBe(answered)
    expect(giveUp(NO_REQUESTS, null)).toBe(NO_REQUESTS)
  })

  it('ignore a late answer to an older request, and one with no number', () => {
    const old = begin(NO_REQUESTS)
    const newer = begin(giveUp(old.requests, old.id))
    expect(answer(newer.requests, { request: old.id, ok: false, message: 'Late' })).toBe(newer.requests)
    expect(answer(newer.requests, { ok: true, message: 'Unnumbered' })).toBe(newer.requests)
    expect(answer(NO_REQUESTS, { request: 1, ok: true, message: 'Nobody asked' })).toBe(NO_REQUESTS)
  })

  it('settle at once in practice mode, and a refusal gets its own number', () => {
    const done = settle(NO_REQUESTS, true, 'Saved "A".')
    expect(done.id).toBe(1)
    expect(done.requests.result).toEqual({ id: 1, ok: true, message: 'Saved "A".' })
    expect(busyOf(done.requests)).toBe(false)
    const refused = refuse(done.requests, 'Give the scenario a name.')
    expect(refused.result).toEqual({ id: 2, ok: false, message: 'Give the scenario a name.' })
    expect(clearResult(refused).result).toBeNull()
  })
})
