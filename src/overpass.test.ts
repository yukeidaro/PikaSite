import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchOverpass, overpassKey, powerQuery, readOverpass, resetOverpassServers } from './overpass'

const A = 'https://a.example/api/interpreter'
const B = 'https://b.example/api/interpreter'
const C = 'https://c.example/api/interpreter'
const ok = (id: number) => new Response(JSON.stringify({ elements: [{ type: 'node', id, lon: 139.75, lat: 35.65, tags: { power: 'substation' } }] }))
// What the servers actually answered from Yu's network on 2026-12-12.
const banned = () => new Response(JSON.stringify({ error: 'Your queries are permanently banned from overpass-api.de. Please install your own Overpass API or use a commercial service.' }))
const databaseDown = () => new Response('<html><body><p>Error: runtime error: open64: 2 No such file or directory /opt/osm/db//osm3s_osm_base Unix_Socket::7</p></body></html>')
const fast = { staggerMs: 20, timeoutMs: 300, backoffMs: [10, 10] }

type Handler = (url: string, init: RequestInit) => Promise<Response>
let calls: string[] = []
function serve(handlers: Record<string, Handler[]>) {
  const used: Record<string, number> = {}
  vi.stubGlobal('fetch', (input: string, init: RequestInit = {}) => {
    const url = String(input)
    calls.push(url.split('?')[0])
    const host = Object.keys(handlers).find(h => url.startsWith(h))
    if (!host) return Promise.resolve(new Response('not found', { status: 404 }))
    const list = handlers[host]
    const handler = list[Math.min(used[host] = (used[host] ?? -1) + 1, list.length - 1)]
    return handler(url, init)
  })
}
const hang: Handler = (_url, init) => new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(init.signal?.reason ?? new DOMException('aborted', 'AbortError'))))
const reply = (response: () => Response, delay = 0): Handler => () => new Promise(resolve => setTimeout(() => resolve(response()), delay))

beforeEach(() => { calls = []; resetOverpassServers() })
afterEach(() => { vi.unstubAllGlobals() })

describe('reading Overpass answers', () => {
  it('treats a ban and a database outage as permanent for the session, and a remark as a failure', () => {
    expect(() => readOverpass(JSON.stringify({ error: 'Your queries are permanently banned' }))).toThrow(expect.objectContaining({ permanent: true }))
    expect(() => readOverpass('<html>runtime error: open64 osm3s_osm_base</html>')).toThrow(expect.objectContaining({ permanent: true }))
    expect(() => readOverpass(JSON.stringify({ elements: [], remark: 'runtime error: Query timed out' }))).toThrow(expect.objectContaining({ permanent: false }))
    expect(readOverpass(JSON.stringify({ elements: [{ type: 'node', id: 1 }] }))).toHaveLength(1)
  })
  it('rounds the centre so a redrawn parcel reuses the same request', () => {
    expect(overpassKey(139.74861, 35.65612)).toBe(overpassKey(139.74870, 35.65638))
    expect(powerQuery(139.74861, 35.65612)).toBe(powerQuery(139.74870, 35.65638))
    expect(powerQuery(139.7486, 35.6561)).toContain('35.536,139.589,35.776,139.909')
  })
})

describe('fetching with fallback and retry', () => {
  it('moves past a banned server at once and does not ask it again this session', async () => {
    serve({ [A]: [reply(banned)], [B]: [reply(() => ok(1))] })
    const first = await fetchOverpass('q1', 'k1', { ...fast, endpoints: [A, B] })
    expect(first).toMatchObject({ from: 'network', endpoint: B })
    expect(first.elements[0].id).toBe(1)
    calls = []
    await fetchOverpass('q2', 'k2', { ...fast, endpoints: [A, B] })
    expect(calls).toEqual([B])
  })
  it('starts the next server while a slow one is still silent and keeps the first answer', async () => {
    serve({ [A]: [hang], [B]: [reply(() => ok(2), 5)] })
    const started = Date.now()
    const result = await fetchOverpass('q', 'k', { ...fast, endpoints: [A, B] })
    expect(result.endpoint).toBe(B)
    expect(Date.now() - started).toBeLessThan(250)
  })
  it('retries a failed round automatically with backoff before giving up', async () => {
    serve({ [A]: [reply(() => new Response('', { status: 504 })), reply(() => new Response('', { status: 429 })), reply(() => ok(3))], [B]: [reply(() => new Response('', { status: 502 }))] })
    const retries: number[] = []
    const result = await fetchOverpass('q', 'k', { ...fast, endpoints: [A, B], onRetry: round => retries.push(round) })
    expect(retries).toEqual([1, 2])
    expect(result).toMatchObject({ from: 'network', endpoint: A })
  })
  it('stops early when every server has said it will not answer, and reports why', async () => {
    serve({ [A]: [reply(banned)], [B]: [reply(databaseDown)] })
    const retries: number[] = []
    await expect(fetchOverpass('q', 'k', { ...fast, endpoints: [A, B], onRetry: r => retries.push(r) })).rejects.toThrow(/banned[\s\S]*\(database unavailable\)/)
    expect(retries).toEqual([])
    // The user's own retry later asks every server again.
    calls = []
    await expect(fetchOverpass('q', 'k', { ...fast, endpoints: [A, B] })).rejects.toThrow()
    expect(calls).toEqual([A, B])
  })
  it('uses the copy shipped with the site without contacting any public server', async () => {
    const key = overpassKey(139.7486, 35.6561)
    serve({
      'https://site.example/data/overpass/index.json': [reply(() => new Response(JSON.stringify({ keys: [key] })))],
      [`https://site.example/data/overpass/${key}.json`]: [reply(() => new Response(JSON.stringify({ retrievedAt: '2026-12-12T00:00:00Z', elements: [{ type: 'node', id: 9 }] })))],
      [A]: [hang],
    })
    const result = await fetchOverpass(powerQuery(139.7486, 35.6561), key, { ...fast, endpoints: [A], siteCache: 'https://site.example/data/overpass/' })
    expect(result).toMatchObject({ from: 'site-cache', retrievedAt: '2026-12-12T00:00:00Z' })
    expect(calls.some(url => url.startsWith(A))).toBe(false)
  })
  it('reuses a shipped copy whose centre is within about 400 m, and not one farther away', async () => {
    const { nearestSiteKey } = await import('./overpass')
    expect(nearestSiteKey('35.656_139.748', ['35.659_139.751', '35.700_139.748'])).toBe('35.659_139.751')
    expect(nearestSiteKey('35.656_139.748', ['35.661_139.748'])).toBeUndefined()
  })
  it('gives up after the last round with every error listed', async () => {
    serve({ [A]: [reply(() => new Response('', { status: 504 }))], [C]: [hang] })
    await expect(fetchOverpass('q', 'k', { ...fast, timeoutMs: 40, endpoints: [A, C] })).rejects.toThrow(/a\.example.*HTTP 504/)
  })
  it('stops at once when the user moves on', async () => {
    serve({ [A]: [hang] })
    const controller = new AbortController()
    const request = fetchOverpass('q', 'k', { ...fast, staggerMs: 5000, timeoutMs: 5000, endpoints: [A, B], signal: controller.signal })
    setTimeout(() => controller.abort(new Error('New parcel selected')), 20)
    await expect(request).rejects.toThrow('New parcel selected')
    expect(calls).toEqual([A])
  })
})
