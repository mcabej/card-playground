import { useCallback, useMemo, useState } from 'react'
import { formatSessionMarkdown, type ArchivedLogEntry, type SessionDetail } from '../../../shared/archive.ts'
import { aiEntryText } from '../../../shared/protocol.ts'
import { deleteAdminSession, fetchAdminSession } from '../../game/adminApi.ts'
import { matchesSearch, sourceLabel } from '../../game/adminHelpers.ts'
import { useAdminResource, type AdminDataAccess } from '../../game/useAdminResource.ts'
import { NoteCard, ResultCard } from './AdminActivityCards.tsx'
import { ScenarioList } from './AdminScenariosTab.tsx'
import { AdminSetup } from './AdminSetup.tsx'
import { Badges, DeleteControl, DownloadJson, Empty, GameTurn, LoadMessage, MarkdownExport, SearchField, StatusBadge, Timestamp, ViewPicker } from './AdminUi.tsx'

type View = 'setup' | 'notes' | 'log' | 'results' | 'ai' | 'scenarios'

export function AdminSessionDetail({ id, access, onBack, onDeleted, onArchiveChange }: {
  id: string
  access: AdminDataAccess
  onBack: () => void
  onDeleted: (id: string) => void
  onArchiveChange: () => void
}) {
  const load = useCallback((passcode: string) => fetchAdminSession(passcode, id), [id])
  const { data: session, error, pending, update } = useAdminResource(access, load)
  const [view, setView] = useState<View>('setup')
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const file = `playtest-session-${id.replace(/[^a-zA-Z0-9_-]/g, '-')}`

  const remove = async () => {
    setDeleting(true)
    setDeleteError('')
    try {
      await deleteAdminSession(access.passcode, id)
      onDeleted(id)
    } catch (error) {
      setDeleteError(access.onError(error))
    } finally {
      setDeleting(false)
    }
  }

  const scenarioDeleted = (scenarioId: string) => {
    update((current) => {
      const scenarios = current.scenarios.filter((row) => row.id !== scenarioId)
      return { ...current, scenarios, scenarioCount: scenarios.length }
    })
    onArchiveChange()
  }

  const views: { value: View; label: string }[] = session ? [
    { value: 'setup', label: 'Overview & Setup' },
    { value: 'notes', label: `Notes (${session.notes.length})` },
    { value: 'log', label: `Game Log (${session.logs.length})` },
    { value: 'results', label: `Results (${session.results.length})` },
    { value: 'ai', label: `AI Helper (${session.aiTranscript.length})` },
    { value: 'scenarios', label: `Scenarios (${session.scenarios.length})` },
  ] : []

  return (
    <section className="admin-stack" aria-label="Session detail">
      <div><button className="btn btn-ghost admin-back" type="button" onClick={onBack}><span aria-hidden="true">←</span> Back</button></div>
      <LoadMessage pending={pending} error={error} />
      {session && (
        <>
          <header className="admin-card admin-session-header">
            <div className="admin-card-heading">
              <div>
                <div className="admin-inline"><h2>{sourceLabel(session)}</h2><StatusBadge status={session.status} /></div>
                <p>{session.players.p1} vs {session.players.p2}</p>
              </div>
              <div className="admin-actions">
                <MarkdownExport filename={`${file}.md`} markdown={() => formatSessionMarkdown(session)} />
                <DownloadJson filename={`${file}.json`} data={session} />
                <DeleteControl label="Delete session" busy={deleting} onDelete={remove} />
              </div>
            </div>
            <div className="admin-inline admin-muted">
              <span>Created <Timestamp at={session.createdAt} /></span>
              <span>Updated <Timestamp at={session.updatedAt} /></span>
              {session.archivedAt !== null && <span>Archived <Timestamp at={session.archivedAt} /></span>}
            </div>
            <Badges values={session.configBadges} />
            {deleteError && <p className="admin-error" role="alert">{deleteError}</p>}
          </header>
          <ViewPicker label="Session views" variant="tabs" value={view} options={views} onChange={setView} />
          {view === 'setup' && <AdminSetup config={session.config} />}
          {view === 'notes' && <SessionNotes notes={session.notes} />}
          {view === 'log' && <SessionLog logs={session.logs} />}
          {view === 'results' && <SessionResults results={session.results} />}
          {view === 'ai' && <SessionAi session={session} />}
          {view === 'scenarios' && <ScenarioList access={access} scenarios={session.scenarios} onDeleted={scenarioDeleted} />}
        </>
      )}
    </section>
  )
}

