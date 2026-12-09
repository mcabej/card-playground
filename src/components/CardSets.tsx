import { useState, type ChangeEvent, type FormEvent, type MouseEvent } from 'react'
import { cardSetFileName, makeCardSet, parseCardSet, type CardSet } from '../../shared/cardSet.ts'
import { CARD_SET_NAME_MAX, cleanSetName, type Action, type GameState } from '../../shared/game.ts'
import { SAMPLE_CHARACTERS } from '../../shared/sampleCharacters.ts'
import { sameSetName, useSavedSets } from '../game/savedSets.ts'

const SAMPLE_SET = makeCardSet('Sample cards', SAMPLE_CHARACTERS)

/** A real card set file is a few hundred KB at most; anything far bigger is the wrong file. */
const MAX_FILE_BYTES = 2 * 1024 * 1024

type Notice = { kind: 'done' | 'error'; text: string }

/**
 * The one second step open at a time. A saved set is found by name when it loads, so it is
 * always what is stored now, even if it was replaced after its Load was tapped.
 */
type Confirm =
  | { kind: 'replace' }
  | { kind: 'delete'; name: string }
  | { kind: 'load'; from: 'sample' }
  | { kind: 'load'; from: 'file'; set: CardSet }
  | { kind: 'load'; from: 'saved'; name: string }

const characterCount = (count: number) => (count === 1 ? '1 character' : `${count} characters`)

interface Props {
  state: GameState
  dispatch: (action: Action) => void
  /** The set name box. Kept by the sheet, so it survives a switch to the Characters tab and back. */
  name: string
  onNameChange: (name: string) => void
}

