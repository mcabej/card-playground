import { useEffect, useId, useRef, useState } from 'react'

/** One table-level action in the menu. A new control is one more entry in the list. */
export interface MenuItem {
  label: string
  onSelect: () => void
  /** Set for an on/off switch: the menu shows a tick when it is on, and stays open when it is toggled. */
  checked?: boolean
}

/** The top bar's menu: table actions that need not be one tap away, so the bar fits on one line. */
export function TableMenu({ items }: { items: MenuItem[] }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const listId = useId()

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      button.current?.focus()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div
      ref={root}
      className="table-menu"
      onBlur={(event) => {
        // Tabbing out of the menu closes it, as a tap outside does.
        if (event.relatedTarget && !root.current?.contains(event.relatedTarget)) setOpen(false)
      }}
    >
      <button
        ref={button}
        type="button"
        className="btn table-menu-button"
        aria-label="Table menu"
        title="Table menu"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((open) => !open)}
      >
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
          <path d="M2 4h14M2 9h14M2 14h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      </button>
      {open && (
        <div id={listId} className="table-menu-list">
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              className="btn btn-ghost"
              role={item.checked === undefined ? undefined : 'switch'}
              aria-checked={item.checked}
              onClick={() => {
                // A switch keeps the menu open and keeps focus, so a screen reader announces its new state.
                if (item.checked === undefined) {
                  // Back on the ☰ button first, so focus isn't lost when this item disappears.
                  button.current?.focus()
                  setOpen(false)
                }
                item.onSelect()
              }}
            >
              {item.label}
              {item.checked !== undefined && (
                <span className="table-menu-check" aria-hidden="true">
                  {item.checked ? '✓' : ''}
                </span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
