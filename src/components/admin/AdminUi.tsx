import { useEffect, useState, type ReactNode } from 'react'
import type { SessionSummary } from '../../../shared/archive.ts'
import { DRAFT_MODE_INFO, DRAFT_MODES, type DraftMode } from '../../../shared/game.ts'
import { copyToClipboard, downloadTextFile, sourceLabel, TIME_WINDOWS, type TimeWindow } from '../../game/adminHelpers.ts'

const timestamp = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })

export function Timestamp({ at }: { at: number }) {
  return <time dateTime={new Date(at).toISOString()}>{timestamp.format(at)}</time>
}

export function GameTurn({ game, turn }: { game?: number; turn: number | null }) {
  if (game === undefined && turn === null) return null
  return <span>{game === undefined ? '' : `Game ${game}`}{game !== undefined && turn !== null ? ' · ' : ''}{turn === null ? '' : `Turn ${turn}`}</span>
}

export function Badges({ values }: { values: readonly string[] }) {
  if (!values.length) return null
  return <div className="admin-badges">{[...new Set(values)].map((value) => <span className="admin-badge" key={value}>{value}</span>)}</div>
}

export function SourceBadge({ item }: { item: Pick<SessionSummary, 'roomId' | 'source'> }) {
  return <span className="admin-badge admin-source">{sourceLabel(item)}</span>
}

export function StatusBadge({ status }: { status: SessionSummary['status'] }) {
  return <span className={`admin-badge${status === 'live' ? ' admin-live' : ''}`}>{status === 'live' ? 'Live' : 'Archived'}</span>
}

export function Metric({ label, value, children }: { label: string; value: number | string; children?: ReactNode }) {
  return <div className="admin-metric"><dt>{label}</dt><dd>{value}</dd>{children && <dd className="admin-metric-note">{children}</dd>}</div>
}

export function OpenSessionButton({ id, onOpen, disabled }: { id: string; onOpen: (id: string) => void; disabled?: boolean }) {
  return (
    <button type="button" className="btn btn-ghost admin-open" disabled={disabled} onClick={() => onOpen(id)}>
      Open session <span aria-hidden="true">→</span>
    </button>
  )
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="admin-empty">{children}</p>
}

export function LoadMessage({ pending, error }: { pending: boolean; error: string }) {
  return error
    ? <p className="admin-error" role="alert">{error}</p>
    : pending && <p className="admin-loading" role="status">Loading archive…</p>
}

export function ViewPicker<T extends string>({ label, value, options, onChange, variant = 'segmented' }: {
  label: string
  value: T
  options: readonly { value: T; label: string }[]
  onChange: (value: T) => void
  /** Tabs switch between whole views. The segmented style is for small filters. */
  variant?: 'tabs' | 'segmented'
}) {
  return (
    <div className={variant === 'tabs' ? 'admin-tabs' : 'segmented admin-segmented'} role="group" aria-label={label}>
      {options.map((option) => (
        <button type="button" key={option.value} className={value === option.value ? 'is-active' : undefined}
          aria-pressed={value === option.value} onClick={() => onChange(option.value)}>{option.label}</button>
      ))}
    </div>
  )
}

function Select({ label, value, onChange, children }: {
  label: string
  value: string
  onChange: (value: string) => void
  children: ReactNode
}) {
  return (
    <label className="admin-field">
      <span>{label}</span>
      <select className="input" value={value} onChange={(event) => onChange(event.target.value)}>{children}</select>
    </label>
  )
}

export function SearchField({ label = 'Search', value, placeholder, onChange }: {
  label?: string
  value: string
  placeholder: string
  onChange: (value: string) => void
}) {
  return (
    <label className="admin-field admin-search">
      <span>{label}</span>
      <input className="input" type="search" value={value} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} />
    </label>
  )
}

export function ModeSelect({ value, onChange }: { value?: DraftMode; onChange: (mode: DraftMode | undefined) => void }) {
  return (
    <Select label="Draft mode" value={value ?? ''} onChange={(next) => onChange(DRAFT_MODES.find((mode) => mode === next))}>
      <option value="">All draft modes</option>
      {DRAFT_MODES.map((mode) => <option key={mode} value={mode}>{DRAFT_MODE_INFO[mode].name}</option>)}
    </Select>
  )
}

