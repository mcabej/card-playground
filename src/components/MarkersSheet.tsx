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
  const [addRefused, setAddRefused] = useState(false)
  const [renaming, setRenaming] = useState<{ id: string; name: string; refused: boolean } | null>(null)
  // The marker whose Remove was tapped once, waiting for Confirm.
  const [confirming, setConfirming] = useState<string | null>(null)
  const addProblem = addRefused ? nameProblem(state, name) : null
  const renameProblem = renaming?.refused ? nameProblem(state, renaming.name, renaming.id) : null
  // Keep a refusal while the actual name is still taken. An unrelated marker rename changes nothing.
  if (addRefused && !addProblem) setAddRefused(false)
  if (renaming) {
    if (!types.some((t) => t.id === renaming.id)) setRenaming(null)
    else if (renaming.refused && !renameProblem) setRenaming({ ...renaming, refused: false })
  }
  if (confirming && !types.some((t) => t.id === confirming)) setConfirming(null)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const add = (event: FormEvent) => {
    event.preventDefault()
    const clean = cleanMarkerName(name)
    if (!clean || nameTaken(state, clean)) return setAddRefused(true)
    setAddRefused(false)
    dispatch({ type: 'addMarkerType', name: clean, kind })
    setName('')
  }

  const rename = (event: FormEvent) => {
    event.preventDefault()
    if (!renaming) return
    const clean = cleanMarkerName(renaming.name)
    if (clean === types.find((t) => t.id === renaming.id)?.name) return setRenaming(null)
    if (!clean || nameTaken(state, clean, renaming.id)) return setRenaming({ ...renaming, refused: true })
    dispatch({ type: 'renameMarkerType', markerId: renaming.id, name: clean })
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
                        onChange={(event) => setRenaming({ ...renaming, name: event.target.value, refused: false })}
                      />
                      <button type="submit" className="btn btn-primary">
                        Save
                      </button>
                      <button type="button" className="btn btn-ghost" onClick={() => setRenaming(null)}>
                        Cancel
                      </button>
                    </form>
                    {renameProblem && <p className="sheet-note markers-error" role="alert">{renameProblem}</p>}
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
                        setRenaming({ id: type.id, name: type.name, refused: false })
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
                      setAddRefused(false)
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
                {addProblem && <p className="sheet-note markers-error" role="alert">{addProblem}</p>}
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
