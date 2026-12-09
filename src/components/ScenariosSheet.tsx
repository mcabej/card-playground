import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { cleanScenarioName, type GameState, type Seat } from '../../shared/game.ts'
import { MAX_SAVED_SCENARIOS, sameConfirmedName, SCENARIO_NAME_MAX, type SavedScenarioInfo } from '../../shared/savedScenarios.ts'
import { MAX_SCENARIO_FILE_LENGTH, parseScenarioFile, scenarioFileName, type Scenario } from '../../shared/scenario.ts'
import type { SavedScenarios } from '../game/savedScenarios.ts'
import type { ActionOutcome } from '../game/useLocalGame.ts'
import { outcomeOf as outcomeFor, settle, waitingFor, type Asked, type Message, type Pending, type Where } from './scenariosSettle.ts'

interface Props {
  scenarios: SavedScenarios
  /** What became of an action (GameApi.outcomeOf): a file load is one, and closes the sheet only once the table changed. */
  outcomeOf: (id: number) => ActionOutcome
  /** This player's view, for the suggested name and the players' names. */
  state: GameState
  seat: Seat
  onClose: () => void
}

/**
 * The one second step open at a time. A saved scenario's keeps the name it showed, so a rename by
 * the other player meanwhile closes it instead of loading or deleting under a name nobody read.
 */
type Confirm = { kind: 'load' | 'delete'; id: string; name: string } | { kind: 'file'; scenario: Scenario }

/**
 * Bytes a file may have before it is read at all. The parser counts characters, and one character
 * can be up to 4 bytes in UTF-8, so this never refuses a file the parser would take.
 */
const MAX_FILE_BYTES = MAX_SCENARIO_FILE_LENGTH * 4
export const SAVE_LOAD_TITLE = 'Save or load table'

