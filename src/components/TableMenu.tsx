import { useEffect, useId, useRef, useState } from 'react'

export interface MenuItem {
  label: string
  description: string
  onSelect: () => void
}

export function TableMenu({ label, items }: { label: string; items: MenuItem[] }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const listId = useId()

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false)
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
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => setOpen((open) => !open)}
      >
        {label}
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      </button>
      {open && (
        <div id={listId} className="table-menu-list">
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              className="btn btn-ghost table-menu-item"
              aria-label={item.label}
              aria-description={item.description}
              onClick={() => {
                button.current?.focus()
                setOpen(false)
                item.onSelect()
              }}
            >
              {item.label}
              <small>{item.description}</small>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
