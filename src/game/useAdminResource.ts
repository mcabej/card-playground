import { useEffect, useState } from 'react'

export interface AdminDataAccess {
  passcode: string
  revision: number
  onError: (error: unknown) => string
}

export function useAdminResource<T>(
  { passcode, revision, onError }: AdminDataAccess,
  load: (passcode: string) => Promise<T>,
  { enabled = true, initial }: { enabled?: boolean; initial?: T } = {},
) {
  const [state, setState] = useState(() => ({
    data: initial,
    error: '',
    settledRevision: initial === undefined ? -1 : 0,
    loadedAt: 0,
  }))

  useEffect(() => {
    if (!enabled || (revision === 0 && initial !== undefined)) return
    let active = true
    void (async () => {
      // Allow a discarded effect (including Strict Mode's first pass) to clean up before fetching.
      await Promise.resolve()
      if (!active) return
      try {
        const data = await load(passcode)
        if (active) setState({ data, error: '', settledRevision: revision, loadedAt: Date.now() })
      } catch (error) {
        if (!active) return
        const message = onError(error)
        setState((previous) => ({ ...previous, error: message, settledRevision: revision }))
      }
    })()
    return () => { active = false }
  }, [passcode, revision, onError, load, enabled, initial])

  return {
    data: state.data,
    loadedAt: state.loadedAt,
    pending: enabled && revision !== state.settledRevision,
    error: revision === state.settledRevision ? state.error : '',
    update: (change: (data: T) => T) =>
      setState((previous) => previous.data === undefined ? previous : { ...previous, data: change(previous.data) }),
  }
}
