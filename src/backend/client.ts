import type { FeedbackRow } from './model'
import { hashSiteRef } from './model'
import { readInvitation, readMemberships } from './trials'

type Session = { user: { id: string; email?: string } }
type Reply<T> = PromiseLike<{data: T; error: {message: string} | null}>
type Client = import('@supabase/supabase-js').SupabaseClient
type Result<T> = {ok: true; value: T} | {ok: false; error: 'unconfigured' | 'request'}
export function backendConfigured(endpoint = import.meta.env.VITE_SUPABASE_URL, publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY) {
  return Boolean(endpoint?.trim() && publishableKey?.trim())
}
let singleton: Promise<Client> | undefined
export async function withClient<T>(action: (client: Client) => Promise<T>): Promise<Result<T>> {
  if (!backendConfigured()) return {ok: false, error: 'unconfigured'}
  try {
    if (!singleton) {
      const url = import.meta.env.VITE_SUPABASE_URL.trim()
      const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY.trim()
      singleton = import('@supabase/supabase-js')
        .then(module => module.createClient(url, key))
        .catch(error => { singleton = undefined; throw error })
    }
    return {ok: true, value: await action(await singleton)}
  } catch { return {ok: false, error: 'request'} }
}
async function unwrap<T>(reply: Reply<T>) {
  const {data, error} = await reply
  if (error) throw new Error(error.message)
  return data
}
export const getSession = () => withClient(async client => (await unwrap<{session:Session|null}>(client.auth.getSession())).session)
export const signInWithEmail = (email: string) => withClient(async client => {
  await unwrap(client.auth.signInWithOtp({email: email.trim(), options: {emailRedirectTo: location.origin + import.meta.env.BASE_URL}}))
})
/** Finish a login from the one-time code carried by the link in the login email. */
export const openLoginLink = (code: string) => withClient(async client => {
  await unwrap(client.auth.verifyOtp({token_hash: code, type: 'email'}))
})
export const signOut = () => withClient(async client => { const {error} = await client.auth.signOut({scope:'local'}); if (error) throw error })
const missingRpc = (error: { code: string }) => error.code === 'PGRST202' || error.code === '42883'
export const isAllowed = () => withClient(async client => {
  const { data, error } = await client.rpc('pikasite_invitation_status').abortSignal(AbortSignal.timeout(5000)).maybeSingle()
  if (!error) return readInvitation(data)
  // Keep the current invitation check until the trial migration is installed.
  if (!missingRpc(error)) throw error
  const row = await unwrap(client.from('pikasite_allowed_emails').select('plan').abortSignal(AbortSignal.timeout(5000)).maybeSingle())
  return { plan: row?.plan ?? null, expires_at: null, expired: false }
})
export const workspaceMemberships = () => withClient(async client => {
  const { data, error } = await client.rpc('pikasite_workspace_memberships').abortSignal(AbortSignal.timeout(5000))
  if (!error) return readMemberships(data)
  if (missingRpc(error)) return []
  throw error
})
export const observeSession = (change: (session: Session | null) => void) => withClient(async client => {
  const {data} = client.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT' || event === 'SIGNED_IN' || event === 'USER_UPDATED') change(session)
  })
  return () => data.subscription.unsubscribe()
})
export const sendFeedback = (row: FeedbackRow) => withClient(async client => {
  await unwrap(client.from('pikasite_feedback').insert(row))
})
type UsageKind = 'evaluate' | 'import' | 'deliverable_open' | 'report_open' | 'export' | 'inquiry_copy'
export const logUsage = (kind: UsageKind, siteRef: string | null, meta: Record<string, unknown> | null) =>
  withClient(async client => {
    const {session} = await unwrap<{session:Session|null}>(client.auth.getSession())
    if (session) await unwrap(client.from('pikasite_usage').insert({kind, site_ref: siteRef, meta}))
  })
const countedActions = new WeakSet<object>()
export function firstUsage(action:object) {
  if (countedActions.has(action)) return false
  countedActions.add(action)
  return true
}
export async function recordUsage(kind: UsageKind, siteId?: string, action?:object) {
  if (action && !firstUsage(action)) return
  if (!backendConfigured()) return
  try { await logUsage(kind, siteId ? await hashSiteRef(siteId) : null, null) } catch { /* Telemetry is best effort. */ }
}

type EventKind = 'login_view' | 'login_request' | 'login_link' | 'login_done' | 'app_open' | 'screen'
const VISITOR = 'pikasite:visitor:v1'
let visitor = ''
function visitorId() {
  if (visitor) return visitor
  try { visitor = localStorage.getItem(VISITOR) ?? '' } catch { /* storage unavailable */ }
  if (!/^[0-9a-f-]{36}$/.test(visitor)) {
    visitor = crypto.randomUUID()
    try { localStorage.setItem(VISITOR, visitor) } catch { /* storage unavailable */ }
  }
  return visitor
}
// Where this visit came from, read once: the linking site's host and a utm_source label, never a full address.
let arrival: {referrer: string | null; source: string | null} | undefined
function arrivedFrom() {
  if (arrival) return arrival
  let referrer: string | null = null
  try { const host = new URL(document.referrer).host; if (host && host !== location.host) referrer = host.slice(0, 100) } catch { /* no referrer */ }
  return arrival = {referrer, source: new URLSearchParams(location.search).get('utm_source')?.slice(0, 60) || null}
}
/**
 * Note one step of a visit: a login step or a screen opened. Best effort, and never any site data.
 * A browser driven by automation is not a visitor, so it records nothing.
 */
export function recordEvent(kind: EventKind, lang: string, screen?: string) {
  if (navigator.webdriver) return
  // Read at the first step noted, before anything later changes the address.
  const from = arrivedFrom()
  void withClient(async client => {
    await client.from('pikasite_events').insert({kind, screen: screen ?? null, visitor: visitorId(), lang: lang === 'en' ? 'en' : 'ja', app_version: __APP_VERSION__, ...from})
  })
}

export const usageKinds =['evaluate','import','deliverable_open','report_open','export','inquiry_copy'] as const
export function monthlyUsage(user: string) {
  return withClient(async client => {
    const {session}=await unwrap<{session:Session|null}>(client.auth.getSession())
    if (session?.user.id !== user) throw Error('session changed')
    const now = new Date()
    const start = new Date(now.getFullYear(),now.getMonth(),1).toISOString()
    return Promise.all(usageKinds.map(async kind => {
      const {count,error} = await client.from('pikasite_usage').select('id',{count:'exact',head:true})
        .eq('user_id',user).eq('kind',kind).gte('created_at',start)
      if (error || count === null) throw Error('usage')
      return count
    }))
  })
}
