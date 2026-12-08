import { useEffect, useState, type CSSProperties } from 'react'
import {
  CHARACTER_LIMITS,
  DEFAULT_ZONE_NAMES,
  DRAFT_MODE_INFO,
  MAX_CHARACTERS,
  mergeCharacterEdit,
  reserveWord,
  usesPool,
  zoneWord,
  type Action,
  type CharacterEdit,
  type GameState,
} from '../../shared/game.ts'
import { roleColor } from '../roles.ts'
import { CardSets } from './CardSets.tsx'
import { CharacterForm, type PlaceOption } from './CharacterForm.tsx'

/**
 * An open character form: editing a character (with the values the form opened on), or making a
 * new one. It belongs to a character, not a card, so it survives cards turning face down or a new game.
 */
export type EditorState = { kind: 'edit'; defId: string; original: CharacterEdit } | { kind: 'new'; def: CharacterEdit }

const BLANK: CharacterEdit = { name: '', role: '', hp: 10, trait: '', abilities: [] }

interface EditorProps {
  editor: EditorState
  state: GameState
  dispatch: (action: Action) => void
  onClose: () => void
}

/** The one place a character is edited or made, whether opened from a card or from the Cards list. */
export function CharacterEditor({ editor, state, dispatch, onClose }: EditorProps) {
  const current = editor.kind === 'edit' ? state.defs[editor.defId] : undefined
  // The board closes the editor when its character is deleted; render nothing until it does.
  if (editor.kind === 'edit' && !current) return null
  const roles = [...new Set(Object.values(state.defs).map((def) => def.role))].sort()
  return (
    // No close on a backdrop tap or Escape here: a stray tap or key would throw the edits away.
    <div className="sheet-backdrop">
      <div className="sheet" role="dialog" aria-label={current ? `Edit ${current.name}` : 'New card'}>
        <CharacterForm
          def={editor.kind === 'edit' ? editor.original : editor.def}
          label={current ? 'Edit card' : 'New card'}
          roles={roles}
          places={current ? undefined : placeOptions(state)}
          onCancel={onClose}
          onSave={(def, to) => {
            dispatch(
              editor.kind === 'edit' && current
                ? { type: 'editCharacter', defId: current.id, def: mergeCharacterEdit(editor.original, def, current) }
                : { type: 'addCharacter', def, to },
            )
            onClose()
          }}
        />
      </div>
    </div>
  )
}

interface Props {
  state: GameState
  dispatch: (action: Action) => void
  hidden: boolean
  onOpenEditor: (editor: EditorState) => void
  onClose: () => void
}

type Tab = 'characters' | 'sets'

const TAB_NAMES: Record<Tab, string> = { characters: 'Characters', sets: 'Card sets' }

/**
 * Every character in the game, to edit, copy, delete or add to. Definitions are public, so it lists
 * them all. A second tab saves and loads them as card sets, kept apart so the list stays easy to scan.
 */
