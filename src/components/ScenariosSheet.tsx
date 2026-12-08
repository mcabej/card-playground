import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react'
import { cleanScenarioName, type GameState, type Seat } from '../../shared/game.ts'
import { MAX_SAVED_SCENARIOS, SCENARIO_NAME_MAX, type SavedScenarioInfo } from '../../shared/savedScenarios.ts'
import { MAX_SCENARIO_FILE_LENGTH, parseScenarioFile, scenarioFileName, type Scenario } from '../../shared/scenario.ts'
import type { SavedScenarios } from '../game/savedScenarios.ts'

interface Props {
  scenarios: SavedScenarios
  /** This player's view, for the suggested name and the players' names. */
  state: GameState
  seat: Seat
  onClose: () => void
}

/**
 * The request waiting for its outcome. The hook's `error` doesn't say which request it is about,
 * so the sheet remembers what it asked for and checks the list or the table once `busy` clears.
 */
type Pending =
  | { kind: 'save'; name: string }
  | { kind: 'load'; id: string; table: GameState }
  | { kind: 'rename'; id: string; name: string }
  | { kind: 'delete'; id: string }
  | { kind: 'download'; id: string; file: string }
  | { kind: 'file' }

/** The one second step open at a time. */
type Confirm = { kind: 'load'; id: string } | { kind: 'delete'; id: string } | { kind: 'file'; scenario: Scenario }

/** Where a message shows: under the name box, under a row, or under the file button. */
type Where = 'save' | 'file' | { id: string }
type Message = { at: Where; kind: 'done' | 'error'; text: string }

/**
 * Bytes a file may have before it is read at all. The parser counts characters, and one character
 * can be up to 4 bytes in UTF-8, so this never refuses a file the parser would take.
 */
const MAX_FILE_BYTES = MAX_SCENARIO_FILE_LENGTH * 4

const NO_ANSWER = 'The room did not answer, as the connection dropped. Check the list, then try again.'