/** Save the whole table under a name and bring it back later, for both players. */
export function ScenariosSheet({ scenarios, outcomeOf, state, seat, onClose }: Props) {
  const { list, busy, result } = scenarios
  // A room never sends a scenario to a browser, so only practice mode can download one.
  const inRoom = scenarios.exportFile === null
  const full = list.length >= MAX_SAVED_SCENARIOS
  const [name, setName] = useState(() => suggestName(state, list))
  // Opened while a request from before is still out (the sheet was closed meanwhile): show how it ends.
  const [pending, setPending] = useState<Pending | null>(() =>
    busy ? { asked: { what: 'earlier' }, waiting: { kind: 'earlier', after: result?.id ?? null } } : null,
  )
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  const [message, setMessage] = useState<Message | null>(null)
  const [closing, setClosing] = useState(false)
  // Set in the tap itself, so a second tap before the next render sends nothing.
  const inFlight = useRef(false)
  // Only the latest step may open a confirmation: a later file pick, confirmation, rename box or
  // request makes a file read still under way stale.
  const stepCount = useRef(0)
  // Only the latest file pick may clear the file input, which an older read would otherwise empty under it.
  const pickCount = useRef(0)
  const now = useNow()

  // The other player can delete or rename a scenario that is open here.
  if (renaming && !list.some((saved) => saved.id === renaming.id)) setRenaming(null)
  if (confirm && confirm.kind !== 'file') {
    const row = list.find((saved) => saved.id === confirm.id)
    if (!row || !sameConfirmedName(row.name, confirm.name)) {
      setConfirm(null)
      setMessage(
        row
          ? { at: { id: row.id }, kind: 'error', text: `"${confirm.name}" was renamed meanwhile. Tap ${confirm.kind === 'load' ? 'Load' : 'Delete'} again if you still want to.` }
          : { at: 'list', kind: 'error', text: `"${confirm.name}" was deleted meanwhile.` },
      )
    }
  }

  // Ends what the sheet waits for, only on the hook's result for it.
  if (pending) {
    const { waiting } = pending
    const outcome = outcomeFor(waiting, result, waiting.kind === 'action' ? outcomeOf(waiting.id) : undefined)
    if (outcome) {
      // Newer typing since the request went out is kept.
      const settled = settle(pending.asked, outcome, { name, renaming })
      setPending(null)
      setMessage(settled.message)
      if (settled.newName) setName(suggestName(state, list))
      if (settled.endRename) setRenaming(null)
      if (settled.close) setClosing(true)
    }
  }

  // After every commit, not on a change of `pending`: one that settles in the render it starts in
  // goes from null to null.
  useEffect(() => {
    if (!pending) inFlight.current = false
  })

  useEffect(() => {
    if (closing) onClose()
  }, [closing, onClose])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  /**
   * Sends one request and waits for its own result. Nothing else is sent until it ends. A file load
   * (`action`) waits for the room's answer to its action instead.
   */
  const start = (asked: Asked, send: () => number | null | void, action = false) => {
    if (inFlight.current || busy) return
    inFlight.current = true
    stepCount.current++
    setMessage(null)
    setConfirm(null)
    const before = result
    const id = send()
    setPending({
      asked,
      waiting:
        // A void call (a download) has no number: it is done by the next render.
        id === undefined
          ? { kind: 'now', after: before?.id ?? null }
          : action && id !== null
            ? { kind: 'action', id }
            : waitingFor(id, before),
    })
  }

  /** Opens a second step, which a file read still under way may no longer replace. */
  const ask = (next: Confirm) => {
    stepCount.current++
    setMessage(null)
    setRenaming(null)
    setConfirm(next)
  }

  const save = (event: FormEvent) => {
    event.preventDefault()
    start({ what: 'save', name }, () => scenarios.save(name))
  }

  const rename = (event: FormEvent) => {
    event.preventDefault()
    if (!renaming) return
    const current = list.find((saved) => saved.id === renaming.id)
    if (cleanScenarioName(renaming.name) === current?.name) return setRenaming(null)
    start({ what: 'rename', id: renaming.id, name: renaming.name }, () => scenarios.rename(renaming.id, renaming.name))
  }

  const pickFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.target
    const pick = ++pickCount.current
    const step = ++stepCount.current
    // A later pick or a confirmation opened meanwhile wins: this read then shows nothing.
    const show = (next: () => void) => step === stepCount.current && next()
    setConfirm((open) => (open?.kind === 'file' ? null : open))
    setMessage(null)
    try {
      const file = input.files?.[0]
      if (!file) return
      if (file.size > MAX_FILE_BYTES) {
        return show(() => setMessage({ at: 'file', kind: 'error', text: 'This file is too big to be a scenario.' }))
      }
      let text: string
      try {
        text = await file.text()
      } catch {
        return show(() => setMessage({ at: 'file', kind: 'error', text: 'This file could not be read.' }))
      }
      const read = parseScenarioFile(text)
      if (!read.ok) return show(() => setMessage({ at: 'file', kind: 'error', text: `${read.error}.` }))
      show(() => {
        setRenaming(null)
        setConfirm({ kind: 'file', scenario: read.scenario })
      })
    } finally {
      // Cleared only after reading (iOS Safari can lose the file if it is cleared sooner), so
      // choosing the same file again still counts as a change. Not by an older read: the input now
      // holds a later pick, still being read.
      if (pick === pickCount.current) input.value = ''
    }
  }

  const waiting = busy || pending !== null
  const savedWhere = inRoom ? 'this room' : 'this browser'
  const messageAt = (at: Where) => {
    if (!message) return null
    // A row's message whose row is gone (deleted meanwhile) shows under the list instead.
    const shownAt = typeof message.at !== 'string' && !list.some((saved) => saved.id === (message.at as { id: string }).id) ? 'list' : message.at
    const same = typeof at === 'string' ? shownAt === at : typeof shownAt !== 'string' && shownAt.id === at.id
    if (!same) return null
    return (
      <p className={`sheet-note set-notice scenarios-notice is-${message.kind}`} role={message.kind === 'error' ? 'alert' : 'status'}>
        {message.text}
      </p>
    )
  }
  const doing = (what: Asked['what'], id?: string) =>
    pending?.asked.what === what && (id === undefined || ('id' in pending.asked && pending.asked.id === id))


  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet scenarios-sheet" role="dialog" aria-label={SAVE_LOAD_TITLE} onClick={(event) => event.stopPropagation()}>
        <header className="sheet-header">
          <h2 className="sheet-name">{SAVE_LOAD_TITLE}</h2>
          <button type="button" className="btn btn-ghost" autoFocus onClick={onClose}>
            Close
          </button>
        </header>
        <div className="sheet-body">
          <p>
            A saved table keeps the cards, positions, settings, markers, trackers and turn.{' '}
            {inRoom ? 'Both players see the same list.' : 'They are kept in this browser.'}
          </p>
          {(busy || pending?.waiting.kind === 'action') && (
            <p className="scenarios-busy" role="status">
              <span className="ai-dots" aria-hidden="true" />
              Waiting for the room…
            </p>
          )}
          {messageAt('top')}

          <section>
            <h3 className="sheet-subheading">Save the table now</h3>
            <form className="field-row" noValidate onSubmit={save}>
              <label className="form-field">
                <span className="field-label">Name</span>
                <input
                  className="input"
                  value={name}
                  maxLength={SCENARIO_NAME_MAX}
                  placeholder="e.g. Turn 5, both low on health"
                  enterKeyHint="done"
                  onChange={(event) => {
                    setName(event.target.value)
                    if (message?.at === 'save') setMessage(null)
                  }}
                />
              </label>
              <button type="submit" className="btn btn-primary set-save" disabled={waiting || full || !name.trim()}>
                {doing('save') ? 'Saving…' : 'Save'}
              </button>
            </form>
            {full && (
              <p className="sheet-note markers-error" role="status">
                {inRoom ? 'This room' : 'This browser'} keeps up to {MAX_SAVED_SCENARIOS} scenarios. Delete one
                below to save the table again.
              </p>
            )}
            {messageAt('save')}
          </section>

          <section>
            <h3 className="sheet-subheading">
              Saved in {savedWhere} · {list.length} of {MAX_SAVED_SCENARIOS}
            </h3>
            {list.length === 0 && (
              <p className="sheet-hint set-empty">
                Save a moment worth playing again, like turn 5 with both players low on health, and come back to it in one tap.
              </p>
            )}
            <ul className="set-list">
              {list.map((saved) => (
                <li key={saved.id} className="set-row scenarios-row">
                  {renaming?.id === saved.id ? (
                    <form className="markers-rename" onSubmit={rename}>
                      <input
                        className="input"
                        aria-label={`New name for ${saved.name}`}
                        value={renaming.name}
                        maxLength={SCENARIO_NAME_MAX}
                        autoFocus
                        onChange={(event) => {
                          setRenaming({ ...renaming, name: event.target.value })
                          setMessage(null)
                        }}
                      />
                      <button type="submit" className="btn btn-primary" disabled={waiting || !renaming.name.trim()}>
                        {doing('rename') ? 'Saving…' : 'Save'}
                      </button>
                      <button type="button" className="btn btn-ghost" onClick={() => setRenaming(null)}>
                        Cancel
                      </button>
                    </form>
                  ) : (
                    <>
                      <div className="set-row-info">
                        <span className="set-row-name">{saved.name}</span>
                        <span className="set-row-count">{savedLine(saved, now, state, seat)}</span>
                      </div>
                      <div className="scenarios-actions">
                        <button
                          type="button"
                          className="btn"
                          disabled={waiting}
                          onClick={() => ask({ kind: 'load', id: saved.id, name: saved.name })}
                        >
                          {doing('load', saved.id) ? 'Loading…' : 'Load'}
                        </button>
                        <button
                          type="button"
                          className="btn"
                          disabled={waiting}
                          onClick={() => {
                            // A file read still under way may no longer open its confirmation over this.
                            stepCount.current++
                            setConfirm(null)
                            setMessage(null)
                            setRenaming({ id: saved.id, name: saved.name })
                          }}
                        >
                          Rename
                        </button>
                        {scenarios.exportFile && (
                          <button
                            type="button"
                            className="btn"
                            disabled={waiting}
                            onClick={() => {
                              const exportFile = scenarios.exportFile
                              if (exportFile) {
                                start({ what: 'download', id: saved.id, file: scenarioFileName(saved.name) }, () => exportFile(saved.id))
                              }
                            }}
                          >
                            Download
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-ghost"
                          disabled={waiting}
                          onClick={() => ask({ kind: 'delete', id: saved.id, name: saved.name })}
                        >
                          {doing('delete', saved.id) ? 'Deleting…' : 'Delete'}
                        </button>
                      </div>
                    </>
                  )}
                  {confirm?.kind === 'load' && confirm.id === saved.id && (
                    <LoadConfirm
                      name={saved.name}
                      inRoom={inRoom}
                      disabled={waiting}
                      onLoad={() => start({ what: 'load', id: confirm.id }, () => scenarios.load(confirm.id, confirm.name))}
                      onCancel={() => setConfirm(null)}
                    />
                  )}
                  {confirm?.kind === 'delete' && confirm.id === saved.id && (
                    <div className="set-confirm">
                      <p>
                        <strong>Delete "{saved.name}"?</strong>{' '}
                        {inRoom ? 'It goes for both players, and it can’t be brought back.' : 'It can’t be brought back.'}
                      </p>
                      <div className="set-confirm-buttons">
                        <button type="button" className="btn btn-ghost" autoFocus onClick={() => setConfirm(null)}>
                          Keep
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger"
                          disabled={waiting}
                          onClick={() => start({ what: 'delete', id: confirm.id }, () => scenarios.remove(confirm.id, confirm.name))}
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  )}
                  {messageAt({ id: saved.id })}
                </li>
              ))}
            </ul>
            {messageAt('list')}
          </section>

          <section>
            <h3 className="sheet-subheading">Files</h3>
            <div className="set-file-buttons">
              {/* A label opens the picker natively, which iOS handles better than a script click on a hidden input.
                  No accept filter: some iPad file providers grey out .json files, and a wrong file gets a clear error anyway. */}
              <label className="btn set-import">
                Load from a file
                <input type="file" className="visually-hidden" onChange={pickFile} />
              </label>
            </div>
            {confirm?.kind === 'file' && (
              <LoadConfirm
                name={confirm.scenario.name}
                inRoom={inRoom}
                disabled={waiting}
                onLoad={() => {
                  const scenario = confirm.scenario
                  start({ what: 'file' }, () => scenarios.loadFile(scenario), true)
                }}
                onCancel={() => setConfirm(null)}
              />
            )}
            {messageAt('file')}
            <p className="sheet-hint scenarios-hint">
              {inRoom
                ? 'A room’s scenarios can’t be downloaded: each holds both players’ hands, which the room never sends to a browser. Save one in a practice game to get a file.'
                : 'Download saves a scenario as a file, to keep for sure or load in a room.'}
            </p>
          </section>
        </div>
      </div>
    </div>
  )
}

