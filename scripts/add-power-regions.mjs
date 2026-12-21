// Bundle OSM power and roads for more areas, so a typed address there loads the grid at once instead of waiting
// for the public Overpass servers (JR Central's priority areas along the Tokaido line, 2026-12-21).
// Adds or replaces regions in public/data/power-manifest.json; run `node scripts/prepare-data.mjs` after it.
// Walkways and tracks are left out: they made city road cells ~10 MB, and the live surroundings query brings them.
// Usage: node scripts/add-power-regions.mjs [id ...]   (no ids: every region in EXTRA_REGIONS)
import { readFile, writeFile } from 'node:fs/promises'
import osmtogeojson from 'osmtogeojson'
import { fetchRetry } from './regions.mjs'

export const EXTRA_REGIONS = [
  { id: 'hamamatsu', utilityArea: 'chubu', bbox: [137.60, 34.64, 137.85, 34.80], center: [137.713, 34.699] },
  { id: 'shizuoka', utilityArea: 'chubu', bbox: [138.30, 34.92, 138.50, 35.03], center: [138.389, 34.972] },
  { id: 'nagoya', utilityArea: 'chubu', bbox: [136.80, 35.03, 137.00, 35.22], center: [136.882, 35.171] },
]
const ENDPOINTS = ['https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass-api.de/api/interpreter']

const wanted = process.argv.slice(2)
const manifest = JSON.parse(await readFile('public/data/power-manifest.json', 'utf8'))
for (const region of EXTRA_REGIONS.filter(r => !wanted.length || wanted.includes(r.id))) {
  const [west, south, east, north] = region.bbox
  const b = `${south},${west},${north},${east}`
  const query = `[out:json][timeout:180];(nwr["power"="substation"](${b});way["power"~"^(line|minor_line)$"](${b});nwr["telecom"="data_center"](${b});nwr["building"="data_center"](${b});nwr["man_made"="data_center"](${b});nwr["industrial"="data_center"](${b});way["highway"]["highway"!~"^(footway|path|steps|cycleway|pedestrian|corridor|platform|bridleway|elevator|proposed|construction|track)$"](${b}););out body geom;`
  let data, endpoint
  for (const candidate of ENDPOINTS) {
    try {
      const response = await fetchRetry(candidate, { method: 'POST', body: new URLSearchParams({ data: query }) })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      data = await response.json()
      if (data.remark || !Array.isArray(data.elements)) throw new Error(data.remark ?? 'Invalid OSM response')
      endpoint = candidate
      break
    } catch (error) { console.warn(`${region.id} ${candidate}: ${error.message}`) }
  }
  if (!endpoint) throw new Error(`No complete Overpass response for ${region.id}; nothing written.`)
  const geojson = osmtogeojson(data, { flatProperties: true })
  const file = `${region.id}.geojson`
  await writeFile(`public/data/${file}`, JSON.stringify(geojson))
  const counts = {
    substations: geojson.features.filter(f => f.properties.power === 'substation').length,
    lines: geojson.features.filter(f => ['line', 'minor_line'].includes(f.properties.power)).length,
    dataCenters: geojson.features.filter(f => Object.values(f.properties).includes('data_center')).length,
    roads: geojson.features.filter(f => f.properties.highway).length,
  }
  const entry = { ...region, file, retrievedAt: new Date().toISOString(), osmBase: data.osm3s?.timestamp_osm_base, endpoint, query, counts }
  manifest.regions = [...manifest.regions.filter(r => r.id !== region.id), entry]
  await writeFile('public/data/power-manifest.json', JSON.stringify(manifest, null, 2))
  console.log(region.id, counts)
  await new Promise(resolve => setTimeout(resolve, 3000))
}
