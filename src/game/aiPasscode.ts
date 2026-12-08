// The AI helper's passcode, remembered in this browser so a player types it once.
// Storage can be blocked (private browsing), so it falls back to this tab's memory.

const PASSCODE_KEY = 'playground.aiPasscode'

let memoryPasscode: string | null = null

export function readPasscode(): string | null {
  try {
    return window.localStorage.getItem(PASSCODE_KEY) ?? memoryPasscode
  } catch {
    return memoryPasscode
  }
}

export function savePasscode(passcode: string) {
  memoryPasscode = passcode
  try {
    window.localStorage.setItem(PASSCODE_KEY, passcode)
  } catch {
    // Remembered only until a reload.
  }
}

export function forgetPasscode() {
  memoryPasscode = null
  try {
    window.localStorage.removeItem(PASSCODE_KEY)
  } catch {
    // Nothing stored to remove.
  }
}