interface ConfirmProps {
  name: string
  inRoom: boolean
  disabled: boolean
  onLoad: () => void
  onCancel: () => void
}

/** The second step before loading: it throws away the table as it is now. */
function LoadConfirm({ name, inRoom, disabled, onLoad, onCancel }: ConfirmProps) {
  return (
    <div className="set-confirm">
      <p>
        <strong>Load {name ? `"${name}"` : 'this scenario'}?</strong> It replaces the whole table{inRoom ? ' for both players' : ''}.{' '}
        {inRoom ? 'Only you can undo it: Undo brings back the table you have now.' : 'Undo brings back the table you have now.'}
      </p>
      <div className="set-confirm-buttons">
        <button type="button" className="btn btn-ghost" autoFocus onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="btn btn-danger" disabled={disabled} onClick={onLoad}>
          Replace the table
        </button>
      </div>
    </div>
  )
}

/** The time now, ticking every half minute, so "2 min ago" stays true while the sheet is open. */
function useNow() {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])
  return now
}

const timeOfDay = (date: Date) => date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })

/** "just now", "5 min ago", "today 14:32", "yesterday 09:10" or "3 Dec, 14:32". */
function when(savedAt: number, now: number): string {
  const minutes = Math.floor((now - savedAt) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const date = new Date(savedAt)
  const today = new Date(now)
  if (date.toDateString() === today.toDateString()) return `today ${timeOfDay(date)}`
  today.setDate(today.getDate() - 1)
  if (date.toDateString() === today.toDateString()) return `yesterday ${timeOfDay(date)}`
  return date.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

function savedLine(saved: SavedScenarioInfo, now: number, state: GameState, seat: Seat): string {
  const time = `Saved ${when(saved.savedAt, now)}`
  if (!saved.by) return time
  return `${time} by ${saved.by === seat ? 'you' : state.players[saved.by].name}`
}

/** "Turn 5 · 8 Dec, 14:32" (or the date alone before turns start), made unique in the list. */
function suggestName(state: GameState, list: SavedScenarioInfo[]): string {
  const date = new Date().toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  const base = (state.turnMarker ? `Turn ${state.turnMarker.number} · ${date}` : date).slice(0, SCENARIO_NAME_MAX - 4)
  const taken = (name: string) => list.some((saved) => saved.name.toLowerCase() === name.toLowerCase())
  let name = base
  for (let n = 2; taken(name); n++) name = `${base} (${n})`
  return name
}
