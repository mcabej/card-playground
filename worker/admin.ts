import { MAX_PRACTICE_ARCHIVE_LENGTH, parsePracticeArchivePayload, PRACTICE_ARCHIVE_TOO_LARGE } from '../shared/archive.ts'
import { DRAFT_MODES } from '../shared/game.ts'
import { newRoomId } from '../shared/protocol.ts'
import { archiveFor } from './archive.ts'

export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}

function decodedId(segment: string): string | null {
  try {
    return decodeURIComponent(segment)
  } catch {
    return null
  }
}

/** Count the actual bytes and stop buffering as soon as they exceed the upload limit. */
export async function readBody(request: Request, maxLength = MAX_PRACTICE_ARCHIVE_LENGTH): Promise<string | null> {
  if (!request.body) return ''
  const reader = request.body.getReader()
  const decoder = new TextDecoder()
  let length = 0
  let body = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return body + decoder.decode()
      length += value.byteLength
      if (length > maxLength) {
        await reader.cancel()
        return null
      }
      body += decoder.decode(value, { stream: true })
    }
  } finally {
    reader.releaseLock()
  }
}

export async function handleAdmin(request: Request, env: Env, url: URL): Promise<Response> {
  const passcode = request.headers.get('Authorization')?.match(/^Bearer +(.+)$/i)?.[1] ?? ''
  try {
    const archive = archiveFor(env)
    const auth = await archive.checkAdminPasscode(passcode)
    if (!auth.ok) return json({ error: auth.error }, auth.status)

    const path = url.pathname
    const method = request.method
    if (method === 'POST' && path === '/api/admin/auth') return json({ ok: true })
    if (method === 'POST' && path === '/api/admin/practice-sessions') {
      const body = await readBody(request)
      if (body === null) return json({ error: PRACTICE_ARCHIVE_TOO_LARGE }, 413)
      let data: unknown
      try {
        data = JSON.parse(body)
      } catch {
        return json({ error: 'The practice session must be valid JSON.' }, 400)
      }
      const parsed = parsePracticeArchivePayload(data)
      if (!parsed.ok) return json({ error: parsed.error }, 400)
      return json(await archive.savePracticeSession(parsed.payload, Date.now()))
    }
    const launch = /^\/api\/admin\/scenarios\/([^/]+)\/launch-room$/.exec(path)
    if (method === 'POST' && launch) {
      const id = decodedId(launch[1])
      if (id === null) return json({ error: 'Invalid archive ID.' }, 400)
      const record = await archive.getScenario(id)
      if (!record) return json({ error: 'Scenario not found.' }, 404)
      for (let attempt = 0; attempt < 5; attempt++) {
        const roomId = newRoomId()
        const room = env.ROOMS.get(env.ROOMS.idFromName(roomId))
        if (await room.seedScenario(roomId, record.scenario)) return json({ roomId }, 201)
      }
      return json({ error: 'Could not start a new room. Try again.' }, 503)
    }
    if (method === 'GET') {
      if (path === '/api/admin/overview') return json(await archive.getOverview())
      const sessionId = url.searchParams.get('sessionId') || undefined
      if (path === '/api/admin/scenarios') return json({ scenarios: await archive.listScenarios({ sessionId }) })
      if (path === '/api/admin/notes' || path === '/api/admin/results') {
        const requestedMode = url.searchParams.get('mode')
        const mode = DRAFT_MODES.find((candidate) => candidate === requestedMode)
        if (requestedMode !== null && mode === undefined) return json({ error: 'Unknown draft mode.' }, 400)
        if (path === '/api/admin/results') return json({ results: await archive.listResults({ sessionId, mode }) })
        const q = url.searchParams.get('q') ?? undefined
        const requestedLimit = url.searchParams.get('limit')
        const limit = requestedLimit === null ? undefined : Number(requestedLimit)
        if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1)) {
          return json({ error: 'Limit must be a positive integer.' }, 400)
        }
        return json({ notes: await archive.listNotes({ sessionId, mode, q, limit }) })
      }
    }

    const match = /^\/api\/admin\/(scenarios|sessions)\/([^/]+)$/.exec(path)
    if (match && (method === 'GET' || method === 'DELETE')) {
      const [, collection, segment] = match
      const id = decodedId(segment)
      if (id === null) return json({ error: 'Invalid archive ID.' }, 400)
      if (collection === 'scenarios') {
        if (method === 'GET') {
          const scenario = await archive.getScenario(id)
          if (scenario) return json({ scenario })
        } else if (await archive.deleteScenario(id)) return json({ ok: true })
        return json({ error: 'Scenario not found.' }, 404)
      }
      if (method === 'GET') {
        const session = await archive.getSession(id)
        if (session) return json({ session })
      } else if (await archive.deleteSession(id)) return json({ ok: true })
      return json({ error: 'Session not found.' }, 404)
    }
    return json({ error: 'Not found.' }, 404)
  } catch (error) {
    console.error('Playtest archive request failed', error)
    return json({ error: 'The playtest archive is temporarily unavailable.' }, 503)
  }
}
