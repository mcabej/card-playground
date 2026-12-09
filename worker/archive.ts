import { DurableObject } from 'cloudflare:workers'
import type { PracticeArchivePayload } from '../shared/archive.ts'
import { passcodeMatches } from './ai.ts'
import { ArchiveStore, type NoteFilters, type RoomSyncPayload, type SessionFilters } from './archiveStore.ts'

type AdminAuthResult = { ok: true } | { ok: false; status: 503 | 429 | 401; error: string }

export function adminPasscode(env: Env & { ADMIN_PASSCODE?: string }): string | undefined {
  return env.ADMIN_PASSCODE?.trim() || env.AI_PASSCODE?.trim() || undefined
}

export function archiveFor(env: Env) {
  return env.ARCHIVE.get(env.ARCHIVE.idFromName('global'))
}

export class PlaytestArchive extends DurableObject<Env> {
  private readonly store: ArchiveStore

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.store = new ArchiveStore(ctx.storage.sql, (write) => ctx.storage.transactionSync(write))
  }

  async syncSession(payload: RoomSyncPayload) {
    return this.store.syncSession(payload)
  }

  async savePracticeSession(payload: PracticeArchivePayload, now: number) {
    return this.store.savePracticeSession(payload, now)
  }

  async syncPracticeSession(payload: PracticeArchivePayload, keyHash: string, revision: number, now: number) {
    return this.store.syncPracticeSession(payload, keyHash, revision, now)
  }

  async checkAdminPasscode(passcode: string): Promise<AdminAuthResult> {
    const expected = adminPasscode(this.env)
    if (!expected) return { ok: false, status: 503, error: 'The admin passcode is not configured.' }
    const locked = { ok: false, status: 429, error: 'Too many wrong passcodes. Try again in a few minutes.' } as const
    if (this.store.getGuard().lockedUntil > Date.now()) return locked
    if (!passcode) return { ok: false, status: 401, error: 'An admin passcode is required.' }
    const matched = await passcodeMatches(passcode, expected)
    // Another attempt may have locked the archive while this comparison was running.
    const now = Date.now()
    if (this.store.recordPasscodeResult(matched, now).lockedUntil > now) return locked
    return matched ? { ok: true } : { ok: false, status: 401, error: 'Wrong admin passcode.' }
  }

  async getOverview() {
    return this.store.getOverview()
  }

  async listNotes(filters?: NoteFilters) {
    return this.store.listNotes(filters)
  }

  async listResults(filters?: SessionFilters) {
    return this.store.listResults(filters)
  }

  async listScenarios(filters?: Pick<SessionFilters, 'sessionId'>) {
    return this.store.listScenarios(filters)
  }

  async getScenario(id: string) {
    return this.store.getScenario(id)
  }

  async getSession(id: string) {
    return this.store.getSession(id)
  }

  async deleteSession(id: string) {
    return this.store.deleteSession(id)
  }

  async deleteScenario(id: string) {
    return this.store.deleteScenario(id)
  }
}
