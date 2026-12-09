import type { ArchivedNote, ArchivedResult, SessionSummary } from '../../shared/archive.ts'
import { resultStats, SEATS, type CharacterStats, type DraftMode, type ResultStats } from '../../shared/game.ts'

export const TIME_WINDOWS = ['all', '24h', '7d', '30d'] as const
export type TimeWindow = (typeof TIME_WINDOWS)[number]

const HOUR = 60 * 60 * 1000
const WINDOW_DURATION: Record<Exclude<TimeWindow, 'all'>, number> = {
  '24h': 24 * HOUR,
  '7d': 7 * 24 * HOUR,
  '30d': 30 * 24 * HOUR,
}

export function timeWindowStart(window: TimeWindow, now: number): number | null {
  return window === 'all' ? null : now - WINDOW_DURATION[window]
}

export function collectConfigBadges(items: readonly { configBadges: readonly string[] }[]): string[] {
  return [...new Set(items.flatMap(({ configBadges }) => configBadges))].sort((a, b) => a.localeCompare(b))
}

export interface ArchiveFilters {
  mode?: DraftMode
  sessionId?: string
  badge?: string
  window: TimeWindow
  now: number
}

interface FilterableActivity {
  at: number
  mode: DraftMode
  sessionId: string
  configBadges: readonly string[]
}

function activityFilter({ mode, sessionId, badge, window, now }: ArchiveFilters) {
  const start = timeWindowStart(window, now)
  return (item: FilterableActivity) =>
    (!mode || item.mode === mode) &&
    (!sessionId || item.sessionId === sessionId) &&
    (!badge || item.configBadges.includes(badge)) &&
    (start === null || (item.at >= start && item.at <= now))
}

export function matchesSearch(query: string, fields: readonly (string | null)[]): boolean {
  return !query || fields.some((field) => field?.toLowerCase().includes(query))
}

export function filterNotes(notes: readonly ArchivedNote[], { q, ...filters }: ArchiveFilters & { q?: string }): ArchivedNote[] {
  const query = q?.trim().toLowerCase() ?? ''
  const matches = activityFilter(filters)
  return notes.filter((note) => matches(note) && matchesSearch(query, [note.text, note.author, note.roomId, ...note.configBadges]))
}

export function filterResults(results: readonly ArchivedResult[], filters: ArchiveFilters): ArchivedResult[] {
  const matches = activityFilter(filters)
  return results.filter(({ result, sessionId, configBadges }) => matches({ at: result.at, mode: result.mode, sessionId, configBadges }))
}

export interface BalanceCharacter extends CharacterStats {
  winRate: number
  playRate: number
}

export interface BalanceSummary extends Omit<ResultStats, 'characters'> {
  avgTurn: number | null
  trackedTurnGames: number
  uniqueCharacters: number
  characters: BalanceCharacter[]
}

export type CharacterSortKey = keyof BalanceCharacter
export interface CharacterSort {
  key: CharacterSortKey
  direction?: 'ascending' | 'descending'
}

export function summarizeBalance(results: readonly ArchivedResult[], sort: CharacterSort = { key: 'games' }): BalanceSummary {
  const games = results.map(({ result }) => result)
  const stats = resultStats(games)
  const playedGames = new Map<string, number>()
  let trackedTurnGames = 0
  let turnTotal = 0

  for (const game of games) {
    if (game.turn !== null) {
      trackedTurnGames++
      turnTotal += game.turn
    }
    const lineup = new Set(SEATS.flatMap((seat) => [...game.sides[seat].board, ...game.sides[seat].defeated]))
    for (const name of lineup) playedGames.set(name, (playedGames.get(name) ?? 0) + 1)
  }

  const characters = stats.characters.map((row) => ({
    ...row,
    winRate: 100 * row.wins / row.games,
    playRate: 100 * (playedGames.get(row.name) ?? 0) / stats.games,
  }))
  const { key, direction = key === 'name' ? 'ascending' : 'descending' } = sort
  const order = direction === 'ascending' ? 1 : -1
  characters.sort((a, b) => {
    if (key === 'name') return order * a.name.localeCompare(b.name)
    return order * (a[key] - b[key]) || a.name.localeCompare(b.name)
  })

  return {
    ...stats,
    avgTurn: trackedTurnGames ? Math.round(10 * turnTotal / trackedTurnGames) / 10 : null,
    trackedTurnGames,
    uniqueCharacters: characters.length,
    characters,
  }
}

export function filterSessions(
  sessions: readonly SessionSummary[],
  { status, q }: { status: 'all' | SessionSummary['status']; q?: string },
): SessionSummary[] {
  const query = q?.trim().toLowerCase() ?? ''
  return sessions.filter((session) =>
    (status === 'all' || session.status === status) &&
    matchesSearch(query, [session.roomId, session.players.p1, session.players.p2, session.id, ...session.configBadges]),
  )
}

export function sourceLabel({ roomId, source }: Pick<SessionSummary, 'roomId' | 'source'>): string {
  return roomId ? `Room ${roomId}` : source === 'room' ? 'Room' : 'Practice'
}

export function downloadTextFile(filename: string, content: string, mimeType: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: mimeType }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.append(link)
  try {
    link.click()
  } finally {
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const previousFocus = document.activeElement
    const box = document.createElement('textarea')
    box.value = text
    box.readOnly = true
    box.style.position = 'fixed'
    box.style.opacity = '0'
    document.body.append(box)
    try {
      box.select()
      box.setSelectionRange(0, text.length)
      return document.execCommand('copy')
    } catch {
      return false
    } finally {
      box.remove()
      if (previousFocus instanceof HTMLElement) previousFocus.focus({ preventScroll: true })
    }
  }
}
