import { expect, it } from 'vitest'
import { previewLimit, readInvitation, readMemberships, trialUntil, workspaceAccess, type Invitation, type Membership } from './trials'

const expires = '2026-12-22T15:00:00Z'
const trial: Membership = { slug: 'trial', role: 'trial', expires_at: expires, expired: false }
const active: Invitation = { plan: 'fixture', expires_at: null, expired: false }

it('uses the first deadline and treats the instant of expiry as ended', () => {
  const now = Date.parse(expires)
  expect(workspaceAccess(active, [trial], 'trial', now - 1)).toMatchObject({ status: 'allowed', selected: trial, deadline: now })
  expect(workspaceAccess(active, [trial], 'trial', now)).toEqual({ status: 'expired' })
  const invite = { ...active, expires_at: '2026-12-22T14:59:59Z' }
  expect(workspaceAccess(invite, [trial], 'trial', now - 2_000)).toMatchObject({ deadline: now - 1_000 })
  expect(workspaceAccess(invite, [trial], 'trial', now - 999)).toEqual({ status: 'expired' })
  expect(workspaceAccess(active, [{ ...trial, expired: true }], 'trial', now - 10_000)).toEqual({ status: 'expired' })
})

it('keeps owners exempt and does not auto-fall back to Personal for a trial-only session', () => {
  const now = Date.parse(expires)
  const owner: Membership = { ...trial, slug: 'owner', role: 'owner', expired: true }
  expect(workspaceAccess({ ...active, expired: true, plan: null }, [owner], 'owner', now)).toMatchObject({ status: 'allowed', deadline: null })
  expect(workspaceAccess(active, [trial], '', now - 1)).toMatchObject({ status: 'allowed', trialOnly: true, selected: trial })
  expect(workspaceAccess(active, [trial], null, now)).toEqual({ status: 'expired' })
  expect(workspaceAccess(readInvitation(null), [], null, now)).toMatchObject({ status: 'allowed', plan: '' })
})

it('uses JST in both languages and validates backend dates', () => {
  expect(trialUntil(expires, 'ja')).toBe('試用期間: 2026年12月23日まで')
  expect(trialUntil(expires, 'en')).toBe('Trial until 23 December 2026')
  expect(trialUntil(null, 'ja')).toContain('要確認')
  expect(() => readMemberships([{ ...trial, expires_at: 'invalid' }])).toThrow('Invalid access expiry')
  expect(readMemberships([trial])).toEqual([trial])
})

it('applies preview only to trial members, including a zero count', () => {
  const options = { mode: 'preview', previewTopN: 0 } as const
  expect(previewLimit(trial, options)).toBe(0)
  expect(previewLimit({ ...trial, role: 'owner' }, options)).toBeUndefined()
  expect(previewLimit({ ...trial, role: 'member' }, options)).toBeUndefined()
  expect(previewLimit(trial, { ...options, mode: 'full' })).toBeUndefined()
})
