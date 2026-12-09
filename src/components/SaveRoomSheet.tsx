import { useEffect, useId, useState, type FormEvent } from 'react'
import type { GameState } from '../../shared/game.ts'
import { SCENARIO_NAME_MAX } from '../../shared/savedScenarios.ts'
import type { RoomSaves } from '../game/savedScenarios.ts'
import { suggestTableName } from '../game/tableName.ts'

interface Props {
  saves: RoomSaves
  state: GameState
  onClose: () => void
}

/**
 * Saves a snapshot of the room's table. The room sends it to the Playtest Hub with its notes, log and
 * results, which it sends there by itself anyway, so no passcode is needed.
 */
export function SaveRoomSheet({ saves, state, onClose }: Props) {
  const titleId = useId()
  const [name, setName] = useState(() => suggestTableName(state))
  // The latest result's number before this sheet last asked. Requests are numbered upwards, and a refusal
  // before sending gets a number too, so only a later result answers this sheet.
  const [askedAfter, setAskedAfter] = useState<number | null>(null)
  const result = askedAfter !== null && saves.result && saves.result.id > askedAfter ? saves.result : null
  const saving = saves.busy

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const save = (event: FormEvent) => {
    event.preventDefault()
    if (saving) return
    setAskedAfter(saves.result?.id ?? 0)
    saves.save(name)
  }

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet sheet-small" role="dialog" aria-labelledby={titleId} onClick={(event) => event.stopPropagation()}>
        <header className="sheet-header">
          <h2 className="sheet-name" id={titleId}>Save to Playtest Hub</h2>
          <button type="button" className="btn btn-ghost" onClick={onClose}>Close</button>
        </header>
        {result?.ok ? (
          <>
            <div className="sheet-body">
              <p role="status">Saved. The room sends it to the Playtest Hub with its notes and log.</p>
            </div>
            <footer className="sheet-footer">
              <button type="button" className="btn btn-primary" autoFocus onClick={onClose}>Done</button>
            </footer>
          </>
        ) : (
          <form className="sheet-plain-form" onSubmit={save}>
            <div className="sheet-body char-form">
              <label className="form-field">
                <span className="field-label">Table name</span>
                <input className="input" value={name} maxLength={SCENARIO_NAME_MAX} autoFocus disabled={saving}
                  onChange={(event) => setName(event.target.value)} />
              </label>
              <p className="sheet-note">
                Saves the cards, positions and settings. This room's notes, log and results go to the Hub by themselves. Open the table later from the Hub to play it again.
              </p>
              {result && !result.ok && <p className="admin-error" role="alert">{result.message}</p>}
            </div>
            <footer className="sheet-footer">
              <button type="submit" className="btn btn-primary" disabled={saving || !name.trim()}>
                {saving ? 'Saving…' : 'Save'}
              </button>
            </footer>
          </form>
        )}
      </div>
    </div>
  )
}
