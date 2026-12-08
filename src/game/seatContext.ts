import { createContext, useContext } from 'react'
import type { Seat } from '../../shared/game.ts'

/** The seat of the person using this screen. Decides which cards they can pick up. */
export const SeatContext = createContext<Seat>('p1')

export const useSeat = () => useContext(SeatContext)
