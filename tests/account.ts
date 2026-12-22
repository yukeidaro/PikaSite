import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import type { Membership } from '../src/backend/trials'

/** The backend address the build under test was made with, or undefined when the build has no login. */
export function backendUrl() {
  const read = (file: string) => { try { return /^VITE_SUPABASE_URL=(.*)$/m.exec(readFileSync(file, 'utf8'))?.[1]?.trim() } catch { return undefined } }
  return process.env.VITE_SUPABASE_URL?.trim() || read('.env.local') || read('.env') || undefined
}

const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')

type Project = { key: string; updated_at: string; payload: { value: string | null } }
export type ProjectMocks = Map<string, Map<string, Project>>
export type WorkspaceMock = {
  id: string; slug: string; name: { ja: string; en: string }; settings?: object
}
type Options = {
  plan?: string | null; stored?: boolean; link?: 'accepted' | 'used'
  workspaces?: WorkspaceMock[] | 'error'; projects?: ProjectMocks
  memberships?: Membership[]
}
/**
 * Stand in for a signed-in account: a stored session plus canned backend replies.
 * No request reaches the real backend. A build without a backend has no login, so there is nothing to do.
 * plan: null stands for someone who signed up on their own and has no row in the plan table.
 * stored: false leaves the browser signed out, so a login link has something to do.
 * link: what the backend says when the code from a login link is presented.
 */
export async function signIn(page: Page, { plan = 'unlimited', stored = true, link = 'accepted', workspaces = [], projects, memberships = [] }: Options = {}) {
  const url = backendUrl()
  if (!url) return
  const { hostname, origin } = new URL(url)
  const expires = Math.floor(Date.now() / 1000) + 24 * 3600
  const user = { id: '00000000-0000-4000-8000-000000000001', email: 'tester@example.invalid', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' }
  const session = { access_token: `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ sub: user.id, exp: expires, role: 'authenticated' })}.stand-in`, refresh_token: 'stand-in', token_type: 'bearer', expires_in: 24 * 3600, expires_at: expires, user }
  await page.route(`${origin}/**`, async route => {
    const request = route.request()
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': '*' }
    const { pathname: path, searchParams } = new URL(request.url())
    if (path.endsWith('/auth/v1/verify')) return link === 'accepted' ? route.fulfill({ json: session, headers })
      : route.fulfill({ status: 403, json: { code: 403, error_code: 'otp_expired', msg: 'Email link is invalid or has expired' }, headers })
    if (path.endsWith('/auth/v1/user')) return route.fulfill({ json: user, headers })
    if (path.endsWith('/pikasite_invitation_status')) return route.fulfill({ json: plan === null ? [] : [{ plan, expires_at: null, expired: false }], headers })
    if (path.endsWith('/pikasite_workspace_memberships')) return route.fulfill({ json: memberships, headers })
    if (path.endsWith('/pikasite_allowed_emails')) return route.fulfill({ json: plan === null ? [] : [{ plan }], headers })
    if (path.endsWith('/pikasite_workspaces')) return workspaces === 'error'
      ? route.fulfill({ status: 404, json: { code: 'PGRST205', message: 'Table not found' }, headers })
      : route.fulfill({ json: workspaces, headers })
    const workspaceProjects = path.endsWith('/pikasite_workspace_projects')
    if (projects && (workspaceProjects || path.endsWith('/pikasite_projects'))) {
      const field = workspaceProjects ? 'workspace_id' : 'user_id'
      const method = request.method()
      const row = method === 'POST' || method === 'PATCH' ? request.postDataJSON() : undefined
      const owner = method === 'POST' ? row[field] : searchParams.get(field)?.replace(/^eq\./, '')
      if (workspaceProjects ? !Array.isArray(workspaces) || !workspaces.some(ws => ws.id === owner) : owner !== user.id) {
        return route.fulfill({ status: 403, json: { message: 'Invalid project scope' }, headers })
      }
      const rows = projects.get(owner) ?? new Map<string, Project>()
      projects.set(owner, rows)
      if (method === 'GET') return route.fulfill({ json: [...rows.values()], headers })
      const key = method === 'POST' ? row.key : searchParams.get('key')?.replace(/^eq\./, '')
      if (method === 'POST' && rows.has(key)) return route.fulfill({ status: 409, json: { message: 'Duplicate key' }, headers })
      if (method === 'PATCH' && (!rows.has(key) || `eq.${rows.get(key)?.updated_at}` !== searchParams.get('updated_at'))) {
        return route.fulfill({ json: [], headers })
      }
      rows.set(key, { key, payload: row.payload, updated_at: row.updated_at })
      return route.fulfill({ status: method === 'POST' ? 201 : 200, json: [{ key }], headers })
    }
    if (path.endsWith('/pikasite_projects')) {
      if (request.method() === 'GET') return route.fulfill({ json: [], headers })
      return route.fulfill({ status: request.method() === 'POST' ? 201 : 200, json: [{ key: request.postDataJSON()?.key }], headers })
    }
    return route.fulfill({ status: request.method() === 'POST' ? 201 : 200, json: [], headers })
  })
  if (stored) await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [`sb-${hostname.split('.')[0]}-auth-token`, JSON.stringify(session)])
}
