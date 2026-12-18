import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { fetchRetry } from './regions.mjs'
import tileLayers from '../shared/tile-layers.json' with { type: 'json' }

const marineRegression = process.argv.includes('--marine-regression')
const initialContext = process.argv.includes('--initial-context')
const japanView = process.argv.includes('--japan-view')
const observedIndex = process.argv.indexOf('--observed')
const observed = observedIndex >= 0 ? JSON.parse(await readFile(process.argv[observedIndex + 1], 'utf8')) : null
const samples = marineRegression
  ? [{ center: [139.9805, 35.6], width: 280, height: 220 }]
  : JSON.parse(await readFile('public/data/samples.json', 'utf8'))
const layers = { ...tileLayers.hazards, ...tileLayers.terrain }
function tile(lon, lat, z) {
  return [Math.floor((lon + 180) / 360 * 2 ** z), Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * 2 ** z)]
}
const jobs = new Map()
for (const sample of japanView || observed ? [] : initialContext ? samples.slice(0, 1) : samples) {
  const [lon, lat] = sample.center
  const longitudeMeters = 111320 * Math.cos(lat * Math.PI / 180)
  const halfWidth = sample.width / 2 / longitudeMeters
  const halfHeight = sample.height / 2 / 110574
  const points = sample.rings?.flat() ?? sample.coordinates
  const west = points ? Math.min(...points.map(p => p[0])) : lon - halfWidth
  const east = points ? Math.max(...points.map(p => p[0])) : lon + halfWidth
  const south = points ? Math.min(...points.map(p => p[1])) : lat - halfHeight
  const north = points ? Math.max(...points.map(p => p[1])) : lat + halfHeight
  for (const [layer, config] of initialContext ? [] : Object.entries(layers)) {
    const [xmin, ymax] = tile(west, south, config.z)
    const [xmax, ymin] = tile(east, north, config.z)
    for (let x = xmin; x <= xmax; x++) for (let y = ymin; y <= ymax; y++) {
      jobs.set(`${layer}/${config.z}/${x}/${y}`, { layer, ...config, x, y })
    }
    if (layer !== 'dem' && !marineRegression) {
      for (let z = 10; z <= 16; z++) {
        const [x0, y0] = tile(lon, lat, z)
        const radius = z === 16 ? 2 : 1
        // The tilted site camera reveals one extra northern row.
        for (let x = x0 - radius; x <= x0 + radius; x++) for (let y = y0 - radius - (z === 16 ? 1 : 0); y <= y0 + radius; y++) {
          jobs.set(`${layer}/${z}/${x}/${y}`, { layer, ...config, z, x, y })
        }
      }
    }
  }
  for (const z of marineRegression ? [] : initialContext ? [13] : [12, 13, 14, 15, 16, 17, 18]) {
    for (const [layer, config] of Object.entries(tileLayers.basemaps)) {
      const [x0, y0] = tile(lon, lat, z)
      const radius = z === 13 && sample === samples[0] ? 3 : 1
      const [xmin, ymax] = z >= 17 ? tile(west - 450 / longitudeMeters, south - 450 / 110574, z) : [x0 - radius, y0 + radius]
      const [xmax, ymin] = z >= 17 ? tile(east + 450 / longitudeMeters, north + 1000 / 110574, z) : [x0 + radius, y0 - radius]
      for (let x = xmin; x <= xmax; x++) for (let y = ymin; y <= ymax; y++) {
        jobs.set(`${layer}/${z}/${x}/${y}`, { layer, ...config, z, x, y })
      }
    }
  }
}
if (observed) {
  if (!Array.isArray(observed.tiles)) throw new Error('Observed coverage must contain a tiles array')
  for (const key of observed.tiles) {
    const [layer, z, x, y] = key.split('/')
    const config = tileLayers.basemaps[layer] ?? layers[layer]
    if (!config || ![z, x, y].every(n => /^\d+$/.test(n)) || Number(z) > (config.z ?? 19) || Number(x) >= 2 ** Number(z) || Number(y) >= 2 ** Number(z)) throw new Error(`Invalid observed tile: ${key}`)
    jobs.set(key, { layer, ...config, z: Number(z), x: Number(x), y: Number(y) })
  }
}
if (japanView) {
  for (let z = 4; z <= 7; z++) {
    const [xmin, ymax] = tile(119, 26, z)
    const [xmax, ymin] = tile(150, 48, z)
    for (let x = xmin; x <= xmax; x++) for (let y = ymin; y <= ymax; y++) {
      jobs.set(`pale/${z}/${x}/${y}`, { layer: 'pale', ...tileLayers.basemaps.pale, z, x, y })
    }
  }
}
let manifest = { retrievedAt: new Date().toISOString(), catalog: 'https://disaportal.gsi.go.jp/hazardmapportal/hazardmap/copyright/opendata.html', tiles: {} }
try { manifest = JSON.parse(await readFile('public/data/tile-manifest.json', 'utf8')) } catch (error) { if (error.code !== 'ENOENT') throw error }
const queue = [...jobs.entries()]
let completed = 0
async function worker() {
  while (queue.length) {
    const [key, job] = queue.shift()
    if (manifest.tiles[key]?.status === 200 || manifest.tiles[key]?.status === 404) continue
    const extension = job.extension ?? 'png'
    const url = `${job.base}/${job.id}/${job.z}/${job.x}/${job.y}.${extension}`
    try {
      const response = await fetchRetry(url)
      const record = { url, status: response.status, retrievedAt: new Date().toISOString() }
      if (response.ok) {
        const path = `tiles/${key}.${extension}`
        await mkdir(`public/data/tiles/${job.layer}/${job.z}/${job.x}`, { recursive: true })
        const bytes = Buffer.from(await response.arrayBuffer())
        if (layers[job.layer] && bytes.readUInt32BE(0) !== 0x89504e47) throw Error('Invalid PNG for ' + key)
        await writeFile(`public/data/${path}`, bytes)
        record.path = path
        record.bytes = bytes.length
      } else if (response.status !== 404) {
        throw new Error(`Unexpected HTTP ${response.status}: ${url}`)
      }
      manifest.tiles[key] = record
    } catch (error) {
      console.error(error.message)
      manifest.tiles[key] = { url, status: 0, error: error.message, retrievedAt: new Date().toISOString() }
    }
    if (++completed % 30 === 0) {
      await writeFile('public/data/tile-manifest.json', JSON.stringify(manifest, null, 2))
      console.log(`${completed}/${jobs.size} tiles acquired`)
    }
  }
}
await Promise.all([worker(), worker(), worker(), worker()])
manifest.retrievedAt = new Date().toISOString()
await writeFile('public/data/tile-manifest.json', JSON.stringify(manifest, null, 2))
console.log(`Complete: ${Object.keys(manifest.tiles).length} verified tile responses`)
