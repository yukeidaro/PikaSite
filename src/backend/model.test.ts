import { describe, expect, it, vi } from 'vitest'
import { backendConfigured, getSession } from './client'
import { buildFeedback, gateReducer, hashSiteRef, type FeedbackContext } from './model'

const context = { page: 'deliverable', lang: 'ja', siteName: '試験用地', position: [130.1234, 32.4321], lotText: '架空の地番' } satisfies FeedbackContext & {lotText: string}
const row = (message: string, category = 'missing', rating: number | null = null, position = false) =>
  buildFeedback(context, category, rating, message, position, '1.0.0')

describe('optional backend', () => {
  it('requires a nonempty URL and publishable key', () => {
    expect(backendConfigured(' ', 'public')).toBe(false)
    expect(backendConfigured('https://example.invalid', '')).toBe(false)
    expect(backendConfigured('https://example.invalid', 'public')).toBe(true)
  })
  it('returns a typed result before loading the SDK in the demo', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', '')
    try {
      expect(backendConfigured()).toBe(false)
      expect(await getSession()).toEqual({ok: false, error: 'unconfigured'})
    } finally { vi.unstubAllEnvs() }
  })
})
describe('feedback', () => {
  it('includes only the displayed metadata and the visitor’s choices', () => {
    expect(row(' 意見 ')).toEqual({page: 'deliverable', lang: 'ja', site_name: '試験用地',
      app_version: '1.0.0', rating: null, category: 'missing', message: '意見'})
    expect(row('意見', 'missing', 5, true)?.message).toContain('130.1234, 32.4321')
  })
  it('keeps imported location-bearing names out of automatic attachments', () => {
    for (const siteName of ['敷地１２３番地', 'Lot 42', '130.1234, 32.4321']) {
      const payload = buildFeedback({...context, siteName}, 'other', null, '意見', false, '1')
      expect(payload?.site_name).toBeNull()
    }
  })
  it('validates the final message including any location attachment', () => {
    expect(row('  ')).toBeNull()
    expect(row('字'.repeat(4000))).toBeTruthy()
    expect(row('字'.repeat(4001))).toBeNull()
    expect(row('字'.repeat(4000), 'missing', 1, true)).toBeNull()
  })
  it('validates category and optional integer rating', () => {
    for (const category of ['unknown', 'constructor', '__proto__']) expect(row('x', category)).toBeNull()
    for (const rating of [0, 6, 2.5, NaN]) expect(row('x', 'other', rating)).toBeNull()
    for (const rating of [null, 1, 5]) expect(row('x', 'other', rating)).toBeTruthy()
  })
})
describe('login gate', () => {
  const signedOut = gateReducer({status: 'checking'}, {type: 'signedOut'})
  const linkSent = gateReducer(signedOut, {type: 'linkSent'})
  it('shows the sent state and admits a session with an invitation', () => {
    expect(linkSent.status).toBe('linkSent')
    expect(gateReducer(linkSent, {type: 'signedIn', email: 'fixture', plan: 'unlimited'}))
      .toEqual({status: 'allowed', email: 'fixture', plan: 'unlimited'})
  })
  it('denies a session without an invitation and permits sign-out', () => {
    const denied = gateReducer(linkSent, {type: 'signedIn', email: 'fixture', plan: null})
    expect(denied.status).toBe('notAllowed')
    expect(gateReducer(denied, {type: 'signedOut'})).toEqual(signedOut)
  })
})
it('hashes usage references consistently without exposing the raw ID', async () => {
  const id = 'example-site'
  const ref = await hashSiteRef(id)
  expect(ref).toMatch(/^[0-9a-f]{24}$/)
  expect(ref).not.toBe(id)
  expect(await hashSiteRef(id)).toBe(ref)
  expect(await hashSiteRef(id + '-2')).not.toBe(ref)
})
