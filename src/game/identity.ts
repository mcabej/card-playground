// Who this browser is. Each browser (or private window) gets its own token, which is how a
// game room gives you your seat back after a refresh, and how two browsers become two players.

const TOKEN_KEY = 'playground.playerToken'
const NAME_KEY = 'playground.name'

let memoryToken: string | null = null

export function playerToken(): string {
  try {
    const saved = window.localStorage.getItem(TOKEN_KEY)
    if (saved) return saved
    const token = crypto.randomUUID()
    window.localStorage.setItem(TOKEN_KEY, token)
    return token
  } catch {
    // Storage blocked: you keep your seat until you reload.
    memoryToken ??= crypto.randomUUID()
    return memoryToken
  }
}

export function savedName(): string {
  try {
    return window.localStorage.getItem(NAME_KEY) ?? ''
  } catch {
    return ''
  }
}

export function saveName(name: string) {
  try {
    window.localStorage.setItem(NAME_KEY, name)
  } catch {
    // Not remembered; you'll be asked again next time.
  }
}
