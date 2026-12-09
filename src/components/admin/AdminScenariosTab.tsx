import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { summarizeConfig, type ArchivedScenarioMeta, type ArchivedScenarioRecord, type SessionSummary } from '../../../shared/archive.ts'
import { ALL_ZONES, DRAFT_MODE_INFO, SCREEN_SYNC_INFO, zoneInUse, zoneKind, zoneOwner } from '../../../shared/game.ts'
import { scenarioFileName } from '../../../shared/scenario.ts'
import { deleteAdminScenario, fetchAdminScenario, fetchAdminScenarios, launchAdminScenarioRoom } from '../../game/adminApi.ts'
import { downloadTextFile, matchesSearch, sourceLabel } from '../../game/adminHelpers.ts'
import { stagePracticeScenario } from '../../game/pendingScenario.ts'
import { navigate } from '../../game/router.ts'
import { useAdminResource, type AdminDataAccess } from '../../game/useAdminResource.ts'
import { Badges, DeleteControl, Empty, LoadMessage, OpenSessionButton, SearchField, SessionSelect, SourceBadge, Timestamp } from './AdminUi.tsx'

export function AdminScenariosTab({ access, sessions, visible, onOpenSession, onArchiveChange }: {
  access: AdminDataAccess
  sessions: readonly SessionSummary[]
  visible: boolean
  onOpenSession: (id: string) => void
  onArchiveChange: () => void
}) {
  const { data, pending, error, update } = useAdminResource(access, fetchAdminScenarios, { enabled: visible })
  const [q, setQuery] = useState('')
  const [sessionId, setSession] = useState<string>()
  const query = q.trim().toLowerCase()
  const scenarios = data?.filter((row) => (!sessionId || row.sessionId === sessionId) && matchesSearch(query, [row.name, sourceLabel(row)]))

  return (
    <section className="admin-stack" aria-label="Scenarios" hidden={!visible}>
      <div className="admin-filters">
        <SearchField value={q} placeholder="Scenario name or room" onChange={setQuery} />
        <SessionSelect sessions={sessions} value={sessionId} onChange={setSession} />
      </div>
      <LoadMessage pending={pending} error={error} />
      {scenarios && <ScenarioList access={access} scenarios={scenarios} onOpenSession={onOpenSession} onDeleted={(id) => {
        update((rows) => rows.filter((row) => row.id !== id))
        onArchiveChange()
      }} />}
    </section>
  )
}

export function ScenarioList({ access, scenarios, onOpenSession, onDeleted }: {
  access: AdminDataAccess
  scenarios: readonly ArchivedScenarioMeta[]
  onOpenSession?: (id: string) => void
  onDeleted: (id: string) => void
}) {
  if (!scenarios.length) return <Empty>No saved scenarios match this view.</Empty>
  return (
    <div className="admin-list">
      {scenarios.map((item) => <ScenarioRow key={item.id} access={access} item={item} onOpenSession={onOpenSession} onDeleted={onDeleted} />)}
    </div>
  )
}

