import { useEffect, useId, useState, type FormEvent } from 'react'
import type { GameState } from '../../shared/game.ts'
import { SCENARIO_NAME_MAX } from '../../shared/savedScenarios.ts'
import { navigate } from '../game/router.ts'
import { suggestTableName } from '../game/tableName.ts'
import type { SaveTableResult } from '../game/useLocalGame.ts'

type Submission = { kind: 'ready'; error?: string } | { kind: 'saving' } | { kind: 'saved'; sessionId: string }

interface Props {
  state: GameState
  saveTable: (tableName: string) => Promise<SaveTableResult>
  onClose: () => void
}

/**
 * Saves a snapshot of the practice table to the Playtest Hub. The game's notes, log and results are
 * logged there as it is played, so the table is all this adds.
 */
export function SavePracticeSheet({ state, saveTable, onClose }: Props) {
  const titleId = useId()
  const [name, setName] = useState(() => suggestTableName(state))
  const [submission, setSubmission] = useState<Submission>({ kind: 'ready' })
  const saving = submission.kind === 'saving'

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, saving])

  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (submission.kind !== 'ready') return
    setSubmission({ kind: 'saving' })
    const result = await saveTable(name)
    setSubmission(result.ok ? { kind: 'saved', sessionId: result.sessionId } : { kind: 'ready', error: result.error })
  }

  return (
    <div className="sheet-backdrop" onClick={() => { if (!saving) onClose() }}>
      <div className="sheet sheet-small" role="dialog" aria-labelledby={titleId} onClick={(event) => event.stopPropagation()}>
        <header className="sheet-header">
          <h2 className="sheet-name" id={titleId}>Save to Playtest Hub</h2>
          <button type="button" className="btn btn-ghost" disabled={saving} onClick={onClose}>Close</button>
        </header>
        {submission.kind === 'saved' ? (
          <>
            <div className="sheet-body">
              <p role="status">Saved to Playtest Hub.</p>
            </div>
            <footer className="sheet-footer">
              <button type="button" className="btn" onClick={() => navigate(`/admin/sessions/${encodeURIComponent(submission.sessionId)}`)}>
                Open in Playtest Hub
              </button>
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
                Saves the cards, positions and settings. This game's notes, log and results go to the Hub by themselves. Open the table later from the Hub to play it again.
              </p>
              {submission.kind === 'ready' && submission.error && <p className="admin-error" role="alert">{submission.error}</p>}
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
