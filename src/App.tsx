import { lazy, Suspense, useEffect } from 'react'
import { isRoomId } from '../shared/protocol.ts'
import { navigate, usePath } from './game/router.ts'
import { HomePage } from './pages/HomePage.tsx'
import { LocalPage } from './pages/LocalPage.tsx'
import { RoomPage } from './pages/RoomPage.tsx'

const AdminPage = lazy(async () => ({ default: (await import('./pages/AdminPage.tsx')).AdminPage }))

/**
 * Pages:
 *   /          start page: create or join a room
 *   /r/<code>  a shared game room
 *   /local     practice alone: play both sides in one tab
 *   /admin     playtest archive, with links to individual sessions
 */
export default function App() {
  const path = usePath()

  const roomId = path.match(/^\/r\/([^/]+)\/?$/)?.[1].toLowerCase()
  const admin = path.match(/^\/admin(?:\/sessions\/([^/]+))?\/?$/)
  const page = roomId && isRoomId(roomId) ? 'room' : /^\/local\/?$/.test(path) ? 'local' : admin ? 'admin' : 'home'

  // Anything else (like a bad room code) goes back to the start page. Replacing the bad URL keeps
  // Back from landing on it and bouncing straight back here.
  useEffect(() => {
    if (page === 'home' && path !== '/') navigate('/', true)
  }, [page, path])

  if (page === 'room') {
    return <RoomPage key={roomId} roomId={roomId!} />
  }
  if (page === 'local') {
    return <LocalPage />
  }
  if (admin) {
    return (
      <Suspense fallback={<main className="home admin-page"><p className="home-note" role="status">Loading Playtest Hub…</p></main>}>
        <AdminPage sessionId={admin[1] ? sessionIdFromPath(admin[1]) : null} />
      </Suspense>
    )
  }
  return <HomePage />
}

function sessionIdFromPath(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}
