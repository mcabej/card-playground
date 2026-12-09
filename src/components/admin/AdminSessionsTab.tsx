import { useState } from 'react'
import type { SessionSummary } from '../../../shared/archive.ts'
import { filterSessions, sourceLabel } from '../../game/adminHelpers.ts'
import { Badges, Empty, OpenSessionButton, SearchField, StatusBadge, Timestamp, ViewPicker } from './AdminUi.tsx'

type Status = 'all' | SessionSummary['status']
const STATUSES: readonly { value: Status; label: string }[] = [
  { value: 'all', label: 'All' }, { value: 'live', label: 'Live' }, { value: 'archived', label: 'Archived' },
]

export function AdminSessionsTab({ sessions, visible, onOpenSession }: {
  sessions: readonly SessionSummary[]
  visible: boolean
  onOpenSession: (id: string) => void
}) {
  const [q, setQuery] = useState('')
  const [status, setStatus] = useState<Status>('all')
  const filtered = filterSessions(sessions, { status, q })
  return (
    <section className="admin-stack" aria-label="Sessions" hidden={!visible}>
      <div className="admin-filters">
        <SearchField value={q} placeholder="Room, player or badge" onChange={setQuery} />
        <div className="admin-field admin-field-fit">
          <span aria-hidden="true">Status</span>
          <ViewPicker label="Session status" value={status} options={STATUSES} onChange={setStatus} />
        </div>
      </div>
      {filtered.length ? (
        <div className="admin-list">
          {filtered.map((session) => (
            <article className="admin-card admin-session-card" key={session.id}>
              <div className="admin-card-heading">
                <div>
                  <div className="admin-inline">
                    <h3>{sourceLabel(session)}</h3>
                    <StatusBadge status={session.status} />
                  </div>
                  <p>{session.players.p1} vs {session.players.p2}</p>
                </div>
                <OpenSessionButton id={session.id} onOpen={onOpenSession} />
              </div>
              <div className="admin-inline admin-muted">
                <span>Created <Timestamp at={session.createdAt} /></span>
                <span>Updated <Timestamp at={session.updatedAt} /></span>
                {session.archivedAt !== null && <span>Archived <Timestamp at={session.archivedAt} /></span>}
              </div>
              <dl className="admin-session-counts">
                <div><dt>Games</dt><dd>{session.gameCount}</dd></div>
                <div><dt>Notes</dt><dd>{session.noteCount}</dd></div>
                <div><dt>Results</dt><dd>{session.resultCount}</dd></div>
                <div><dt>Scenarios</dt><dd>{session.scenarioCount}</dd></div>
                <div><dt>Log lines</dt><dd>{session.logCount}</dd></div>
                <div><dt>AI entries</dt><dd>{session.aiCount}</dd></div>
              </dl>
              <Badges values={session.configBadges} />
            </article>
          ))}
        </div>
      ) : <Empty>{sessions.length ? 'No sessions match these filters.' : 'No sessions saved yet.'}</Empty>}
    </section>
  )
}
