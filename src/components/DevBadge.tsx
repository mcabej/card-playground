import type { ReactNode } from 'react'

/** Shown whenever dev mode is on, so it is never on by accident. */
export function DevBadge({ onExit, children }: { onExit: () => void; children?: ReactNode }) {
  return (
    <div className="dev-tools">
      <span className="dev-badge">Dev mode</span>
      {children}
      <button type="button" className="btn btn-ghost" onClick={onExit}>
        Exit
      </button>
    </div>
  )
}
