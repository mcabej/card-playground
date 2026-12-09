import type { ArchivedNote, ArchivedResult } from '../../../shared/archive.ts'
import { DRAFT_MODE_INFO, SEATS, type GameResult } from '../../../shared/game.ts'
import { Badges, GameTurn, OpenSessionButton, SourceBadge, Timestamp } from './AdminUi.tsx'

export function NoteCard({ note, onOpenSession }: { note: ArchivedNote; onOpenSession?: (id: string) => void }) {
  return (
    <article className="admin-card admin-note">
      <div className="admin-inline admin-meta">
        <SourceBadge item={note} />
        <strong>{note.author}</strong>
        <span className="admin-muted"><Timestamp at={note.at} /></span>
        <span className="admin-muted"><GameTurn game={note.gameNumber} turn={note.turn} /></span>
      </div>
      <p className="admin-prewrap admin-note-text">{note.text}</p>
      {(note.configBadges.length > 0 || onOpenSession) && (
        <div className="admin-card-footer">
          <Badges values={note.configBadges} />
          {onOpenSession && <OpenSessionButton id={note.sessionId} onOpen={onOpenSession} />}
        </div>
      )}
    </article>
  )
}

export function ResultCard({ result, archive, onOpenSession }: {
  result: GameResult
  archive?: ArchivedResult
  onOpenSession?: (id: string) => void
}) {
  // Archived results carry config badges that already start with the draft mode.
  const showMode = !archive?.configBadges.includes(DRAFT_MODE_INFO[result.mode].name)
  return (
    <article className="admin-card">
      <div className="admin-card-heading">
        <div>
          <h3>{result.winner === 'draw' ? 'Draw' : `${result.names[result.winner]} won`}</h3>
          <div className="admin-inline admin-muted">
            {archive && <SourceBadge item={archive} />}
            {showMode && <span>{DRAFT_MODE_INFO[result.mode].name}</span>}
            <GameTurn turn={result.turn} />
            <Timestamp at={result.at} />
          </div>
        </div>
      </div>
      <div className="admin-lineups">
        {SEATS.map((seat) => (
          <div className={`admin-lineup${result.winner === seat ? ' is-winner' : ''}`} key={seat}>
            <h4>
              {result.names[seat]}
              {result.winner === seat && <span className="admin-badge admin-live">Winner</span>}
            </h4>
            <dl>
              <div><dt>Board</dt><dd>{result.sides[seat].board.join(', ') || 'Empty'}</dd></div>
              <div><dt>Defeated</dt><dd>{result.sides[seat].defeated.join(', ') || 'None'}</dd></div>
            </dl>
          </div>
        ))}
      </div>
      {archive && (
        <div className="admin-card-footer">
          <Badges values={archive.configBadges} />
          {onOpenSession && <OpenSessionButton id={archive.sessionId} onOpen={onOpenSession} />}
        </div>
      )}
    </article>
  )
}
