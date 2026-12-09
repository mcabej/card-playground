import { useEffect } from 'react'
import { isRoomId } from '../shared/protocol.ts'
import { navigate, usePath } from './game/router.ts'
import { HomePage } from './pages/HomePage.tsx'
import { LocalPage } from './pages/LocalPage.tsx'
import { RoomPage } from './pages/RoomPage.tsx'

/**
 * Pages:
 *   /          start page: create or join a room
 *   /r/<code>  a shared game room
 *   /local     practice alone: play both sides in one tab
 */
export default function App() {
  const path = usePath()

  const roomId = path.match(/^\/r\/([^/]+)\/?$/)?.[1].toLowerCase()
  const page = roomId && isRoomId(roomId) ? 'room' : /^\/local\/?$/.test(path) ? 'local' : 'home'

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
  return <HomePage />
}