/** Save the whole table under a name and bring it back later, for both players. */
export function ScenariosSheet({ scenarios, state, seat, onClose }: Props) {
  const { list, busy } = scenarios
  // A room never sends a scenario to a browser, so only practice mode can download one.
  const inRoom = scenarios.exportFile === null
  const full = list.length >= MAX_SAVED_SCENARIOS
  const [name, setName] = useState(() => suggestName(state, list))
  const [pending, setPending] = useState<Pending | null>(null)
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  const [message, setMessage] = useState<Message | null>(null)
  const [closing, setClosing] = useState(false)
  const now = useNow()
  const slow = useSlow(busy)

  // The other player can delete a scenario that is open here.
  if (renaming && !list.some((saved) => saved.id === renaming.id)) setRenaming(null)
  if (confirm && confirm.kind !== 'file' && !list.some((saved) => saved.id === confirm.id)) setConfirm(null)

  // The answer is in: busy has cleared (at once in practice mode). In a room the list and the
  // table arrive before the answer, so a request that worked shows there by now.
  if (pending && !busy) {
    setPending(null)
    const error = scenarios.error
    if (pending.kind === 'save') {
      if (error) setMessage({ at: 'save', kind: 'error', text: error })
      else if (list.some((saved) => saved.name === pending.name)) {
        setMessage({ at: 'save', kind: 'done', text: `Saved "${pending.name}".` })
        setName(suggestName(state, list))
      } else setMessage({ at: 'save', kind: 'error', text: NO_ANSWER })
    } else if (pending.kind === 'load') {
      if (error) setMessage({ at: { id: pending.id }, kind: 'error', text: error })
      // Loaded: close, so the table it brought back is in view.
      else if (state !== pending.table) setClosing(true)
      else setMessage({ at: { id: pending.id }, kind: 'error', text: NO_ANSWER })
    } else if (pending.kind === 'rename') {
      if (error) setMessage({ at: { id: pending.id }, kind: 'error', text: error })
      else if (list.some((saved) => saved.id === pending.id && saved.name === pending.name)) setRenaming(null)
      else setMessage({ at: { id: pending.id }, kind: 'error', text: NO_ANSWER })
    } else if (pending.kind === 'delete') {
      if (error) setMessage({ at: { id: pending.id }, kind: 'error', text: error })
      else if (list.some((saved) => saved.id === pending.id)) setMessage({ at: { id: pending.id }, kind: 'error', text: NO_ANSWER })
    } else if (pending.kind === 'download') {
      setMessage(
        error
          ? { at: { id: pending.id }, kind: 'error', text: error }
          : { at: { id: pending.id }, kind: 'done', text: `Downloaded as ${pending.file}.` },
      )
    } else if (error) setMessage({ at: 'file', kind: 'error', text: error })
    else setClosing(true)
  }

  useEffect(() => {
    if (closing) onClose()
  }, [closing, onClose])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  /** Starts a request. Nothing else is sent until it is answered. */
  const start = (next: Pending, send: () => void) => {
    setMessage(null)
    setConfirm(null)
    setPending(next)
    send()
  }

  const save = (event: FormEvent) => {
    event.preventDefault()
    if (busy || pending) return
    // Under the cleaned name, which is what the list will show.
    start({ kind: 'save', name: cleanScenarioName(name) ?? '' }, () => scenarios.save(name))
  }

  const rename = (event: FormEvent) => {
    event.preventDefault()
    if (!renaming || busy || pending) return
    const current = list.find((saved) => saved.id === renaming.id)
    const clean = cleanScenarioName(renaming.name)
    if (clean && clean === current?.name) return setRenaming(null)
    start({ kind: 'rename', id: renaming.id, name: clean ?? '' }, () => scenarios.rename(renaming.id, renaming.name))
  }

  const pickFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.target
    setConfirm(null)
    setMessage(null)
    try {
      const file = input.files?.[0]
      if (!file) return
      if (file.size > MAX_FILE_BYTES) {
        setMessage({ at: 'file', kind: 'error', text: 'This file is too big to be a scenario.' })
        return
      }
      let text: string
      try {
        text = await file.text()
      } catch {
        setMessage({ at: 'file', kind: 'error', text: 'This file could not be read.' })
        return
      }
      const result = parseScenarioFile(text)
      if (!result.ok) {
        setMessage({ at: 'file', kind: 'error', text: `${result.error}.` })
        return
      }
      setConfirm({ kind: 'file', scenario: result.scenario })
    } finally {
      // Cleared only after reading (iOS Safari can lose the file if it is cleared sooner), so
      // choosing the same file again still counts as a change.
      input.value = ''
    }
  }

  const waiting = busy || pending !== null
  const savedWhere = inRoom ? 'this room' : 'this browser'
  const messageAt = (at: Where) => {
    if (!message) return null
    const same = typeof at === 'string' ? message.at === at : typeof message.at !== 'string' && message.at.id === at.id
    if (!same) return null
    return (
      <p className={`sheet-note set-notice scenarios-notice is-${message.kind}`} role={message.kind === 'error' ? 'alert' : 'status'}>
        {message.text}
      </p>
    )
  }

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet scenarios-sheet" role="dialog" aria-label="Scenarios" onClick={(event) => event.stopPropagation()}>
        <header className="sheet-header">
          <h2 className="sheet-name">Scenarios</h2>
          <button type="button" className="btn btn-ghost" autoFocus onClick={onClose}>
            Close
          </button>
        </header>
        <div className="sheet-body">
          <p>
            A scenario is the whole table saved under a name: the cards, where they are, the markers, trackers and turn.{' '}
            {inRoom ? 'Both players see the same list.' : 'They are kept in this browser.'}
          </p>
          {busy && (
            <p className="scenarios-busy" role="status">
              <span className="ai-dots" aria-hidden="true" />
              {slow
                ? 'Still waiting for the room. If nothing changes, check the connection or reload the page: what was saved stays in the room.'
                : 'Waiting for the room…'}
            </p>
          )}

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
                {pending?.kind === 'save' ? 'Saving…' : 'Save'}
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
                        {pending?.kind === 'rename' ? 'Saving…' : 'Save'}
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
                          onClick={() => {
                            setMessage(null)
                            setConfirm({ kind: 'load', id: saved.id })
                          }}
                        >
                          {pending?.kind === 'load' && pending.id === saved.id ? 'Loading…' : 'Load'}
                        </button>
                        <button
                          type="button"
                          className="btn"
                          disabled={waiting}
                          onClick={() => {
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
                                start({ kind: 'download', id: saved.id, file: scenarioFileName(saved.name) }, () => exportFile(saved.id))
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
                          onClick={() => {
                            setMessage(null)
                            setConfirm({ kind: 'delete', id: saved.id })
                          }}
                        >
                          {pending?.kind === 'delete' && pending.id === saved.id ? 'Deleting…' : 'Delete'}
                        </button>
                      </div>
                    </>
                  )}
                  {confirm?.kind === 'load' && confirm.id === saved.id && (
                    <LoadConfirm
                      name={saved.name}
                      inRoom={inRoom}
                      disabled={waiting}
                      onLoad={() => start({ kind: 'load', id: saved.id, table: state }, () => scenarios.load(saved.id))}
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
                          onClick={() => start({ kind: 'delete', id: saved.id }, () => scenarios.remove(saved.id))}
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
                  start({ kind: 'file' }, () => scenarios.loadFile(scenario))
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

/**
 * True once a request has waited 8 seconds. The hook clears `busy` when the socket drops, but an
 * open socket that never answers would wait forever, so say so instead of spinning quietly.
 */
function useSlow(busy: boolean) {
  const [slow, setSlow] = useState(false)
  if (!busy && slow) setSlow(false)
  useEffect(() => {
    if (!busy) return
    const timer = setTimeout(() => setSlow(true), 8000)
    return () => clearTimeout(timer)
  }, [busy])
  return slow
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
