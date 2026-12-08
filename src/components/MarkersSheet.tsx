import { useEffect, useState, type CSSProperties, type FormEvent } from 'react'
import {
  cleanMarkerName,
  MARKER_KINDS,
  MARKER_LIMITS,
  type Action,
  type GameState,
  type MarkerKind,
  type MarkerType,
} from '../../shared/game.ts'
import { MARKER_KIND_NAMES, markerColor } from '../markers.ts'

interface Props {
  state: GameState
  dispatch: (action: Action) => void
  onClose: () => void
}

// One tap to the usual ones; anything else goes through the form.
const QUICK_ADD: { name: string; kind: MarkerKind }[] = [
  { name: 'Shield', kind: 'counter' },
  { name: 'Poison', kind: 'counter' },
  { name: 'Stunned', kind: 'tag' },
  { name: 'Exhausted', kind: 'tag' },
]

/** Make up the markers players put on cards: list, add, rename and remove them. */
export function MarkersSheet({ state, dispatch, onClose }: Props) {
  const types = state.markerTypes
  const full = types.length >= MARKER_LIMITS.types
  const [name, setName] = useState('')
  const [kind, setKind] = useState<MarkerKind>('counter')
  const [error, setError] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<{ id: string; name: string; error: string | null } | null>(null)
  // The marker whose Remove was tapped once, waiting for Confirm.
  const [confirming, setConfirming] = useState<string | null>(null)
  if (renaming && !types.some((t) => t.id === renaming.id)) setRenaming(null)
  if (confirming && !types.some((t) => t.id === confirming)) setConfirming(null)
  // A refusal ("There is already a marker called Shield") may stop being true once a name in the list
  // changes, say the other player renames or removes Shield: clear it rather than leave it wrong.
  // By names, not by the list itself: a room sends a new list with every move.
  const names = types.map((t) => `${t.id}:${t.name}`).join('\n')
  const [namesSeen, setNamesSeen] = useState(names)
  if (namesSeen !== names) {
    setNamesSeen(names)
    setError(null)
    if (renaming?.error) setRenaming({ ...renaming, error: null })
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const add = (event: FormEvent) => {
    event.preventDefault()
    const problem = nameProblem(state, name)
    if (problem) return setError(problem)
    setError(null)
    dispatch({ type: 'addMarkerType', name: cleanMarkerName(name)!, kind })
    setName('')
  }

  const rename = (event: FormEvent) => {
    event.preventDefault()
    if (!renaming) return
    const type = types.find((t) => t.id === renaming.id)
    if (cleanMarkerName(renaming.name) === type?.name) return setRenaming(null)
    const problem = nameProblem(state, renaming.name, renaming.id)
    if (problem) return setRenaming({ ...renaming, error: problem })
    dispatch({ type: 'renameMarkerType', markerId: renaming.id, name: cleanMarkerName(renaming.name)! })
    setRenaming(null)
  }

  const quick = QUICK_ADD.filter((preset) => !nameTaken(state, preset.name))

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet sheet-small" role="dialog" aria-label="Markers" onClick={(event) => event.stopPropagation()}>
        <header className="sheet-header">
          <h2 className="sheet-name">Markers</h2>
          <button type="button" className="btn btn-ghost" autoFocus onClick={onClose}>
            Close
          </button>
        </header>
        <div className="sheet-body">
          <p>Markers go on cards: a counter is a number (Shield 2), a tag is on or off (Stunned). Tap a card to set them. Either player can change them on any card they can see.</p>

          <h3 className="sheet-subheading">
            Marker types · {types.length} of {MARKER_LIMITS.types}
          </h3>
          {types.length === 0 && <p className="sheet-note">None yet. Add one below.</p>}
          {types.length > 0 && (
            <ul className="markers-rows">
              {types.map((type) =>
                renaming?.id === type.id ? (
                  <li key={type.id} className="markers-row">
                    <form className="markers-rename" onSubmit={rename}>
                      <input
                        className="input"
                        aria-label={`New name for ${type.name}`}
                        value={renaming.name}
                        maxLength={MARKER_LIMITS.name}
                        autoFocus
                        onChange={(event) => setRenaming({ ...renaming, name: event.target.value, error: null })}
                      />
                      <button type="submit" className="btn btn-primary">
                        Save
                      </button>
                      <button type="button" className="btn btn-ghost" onClick={() => setRenaming(null)}>
                        Cancel
                      </button>
                    </form>
                    {renaming.error && <p className="sheet-note markers-error" role="alert">{renaming.error}</p>}
                  </li>
                ) : confirming === type.id ? (
                  <li key={type.id} className="markers-row is-confirming">
                    <span className="markers-row-info">
                      <MarkerSwatch type={type} />
                      <span>
                        Remove <strong>{type.name}</strong>? It comes off every card that has it.
                      </span>
                    </span>
                    <button
                      type="button"
                      className="btn btn-danger"
                      onClick={() => dispatch({ type: 'removeMarkerType', markerId: type.id })}
                    >
                      Remove
                    </button>
                    <button type="button" className="btn btn-ghost" autoFocus onClick={() => setConfirming(null)}>
                      Keep
                    </button>
                  </li>
                ) : (
                  <li key={type.id} className="markers-row">
                    <span className="markers-row-info">
                      <MarkerSwatch type={type} />
                      <span className="set-row-info">
                        <span className="set-row-name">{type.name}</span>
                        <span className="set-row-count">{MARKER_KIND_NAMES[type.kind]}</span>
                      </span>
                    </span>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        setConfirming(null)
                        setRenaming({ id: type.id, name: type.name, error: null })
                      }}
                    >
                      Rename
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => {
                        setRenaming(null)
                        setConfirming(type.id)
                      }}
                    >
                      Remove
                    </button>
                  </li>
                ),
              )}
            </ul>
          )}

          <h3 className="sheet-subheading">Add a marker</h3>
          {full ? (
            <p className="sheet-note markers-error" role="status">
              A game holds up to {MARKER_LIMITS.types} marker types. Remove one to add another.
            </p>
          ) : (
            <>
              {quick.length > 0 && (
                <div className="markers-buttons">
                  {quick.map((preset) => (
                    <button
                      key={preset.name}
                      type="button"
                      className="btn"
                      onClick={() => dispatch({ type: 'addMarkerType', ...preset })}
                    >
                      + {preset.name} <span className="markers-preset-note">{MARKER_KIND_NAMES[preset.kind].toLowerCase()}</span>
                    </button>
                  ))}
                </div>
              )}
              <form className="markers-add" noValidate onSubmit={add}>
                <label className="form-field">
                  <span className="field-label">Name</span>
                  <input
                    className="input"
                    value={name}
                    maxLength={MARKER_LIMITS.name}
                    placeholder="Shield, Burn, Stunned…"
                    onChange={(event) => {
                      setName(event.target.value)
                      setError(null)
                    }}
                  />
                </label>
                <div className="form-field">
                  <span className="field-label">Kind</span>
                  <div className="segmented segmented-wide" role="group" aria-label="Kind">
                    {MARKER_KINDS.map((option) => (
                      <button
                        key={option}
                        type="button"
                        className={option === kind ? 'is-active' : ''}
                        aria-pressed={option === kind}
                        onClick={() => setKind(option)}
                      >
                        {MARKER_KIND_NAMES[option]}
                      </button>
                    ))}
                  </div>
                </div>
                <p className="sheet-hint">Each new marker gets the next free colour, so they look different on the cards.</p>
                {error && <p className="sheet-note markers-error" role="alert">{error}</p>}
                <button type="submit" className="btn btn-primary">
                  Add marker
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

/** A marker's colour, as a chip like the ones on the cards. */
export function MarkerSwatch({ type }: { type: MarkerType }) {
  return (
    <span
      className={`marker-chip marker-swatch is-${type.kind}`}
      style={{ '--marker': markerColor(type.color) } as CSSProperties}
      aria-hidden
    >
      {type.kind === 'tag' ? type.name.charAt(0).toUpperCase() : ''}
    </span>
  )
}

/** Another marker type with this name in any case, as the game refuses those. */
function nameTaken(state: GameState, name: string, exceptId?: string) {
  return state.markerTypes.find((t) => t.id !== exceptId && t.name.toLowerCase() === name.trim().toLowerCase())
}

/** Why the game would refuse this name, in words; null when it is fine. */
function nameProblem(state: GameState, name: string, exceptId?: string): string | null {
  const clean = cleanMarkerName(name)
  if (!clean) return name.trim() ? `A name can be up to ${MARKER_LIMITS.name} characters.` : 'Give the marker a name.'
  const taken = nameTaken(state, clean, exceptId)
  if (taken) return `There is already a marker called ${taken.name}.`
  return null
}