export function SessionSelect({ sessions, value, onChange }: {
  sessions: readonly SessionSummary[]
  value?: string
  onChange: (sessionId: string | undefined) => void
}) {
  return (
    <Select label="Session" value={value ?? ''} onChange={(id) => onChange(id || undefined)}>
      <option value="">All sessions</option>
      {value && !sessions.some(({ id }) => id === value) && <option value={value}>Unavailable session</option>}
      {sessions.map((session) => (
        <option key={session.id} value={session.id}>
          {sourceLabel(session)} · {session.players.p1} vs {session.players.p2} · {date.format(session.createdAt)}
        </option>
      ))}
    </Select>
  )
}

export function BadgeSelect({ badges, value, onChange }: {
  badges: readonly string[]
  value?: string
  onChange: (badge: string | undefined) => void
}) {
  return (
    <Select label="Rule or configuration" value={value ?? ''} onChange={(badge) => onChange(badge || undefined)}>
      <option value="">All configurations</option>
      {value && !badges.includes(value) && <option value={value}>{value}</option>}
      {badges.map((badge) => <option key={badge} value={badge}>{badge}</option>)}
    </Select>
  )
}

const WINDOW_LABELS: Record<TimeWindow, string> = {
  all: 'All time',
  '24h': 'Last 24 hours',
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
}

export function WindowSelect({ value, onChange }: { value: TimeWindow; onChange: (value: TimeWindow) => void }) {
  return (
    <Select label="Time window" value={value} onChange={(next) => onChange(TIME_WINDOWS.find((window) => window === next) ?? 'all')}>
      {TIME_WINDOWS.map((window) => <option key={window} value={window}>{WINDOW_LABELS[window]}</option>)}
    </Select>
  )
}

export function DownloadJson({ filename, data, label = 'Download .json', disabled = false }: {
  filename: string
  data: unknown
  label?: string
  disabled?: boolean
}) {
  return (
    <button type="button" className="btn" disabled={disabled}
      onClick={() => downloadTextFile(filename, JSON.stringify(data, null, 2), 'application/json')}>{label}</button>
  )
}

export function MarkdownExport({ filename, markdown, disabled = false }: {
  filename: string
  markdown: () => string
  disabled?: boolean
}) {
  const [copied, setCopied] = useState(false)
  const [manualCopy, setManualCopy] = useState<string | null>(null)

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(timer)
  }, [copied])

  const copy = async () => {
    const text = markdown()
    const ok = await copyToClipboard(text)
    setCopied(ok)
    setManualCopy(ok ? null : text)
  }

  return (
    <>
      <button type="button" className="btn" disabled={disabled} onClick={copy}>Copy Markdown</button>
      <button type="button" className="btn" disabled={disabled}
        onClick={() => downloadTextFile(filename, markdown(), 'text/markdown;charset=utf-8')}>Download .md</button>
      {copied && <span className="admin-copy-status" role="status">Copied</span>}
      {manualCopy !== null && (
        <div className="admin-manual-copy">
          <label className="admin-field">
            <span>Select and copy the Markdown below.</span>
            <textarea className="input" rows={5} readOnly value={manualCopy} autoFocus onFocus={(event) => event.target.select()} />
          </label>
          <button type="button" className="btn" onClick={() => setManualCopy(null)}>Done</button>
        </div>
      )}
    </>
  )
}

export function DeleteControl({ label, busy, disabled, onDelete }: {
  label: string
  busy: boolean
  disabled?: boolean
  onDelete: () => void
}) {
  const [confirm, setConfirm] = useState(false)
  return confirm ? (
    <>
      <button type="button" className="btn btn-danger" disabled={busy || disabled} onClick={onDelete}>{busy ? 'Deleting…' : 'Confirm delete'}</button>
      <button type="button" className="btn" disabled={busy} onClick={() => setConfirm(false)}>Cancel</button>
    </>
  ) : <button type="button" className="btn btn-ghost admin-delete" disabled={disabled} onClick={() => setConfirm(true)}>{label}</button>
}
