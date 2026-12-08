import type { FeedbackRow } from './model'
import { hashSiteRef } from './model'

type Session = { user: { id: string; email?: string } }
type Reply<T> = PromiseLike<{data: T; error: {message: string} | null}>
type Client = {
  auth: {
    getSession(): Reply<{session: Session | null}>
    signInWithOtp(params: {email: string; options: {emailRedirectTo: string}}): Reply<unknown>
    signOut(params: {scope: 'local'}): Reply<unknown>
    onAuthStateChange(callback: (event: string, session: Session | null) => void): { data: { subscription: { unsubscribe(): void } } }
  }
  from(name: string): {
    select(fields: 'plan'): { maybeSingle(): Reply<{plan: string} | null> }
    insert(row: object): Reply<unknown>
  }
}
type Result<T> = {ok: true; value: T} | {ok: false; error: 'unconfigured' | 'request'}
export function backendConfigured(endpoint = import.meta.env.VITE_SUPABASE_URL, publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY) {
  return Boolean(endpoint?.trim() && publishableKey?.trim())
}
let singleton: Promise<Client> | undefined
async function withClient<T>(action: (client: Client) => Promise<T>): Promise<Result<T>> {
  if (!backendConfigured()) return {ok: false, error: 'unconfigured'}
  try {
    if (!singleton) {
      const url = import.meta.env.VITE_SUPABASE_URL.trim()
      const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY.trim()
      singleton = import('@supabase/supabase-js')
        .then(module => module.createClient(url, key) as unknown as Client)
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
export const getSession = () => withClient(async client => (await unwrap(client.auth.getSession())).session)
export const signInWithEmail = (email: string) => withClient(async client => {
  await unwrap(client.auth.signInWithOtp({email: email.trim(), options: {emailRedirectTo: location.origin + import.meta.env.BASE_URL}}))
})
export const signOut = () => withClient(async client => { await unwrap(client.auth.signOut({scope: 'local'})) })
export const isAllowed = () => withClient(async client => (await unwrap(client.from('pikasite_allowed_emails').select('plan').maybeSingle()))?.plan ?? null)
export const observeSession = (change: (session: Session | null) => void) => withClient(async client => {
  const {data} = client.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT' || event === 'SIGNED_IN' || event === 'USER_UPDATED') change(session)
  })
  return () => data.subscription.unsubscribe()
})
export const sendFeedback = (row: FeedbackRow) => withClient(async client => {
  await unwrap(client.from('pikasite_feedback').insert(row))
})
type UsageKind = 'evaluate' | 'import' | 'deliverable_open' | 'report_open' | 'export'
export const logUsage = (kind: UsageKind, siteRef: string | null, meta: Record<string, unknown> | null) =>
  withClient(async client => {
    const {session} = await unwrap(client.auth.getSession())
    if (session) await unwrap(client.from('pikasite_usage').insert({kind, site_ref: siteRef, meta}))
  })
export async function recordUsage(kind: UsageKind, siteId?: string) {
  if (!backendConfigured()) return
  try { await logUsage(kind, siteId ? await hashSiteRef(siteId) : null, null) } catch { /* Telemetry is best effort. */ }
}
