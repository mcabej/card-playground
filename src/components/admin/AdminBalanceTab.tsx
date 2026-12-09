import { useMemo, useState } from 'react'
import type { SessionSummary } from '../../../shared/archive.ts'
import { fetchAdminResults } from '../../game/adminApi.ts'
import { collectConfigBadges, filterResults, summarizeBalance, type ArchiveFilters, type CharacterSort, type CharacterSortKey } from '../../game/adminHelpers.ts'
import { useAdminResource, type AdminDataAccess } from '../../game/useAdminResource.ts'
import { ResultCard } from './AdminActivityCards.tsx'
import { BadgeSelect, DownloadJson, Empty, LoadMessage, Metric, ModeSelect, SessionSelect, WindowSelect } from './AdminUi.tsx'

const COLUMNS: readonly { key: CharacterSortKey; label: string }[] = [
  { key: 'name', label: 'Character' },
  { key: 'games', label: 'Games' },
  { key: 'wins', label: 'Won' },
  { key: 'losses', label: 'Lost' },
  { key: 'draws', label: 'Drew' },
  { key: 'winRate', label: 'Win %' },
  { key: 'defeated', label: 'Defeated' },
  { key: 'playRate', label: 'Play %' },
]

export function AdminBalanceTab({ access, sessions, visible, onOpenSession }: {
  access: AdminDataAccess
  sessions: readonly SessionSummary[]
  visible: boolean
  onOpenSession: (id: string) => void
}) {
  const { data, loadedAt, pending, error } = useAdminResource(access, fetchAdminResults, { enabled: visible })
  const [filters, setFilters] = useState<Omit<ArchiveFilters, 'now'>>({ window: 'all' })
  const [sort, setSort] = useState<Required<CharacterSort>>({ key: 'games', direction: 'descending' })
  const { mode, sessionId, badge, window } = filters
  const badges = useMemo(() => collectConfigBadges(data ?? []), [data])
  const results = useMemo(() => filterResults(data ?? [], { ...filters, now: loadedAt }).sort((a, b) => b.result.at - a.result.at), [data, filters, loadedAt])
  const stats = useMemo(() => summarizeBalance(results, sort), [results, sort])

  const sortBy = (key: CharacterSortKey) => setSort((previous) => ({
    key,
    direction: previous.key === key
      ? previous.direction === 'ascending' ? 'descending' : 'ascending'
      : key === 'name' ? 'ascending' : 'descending',
  }))

  return (
    <section className="admin-stack" aria-label="Balance" hidden={!visible}>
      <div className="admin-filters">
        <ModeSelect value={mode} onChange={(mode) => setFilters({ ...filters, mode })} />
        <SessionSelect sessions={sessions} value={sessionId} onChange={(sessionId) => setFilters({ ...filters, sessionId })} />
        <BadgeSelect badges={badges} value={badge} onChange={(badge) => setFilters({ ...filters, badge })} />
        <WindowSelect value={window} onChange={(window) => setFilters({ ...filters, window })} />
        <DownloadJson filename="playtest-results.json" data={results} disabled={!data} />
      </div>
      <LoadMessage pending={pending} error={error} />
      {data && (
        <>
          <dl className="admin-metrics admin-balance-metrics">
            <Metric label="Games" value={stats.games} />
            <Metric label="Avg turns" value={stats.avgTurn?.toFixed(1) ?? '—'}>{stats.trackedTurnGames} with turn data</Metric>
            <Metric label="Draws" value={stats.draws} />
            <Metric label="Characters seen" value={stats.uniqueCharacters} />
          </dl>
          <section className="admin-stack" aria-labelledby="character-balance">
            <h2 id="character-balance">Character Balance</h2>
            {stats.characters.length ? (
              <div className="admin-table-scroll" tabIndex={0} role="region" aria-labelledby="character-balance">
                <table className="admin-table">
                  <caption>Games counts one appearance per side. Play % counts each recorded game once.</caption>
                  <thead>
                    <tr>{COLUMNS.map(({ key, label }) => (
                      <th key={key} scope="col" aria-sort={sort.key === key ? sort.direction : undefined}>
                        <button type="button" onClick={() => sortBy(key)}>
                          {label}{sort.key === key && <span aria-hidden="true">{sort.direction === 'ascending' ? ' ↑' : ' ↓'}</span>}
                        </button>
                      </th>
                    ))}</tr>
                  </thead>
                  <tbody>
                    {stats.characters.map((row) => (
                      <tr key={row.name}>
                        <th scope="row">{row.name}</th><td>{row.games}</td><td>{row.wins}</td><td>{row.losses}</td><td>{row.draws}</td>
                        <td>
                          <span className="admin-rate">
                            <span className="admin-meter" aria-hidden="true"><span style={{ width: `${row.winRate}%` }} /></span>
                            {row.winRate.toFixed(1)}%
                          </span>
                        </td><td>{row.defeated}</td><td>{row.playRate.toFixed(1)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <Empty>No character appearances in these results.</Empty>}
          </section>
          <section className="admin-stack" aria-label="Recorded games">
            <h2>Recorded games</h2>
            {results.length ? (
              <div className="admin-list">
                {results.map((row) => <ResultCard key={row.id} archive={row} result={row.result} onOpenSession={onOpenSession} />)}
              </div>
            ) : <Empty>No recorded games match these filters.</Empty>}
          </section>
        </>
      )}
    </section>
  )
}
