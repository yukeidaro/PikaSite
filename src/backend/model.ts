import { text, type Lang } from '../types'
import type { Membership } from './trials'

export const categories = {
  readability: text('見づらい', 'Hard to read'),
  missing: text('情報が足りない', 'Missing information'),
  workflow: text('実務と違う', 'Different in practice'),
  bug: text('不具合', 'Bug'),
  other: text('その他', 'Other'),
}
export type Page = 'map' | 'deliverable' | 'report' | 'inquiries' | 'login'
export type FeedbackContext = {
  page: Page
  lang: Lang
  siteName?: string
  position?: number[]
}
// Imported file names and editable site titles can themselves contain parcel references.
export function feedbackSiteName(name: string | undefined, includePosition: boolean) {
  if (!name || includePosition) return name || null
  const normalized = name.normalize('NFKC')
  if (/^(?:候補地|Parcel) \d+ · \d+(?:\.\d+)? ha$/u.test(normalized)) return name
  const locationInName = /(?:地番|番地|[零〇一二三四五六七八九十百千万\d]+番|\b(?:lot|parcel|plot)\s*(?:no[.]?)?\s*#?\s*\d|\d\s*[-−ーの]\s*\d|\d+\.\d+|^\d+$)/iu
  return locationInName.test(normalized) ? null : name
}
export function buildFeedback(context: FeedbackContext, category: string, rating: number | null,
  message: string, includePosition: boolean, version: string) {
  const body = message.trim()
  const position = includePosition && context.position ? context.position.slice(0, 2).join(', ') : null
  const composed = position ? body + '\n' + text('位置', 'Location')[context.lang] + ': ' + position : body
  if (!body || Array.from(composed).length > 4000 || !Object.hasOwn(categories, category)
    || (rating !== null && (!Number.isInteger(rating) || rating < 1 || rating > 5))) return null
  return { page: context.page, lang: context.lang, site_name: feedbackSiteName(context.siteName, includePosition),
    category, rating, message: composed, app_version: version }
}
export type FeedbackRow = NonNullable<ReturnType<typeof buildFeedback>>
export async function hashSiteRef(id: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id))
  return Array.from(new Uint8Array(digest).slice(0, 12), b => b.toString(16).padStart(2, '0')).join('')
}

type Access = { membership?: Membership; deadline?: number | null; trialOnly?: boolean }
export type GateState = { status: 'checking' | 'signedOut' | 'linkSent' | 'notAllowed' | 'expired' | 'error' } |
  ({ status: 'allowed'; email: string; plan: string } & Access)
export type GateEvent = { type: 'checking' | 'signedOut' | 'linkSent' | 'expired' | 'error' } |
  { type: 'signedIn'; email: string; plan: string | null; access?: Access }
export function gateReducer(state: GateState, event: GateEvent): GateState {
  if (event.type === 'signedIn') return event.plan === null ? {status: 'notAllowed'} :
    { status: 'allowed', email: event.email, plan: event.plan, ...event.access }
  if (event.type === 'linkSent' && state.status !== 'signedOut') return state
  return { status: event.type }
}

export function planLabel(plan:string,lang:Lang) {
  return plan === 'unlimited' ? text('無制限プラン（試用）','Unlimited plan (trial)')[lang] : plan || text('プラン未設定','No plan assigned')[lang]
}
