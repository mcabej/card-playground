import { useMemo, useState } from 'react'
import { formatNotesMarkdown, type SessionSummary } from '../../../shared/archive.ts'
import { fetchAdminNotes } from '../../game/adminApi.ts'
import { collectConfigBadges, filterNotes, type ArchiveFilters } from '../../game/adminHelpers.ts'
import { useAdminResource, type AdminDataAccess } from '../../game/useAdminResource.ts'
import { NoteCard } from './AdminActivityCards.tsx'
import { BadgeSelect, DownloadJson, Empty, LoadMessage, MarkdownExport, ModeSelect, SearchField, SessionSelect, WindowSelect } from './AdminUi.tsx'

const DEFAULT_FILTERS: Omit<ArchiveFilters, 'now'> & { q: string } = { q: '', window: 'all' }

export function AdminNotesTab({ access, sessions, visible, onOpenSession }: {
  access: AdminDataAccess
  sessions: readonly SessionSummary[]
  visible: boolean
  onOpenSession: (id: string) => void
}) {
  const { data, loadedAt, pending, error } = useAdminResource(access, fetchAdminNotes, { enabled: visible })
  const [filters, setFilters] = useState(DEFAULT_FILTERS)
  const { q, mode, sessionId, badge, window } = filters
  const badges = useMemo(() => collectConfigBadges(data ?? []), [data])
  const notes = useMemo(() => filterNotes(data ?? [], { ...filters, now: loadedAt }), [data, filters, loadedAt])
  const hasFilters = Boolean(q || mode || sessionId || badge || window !== 'all')

  return (
    <section className="admin-stack" aria-label="Notes" hidden={!visible}>
      <div className="admin-filters">
        <SearchField value={q} placeholder="Note, author, room or badge" onChange={(q) => setFilters({ ...filters, q })} />
        <ModeSelect value={mode} onChange={(mode) => setFilters({ ...filters, mode })} />
        <SessionSelect sessions={sessions} value={sessionId} onChange={(sessionId) => setFilters({ ...filters, sessionId })} />
        <BadgeSelect badges={badges} value={badge} onChange={(badge) => setFilters({ ...filters, badge })} />
        <WindowSelect value={window} onChange={(window) => setFilters({ ...filters, window })} />
        <button type="button" className="btn btn-ghost" disabled={!hasFilters} onClick={() => setFilters(DEFAULT_FILTERS)}>Clear filters</button>
      </div>
      <div className="admin-toolbar">
        <p className="admin-muted">{data && `${notes.length} ${notes.length === 1 ? 'note' : 'notes'}`}</p>
        <div className="admin-actions">
          <MarkdownExport filename="playtest-notes.md" markdown={() => formatNotesMarkdown(notes)} disabled={!data} />
          <DownloadJson filename="playtest-notes.json" data={notes} disabled={!data} />
        </div>
      </div>
      <LoadMessage pending={pending} error={error} />
      {data && (notes.length ? (
        <div className="admin-list">{notes.map((note) => <NoteCard key={note.id} note={note} onOpenSession={onOpenSession} />)}</div>
      ) : <Empty>{hasFilters ? 'No notes match these filters.' : 'No playtest notes saved yet.'}</Empty>)}
    </section>
  )
}