export function CharacterList({ state, dispatch, hidden, onOpenEditor, onClose }: Props) {
  const [confirming, setConfirming] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('characters')
  const [setName, setSetName] = useState('')
  const defs = Object.values(state.defs)
  const full = defs.length >= MAX_CHARACTERS
  // The other player deleted the armed character: disarm, so Confirm can't come back if its id does.
  if (confirming && !state.defs[confirming]) setConfirming(null)

  useEffect(() => {
    if (hidden) return
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [hidden, onClose])

  return (
    <div className="sheet-backdrop" hidden={hidden} onClick={onClose}>
      <div
        className="sheet"
        role="dialog"
        aria-label="Cards"
        onClick={(event) => {
          event.stopPropagation()
          // Any tap in the sheet other than on Delete itself disarms it.
          setConfirming(null)
        }}
      >
        <header className="sheet-header">
          <div>
            <div className="sheet-role">
              {defs.length} of {MAX_CHARACTERS} characters
            </div>
            <h2 className="sheet-name">Cards</h2>
          </div>
          <div className="sheet-header-buttons">
            {tab === 'characters' && (
              <button type="button" className="btn btn-primary" disabled={full} onClick={() => onOpenEditor({ kind: 'new', def: BLANK })}>
                New card
              </button>
            )}
            {/* Focus starts here, so a keyboard user who opened the list from the menu lands inside it. */}
            <button type="button" className="btn btn-ghost" autoFocus onClick={onClose}>
              Close
            </button>
          </div>
        </header>

        <div className="segmented segmented-wide sheet-tabs" role="tablist" aria-label="Cards">
          {(['characters', 'sets'] as const).map((option) => (
            <button
              key={option}
              type="button"
              role="tab"
              className={option === tab ? 'is-active' : ''}
              aria-selected={option === tab}
              onClick={() => setTab(option)}
            >
              {TAB_NAMES[option]}
            </button>
          ))}
        </div>

        {tab === 'sets' ? (
          <div className="sheet-body" role="tabpanel">
            <CardSets state={state} dispatch={dispatch} name={setName} onNameChange={setSetName} />
          </div>
        ) : (
          <div className="sheet-body" role="tabpanel">
            {defs.length === 0 && <p>No characters yet. Press New card to make one.</p>}
            <ul className="char-list">
              {defs.map((def) => (
                <li key={def.id} className="char-row" style={{ '--role': roleColor(def.role) } as CSSProperties}>
                  <button
                    type="button"
                    className="char-row-main"
                    aria-label={`Edit ${def.name}`}
                    onClick={() => onOpenEditor({ kind: 'edit', defId: def.id, original: def })}
                  >
                    <span className="char-row-name">{def.name}</span>
                    <span className="char-row-meta">
                      <span className="char-row-role">{def.role}</span>
                      <span className="char-row-hp">{def.hp} HP</span>
                    </span>
                  </button>
                  <span className="char-row-buttons">
                    <button
                      type="button"
                      className="btn"
                      disabled={full}
                      onClick={() => onOpenEditor({ kind: 'new', def: { ...def, name: copyName(def.name) } })}
                    >
                      Copy
                    </button>
                    {confirming === def.id ? (
                      <button
                        type="button"
                        className="btn btn-danger"
                        onClick={() => dispatch({ type: 'removeCharacter', defId: def.id })}
                      >
                        Confirm
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-ghost"
                        onClick={(event) => {
                          // Keep the sheet's tap handler from disarming it straight away.
                          event.stopPropagation()
                          setConfirming(def.id)
                        }}
                      >
                        Delete
                      </button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  )
}

/** Pool or deck, and team, in the words of the current draft mode and the names the players gave them. */
function placeOptions(state: GameState): PlaceOption[] {
  const { mode } = state
  const reserve = reserveWord(state)
  const team = zoneWord(state, 'team')
  const modeName = DRAFT_MODE_INFO[mode].name
  if (usesPool(mode)) {
    const pool = zoneWord(state, 'pool')
    return [
      { value: 'reserve', label: `The ${pool}`, note: `${modeName}: one card goes in the shared ${pool}.` },
      { value: 'team', label: `My ${team}`, note: `One card goes straight into your ${team}. Your pick stays the same.` },
    ]
  }
  // As the log says it: "both decks" for the first name, but a name the players chose isn't made plural by guesswork.
  const kind = mode === 'ownDecks' ? 'deck' : 'pool'
  const both = state.zoneNames[kind] === DEFAULT_ZONE_NAMES[kind] ? `Both ${reserve}s` : `Each player's ${reserve}`
  return [
    { value: 'reserve', label: both, note: `${modeName}: each player gets one, shuffled into their ${reserve}.` },
    {
      value: 'team',
      label: `My ${team}`,
      note: `One goes straight into your ${team}. The other player gets one shuffled into their ${reserve}.`,
    },
  ]
}

/** A copy's name, cut short so " (copy)" still fits under the name limit. */
function copyName(name: string): string {
  const suffix = ' (copy)'
  return name.slice(0, CHARACTER_LIMITS.name - suffix.length) + suffix
}
