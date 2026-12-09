import { useEffect, useId, useState, type FormEvent } from 'react'
import { EMPTY_PRACTICE_ARCHIVE, type PracticeArchivePayload } from '../../shared/archive.ts'
import { AdminApiError, readAdminPasscode, saveAdminPasscode, savePracticeSession } from '../game/adminApi.ts'
import { navigate } from '../game/router.ts'

type Submission = { kind: 'ready'; error?: string } | { kind: 'saving' } | { kind: 'saved'; id: string }

interface Props {
  buildPracticeArchive: (includeScenarios: boolean) => PracticeArchivePayload
  onClose: () => void
}

function countLabel(count: number, label: string): string {
  return `${count} ${label}${count === 1 ? '' : 's'}`
}

export function SavePracticeSheet({ buildPracticeArchive, onClose }: Props) {
  const titleId = useId()
  const [{ scenarios = [], ...session }] = useState(() => buildPracticeArchive(true))
  const [includeScenarios, setIncludeScenarios] = useState(scenarios.length > 0)
  const [passcode, setPasscode] = useState(() => readAdminPasscode() ?? '')
  const [submission, setSubmission] = useState<Submission>({ kind: 'ready' })
  const saving = submission.kind === 'saving'
  const hasContent = session.logs.length > 0 || session.results.length > 0 || (includeScenarios && scenarios.length > 0)
  const noteCount = session.logs.filter((entry) => entry.note).length

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, saving])

  const save = async (event: FormEvent) => {
    event.preventDefault()
    const credential = passcode.trim()
    if (submission.kind !== 'ready' || !hasContent || !credential) return
    setSubmission({ kind: 'saving' })
    try {
      const id = await savePracticeSession(credential, includeScenarios ? { ...session, scenarios } : session)
      saveAdminPasscode(credential)
      setSubmission({ kind: 'saved', id })
    } catch (error) {
      setSubmission({ kind: 'ready', error: error instanceof AdminApiError ? error.message : 'Could not save this practice session. Try again.' })
    }
  }

  return (
    <div className="sheet-backdrop" onClick={() => { if (!saving) onClose() }}>
      <div className="sheet sheet-small" role="dialog" aria-labelledby={titleId} onClick={(event) => event.stopPropagation()}>
        <header className="sheet-header">
          <h2 className="sheet-name" id={titleId}>Save to Playtest Hub</h2>
          <button type="button" className="btn btn-ghost" autoFocus disabled={saving} onClick={onClose}>Close</button>
        </header>
        {submission.kind === 'saved' ? (
          <div className="sheet-body">
            <p role="status">Saved to Playtest Hub.</p>
            <button type="button" className="btn btn-primary" autoFocus onClick={() => navigate(`/admin/sessions/${encodeURIComponent(submission.id)}`)}>
              Open in Playtest Hub
            </button>
          </div>
        ) : (
          <form className="sheet-body char-form" onSubmit={save}>
            <p className="sheet-note">
              This practice game is logged to the Playtest Hub as you play: moves, notes, results and AI chats. Save here to add
              the scenarios saved in this browser too.
            </p>
            <p>{countLabel(noteCount, 'note')} · {countLabel(session.logs.length, 'log line')} · {countLabel(session.results.length, 'recorded result')}</p>
            <label>
              <input type="checkbox" checked={includeScenarios} disabled={saving || scenarios.length === 0}
                onChange={(event) => setIncludeScenarios(event.target.checked)} />
              {' '}Include saved practice scenarios ({scenarios.length})
            </label>
            <label className="form-field">
              <span className="field-label">Admin passcode</span>
              <input className="input" type="password" autoComplete="current-password" value={passcode} disabled={saving}
                onChange={(event) => setPasscode(event.target.value)} />
            </label>
            {!hasContent && <p className="sheet-note">{EMPTY_PRACTICE_ARCHIVE}</p>}
            {submission.kind === 'ready' && submission.error && <p className="admin-error" role="alert">{submission.error}</p>}
            <button type="submit" className="btn btn-primary" disabled={saving || !hasContent || !passcode.trim()}>
              {saving ? 'Saving…' : 'Save to Playtest Hub'}
            </button>
          </form>
        )}
      </div>
    </div>
  )
}
