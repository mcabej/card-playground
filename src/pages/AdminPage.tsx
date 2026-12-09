import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import type { AdminOverviewResponse } from '../../shared/archive.ts'
import { AdminBalanceTab } from '../components/admin/AdminBalanceTab.tsx'
import { AdminNotesTab } from '../components/admin/AdminNotesTab.tsx'
import { AdminScenariosTab } from '../components/admin/AdminScenariosTab.tsx'
import { AdminSessionDetail } from '../components/admin/AdminSessionDetail.tsx'
import { AdminSessionsTab } from '../components/admin/AdminSessionsTab.tsx'
import { LoadMessage, Metric, ViewPicker } from '../components/admin/AdminUi.tsx'
import {
  AdminApiError, fetchAdminOverview, forgetAdminPasscode, readAdminPasscode, saveAdminPasscode, verifyAdminPasscode,
} from '../game/adminApi.ts'
import { navigate } from '../game/router.ts'
import { useAdminResource } from '../game/useAdminResource.ts'

type Tab = 'notes' | 'balance' | 'scenarios' | 'sessions'
const TABS: readonly { value: Tab; label: string }[] = [
  { value: 'notes', label: 'Notes' },
  { value: 'balance', label: 'Balance' },
  { value: 'scenarios', label: 'Scenarios' },
  { value: 'sessions', label: 'Sessions' },
]

type Access =
  | { kind: 'locked'; error: string }
  | { kind: 'checking'; passcode: string }
  | { kind: 'unlocked'; passcode: string; overview: AdminOverviewResponse }

function initialAccess(): Access {
  const passcode = readAdminPasscode()
  return passcode ? { kind: 'checking', passcode } : { kind: 'locked', error: '' }
}

function errorMessage(error: unknown): string {
  return error instanceof AdminApiError ? error.message : 'Something went wrong. Try again.'
}

export function AdminPage({ sessionId }: { sessionId: string | null }) {
  const [access, setAccess] = useState(initialAccess)
  const activeCredentials = useRef<Extract<Access, { kind: 'unlocked' }> | null>(null)

  useEffect(() => {
    if (access.kind === 'unlocked') {
      activeCredentials.current = access
      return () => { activeCredentials.current = null }
    }
    if (access.kind !== 'checking') return
    let active = true
    void (async () => {
      await Promise.resolve()
      if (!active) return
      try {
        await verifyAdminPasscode(access.passcode)
        if (!active) return
        const overview = await fetchAdminOverview(access.passcode)
        if (!active) return
        saveAdminPasscode(access.passcode)
        setAccess({ kind: 'unlocked', passcode: access.passcode, overview })
      } catch (error) {
        if (!active) return
        if (error instanceof AdminApiError && error.status === 401) forgetAdminPasscode()
        setAccess({ kind: 'locked', error: errorMessage(error) })
      }
    })()
    return () => { active = false }
  }, [access])

  const lock = useCallback((previous: Extract<Access, { kind: 'unlocked' }>, error = '') => {
    if (activeCredentials.current !== previous) return
    activeCredentials.current = null
    forgetAdminPasscode()
    setAccess({ kind: 'locked', error })
  }, [])

  if (access.kind === 'unlocked') {
    return <AdminHub credentials={access} sessionId={sessionId} onLock={lock} />
  }
  return <AdminGate busy={access.kind === 'checking'} error={access.kind === 'locked' ? access.error : ''}
    onUnlock={(passcode) => setAccess({ kind: 'checking', passcode })} />
}

function AdminGate({ busy, error, onUnlock }: {
  busy: boolean
  error: string
  onUnlock: (passcode: string) => void
}) {
  const [passcode, setPasscode] = useState('')
  const unlock = (event: FormEvent) => {
    event.preventDefault()
    if (busy || !passcode.trim()) return
    onUnlock(passcode.trim())
    setPasscode('')
  }
  return (
    <main className="home admin-page">
      <div className="home-card admin-gate">
        <h1 className="home-title">Playtest Hub</h1>
        <p className="home-lead">Unlock to review the playtest archive.</p>
        <form className="home-form" onSubmit={unlock}>
          <label className="field-label" htmlFor="admin-passcode">Admin passcode</label>
          <input id="admin-passcode" className="input" type="password" autoComplete="current-password" value={passcode}
            disabled={busy} onChange={(event) => setPasscode(event.target.value)} />
          <button type="submit" className="btn btn-primary btn-block" disabled={busy || !passcode.trim()}>
            {busy ? 'Unlocking…' : 'Unlock'}
          </button>
        </form>
        {busy && <p className="admin-muted" role="status">Checking access to the archive…</p>}
        {error && <p className="admin-error" role="alert">{error}</p>}
        <p className="home-note">Use <code>ADMIN_PASSCODE</code>. If it’s unset, use <code>AI_PASSCODE</code>.</p>
        <button type="button" className="btn btn-ghost" onClick={() => navigate('/')}><span aria-hidden="true">←</span> Card Playground</button>
      </div>
    </main>
  )
}