function SessionNotes({ notes }: { notes: SessionDetail['notes'] }) {
  if (!notes.length) return <Empty>No notes in this session.</Empty>
  const newestFirst = [...notes].sort((a, b) => b.at - a.at || b.logId - a.logId)
  return <div className="admin-list">{newestFirst.map((note) => <NoteCard key={note.id} note={note} />)}</div>
}

function SessionResults({ results }: { results: SessionDetail['results'] }) {
  if (!results.length) return <Empty>No recorded games in this session.</Empty>
  return <div className="admin-list">
    {results.map((result, index) => ({ result, index })).sort((a, b) => b.result.at - a.result.at || b.index - a.index)
      .map(({ result, index }) => <ResultCard key={result.n || `legacy-${index}`} result={result} />)}
  </div>
}

function SessionAi({ session }: { session: SessionDetail }) {
  if (!session.aiTranscript.length) return <Empty>No AI helper activity in this session.</Empty>
  return (
    <div className="admin-list">
      {session.aiTranscript.map((entry) => (
        <article className="admin-card" key={entry.id}>
          <div className="admin-inline">
            <strong>{entry.from === 'player' ? session.players[entry.seat] : `AI reply to ${session.players[entry.seat]}`}</strong>
            <span className="admin-muted"><Timestamp at={entry.at} /></span>
            {entry.error && <span className="admin-badge admin-badge-error">Error</span>}
            {entry.changed && <span className="admin-badge admin-source">Changed</span>}
          </div>
          <p className="admin-prewrap">{aiEntryText(entry)}</p>
        </article>
      ))}
    </div>
  )
}

const LOG_FILTERS = [{ value: 'all', label: 'All' }, { value: 'notes', label: 'Notes only' }] as const
const LOG_ORDERS = [{ value: 'newest', label: 'Newest first' }, { value: 'oldest', label: 'Chronological' }] as const

function SessionLog({ logs }: { logs: readonly ArchivedLogEntry[] }) {
  const [q, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | 'notes'>('all')
  const [order, setOrder] = useState<'newest' | 'oldest'>('newest')
  const entries = useMemo(() => {
    const query = q.trim().toLowerCase()
    const direction = order === 'newest' ? -1 : 1
    return logs.filter((entry) => (filter === 'all' || entry.note) && matchesSearch(query, [entry.text, entry.author]))
      .sort((a, b) => direction * (a.at - b.at || a.logId - b.logId))
  }, [logs, q, filter, order])

  return (
    <div className="admin-stack">
      <div className="admin-filters">
        <SearchField label="Search game log" value={q} placeholder="Log text or author" onChange={setQuery} />
        <ViewPicker label="Log entries" value={filter} options={LOG_FILTERS} onChange={setFilter} />
        <ViewPicker label="Log order" value={order} options={LOG_ORDERS} onChange={setOrder} />
      </div>
      {entries.length ? (
        <ol className="admin-log">
          {entries.map((entry) => (
            <li key={entry.logId} className={entry.note ? 'is-note' : undefined}>
              <div className="admin-inline admin-muted">
                <strong>{entry.author}</strong>
                <Timestamp at={entry.at} />
                <GameTurn game={entry.gameNumber} turn={entry.turn} />
                {entry.note && <span className="admin-badge admin-source">Note</span>}
              </div>
              <p className="admin-prewrap">{entry.text}</p>
            </li>
          ))}
        </ol>
      ) : <Empty>{logs.length ? 'No log entries match these filters.' : 'No game log entries in this session.'}</Empty>}
    </div>
  )
}
