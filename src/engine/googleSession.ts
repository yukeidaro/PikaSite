import { useSyncExternalStore } from 'react'
import type { GoogleSession } from './googleMail'

let session: GoogleSession | null = null
const listeners = new Set<() => void>()
export const getGoogleSession = () => session
export function setGoogleSession(next: GoogleSession | null) {
  if (session === next) return
  session = next
  listeners.forEach(listener => listener())
}
export function subscribeGoogleSession(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export const useGoogleSession = () => useSyncExternalStore(subscribeGoogleSession, getGoogleSession, getGoogleSession)