function ScenarioRow({ access, item, onOpenSession, onDeleted }: {
  access: AdminDataAccess
  item: ArchivedScenarioMeta
  onOpenSession?: (id: string) => void
  onDeleted: (id: string) => void
}) {
  const { id, name } = item
  const { passcode, revision, onError } = access
  const [expanded, setExpanded] = useState(false)
  type ScenarioAction = 'download' | 'delete' | 'launch' | 'practice'
  const [action, setAction] = useState<ScenarioAction | null>(null)
  const [actionError, setActionError] = useState('')
  const detailsId = useId()
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  const cache = useRef<{ revision: number; promise: Promise<ArchivedScenarioRecord> } | null>(null)
  const load = useCallback((credential: string) => {
    if (cache.current?.revision === revision) return cache.current.promise
    const promise = fetchAdminScenario(credential, id).catch((error: unknown) => {
      if (cache.current?.promise === promise) cache.current = null
      throw error
    })
    cache.current = { revision, promise }
    return promise
  }, [id, revision])
  const inspection = useAdminResource(access, load, { enabled: expanded })

  const run = async (intent: ScenarioAction) => {
    setAction(intent)
    setActionError('')
    try {
      if (intent === 'delete') {
        await deleteAdminScenario(passcode, id)
        onDeleted(id)
      } else if (intent === 'launch') {
        const roomId = await launchAdminScenarioRoom(passcode, id)
        if (mounted.current) navigate(`/r/${roomId}`)
      } else {
        const { scenario } = await load(passcode)
        if (!mounted.current) return
        if (intent === 'practice') {
          stagePracticeScenario(scenario)
          navigate('/local')
        } else {
          downloadTextFile(scenarioFileName(scenario.name), JSON.stringify(scenario, null, 2), 'application/json')
        }
      }
    } catch (error) {
      setActionError(onError(error))
    } finally {
      setAction(null)
    }
  }

  const busy = action !== null

  return (
    <article className="admin-card">
      <div className="admin-card-heading">
        <div>
          <h3>{name}</h3>
          <div className="admin-inline admin-muted">
            <SourceBadge item={item} />
            <span>{DRAFT_MODE_INFO[item.mode].name}</span>
            <span>{item.turn === null ? 'No turn marker' : `Turn ${item.turn}`}</span>
            <span>{item.characterCount} {item.characterCount === 1 ? 'character' : 'characters'}</span>
          </div>
        </div>
        <div className="admin-actions">
          <button type="button" className="btn" disabled={busy} onClick={() => void run('practice')}>
            {action === 'practice' ? 'Opening…' : 'Open in practice'}
          </button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void run('launch')}>
            {action === 'launch' ? 'Starting…' : 'Launch room'}
          </button>
        </div>
      </div>
      <div className="admin-card-footer">
        <p className="admin-muted">Saved{item.byName ? ` by ${item.byName}` : ''} · <Timestamp at={item.savedAt} /></p>
        <div className="admin-actions admin-secondary-actions">
          <button type="button" className="btn btn-ghost" aria-expanded={expanded} aria-controls={detailsId}
            disabled={busy} onClick={() => setExpanded(!expanded)}>{expanded ? 'Hide details' : 'Inspect'}</button>
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void run('download')}>
            {action === 'download' ? 'Preparing…' : 'Download .json'}
          </button>
          {onOpenSession && <OpenSessionButton id={item.sessionId} onOpen={onOpenSession} disabled={busy} />}
          <DeleteControl label="Delete" busy={action === 'delete'} disabled={busy} onDelete={() => void run('delete')} />
        </div>
      </div>
      {actionError && <p className="admin-error" role="alert">{actionError}</p>}
      <div id={detailsId} className="admin-inspection admin-stack" hidden={!expanded}>
        {expanded && <LoadMessage pending={inspection.pending} error={inspection.error} />}
        {expanded && inspection.data && <ScenarioInspection record={inspection.data} />}
      </div>
    </article>
  )
}

function ScenarioInspection({ record }: { record: ArchivedScenarioRecord }) {
  const { scenario } = record
  const names = new Map(scenario.characters.map(({ id, name }) => [id, name]))
  const table = { mode: scenario.mode, rowCount: scenario.settings.rowCount, piles: scenario.piles }
  const zones = ALL_ZONES.filter((zone) => zoneInUse(table, zone))
  return (
    <>
      <Badges values={[...summarizeConfig(scenario), SCREEN_SYNC_INFO[scenario.screenSync].name]} />
      <p className="admin-muted">
        {scenario.turnMarker === null ? 'No turn marker' : `Turn ${scenario.turnMarker.number} · Player ${scenario.turnMarker.seat === 'p1' ? 1 : 2}`}
      </p>
      <div><h4>Character roster</h4><p>{scenario.characters.map(({ name }) => name).join(', ') || 'Empty'}</p></div>
      <div className="admin-stack">
        <h4>Cards by zone</h4>
        <div className="admin-setup-grid">
          {zones.map((zone) => {
            const owner = zoneOwner(zone)
            const kind = zoneKind(zone)
            const name = scenario.zoneNames[kind === 'deck' && scenario.mode === 'drawKeep' ? 'pool' : kind]
            const cards = scenario.zones[zone] ?? []
            return (
              <div className="admin-lineup" key={zone}>
                <h4>{owner ? `Player ${owner === 'p1' ? 1 : 2} · ` : ''}{name} <span className="admin-muted">({cards.length})</span></h4>
                {cards.length ? <ul className="admin-zone-cards">
                  {cards.map((card, index) => (
                    <li key={index}><strong>{names.get(card.character)}</strong> <span className="admin-muted">{card.hp} HP · {card.energy} energy</span></li>
                  ))}
                </ul> : <p className="admin-muted">Empty</p>}
              </div>
            )
          })}
        </div>
      </div>
    </>
  )
}