/** Save, load, export and import the game's characters as card sets. */
export function CardSets({ state, dispatch, name, onNameChange }: Props) {
  const { sets, save, remove } = useSavedSets()
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const defs = Object.values(state.defs)
  const trimmedName = cleanSetName(name)
  const existing = sets.find((set) => sameSetName(set.name, trimmedName))

  const saveSet = (event: FormEvent | MouseEvent) => {
    event.preventDefault()
    if (!trimmedName || defs.length === 0) return
    // Saving over a set is a second tap, so a reused name never wipes a set by accident.
    if (existing && confirm?.kind !== 'replace') {
      setConfirm({ kind: 'replace' })
      return
    }
    setConfirm(null)
    setNotice(
      save(makeCardSet(trimmedName, defs))
        ? { kind: 'done', text: `Saved "${trimmedName}" in this browser (${characterCount(defs.length)}).` }
        : { kind: 'error', text: 'This browser would not save it. Private browsing can block saving. Use Export file instead.' },
    )
  }

  const exportFile = () => {
    setConfirm(null)
    const set = makeCardSet(trimmedName, defs)
    const url = URL.createObjectURL(new Blob([JSON.stringify(set, null, 2)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = cardSetFileName(set.name)
    document.body.append(link)
    link.click()
    link.remove()
    // Safari reads the file after the click returns, and iPad Safari asks before downloading, so free it much later.
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
    setNotice({ kind: 'done', text: `Exported ${characterCount(defs.length)} as ${link.download}.` })
  }

  const importFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.target
    setConfirm(null)
    try {
      const file = input.files?.[0]
      if (!file) return
      if (file.size > MAX_FILE_BYTES) {
        setNotice({ kind: 'error', text: 'This file is too big to be a card set' })
        return
      }
      let text: string
      try {
        text = await file.text()
      } catch {
        setNotice({ kind: 'error', text: 'This file could not be read' })
        return
      }
      const result = parseCardSet(text)
      if (!result.ok) {
        setNotice({ kind: 'error', text: result.error })
        return
      }
      // A set without a name takes the file's name, so the log can still say what was loaded.
      const set = result.set.name ? result.set : { ...result.set, name: cleanSetName(file.name.replace(/\.json$/i, '')) }
      setNotice(null)
      setConfirm({ kind: 'load', from: 'file', set })
    } finally {
      // Cleared only after reading (iOS Safari can lose the file if it is cleared sooner), so
      // choosing the same file again still counts as a change.
      input.value = ''
    }
  }

  const askToLoad = (next: Confirm) => {
    setNotice(null)
    setConfirm(next)
  }

  const load = (set: CardSet) => {
    dispatch({ type: 'loadCharacters', name: set.name, characters: set.characters })
    setConfirm(null)
    // The loaded set's name, so saving or exporting it again keeps that name.
    onNameChange(set.name)
    setNotice({ kind: 'done', text: `Loaded ${set.name ? `"${set.name}"` : 'the card set'}. A new game has started.` })
  }

  /** The set an open load confirm would load, as it is now. */
  const loading =
    confirm?.kind !== 'load'
      ? undefined
      : confirm.from === 'sample'
        ? SAMPLE_SET
        : confirm.from === 'file'
          ? confirm.set
          : sets.find((set) => sameSetName(set.name, confirm.name))

  /** The load confirm, under the Load button (or Import file) it belongs to. */
  const loadConfirm = (from: 'sample' | 'file' | 'saved', name?: string) => {
    if (!loading || confirm?.kind !== 'load' || confirm.from !== from) return null
    if (confirm.from === 'saved' && confirm.name !== name) return null
    return <LoadConfirm set={loading} onLoad={() => load(loading)} onCancel={() => setConfirm(null)} />
  }

  return (
    <div className="card-sets">
      <section>
        <h3 className="sheet-subheading">This game's cards</h3>
        <form className="field-row" onSubmit={saveSet}>
          <label className="form-field">
            <span className="field-label">Set name</span>
            <input
              className="input"
              value={name}
              maxLength={CARD_SET_NAME_MAX}
              placeholder="e.g. Pirates"
              onChange={(event) => {
                onNameChange(event.target.value)
                setConfirm(null)
              }}
            />
          </label>
          <button type="submit" className="btn btn-primary set-save" disabled={!trimmedName || defs.length === 0}>
            Save set
          </button>
        </form>
        {confirm?.kind === 'replace' && existing && (
          <div className="set-confirm">
            <p>
              <strong>"{existing.name}" is already saved here.</strong> Replace it with this game's {characterCount(defs.length)}?
            </p>
            <div className="set-confirm-buttons">
              <button type="button" className="btn btn-ghost" onClick={() => setConfirm(null)}>
                Cancel
              </button>
              <button type="button" className="btn btn-danger" onClick={saveSet}>
                Replace
              </button>
            </div>
          </div>
        )}

        <div className="set-file-buttons">
          <button type="button" className="btn" disabled={defs.length === 0} onClick={exportFile}>
            Export file
          </button>
          {/* A label opens the picker natively, which iOS handles better than a script click on a hidden input.
              No accept filter: some iPad file providers grey out .json files, and a wrong file gets a clear error anyway. */}
          <label className="btn set-import">
            Import file
            <input type="file" className="visually-hidden" onChange={importFile} />
          </label>
        </div>
        {loadConfirm('file')}
        {notice && (
          <p className={`sheet-note set-notice is-${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'}>
            {notice.text}
          </p>
        )}
      </section>

      <section>
        <h3 className="sheet-subheading">Saved in this browser</h3>
        <ul className="set-list">
          <li className="set-row">
            <div className="set-row-info">
              <span className="set-row-name">{SAMPLE_SET.name}</span>
              <span className="set-row-count">Built in · {characterCount(SAMPLE_SET.characters.length)}</span>
            </div>
            <button type="button" className="btn" onClick={() => askToLoad({ kind: 'load', from: 'sample' })}>
              Load
            </button>
            {loadConfirm('sample')}
          </li>
          {sets.map((set) => (
            <li key={set.name} className="set-row">
              <div className="set-row-info">
                <span className="set-row-name">{set.name}</span>
                <span className="set-row-count">{characterCount(set.characters.length)}</span>
              </div>
              <button type="button" className="btn" onClick={() => askToLoad({ kind: 'load', from: 'saved', name: set.name })}>
                Load
              </button>
              {confirm?.kind === 'delete' && confirm.name === set.name ? (
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={() => {
                    setConfirm(null)
                    if (!remove(set.name)) setNotice({ kind: 'error', text: 'This browser would not delete it. Storage may be blocked.' })
                  }}
                >
                  Confirm
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => setConfirm({ kind: 'delete', name: set.name })}
                >
                  Delete
                </button>
              )}
              {loadConfirm('saved', set.name)}
            </li>
          ))}
        </ul>
        {sets.length === 0 && <p className="sheet-hint set-empty">Sets you save appear here. They stay in this browser only.</p>}
      </section>
    </div>
  )
}

interface ConfirmProps {
  set: CardSet
  onLoad: () => void
  onCancel: () => void
}

/** The second step before loading: loading throws away the game on the table, for both players. */
function LoadConfirm({ set, onLoad, onCancel }: ConfirmProps) {
  return (
    <div className="set-confirm">
      <p>
        <strong>
          Load {set.name ? `"${set.name}"` : 'this set'} ({characterCount(set.characters.length)})?
        </strong>{' '}
        This clears the table for both players and starts a new game with these cards. The cards in play now are gone unless you
        saved them.
      </p>
      <div className="set-confirm-buttons">
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="btn btn-danger" onClick={onLoad}>
          Clear table and load
        </button>
      </div>
    </div>
  )
}
