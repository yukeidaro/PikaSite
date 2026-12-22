import { longDate } from '../format'
import { text, type Lang } from '../types'
import { isRecord } from '../validation'

export type Disclosure = { mode: 'full' | 'preview'; previewTopN: number }
export type Expiry = { expires_at: string | null; expired: boolean }
export type Membership = Expiry & { slug: string; role: 'owner' | 'member' | 'trial' }
export type Invitation = Expiry & { plan: string | null }

const expired = (entry: Expiry, now: number) => entry.expired || (entry.expires_at !== null && Date.parse(entry.expires_at) <= now)

function readExpiry(row: Record<string, unknown>): Expiry {
  const { expires_at, expired } = row
  if (typeof expired !== 'boolean' || (expires_at !== null && (typeof expires_at !== 'string' || !Number.isFinite(Date.parse(expires_at))))) {
    throw new Error('Invalid access expiry')
  }
  return { expires_at, expired }
}

export function readInvitation(row: unknown): Invitation {
  if (row == null) return { plan: null, expires_at: null, expired: false }
  if (!isRecord(row) || (row.plan !== null && typeof row.plan !== 'string')) throw new Error('Invalid invitation status')
  return { ...readExpiry(row), plan: row.plan }
}

export function readMemberships(rows: unknown): Membership[] {
  if (!Array.isArray(rows)) throw new Error('Invalid workspace memberships')
  return rows.map(row => {
    if (!isRecord(row) || typeof row.slug !== 'string' || !row.slug ||
      (row.role !== 'owner' && row.role !== 'member' && row.role !== 'trial')) throw new Error('Invalid workspace membership')
    return { ...readExpiry(row), slug: row.slug, role: row.role }
  })
}

export function workspaceAccess(invite: Invitation, memberships: Membership[], requested: string | null, now = Date.now()) {
  const trialOnly = memberships.some(m => m.role === 'trial') &&
    !memberships.some(m => m.role === 'owner' || (m.role === 'member' && !expired(m, now)))
  const selected = memberships.find(m => m.slug === requested) ??
    (trialOnly ? memberships.find(m => m.role === 'trial' && !expired(m, now)) ?? memberships.find(m => m.role === 'trial')
      : !requested && expired(invite, now) ? memberships.find(m => m.role === 'owner') : undefined)
  const owner = selected?.role === 'owner'
  if (!owner && (expired(invite, now) || (selected && expired(selected, now)))) return { status: 'expired' } as const
  const deadline = owner ? null : [invite.expires_at, selected?.expires_at].reduce<number | null>((min, date) =>
    date ? Math.min(min ?? Infinity, Date.parse(date)) : min, null)
  return { status: 'allowed', plan: invite.plan ?? '', selected, deadline, trialOnly } as const
}

export const previewLimit = (membership: Membership | undefined, disclosure: Disclosure | undefined) =>
  membership?.role === 'trial' && disclosure?.mode === 'preview' ? disclosure.previewTopN : undefined

export const trialContact = text('継続利用はお問い合わせください。', 'Contact us to continue using PikaSite.')
export const trialExpired = text('試用期間が終了しました', 'Your trial has ended')
export function trialUntil(expiresAt: string | null, lang: Lang) {
  const date = longDate(expiresAt ?? undefined, lang)
  return date ? text(`試用期間: ${date}まで`, `Trial until ${date}`)[lang]
    : text('試用期間: 終了日は要確認', 'Trial end date: confirm')[lang]
}
