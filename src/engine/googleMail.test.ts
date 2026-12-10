import { afterEach, describe, expect, it, vi } from 'vitest'
import { GoogleMailError, signIn } from './googleMail'

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

describe('signIn', () => {
  it('reports a blocked pop-up separately from a cancelled sign-in', async () => {
    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'test-client.apps.googleusercontent.com')
    vi.stubGlobal('location', { origin: 'https://example.invalid' })
    vi.stubGlobal('window', { open: () => null })
    const error = await signIn().catch(e => e)
    expect(error).toBeInstanceOf(GoogleMailError)
    expect(error.kind).toBe('blocked')
  })

  it('fails without opening a window when no client ID is configured', async () => {
    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', '')
    const open = vi.fn()
    vi.stubGlobal('window', { open })
    const error = await signIn().catch(e => e)
    expect(error.kind).toBe('failed')
    expect(open).not.toHaveBeenCalled()
  })
})
