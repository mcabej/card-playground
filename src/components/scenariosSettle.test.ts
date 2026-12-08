import { describe, expect, it } from 'vitest'
import { outcomeOf, settle, waitingFor } from './scenariosSettle.ts'

const result = (id: number, ok: boolean, message = ok ? 'Done.' : 'No.') => ({ id, ok, message })

describe('outcomeOf', () => {
  it('waits for the result with its own number', () => {
    const waiting = waitingFor(4, result(3, false))
    expect(outcomeOf(waiting, null)).toBeNull()
    // An old refusal is never this request's outcome.
    expect(outcomeOf(waiting, result(3, false))).toBeNull()
    expect(outcomeOf(waiting, result(4, false, 'The room did not answer.'))).toEqual(result(4, false, 'The room did not answer.'))
    expect(outcomeOf(waiting, result(4, true, 'Saved "A".'))).toEqual(result(4, true, 'Saved "A".'))
  })

  it('reads a refusal made before sending from the newer result', () => {
    const waiting = waitingFor(null, result(3, true))
    expect(waiting).toEqual({ kind: 'refused', after: 3 })
    expect(outcomeOf(waiting, result(4, false, 'Taken.'))).toEqual(result(4, false, 'Taken.'))
  })

  it('changes nothing for a call ignored while another request waited', () => {
    // The hook leaves result alone (null while a request waits), so there is no newer one.
    const outcome = outcomeOf(waitingFor(null, null), null)!
    expect(outcome.ok).toBe(false)
    expect(settle({ what: 'load', id: 'sc-a' }, outcome)).toEqual({ message: null, close: false, newName: false, endRename: false })
    expect(settle({ what: 'save' }, outcome).newName).toBe(false)
  })

  it('takes no newer result for something done at once as success', () => {
    expect(outcomeOf({ kind: 'now', after: 3 }, null)).toEqual({ ok: true, message: '' })
    expect(outcomeOf({ kind: 'now', after: 3 }, result(3, false))).toEqual({ ok: true, message: '' })
    expect(outcomeOf({ kind: 'now', after: null }, result(1, false))).toEqual(result(1, false))
  })

  it('takes the next result for a request started before the sheet opened', () => {
    const waiting = { kind: 'earlier', after: null } as const
    expect(outcomeOf(waiting, null)).toBeNull()
    expect(outcomeOf(waiting, result(7, true, 'Loaded "B".'))).toEqual(result(7, true, 'Loaded "B".'))
  })
})

describe('settle', () => {
  it('keeps the name on a refused save and starts afresh on a saved one', () => {
    expect(settle({ what: 'save' }, { ok: false, message: 'Taken.' })).toMatchObject({
      newName: false,
      message: { at: 'save', kind: 'error', text: 'Taken.' },
    })
    expect(settle({ what: 'save' }, { ok: true, message: 'Saved "A".' })).toMatchObject({
      newName: true,
      message: { at: 'save', kind: 'done', text: 'Saved "A".' },
    })
  })

  it('closes only after a load that worked', () => {
    expect(settle({ what: 'load', id: 'sc-a' }, { ok: true, message: 'Loaded.' }).close).toBe(true)
    expect(settle({ what: 'file' }, { ok: true, message: '' }).close).toBe(true)
    const refused = settle({ what: 'load', id: 'sc-a' }, { ok: false, message: 'The room did not answer.' })
    expect(refused.close).toBe(false)
    expect(refused.message).toEqual({ at: { id: 'sc-a' }, kind: 'error', text: 'The room did not answer.' })
  })

  it('keeps the rename box open until the rename is in', () => {
    expect(settle({ what: 'rename', id: 'sc-a' }, { ok: false, message: 'Taken.' }).endRename).toBe(false)
    expect(settle({ what: 'rename', id: 'sc-a' }, { ok: true, message: 'Renamed.' }).endRename).toBe(true)
  })

  it('shows a delete under the list, as its row is gone', () => {
    expect(settle({ what: 'delete', id: 'sc-a' }, { ok: true, message: 'Deleted "A".' }).message?.at).toBe('list')
    expect(settle({ what: 'delete', id: 'sc-a' }, { ok: false, message: 'Gone.' }).message?.at).toEqual({ id: 'sc-a' })
  })

  it('shows the outcome of an earlier request at the top, and never closes for it', () => {
    const done = settle({ what: 'earlier' }, { ok: true, message: 'Loaded "B".' })
    expect(done).toMatchObject({ close: false, message: { at: 'top', kind: 'done', text: 'Loaded "B".' } })
    expect(settle({ what: 'earlier' }, { ok: false, message: 'No answer.' }).message?.at).toBe('top')
  })

  it('names the downloaded file', () => {
    expect(settle({ what: 'download', id: 'sc-a', file: 'a.scenario.json' }, { ok: true, message: '' }).message?.text).toBe(
      'Downloaded as a.scenario.json.',
    )
  })
})
