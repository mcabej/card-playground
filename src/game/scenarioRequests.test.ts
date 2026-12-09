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
  startRequest,
} from './scenarioRequests.ts'
import { MAX_SENT_SCENARIO_NAME, type SavedScenarioInfo } from '../../shared/savedScenarios.ts'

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

describe('startRequest', () => {
  const list: SavedScenarioInfo[] = [{ id: 'sc-abcdefgh1234', name: 'Opening', savedAt: 1, by: 'p1' }]
  const id = list[0].id
  const padded = 'Act' + '\u00a0'.repeat(MAX_SENT_SCENARIO_NAME + 1) + 'Two'

  it('sends the cleaned name on save and rename, however the typed one was padded', () => {
    const save = startRequest(NO_REQUESTS, list, { type: 'save', name: padded })
    expect(save.message).toEqual({ type: 'saveScenario', name: 'Act Two', request: 1 })
    expect(save.id).toBe(1)
    expect(busyOf(save.requests)).toBe(true)
    const rename = startRequest(NO_REQUESTS, list, { type: 'rename', id, name: padded })
    expect(rename.message).toEqual({ type: 'renameSavedScenario', id, name: 'Act Two', request: 1 })
    // Every name sent fits what the room reads.
    expect(save.message!.type === 'saveScenario' && save.message!.name.length).toBeLessThanOrEqual(MAX_SENT_SCENARIO_NAME)
  })

  it('numbers loads and deletes', () => {
    expect(startRequest(NO_REQUESTS, list, { type: 'load', id }).message).toEqual({ type: 'loadSavedScenario', id, request: 1 })
    expect(startRequest(NO_REQUESTS, list, { type: 'remove', id }).message).toEqual({ type: 'deleteSavedScenario', id, request: 1 })
  })

  it('sends the name the player confirmed with a load or delete', () => {
    expect(startRequest(NO_REQUESTS, list, { type: 'load', id, name: 'Opening' }).message).toEqual({ type: 'loadSavedScenario', id, name: 'Opening', request: 1 })
    expect(startRequest(NO_REQUESTS, list, { type: 'remove', id, name: 'Opening' }).message).toEqual({ type: 'deleteSavedScenario', id, name: 'Opening', request: 1 })
  })

  it('refuses a load or delete of a scenario renamed since it was confirmed, before sending', () => {
    const started = startRequest(NO_REQUESTS, list, { type: 'remove', id, name: 'Final' })
    expect(started.message).toBeNull()
    expect(started.requests.result).toMatchObject({ ok: false, message: '"Final" is now called "Opening". Tap Delete again if you still want to.' })
  })

  it('refuses a load or delete when the rename changed only the case, as the room does', () => {
    const started = startRequest(NO_REQUESTS, list, { type: 'remove', id, name: 'OPENING' })
    expect(started.message).toBeNull()
    expect(started.requests.result).toMatchObject({ ok: false, message: '"OPENING" is now called "Opening". Tap Delete again if you still want to.' })
  })

  it('refuses a bad name before sending, saying why in result', () => {
    for (const call of [{ type: 'save', name: ' ' }, { type: 'save', name: 'opening' }, { type: 'rename', id, name: '' }] as const) {
      const started = startRequest(NO_REQUESTS, list, call)
      expect(started.message).toBeNull()
      expect(started.id).toBeNull()
      expect(started.requests.result).toMatchObject({ ok: false })
      expect(busyOf(started.requests)).toBe(false)
    }
  })

  it('sends nothing while a request waits, and leaves its result alone', () => {
    const first = startRequest(NO_REQUESTS, list, { type: 'load', id })
    const second = startRequest(first.requests, list, { type: 'save', name: '' })
    expect(second).toEqual({ requests: first.requests, id: null, message: null })
    expect(second.requests.result).toBeNull()
    // The first one's answer still lands as its own.
    expect(answer(second.requests, { request: 1, ok: true, message: 'Loaded "Opening".' }).result).toEqual({ id: 1, ok: true, message: 'Loaded "Opening".' })
  })
})
