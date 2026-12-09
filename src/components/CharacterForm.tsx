import { useRef, useState, type CSSProperties, type FormEvent } from 'react'
import { CHARACTER_LIMITS, cleanCharacterEdit, type CharacterEdit, type NewCharacterPlace } from '../../shared/game.ts'
import { roleColor } from '../roles.ts'

interface Props {
  /** What the fields start with: the character being edited, or a blank or copied one for a new card. */
  def: CharacterEdit
  /** Shown above the name, e.g. "Edit card" or "New card". */
  label: string
  /** Roles other characters already use, offered as suggestions. */
  roles: string[]
  /** Only for a new card: where it can go, in the words of the current draft mode. */
  places?: PlaceOption[]
  onSave: (edit: CharacterEdit, place: NewCharacterPlace) => void
  onCancel: () => void
}

export interface PlaceOption {
  value: NewCharacterPlace
  label: string
  /** One line on what happens to the card there. */
  note: string
}

/** An ability row as typed. The cost stays text so the field can be empty while typing. */
interface AbilityRow {
  key: number
  name: string
  cost: string
  text: string
}

const limits = CHARACTER_LIMITS

/** Writes a character's name, role, HP, trait and abilities, for an edit or a new card. Lives inside a sheet. */
export function CharacterForm({ def, label, roles, places, onSave, onCancel }: Props) {
  const [name, setName] = useState(def.name)
  const [role, setRole] = useState(def.role)
  const [hp, setHp] = useState(String(def.hp))
  const [trait, setTrait] = useState(def.trait)
  const [place, setPlace] = useState<NewCharacterPlace>('reserve')
  // Rows get their own keys, because ability names can repeat or be blank.
  const nextKey = useRef(def.abilities.length)
  const [abilities, setAbilities] = useState<AbilityRow[]>(() =>
    def.abilities.map((ability, i) => ({ key: i, name: ability.name, cost: String(ability.cost), text: ability.text })),
  )

  // The model does the checking, so the form and the room never disagree on what is valid.
  // A fully blank row is dropped rather than blocking the save.
  const edit = cleanCharacterEdit({
    name,
    role,
    hp: toNumber(hp),
    trait,
    abilities: abilities
      .filter((row) => !isBlank(row))
      .map((row) => ({ name: row.name, cost: toNumber(row.cost), text: row.text })),
  })

  const updateRow = (key: number, change: Partial<AbilityRow>) =>
    setAbilities((rows) => rows.map((row) => (row.key === key ? { ...row, ...change } : row)))

  const addRow = () => setAbilities((rows) => [...rows, { key: nextKey.current++, name: '', cost: '0', text: '' }])

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (edit) onSave(edit, place)
  }

  return (
    <form className="sheet-form" onSubmit={submit} style={{ '--role': roleColor(role) } as CSSProperties}>
      <header className="sheet-header">
        <div>
          <div className="sheet-role">{label}</div>
          <h2 className="sheet-name">{def.name || 'New character'}</h2>
        </div>
      </header>

      <div className="sheet-body char-form">
        {places && (
          <div className="form-field">
            <span className="field-label">Where it goes</span>
            <div className="segmented segmented-wide" role="group" aria-label="Where it goes">
              {places.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={option.value === place ? 'is-active' : ''}
                  aria-pressed={option.value === place}
                  onClick={() => setPlace(option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <p className="sheet-note">{places.find((option) => option.value === place)?.note}</p>
          </div>
        )}

        <label className="form-field">
          <span className="field-label">Name</span>
          <input
            className="input"
            value={name}
            maxLength={limits.name}
            required
            onChange={(event) => setName(event.target.value)}
          />
        </label>

        <div className="field-row">
          <label className="form-field">
            <span className="field-label">Role</span>
            <input
              className="input"
              value={role}
              maxLength={limits.role}
              list="role-options"
              autoCapitalize="none"
              required
              onChange={(event) => setRole(event.target.value)}
            />
            <datalist id="role-options">
              {roles.map((option) => (
                <option key={option} value={option} />
              ))}
            </datalist>
          </label>
          <label className="form-field field-number">
            <span className="field-label">Max HP</span>
            <input
              className="input"
              type="number"
              inputMode="numeric"
              value={hp}
              min={1}
              max={limits.hp}
              step={1}
              required
              onChange={(event) => setHp(event.target.value)}
            />
          </label>
        </div>

        <label className="form-field">
          <span className="field-label">Trait</span>
          <textarea
            className="input"
            value={trait}
            maxLength={limits.text}
            rows={2}
            onChange={(event) => setTrait(event.target.value)}
          />
        </label>

        <div className="field-label">Abilities</div>
        {abilities.map((row, i) => (
          <div key={row.key} className="ability-edit" role="group" aria-label={`Ability ${i + 1}`}>
            <div className="field-row">
              <input
                className="input"
                value={row.name}
                maxLength={limits.name}
                placeholder="Ability name"
                aria-label={`Ability ${i + 1} name`}
                onChange={(event) => updateRow(row.key, { name: event.target.value })}
              />
              {/* A visible label: a title tooltip never shows on an iPad. */}
              <label className="form-field field-number">
                <span className="field-label">⚡ Cost</span>
                <input
                  className="input"
                  type="number"
                  inputMode="numeric"
                  value={row.cost}
                  min={0}
                  max={limits.cost}
                  step={1}
                  aria-label={`Ability ${i + 1} energy cost`}
                  onChange={(event) => updateRow(row.key, { cost: event.target.value })}
                />
              </label>
              <button
                type="button"
                className="btn btn-ghost"
                aria-label={`Remove ability ${i + 1}`}
                onClick={() => setAbilities((rows) => rows.filter((other) => other.key !== row.key))}
              >
                Remove
              </button>
            </div>
            <textarea
              className="input"
              value={row.text}
              maxLength={limits.text}
              rows={2}
              placeholder="What it does"
              aria-label={`Ability ${i + 1} text`}
              onChange={(event) => updateRow(row.key, { text: event.target.value })}
            />
          </div>
        ))}
        <button type="button" className="btn" disabled={abilities.length >= limits.abilities} onClick={addRow}>
          + Add ability {abilities.length >= limits.abilities && `(max ${limits.abilities})`}
        </button>
      </div>

      <footer className="sheet-footer">
        {!edit && (
          <p className="sheet-hint">
            Needs a name, a role and HP 1–{limits.hp}. Each ability needs a name and a cost 0–{limits.cost}.
          </p>
        )}
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary" disabled={!edit}>
          Save
        </button>
      </footer>
    </form>
  )
}

/** A row the player added and never filled in. */
function isBlank(row: AbilityRow): boolean {
  return !row.name.trim() && !row.text.trim() && (row.cost.trim() === '' || row.cost.trim() === '0')
}

/** A typed number, or NaN when the field is empty, so the model rejects it. */
function toNumber(text: string): number {
  return text.trim() === '' ? NaN : Number(text)
}
