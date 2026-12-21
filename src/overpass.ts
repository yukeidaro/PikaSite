// Live OpenStreetMap power and surroundings come from public Overpass servers. Those servers are shared,
// rate-limited and sometimes down or banning a network, which made live demos fail with
// 「取得できませんでした」 (2026-12-11/12). This module makes one request dependable:
//   1. a copy shipped with the site (public/data/overpass/, written by scripts/cache-overpass.mjs) or kept
//      in this browser is used first, so a prepared demo site loads without any public server;
//   2. otherwise several servers are tried, staggered so a slow one does not hold up the next, and a server
//      that answers "banned" or with a database error is skipped for the rest of the session;
//   3. a failed round is retried automatically with backoff before the user ever sees a retry button;
//   4. if every server still fails, an older copy is used and labelled as such rather than showing nothing.

export type OverpassElement = { type: string; id: number; lon?: number; lat?: number; tags?: Record<string, string>; geometry?: { lon: number; lat: number }[] }
export type OverpassResult = { elements: OverpassElement[]; retrievedAt: string; from: 'network' | 'browser-cache' | 'site-cache' | 'stale-cache'; endpoint?: string }

/** An optional proxy (for example a Supabase edge function with its own cache) is tried before the public servers. */
const proxy = (import.meta.env?.VITE_OVERPASS_URL as string | undefined)?.trim()
export const OVERPASS_ENDPOINTS = [
  ...(proxy ? [proxy] : []),
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
]

const FRESH_MS = 14 * 24 * 3600 * 1000
const CACHE_NAME = 'pikasite-overpass-v1'
// Servers that said they will not answer (ban, database down) are skipped for a while, not forever:
// a long demo-preparation session should pick a recovered server up again.
const SKIP_MS = 10 * 60 * 1000
const skipped = new Map<string, { reason: string; until: number }>()
const isSkipped = (endpoint: string) => {
  const entry = skipped.get(endpoint)
  if (entry && entry.until <= Date.now()) skipped.delete(endpoint)
  return skipped.has(endpoint)
}
/** Default timing; tests shorten it. */
export const overpassTiming = { timeoutMs: 18000, staggerMs: 2500, backoffMs: [1500, 5000] }

/** Round a centre to about 100 m so that redrawing the same parcel reuses the same request and cache entry. */
export function overpassCentre(lon: number, lat: number): [number, number] {
  return [Math.round(lon * 1000) / 1000, Math.round(lat * 1000) / 1000]
}
export function overpassKey(lon: number, lat: number) {
  const [x, y] = overpassCentre(lon, lat)
  return `${y.toFixed(3)}_${x.toFixed(3)}`
}

/** The live power and surroundings query around a site centre (rounded, see overpassCentre). */
export function powerQuery(lon: number, lat: number) {
  const [x, y] = overpassCentre(lon, lat)
  const b = `${(y - .12).toFixed(3)},${(x - .16).toFixed(3)},${(y + .12).toFixed(3)},${(x + .16).toFixed(3)}`
  const near = `${(y - .012).toFixed(3)},${(x - .016).toFixed(3)},${(y + .012).toFixed(3)},${(x + .016).toFixed(3)}`
  return `[out:json][timeout:15];(node["power"="tower"](${b});node["power"="substation"](${b});way["power"="substation"](${b});way["power"~"^(line|minor_line)$"](${b});nwr["telecom"="data_center"](${b});way["building"="data_center"](${b});way["highway"](${near});way["building"](${near});way["railway"](${near});way["waterway"](${near});nwr["landuse"~"^(farmland|farm|orchard)$"](${near}););out geom;`
}

/**
 * Only the surroundings (about 1.5 km): roads, buildings, rails, water and farmland. Used where the power grid is
 * bundled, so a typed address does not wait for the 30 km power query (towers alone are thousands of nodes).
 */
export function surroundingsQuery(lon: number, lat: number) {
  const [x, y] = overpassCentre(lon, lat)
  const near = `${(y - .012).toFixed(3)},${(x - .016).toFixed(3)},${(y + .012).toFixed(3)},${(x + .016).toFixed(3)}`
  return `[out:json][timeout:15];(way["highway"](${near});way["building"](${near});way["railway"](${near});way["waterway"](${near});nwr["landuse"~"^(farmland|farm|orchard)$"](${near}););out geom;`
}

