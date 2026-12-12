// Save the live OpenStreetMap power/surroundings answer for demo locations into public/data/overpass/,
// so the deployed site loads those places without any public Overpass server (they rate-limit, go down,
// and overpass-api.de has banned at least one of our networks).
//
//   node scripts/cache-overpass.mjs "港区芝公園四丁目=139.7486,35.6561" "茨木市彩都=135.5514,34.8525"
//   node scripts/cache-overpass.mjs --list        # what is cached, and when it was retrieved
//
// The key is the site centre rounded to about 100 m (src/overpass.ts), so a parcel drawn on the same
// spot reuses the copy. Re-run before a demo to refresh; the app shows the retrieval date with the data.
import { mkdirSync, readFileSync, writeFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fetchOverpass, overpassKey, powerQuery } from '../src/overpass.ts'

const directory = 'public/data/overpass'
const indexFile = join(directory, 'index.json')
mkdirSync(directory, { recursive: true })
const index = (() => { try { return JSON.parse(readFileSync(indexFile, 'utf8')) } catch { return { keys: [], sites: [] } } })()

if (process.argv.includes('--list')) {
  for (const site of index.sites) console.log(`${site.key}  ${site.label}  ${site.retrievedAt}  ${(statSync(join(directory, site.key + '.json')).size / 1e6).toFixed(1)} MB`)
  process.exit(0)
}

const targets = process.argv.slice(2).map(arg => {
  const [label, coords] = arg.includes('=') ? arg.split('=') : ['', arg]
  const [lon, lat] = coords.split(',').map(Number)
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 90) throw new Error(`Expected "label=lon,lat", got ${arg}`)
  return { label: label || coords, lon, lat }
})
if (!targets.length) {
  console.error('Usage: node scripts/cache-overpass.mjs "label=lon,lat" ...   (or --list)')
  process.exit(1)
}

let failed = 0
for (const { label, lon, lat } of targets) {
  const key = overpassKey(lon, lat)
  try {
    const result = await fetchOverpass(powerQuery(lon, lat), key, {
      timeoutMs: 90000, staggerMs: 30000, backoffMs: [5000, 20000],
      onRetry: (round, errors) => console.warn(`  ${label}: retry ${round} after ${errors.at(-1)}`),
    })
    // Keep only what the app reads, to keep the file small.
    const elements = result.elements.map(({ type, id, lon, lat, tags, geometry }) => ({ type, id, lon, lat, tags, geometry }))
    writeFileSync(join(directory, key + '.json'), JSON.stringify({ retrievedAt: result.retrievedAt, endpoint: result.endpoint, label, elements }))
    index.sites = [...index.sites.filter(site => site.key !== key), { key, label, lon, lat, retrievedAt: result.retrievedAt }]
    index.keys = index.sites.map(site => site.key)
    writeFileSync(indexFile, JSON.stringify(index, null, 2) + '\n')
    console.log(`${label}: ${elements.length} elements from ${result.endpoint} → ${key}.json`)
  } catch (error) {
    failed++
    console.error(`${label}: failed (${error.message})`)
  }
}
process.exit(failed ? 1 : 0)
