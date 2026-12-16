import { gmailRaw } from './mailFormat'

// Sign-in uses Google's OAuth page in a popup (token flow for browser apps). No Google script is loaded;
// the callback page google-oauth.html hands the token back over a same-origin BroadcastChannel.
// The token stays in memory only and lasts about an hour.
export const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.compose'
export const GMAIL_READ_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly'
export const OAUTH_CHANNEL = 'pika-google-oauth'
const API = 'https://gmail.googleapis.com/gmail/v1/users/me'

export const googleClientId = () => (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim() || ''
export const redirectUri = () => new URL('google-oauth.html', location.origin + import.meta.env.BASE_URL).href

export type GoogleSession = { token: string; email: string; expiresAt: number; scopes: string[] }
export class GoogleMailError extends Error {
  kind: 'blocked' | 'closed' | 'denied' | 'expired' | 'failed'
  constructor(kind: GoogleMailError['kind'], message: string = kind) { super(message); this.kind = kind }
}

export function authUrl(clientId: string, state: string, hint?: string, scopes: string[] = [GMAIL_SCOPE]) {
  const params = new URLSearchParams({
    client_id: clientId, redirect_uri: redirectUri(), response_type: 'token', scope: scopes.join(' '),
    include_granted_scopes: 'true', state, prompt: hint ? 'consent' : 'select_account consent',
  })
  if (hint) params.set('login_hint', hint)
  return 'https://accounts.google.com/o/oauth2/v2/auth?' + params
}

export function signIn(hint?: string, signal?: AbortSignal, scopes: string[] = [GMAIL_SCOPE]): Promise<GoogleSession> {
  const clientId = googleClientId()
  if (!clientId) return Promise.reject(new GoogleMailError('failed', 'not configured'))
  const state = crypto.randomUUID()
  const popup = window.open(authUrl(clientId, state, hint, scopes), 'pika-google', 'popup,width=520,height=680')
  // The browser refused to open the window: the user has to allow pop-ups, so this is told apart from a cancelled sign-in.
  if (!popup) return Promise.reject(new GoogleMailError('blocked', 'popup blocked'))
  return new Promise((resolve, reject) => {
    const channel = new BroadcastChannel(OAUTH_CHANNEL)
    let done = false
    const finish = (fn: () => void) => { if (done) return; done = true; clearTimeout(limit); channel.close(); fn() }
    signal?.addEventListener('abort', () => finish(() => reject(new GoogleMailError('closed', 'cancelled'))))
    channel.onmessage = async ({ data }) => {
      if (data?.state !== state) return
      if (data.error || !data.token) return finish(() => reject(new GoogleMailError('denied', data.error || 'no token')))
      try {
        const profile = await gmail<{ emailAddress: string }>(data.token, '/profile')
        finish(() => resolve({ token: data.token, email: profile.emailAddress, scopes: typeof data.scope === 'string' && data.scope.trim() ? data.scope.trim().split(/\s+/) : [...scopes], expiresAt: Date.now() + (Number(data.expiresIn) || 3600) * 1000 - 60000 }))
      } catch (error) { finish(() => reject(error)) }
    }
    // Google's pages cut the link to the popup (popup.closed reads true early), so the user cancels in the page instead.
    const limit = setTimeout(() => finish(() => reject(new GoogleMailError('closed', 'timeout'))), 5 * 60 * 1000)
  })
}

function gmail<T>(token: string, path: string, body?: unknown, method?: string): Promise<T>
function gmail<T>(token: string, path: string, body: unknown, method: string, allowNotFound: true): Promise<T | null>
async function gmail<T>(token: string, path: string, body?: unknown, method = body ? 'POST' : 'GET', allowNotFound = false): Promise<T | null> {
  const response = await fetch(API + path, {
    method,
    headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (response.status === 401) throw new GoogleMailError('expired')
  if (response.status === 404 && allowNotFound) return null
  if (!response.ok) throw new GoogleMailError('failed', `Gmail ${response.status}`)
  return response.json() as Promise<T>
}

type Draft = { id: string; message: { id: string } }
export const draftLink = (email: string, messageId: string) => `https://mail.google.com/mail/?authuser=${encodeURIComponent(email)}#drafts?compose=${encodeURIComponent(messageId)}`
export const sentLink = (email: string, messageId: string) => `https://mail.google.com/mail/?authuser=${encodeURIComponent(email)}#sent/${encodeURIComponent(messageId)}`

export async function createDraft(session: GoogleSession, mail: { to: string; subject: string; body: string }, reply?: { threadId: string; parent: string }) {
  if (Date.now() > session.expiresAt) throw new GoogleMailError('expired')
  const draft = await gmail<Draft>(session.token, '/drafts', { message: { raw: gmailRaw(mail, reply?.parent), ...(reply && {threadId: reply.threadId}) } })
  return { draftId: draft.id, messageId: draft.message.id }
}

/** Replace a draft's content in place, so sending never leaves an older copy behind in Drafts. Null when the draft is gone (sent or deleted in Gmail). */
export async function updateDraft(session: GoogleSession, draftId: string, mail: { to: string; subject: string; body: string }) {
  if (Date.now() > session.expiresAt) throw new GoogleMailError('expired')
  const draft = await gmail<Draft>(session.token, '/drafts/' + encodeURIComponent(draftId), { message: { raw: gmailRaw(mail) } }, 'PUT', true)
  return draft && { draftId: draft.id, messageId: draft.message.id }
}

/** The draft made earlier for this email, refreshed with what is on screen; a new one when there is none or it is gone. */
export async function saveDraft(session: GoogleSession, earlier: string | undefined, mail: { to: string; subject: string; body: string }) {
  return (earlier && await updateDraft(session, earlier, mail)) || createDraft(session, mail)
}

export async function sendDraft(session: GoogleSession, draftId: string) {
  if (Date.now() > session.expiresAt) throw new GoogleMailError('expired')
  const sent = await gmail<{ id: string; threadId: string }>(session.token, '/drafts/send', { id: draftId })
  return { messageId: sent.id, threadId: sent.threadId }
}

export type ThreadStatus = { found: boolean; messages: number; parent?: string; subject?: string; reply?: { at: string; from: string; snippet: string }; bounced: boolean }
type ThreadMessage = { id: string; internalDate: string; snippet?: string; payload?: { headers?: { name: string; value: string }[] } }
export async function threadStatus(session: GoogleSession, threadId: string, sentMessageId?: string): Promise<ThreadStatus> {
  if (Date.now() > session.expiresAt) throw new GoogleMailError('expired')
  const thread = await gmail<{ messages?: ThreadMessage[] }>(session.token, `/threads/${encodeURIComponent(threadId)}?format=metadata&metadataHeaders=From&metadataHeaders=Date&metadataHeaders=Subject&metadataHeaders=Message-ID`, undefined, 'GET', true)
  if (!thread) return { found: false, messages: 0, bounced: false }
  const messages = thread.messages ?? []
  const from = (message: ThreadMessage) => message.payload?.headers?.find(header => header.name.toLowerCase() === 'from')?.value ?? ''
  const bounce = (message: ThreadMessage) => /mailer-daemon|postmaster/i.test(from(message))
  // Ignore earlier rounds on the same thread after a follow-up is sent.
  const anchor = messages.find(message => message.id === sentMessageId)
  const recent = anchor ? messages.filter(message => Number(message.internalDate) > Number(anchor.internalDate)) : messages
  const reply = recent.filter(message => message.id !== sentMessageId && from(message) && !from(message).toLowerCase().includes(session.email.toLowerCase()) && !bounce(message) && Number.isFinite(Number(message.internalDate)) && Number.isFinite(new Date(Number(message.internalDate)).getTime()))
    .sort((a, b) => Number(b.internalDate) - Number(a.internalDate))[0]
  const header = (name: string) => reply?.payload?.headers?.find(h => h.name.toLowerCase() === name)?.value?.trim()
  const parent = header('message-id')
  const subject = header('subject')
  return { found: true, messages: messages.length, bounced: recent.some(bounce), ...(parent && { parent }), ...(subject && { subject }), ...(reply ? { reply: { at: new Date(Number(reply.internalDate)).toISOString(), from: from(reply), snippet: (reply.snippet ?? '').slice(0, 300) } } : {}) }
}
