import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'

/** The backend address the build under test was made with, or undefined when the build has no login. */
export function backendUrl() {
  const read = (file: string) => { try { return /^VITE_SUPABASE_URL=(.*)$/m.exec(readFileSync(file, 'utf8'))?.[1]?.trim() } catch { return undefined } }
  return process.env.VITE_SUPABASE_URL?.trim() || read('.env.local') || read('.env') || undefined
}

const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')

/**
 * Stand in for a signed-in account: a stored session plus canned backend replies.
 * No request reaches the real backend. A build without a backend has no login, so there is nothing to do.
 * plan: null stands for someone who signed up on their own and has no row in the plan table.
 */
export async function signIn(page: Page, { plan = 'unlimited' as string | null } = {}) {
  const url = backendUrl()
  if (!url) return
  const { hostname, origin } = new URL(url)
  await page.route(`${origin}/**`, async route => {
    const request = route.request()
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': '*' }
    const path = new URL(request.url()).pathname
    if (path.endsWith('/pikasite_allowed_emails')) return route.fulfill({ json: plan === null ? [] : [{ plan }], headers })
    if (path.endsWith('/pikasite_projects')) {
      if (request.method() === 'GET') return route.fulfill({ json: [], headers })
      return route.fulfill({ status: request.method() === 'POST' ? 201 : 200, json: [{ key: request.postDataJSON()?.key }], headers })
    }
    return route.fulfill({ status: request.method() === 'POST' ? 201 : 200, json: [], headers })
  })
  const expires = Math.floor(Date.now() / 1000) + 24 * 3600
  const user = { id: '00000000-0000-4000-8000-000000000001', email: 'tester@example.invalid', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' }
  const session = { access_token: `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ sub: user.id, exp: expires, role: 'authenticated' })}.stand-in`, refresh_token: 'stand-in', token_type: 'bearer', expires_in: 24 * 3600, expires_at: expires, user }
  await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [`sb-${hostname.split('.')[0]}-auth-token`, JSON.stringify(session)])
}
