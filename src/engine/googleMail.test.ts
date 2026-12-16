import { afterEach, describe, expect, it, vi } from 'vitest'
import { GMAIL_READ_SCOPE, GMAIL_SCOPE, GoogleMailError, OAUTH_CHANNEL, sendDraft, signIn, threadStatus, type GoogleSession } from './googleMail'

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

  it.each([
    { returnedScope: GMAIL_READ_SCOPE, expected: [GMAIL_READ_SCOPE] },
    { returnedScope: undefined, expected: [GMAIL_SCOPE, GMAIL_READ_SCOPE] },
  ])('requests both scopes and records the granted scopes (or requested scopes if missing)', async ({ returnedScope, expected }) => {
    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'test-client')
    vi.stubGlobal('location', { origin: 'https://example.invalid' })
    let receive: ((event: { data: unknown }) => void) | undefined
    class FakeChannel {
      set onmessage(handler: (event: { data: unknown }) => void) { receive = handler }
      constructor(name: string) { expect(name).toBe(OAUTH_CHANNEL) }
      close() {}
    }
    vi.stubGlobal('BroadcastChannel', FakeChannel)
    const open = vi.fn((_url: string) => ({}))
    vi.stubGlobal('window', { open })
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ emailAddress: 'me@example.com' }) })))
    const promise = signIn(undefined, undefined, [GMAIL_SCOPE, GMAIL_READ_SCOPE])
    const url = new URL(open.mock.calls[0][0])
    expect(url.searchParams.get('scope')).toBe(`${GMAIL_SCOPE} ${GMAIL_READ_SCOPE}`)
    receive?.({ data: { state: url.searchParams.get('state'), token: 'token', scope: returnedScope } })
    expect((await promise).scopes).toEqual(expected)
  })
})

const session: GoogleSession = { token: 'token', email: 'me@example.com', expiresAt: Date.now() + 3600000, scopes: [GMAIL_SCOPE, GMAIL_READ_SCOPE] }
describe('Gmail threads and sending', () => {
  it('returns the sent message and thread IDs', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ id: 'message', threadId: 'thread', labelIds: ['SENT'] }) })))
    expect(await sendDraft(session, 'draft')).toEqual({ messageId: 'message', threadId: 'thread' })
  })
  it('reads only the requested thread, selects the newest reply and detects bounces', async () => {
    const message = (id: string, from: string, internalDate: string, snippet = '') => ({ id, internalDate, snippet, payload: { headers: [{ name: 'From', value: from }] } })
    const fetch = vi.fn(async (_url: string) => ({ ok: true, json: async () => ({ messages: [
      message('sent', 'Me <me@example.com>', '1000'), message('old', 'office@example.com', '2000'),
      message('new', 'Office <office@example.com>', '3000', 'x'.repeat(350)),
      message('outgoing', 'ME@example.com', '4000'), message('bounce', 'Mail Delivery <mailer-daemon@example.com>', '5000'),
    ] }) }))
    vi.stubGlobal('fetch', fetch)
    expect(await threadStatus(session, 'thread/id', 'sent')).toEqual({ found: true, messages: 5, bounced: true, reply: { at: '1970-01-01T00:00:03.000Z', from: 'Office <office@example.com>', snippet: 'x'.repeat(300) } })
    expect(fetch.mock.calls[0][0]).toBe('https://gmail.googleapis.com/gmail/v1/users/me/threads/thread%2Fid?format=metadata&metadataHeaders=From&metadataHeaders=Date&metadataHeaders=Subject&metadataHeaders=Message-ID')
  })
  it('reports a missing thread without reading anything else', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })))
    expect(await threadStatus(session, 'missing')).toEqual({ found: false, messages: 0, bounced: false })
  })
})
