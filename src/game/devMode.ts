import { useCallback, useEffect, useState } from 'react'

// Dev mode adds testing tools (like playing both seats) on top of the normal game.
// Off by default, so the app behaves like the live version unless someone opts in.
//
// Turn it on with ?dev=1 in the URL (works on the iPad) or Ctrl+Shift+D on a computer.
// ?dev=0 turns it off. The choice is remembered in this browser only.

const STORAGE_KEY = 'playground.devMode'

function readInitial(): boolean {
  const url = new URL(window.location.href)
  const param = url.searchParams.get('dev')
  if (param !== null) {
    const on = param === '1' || param === 'true'
    remember(on)
    // Keep the address clean, so a copied link never carries dev mode along.
    url.searchParams.delete('dev')
    window.history.replaceState(null, '', url)
    return on
  }
  try {
    return window.localStorage.getItem(STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

function remember(on: boolean) {
  try {
    if (on) window.localStorage.setItem(STORAGE_KEY, '1')
    else window.localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Storage can be blocked (private browsing). Dev mode then lasts until reload.
  }
}

export function useDevMode(): [boolean, (on: boolean) => void] {
  const [devMode, setDevModeState] = useState(readInitial)

  const setDevMode = useCallback((on: boolean) => {
    remember(on)
    setDevModeState(on)
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === 'd') {
        event.preventDefault()
        setDevModeState((on) => {
          remember(!on)
          return !on
        })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return [devMode, setDevMode]
}
