import type { ArchivedNote, ArchivedResult } from '../../../shared/archive.ts'
import { DRAFT_MODE_INFO, SEATS, type GameResult } from '../../../shared/game.ts'
import { Badges, GameTurn, SourceBadge, Timestamp } from './AdminUi.tsx'

export function NoteCard({ note, onOpenSession }: { note: ArchivedNote; onOpenSession?: (id: string) => void }) {
  return (
    <article className="admin-card admin-note">
      <div className="admin-card-heading">
        <div className="admin-inline">
          <SourceBadge item={note} />
          <strong>{note.author}</strong>
          <span className="admin-muted"><Timestamp at={note.at} /></span>
          <span className="admin-muted"><GameTurn game={note.gameNumber} turn={note.turn} /></span>
        </div>
        {onOpenSession && <button type="button" className="btn btn-ghost" onClick={() => onOpenSession(note.sessionId)}>Open session</button>}
      </div>
      <p className="admin-prewrap">{note.text}</p>
      <Badges values={note.configBadges} />
    </article>
  )
}

export function ResultCard({ result, archive, onOpenSession }: {
  result: GameResult
  archive?: ArchivedResult
  onOpenSession?: (id: string) => void
}) {
  return (
    <article className="admin-card">
      <div className="admin-card-heading">
        <div>
          <h3>{result.winner === 'draw' ? 'Draw' : `${result.names[result.winner]} won`}</h3>
          <div className="admin-inline admin-muted">
            {archive && <SourceBadge item={archive} />}
            <span>{DRAFT_MODE_INFO[result.mode].name}</span>
            <GameTurn turn={result.turn} />
            <Timestamp at={result.at} />
          </div>
        </div>
        {archive && onOpenSession && (
          <button type="button" className="btn btn-ghost" onClick={() => onOpenSession(archive.sessionId)}>Open session</button>
        )}
      </div>
      {archive && <Badges values={archive.configBadges} />}
      <div className="admin-lineups">
        {SEATS.map((seat) => (
          <div className="admin-lineup" key={seat}>
            <h4>{result.names[seat]}</h4>
            <dl>
              <div><dt>Board</dt><dd>{result.sides[seat].board.join(', ') || 'Empty'}</dd></div>
              <div><dt>Defeated</dt><dd>{result.sides[seat].defeated.join(', ') || 'None'}</dd></div>
            </dl>
          </div>
        ))}
      </div>
    </article>
  )
}
