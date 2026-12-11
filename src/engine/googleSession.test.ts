import { afterEach, expect, it, vi } from 'vitest'
import { getGoogleSession, setGoogleSession, subscribeGoogleSession } from './googleSession'

afterEach(() => setGoogleSession(null))
it('keeps the session in memory and notifies subscribers on changes', () => {
  const listener = vi.fn()
  const unsubscribe = subscribeGoogleSession(listener)
  const session = { token: 'secret', email: 'me@example.com', expiresAt: 123, scopes: [] }
  setGoogleSession(session)
  expect(getGoogleSession()).toBe(session)
  expect(listener).toHaveBeenCalledTimes(1)
  setGoogleSession(session)
  expect(listener).toHaveBeenCalledTimes(1)
  unsubscribe()
  setGoogleSession(null)
  expect(listener).toHaveBeenCalledTimes(1)
  expect(getGoogleSession()).toBeNull()
})