export class OverpassError extends Error {
  readonly permanent: boolean
  constructor(message: string, permanent = false) { super(message); this.permanent = permanent }
}

/** Throws OverpassError for anything that is not a usable answer; permanent errors take the server out of rotation. */
export function readOverpass(body: string): OverpassElement[] {
  let value: unknown
  try { value = JSON.parse(body) }
  catch {
    // kumi.systems and private.coffee answer with an HTML page when their database is down.
    const database = /runtime error|osm3s_osm_base|Dispatcher|database/i.test(body)
    throw new OverpassError(`Overpass server returned a non-JSON error response${database ? ' (database unavailable)' : ''}; public data currently unavailable`, database)
  }
  if (value && typeof value === 'object' && 'error' in value) {
    const message = String((value as { error: unknown }).error)
    throw new OverpassError(message.slice(0, 160), /banned|forbidden/i.test(message))
  }
  if (!value || typeof value !== 'object' || !('elements' in value) || !Array.isArray(value.elements)) throw new OverpassError('Invalid Overpass elements')
  if ('remark' in value && value.remark) throw new OverpassError(String(value.remark))
  return value.elements as OverpassElement[]
}

type Stored = { elements: OverpassElement[]; retrievedAt: string }
const browserKey = (key: string) => `https://cache.pikasite.invalid/overpass/${key}`
async function readBrowser(key: string): Promise<Stored | undefined> {
  try {
    if (typeof caches === 'undefined') return undefined
    const hit = await (await caches.open(CACHE_NAME)).match(browserKey(key))
    return hit ? await hit.json() as Stored : undefined
  } catch { return undefined }
}
async function writeBrowser(key: string, value: Stored) {
  try {
    if (typeof caches === 'undefined') return
    await (await caches.open(CACHE_NAME)).put(browserKey(key), new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } }))
  } catch { /* A full or unavailable cache only costs the next visit a network request. */ }
}

let siteIndex: Promise<string[]> | undefined
/** The shipped copy nearest to the key's centre, if one lies within about 400 m (its surroundings box is ±1.3 km). */
export function nearestSiteKey(key: string, keys: string[], within = .004) {
  const [lat, lon] = key.split('_').map(Number)
  let best: { key: string; d: number } | undefined
  for (const candidate of keys) {
    const [y, x] = candidate.split('_').map(Number)
    const d = Math.max(Math.abs(y - lat), Math.abs(x - lon))
    if (d <= within + 1e-9 && (!best || d < best.d)) best = { key: candidate, d }
  }
  return best?.key
}
async function readSite(key: string, base: string, signal?: AbortSignal): Promise<Stored | undefined> {
  try {
    siteIndex ??= fetch(`${base}index.json`, { signal: AbortSignal.timeout(5000) }).then(r => r.ok ? r.json() : { keys: [] }).then((v: { keys?: unknown }) => Array.isArray(v.keys) ? v.keys.filter((k): k is string => typeof k === 'string') : [])
      .catch(() => { siteIndex = undefined; return [] })
    const nearest = nearestSiteKey(key, await siteIndex)
    if (!nearest) return undefined
    const response = await fetch(`${base}${nearest}.json`, { signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(15000)]) })
    if (!response.ok) return undefined
    const value = await response.json() as Stored
    return Array.isArray(value.elements) ? value : undefined
  } catch { return undefined }
}

const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal?.aborted) return reject(signal.reason)
  const timer = setTimeout(resolve, ms)
  signal?.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason) }, { once: true })
})

export type OverpassOptions = {
  signal?: AbortSignal
  /** Base URL of the copies shipped with the site, ending in '/'. */
  siteCache?: string
  endpoints?: string[]
  timeoutMs?: number
  /** Start the next server this long after the previous one if it has not answered yet. */
  staggerMs?: number
  /** Waits between rounds; one round per entry plus the first. */
  backoffMs?: number[]
  now?: () => number
  onRetry?: (round: number, errors: string[]) => void
}

