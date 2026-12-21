import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { bboxClip, length, lineString } from '@turf/turf'
import { fetchRetry } from './regions.mjs'

const data = 'public/data'
const layers = JSON.parse(await readFile('shared/tile-layers.json', 'utf8'))
const endpoint = 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'
const names = { 東海道新幹線: 'shinkansen', 東海道本線: 'main', JR東海道本線: 'main', 中央本線: 'chuo' }
const regions = [
  { id: 'hamamatsu', planning: '22130', center: [137.7344, 34.7037], bbox: [137.58, 34.645, 137.89, 34.80] },
  { id: 'shizuoka', planning: '22100', center: [138.3895, 34.9717], bbox: [138.25, 34.91, 138.59, 35.05] },
  { id: 'nagoya', planning: '23100', center: [136.8816, 35.1709], bbox: [136.7, 35.03, 137.01, 35.31] },
]
const queries = [
  `[out:json][timeout:30];(${regions.map(({ bbox: [w, s, e, n] }) =>
    `way[railway=rail][name~"東海道|Tokaido"](${s},${w},${n},${e});`).join('')});out geom;`,
  `[out:json][timeout:24];way[railway=rail][name="中央本線"](35.03,136.7,35.31,137.01);out geom;`,
]
const ways = new Map()
const snapshots = []
for (const query of queries) {
  const response = await fetchRetry(`${endpoint}?data=${encodeURIComponent(query)}`)
  if (!response.ok) throw new Error(`OSM rail: HTTP ${response.status}`)
  const osm = await response.json()
  if (osm.remark || !osm.elements?.length || !osm.osm3s?.timestamp_osm_base) throw new Error('Incomplete Overpass response')
  snapshots.push({ query, retrievedAt: new Date().toISOString(), osmBase: osm.osm3s.timestamp_osm_base })
  for (const element of osm.elements) ways.set(element.id, element)
}
await mkdir(`${data}/corridor`, { recursive: true })
for (const region of regions) {
  const features = []
  for (const { id, tags, geometry } of ways.values()) {
    const line = Object.hasOwn(names, tags.name) ? names[tags.name] : null
    if (!line || tags.service || !geometry || geometry.length < 2) continue
    const clipped = bboxClip(lineString(geometry.map(({ lon, lat }) => [lon, lat])), region.bbox)
    const parts = clipped.geometry.type === 'LineString' ? [clipped.geometry.coordinates] : clipped.geometry.coordinates
    for (const points of parts) {
      if (points.length < 2 || length(lineString(points)) === 0) continue
      const rounded = points.map(p => p.map(n => +n.toFixed(7)))
      features.push(lineString(rounded, { id, line, elevated: tags.bridge === 'yes' || Number(tags.layer) > 0 }))
    }
  }
  const required = region.id === 'nagoya' ? ['shinkansen', 'main', 'chuo'] : ['shinkansen', 'main']
  if (!required.every(line => features.some(f => f.properties.line === line))) throw new Error(`Missing rail geometry in ${region.id}`)
  await writeFile(`${data}/corridor/${region.id}.geojson`, JSON.stringify({ type: 'FeatureCollection', features }))
  console.log(`${region.id}: ${features.length} OSM track segments`)
}
await writeFile(`${data}/corridor/index.json`, JSON.stringify({
  source: 'https://www.openstreetmap.org/copyright', endpoint, snapshots, regions,
  retrievedAt: snapshots.map(snapshot => snapshot.retrievedAt).sort()[0],
  osmBase: snapshots.map(snapshot => snapshot.osmBase).sort()[0],
}, null, 2) + '\n')

function tile(lon, lat, z) {
  return [Math.floor((lon + 180) / 360 * 2 ** z), Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * 2 ** z)]
}
const manifestFile = `${data}/tile-manifest.json`
const manifest = JSON.parse(await readFile(manifestFile, 'utf8'))
const jobs = new Map()
function queueTiles(layer, z, [west, south, east, north]) {
  const [left, top] = tile(west, north, z)
  const [right, bottom] = tile(east, south, z)
  for (let x = left; x <= right; x++) for (let y = top; y <= bottom; y++) {
    const id = `${layer}/${z}/${x}/${y}`
    if (manifest.tiles[id]?.status === 200 || manifest.tiles[id]?.status === 404) continue
    const config = layer === 'flood' ? layers.hazards.flood : layers.basemaps.pale
    jobs.set(id, `${config.base}/${config.id}/${z}/${x}/${y}.png`)
  }
}
for (const { center: [lon, lat], bbox: [w, s, e, n] } of regions) {
  queueTiles('flood', layers.hazards.flood.z, [lon - .025, lat - .014, lon + .025, lat + .014])
  for (const z of [13, 14, 15, 16]) {
    const [dx, dy] = z >= 15 ? [.015, .012] : [.025, .014]
    queueTiles('pale', z, [lon - dx, lat - dy, lon + dx, lat + dy])
  }
  for (const z of [10, 11, 12]) queueTiles('pale', z, [w - .04, s - .045, e + .04, n + .045])
}
const queued = [...jobs]
const records = new Map()
await Promise.all(Array.from({ length: 5 }, async () => {
  for (let job; (job = queued.shift());) {
    const [id, url] = job
    const response = await fetchRetry(url)
    const record = { url, status: response.status, retrievedAt: new Date().toISOString() }
    if (response.ok) {
      const bytes = Buffer.from(await response.arrayBuffer())
      if (bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error(`Invalid PNG: ${url}`)
      record.path = `tiles/${id}.png`
      record.bytes = bytes.length
      await mkdir(`${data}/${record.path.slice(0, record.path.lastIndexOf('/'))}`, { recursive: true })
      await writeFile(`${data}/${record.path}`, bytes)
    } else if (response.status !== 404) throw new Error(`HTTP ${response.status}: ${url}`)
    records.set(id, record)
  }
}))
for (const id of jobs.keys()) manifest.tiles[id] = records.get(id)
if (jobs.size) {
  manifest.retrievedAt = new Date().toISOString()
  await writeFile(manifestFile, JSON.stringify(manifest, null, 2))
}
console.log(`${jobs.size} new verified GSI tile responses (run node scripts/prepare-data.mjs to update the index)`)