function AdminHub({ credentials, sessionId, onLock }: {
  credentials: Extract<Access, { kind: 'unlocked' }>
  sessionId: string | null
  onLock: (credentials: Extract<Access, { kind: 'unlocked' }>, error?: string) => void
}) {
  const [tab, setTab] = useState<Tab>(() => sessionId === null ? 'notes' : 'sessions')
  const [revision, setRevision] = useState(0)
  const page = useRef<HTMLElement>(null)
  const viewedSession = useRef(sessionId)
  const onError = useCallback((error: unknown) => {
    const message = errorMessage(error)
    if (error instanceof AdminApiError && error.status === 401) onLock(credentials, message)
    return message
  }, [credentials, onLock])

  const access = { passcode: credentials.passcode, revision, onError }
  const overview = useAdminResource(access, fetchAdminOverview, { initial: credentials.overview })
  const { counts, sessions } = overview.data ?? credentials.overview

  const reload = () => setRevision((current) => current + 1)

  useEffect(() => {
    viewedSession.current = sessionId
    page.current?.scrollTo({ top: 0 })
  }, [tab, sessionId])

  const showList = (next: Tab) => {
    setTab(next)
    if (sessionId !== null) navigate('/admin', true)
  }
  const openSession = (id: string) => navigate(`/admin/sessions/${encodeURIComponent(id)}`)
  const sessionDeleted = (id: string) => {
    overview.update((current) => {
      const deleted = current.sessions.find((item) => item.id === id)
      if (!deleted) return current
      return {
        counts: {
          ...current.counts,
          sessions: current.counts.sessions - 1,
          liveSessions: current.counts.liveSessions - (deleted.status === 'live' ? 1 : 0),
          notes: current.counts.notes - deleted.noteCount,
          results: current.counts.results - deleted.resultCount,
          scenarios: current.counts.scenarios - deleted.scenarioCount,
        },
        sessions: current.sessions.filter((item) => item.id !== id),
      }
    })
    // A delete may finish after opening another session or leaving the hub.
    if (page.current && viewedSession.current === id) showList('sessions')
    reload()
  }

  return (
    <main className="admin-page" ref={page}>
      <div className="admin-shell">
        <div className="admin-topbar">
          <button type="button" className="btn btn-ghost" onClick={() => navigate('/')}>
            <span aria-hidden="true">←</span> Card Playground
          </button>
          <button type="button" className="btn btn-ghost" title="Forget the passcode on this device"
            onClick={() => onLock(credentials)}>Sign out</button>
        </div>
        <header className="admin-header">
          <div className="admin-title">
            <h1>Playtest Hub</h1>
            <p className="admin-muted">Notes, results and saved scenarios from every playtest.</p>
          </div>
          <button type="button" className="btn" disabled={overview.pending} onClick={reload}>
            {overview.pending ? 'Refreshing…' : 'Refresh'}
          </button>
        </header>
        <dl className="admin-metrics admin-overview-metrics">
          <Metric label="Sessions" value={counts.sessions}>
            {counts.liveSessions > 0 && <span className="admin-badge admin-live">{counts.liveSessions} live</span>}
          </Metric>
          <Metric label="Notes" value={counts.notes} />
          <Metric label="Recorded games" value={counts.results} />
          <Metric label="Scenarios" value={counts.scenarios} />
          <Metric label="AI prompts" value={counts.aiPrompts} />
        </dl>
        <LoadMessage pending={overview.pending} error={overview.error} />
        <nav aria-label="Playtest Hub">
          <ViewPicker label="Archive views" variant="tabs" value={sessionId === null ? tab : 'sessions'} options={TABS} onChange={showList} />
        </nav>
        {tab === 'notes' && <AdminNotesTab access={access} sessions={sessions} visible={sessionId === null} onOpenSession={openSession} />}
        {tab === 'balance' && <AdminBalanceTab access={access} sessions={sessions} visible={sessionId === null} onOpenSession={openSession} />}
        {tab === 'scenarios' && <AdminScenariosTab access={access} sessions={sessions} visible={sessionId === null} onOpenSession={openSession} onArchiveChange={reload} />}
        {tab === 'sessions' && <AdminSessionsTab sessions={sessions} visible={sessionId === null} onOpenSession={openSession} />}
        {sessionId !== null && (
          <AdminSessionDetail key={sessionId} id={sessionId} access={access}
            onBack={() => showList(tab)} onDeleted={sessionDeleted} onArchiveChange={reload} />
        )}
      </div>
    </main>
  )
}
