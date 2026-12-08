import { useLayoutEffect, useRef } from 'react'

const CONTROL = 'button, a[href], input, select, textarea, [tabindex]'

/** Keeps keyboard focus in the visible sheet and restores the control that opened it. */
export function useSheetFocus() {
  const board = useRef<HTMLDivElement>(null)
  const dialogs = useRef<HTMLDivElement>(null)
  const current = useRef<HTMLElement | null>(null)
  const boardOpener = useRef<HTMLElement | null>(null)
  const sheetOpeners = useRef(new WeakMap<HTMLElement, HTMLElement>())

  useLayoutEffect(() => {
    const remember = (event: FocusEvent | PointerEvent) => {
      if (!(event.target instanceof Element)) return
      // Tapping a button on some touch browsers does not focus it.
      const control = event.target.closest<HTMLElement>(CONTROL)
      if (!control) return
      const sheet = control.closest<HTMLElement>('[role="dialog"]')
      if (sheet && sheet !== control && dialogs.current?.contains(sheet)) sheetOpeners.current.set(sheet, control)
      if (board.current?.contains(control)) boardOpener.current = control
    }

    const trapTab = (event: KeyboardEvent) => {
      const sheet = current.current
      if (!sheet || event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return
      const controls = [...sheet.querySelectorAll<HTMLElement>(CONTROL)].filter(isTabStop)
      const active = document.activeElement
      const first = controls[0]
      const last = controls.at(-1)
      if (controls.some((control) => control === active) && active !== (event.shiftKey ? first : last)) return
      event.preventDefault()
      const target = event.shiftKey ? last : first
      target?.focus()
    }

    document.addEventListener('focusin', remember)
    document.addEventListener('pointerdown', remember, true)
    document.addEventListener('keydown', trapTab)
    return () => {
      document.removeEventListener('focusin', remember)
      document.removeEventListener('pointerdown', remember, true)
      document.removeEventListener('keydown', trapTab)
    }
  }, [])

  useLayoutEffect(() => {
    const visible = dialogs.current?.querySelector<HTMLElement>('[role="dialog"]:not([hidden] *)') ?? null
    const previous = current.current
    current.current = visible
    if (!visible) {
      if (previous && boardOpener.current?.isConnected) boardOpener.current.focus({ preventScroll: true })
      return
    }
    visible.setAttribute('aria-modal', 'true')
    visible.tabIndex = -1
    if (visible.contains(document.activeElement)) return
    const opener = sheetOpeners.current.get(visible)
    const target = opener && visible.contains(opener) && isTabStop(opener) ? opener : visible
    target.focus({ preventScroll: true })
  })

  return { board, dialogs }
}

function isTabStop(control: HTMLElement): boolean {
  return control.tabIndex >= 0 && !control.matches(':disabled') && control.getClientRects().length > 0
}
