import { useEffect } from 'react'
import { isRoomId } from '../shared/protocol.ts'
import { DevBadge } from './components/DevBadge.tsx'
import { useDevMode } from './game/devMode.ts'
import { navigate, usePath } from './game/router.ts'
import { HomePage } from './pages/HomePage.tsx'
import { LocalPage } from './pages/LocalPage.tsx'
import { RoomPage } from './pages/RoomPage.tsx'

/**
 * Pages:
 *   /          start page: create or join a room
 *   /r/<code>  a shared game room
 *   /local     dev mode only: play both sides in one tab
 */
export default function App() {
  const [devMode, setDevMode] = useDevMode()
  const path = usePath()
  const exitDev = () => setDevMode(false)

  const roomId = path.match(/^\/r\/([^/]+)\/?$/)?.[1].toLowerCase()
  const page = roomId && isRoomId(roomId) ? 'room' : path === '/local' && devMode ? 'local' : 'home'

  // Anything else (a bad room code, /local without dev mode) goes back to the start page.
  useEffect(() => {
    if (page === 'home' && path !== '/') navigate('/')
  }, [page, path])

  if (page === 'room') {
    return <RoomPage key={roomId} roomId={roomId!} devBadge={devMode ? <DevBadge onExit={exitDev} /> : undefined} />
  }
  if (page === 'local') {
    return <LocalPage devBadge={(switcher) => <DevBadge onExit={exitDev}>{switcher}</DevBadge>} />
  }
  return <HomePage devMode={devMode} />
}