async function round(query: string, endpoints: string[], options: OverpassOptions, errors: string[]): Promise<{ elements: OverpassElement[]; endpoint: string } | undefined> {
  const live = endpoints.filter(e => !isSkipped(e))
  if (!live.length) return undefined
  const controller = new AbortController()
  const outer = options.signal
  const stop = () => controller.abort(outer?.reason)
  outer?.addEventListener('abort', stop, { once: true })
  try {
    return await new Promise(resolve => {
      let pending = live.length
      let next = 0
      let timer: ReturnType<typeof setTimeout> | undefined
      const settle = () => { if (--pending === 0) { clearTimeout(timer); resolve(undefined) } }
      const start = () => {
        if (next >= live.length || controller.signal.aborted) return
        const endpoint = live[next++]
        clearTimeout(timer)
        timer = setTimeout(start, options.staggerMs ?? overpassTiming.staggerMs)
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(options.timeoutMs ?? overpassTiming.timeoutMs)])
        fetch(`${endpoint}?data=${encodeURIComponent(query)}`, { signal })
          .then(async response => {
            if (!response.ok) throw new OverpassError(`HTTP ${response.status}`)
            return readOverpass(await response.text())
          })
          .then(elements => {
            if (controller.signal.aborted) return
            clearTimeout(timer)
            controller.abort()
            resolve({ elements, endpoint })
          }, error => {
            if (controller.signal.aborted && !outer?.aborted && error?.name === 'AbortError') return settle()
            errors.push(`${endpoint}: ${String(error?.message ?? error)}`)
            if (error instanceof OverpassError && error.permanent) skipped.set(endpoint, { reason: error.message, until: Date.now() + SKIP_MS })
            // A fast failure hands over to the next server at once instead of waiting for the stagger.
            start()
            settle()
          })
      }
      start()
    })
  } finally { outer?.removeEventListener('abort', stop) }
}

/** Fetch one Overpass query with the cache and retry policy described at the top of this file. */
export async function fetchOverpass(query: string, key: string, options: OverpassOptions = {}): Promise<OverpassResult> {
  const now = options.now ?? Date.now
  const browser = await readBrowser(key + ':' + hash(query))
  if (browser && now() - Date.parse(browser.retrievedAt) < FRESH_MS) return { ...browser, from: 'browser-cache' }
  if (options.siteCache) {
    const site = await readSite(key, options.siteCache, options.signal)
    if (site) return { ...site, from: 'site-cache' }
  }
  // When every server was set aside, a new request (the user's 再試行) gives them all another chance.
  if ((options.endpoints ?? OVERPASS_ENDPOINTS).every(isSkipped)) skipped.clear()
  const errors: string[] = []
  const backoff = options.backoffMs ?? overpassTiming.backoffMs
  for (let attempt = 0; attempt <= backoff.length; attempt++) {
    if (attempt) {
      options.onRetry?.(attempt, errors)
      await sleep(backoff[attempt - 1], options.signal)
    }
    const answer = await round(query, options.endpoints ?? OVERPASS_ENDPOINTS, options, errors)
    if (answer) {
      const stored = { elements: answer.elements, retrievedAt: new Date(now()).toISOString() }
      void writeBrowser(key + ':' + hash(query), stored)
      return { ...stored, from: 'network', endpoint: answer.endpoint }
    }
    if (options.signal?.aborted) throw options.signal.reason
    if ((options.endpoints ?? OVERPASS_ENDPOINTS).every(isSkipped)) break
  }
  if (browser) return { ...browser, from: 'stale-cache' }
  const banned = [...skipped].map(([endpoint, { reason }]) => `${endpoint}: ${reason}`)
  throw new Error([...new Set([...errors, ...banned])].join('; ') || 'No Overpass server available')
}

/** Forget servers marked unusable, for tests and for a manual retry much later in the session. */
export function resetOverpassServers() { skipped.clear() }

function hash(value: string) {
  let h = 2166136261
  for (let i = 0; i < value.length; i++) h = Math.imul(h ^ value.charCodeAt(i), 16777619)
  return (h >>> 0).toString(36)
}
