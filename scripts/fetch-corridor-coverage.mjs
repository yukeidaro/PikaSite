import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { bbox, bboxPolygon, booleanIntersects, buffer, featureCollection } from '@turf/turf'
import { userAgent } from './regions.mjs'

const root = 'public/data'
const read = async path => JSON.parse(await readFile(`${root}/${path}`, 'utf8'))
async function write(path, value) {
  await writeFile(`${root}/${path}.part`, JSON.stringify(value, null, 2) + '\n')
  await rename(`${root}/${path}.part`, `${root}/${path}`)
}
const layers = JSON.parse(await readFile('shared/tile-layers.json', 'utf8'))
const { regions } = await read('corridor/index.json')
const photoOnly = process.argv.includes('--photos-only')
const manifestPath = photoOnly ? 'corridor/photos.json' : 'tile-manifest.json'
const planning = await read('planning/index.json')
const bands = []
const zoning = {}
const intersects = (a, b) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1]
for (const region of regions) {
  const { features } = await read(`corridor/${region.id}.geojson`)
  bands.push([region, featureCollection(features.flatMap(track => buffer(track, 1, { units: 'kilometers', steps: 6 }) ?? []))])
  zoning[region.id] = []
}
for (const [code, types] of Object.entries(planning.municipalities)) {
  if (!/^(22|23)/.test(code) || !types.includes('youto')) continue
  const relevant = bands.filter(([region]) => code.startsWith(region.planning.slice(0, 2)))
  const extent = bbox(await read(`planning/${code}.json`))
  for (const [region, band] of relevant) if (intersects(extent, bbox(band))) zoning[region.id].push(code)
}
if (!photoOnly) await write('corridor/zoning.json', { source: planning.url, license: planning.license, vintage: 'FY2024', reviewedAt: new Date().toISOString(), regions: zoning })

const manifest = await read(manifestPath).catch(error => {
  if (!photoOnly || error.code !== 'ENOENT') throw error
  return { catalog: 'https://maps.gsi.go.jp/development/ichiran.html', tiles: {} }
})
const jobs = new Map()
const rad = Math.PI / 180
const tx = (lon, n) => Math.floor((lon + 180) / 360 * n)
const ty = (lat, n) => Math.floor((1 - Math.asinh(Math.tan(lat * rad)) / Math.PI) / 2 * n)
const lat = (y, n) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) / rad
const lon = (x, n) => x / n * 360 - 180
const selected = photoOnly ? { seamlessphoto: { ...layers.basemaps.seamlessphoto, z: 14 } } :
  process.argv.includes('--flood-only') ? { flood: layers.hazards.flood } :
  { flood: layers.hazards.flood, ...layers.terrain, ...(process.argv.includes('--hazards') && layers.hazards) }
for (const [key, config] of Object.entries(selected)) {
  const { z, extension } = config
  const n = 2 ** z
  for (const [, group] of bands) for (const band of group.features) {
    const [w, s, e, north] = bbox(band)
    for (let x = tx(w, n); x <= tx(e, n); x++) for (let y = ty(north, n); y <= ty(s, n); y++) {
      const id = `${key}/${z}/${x}/${y}`
      if (jobs.has(id) || [200, 404].includes(manifest.tiles[id]?.status)) continue
      if (booleanIntersects(band, bboxPolygon([lon(x, n), lat(y + 1, n), lon(x + 1, n), lat(y, n)]))) {
        jobs.set(id, `${config.base}/${config.id}/${z}/${x}/${y}.${extension}`)
      }
    }
  }
}
const queue = [...jobs]
const results = new Map()
let failures = 0
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
let saved = Promise.resolve()
function checkpoint() {
  saved = saved.then(() => {
    for (const [id, record] of results) manifest.tiles[id] = record
    return write(manifestPath, { ...manifest, retrievedAt: new Date().toISOString() })
  })
  return saved
}
console.log(`${queue.length} tiles intersect the 1 km railway band`)
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let job; (job = queue.shift());) {
    const [id, url] = job
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const response = await fetch(url, { headers: { 'User-Agent': userAgent }, signal: AbortSignal.timeout(15000) })
        const record = { url, status: response.status, retrievedAt: new Date().toISOString() }
        if (response.ok) {
          const bytes = Buffer.from(await response.arrayBuffer())
          if (photoOnly ? bytes.subarray(0, 3).toString('hex') !== 'ffd8ff' : bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a')
            throw new Error('Invalid image signature')
          record.path = `tiles/${id}.${photoOnly ? 'jpg' : 'png'}`
          record.bytes = bytes.length
          await mkdir(`${root}/${record.path.slice(0, record.path.lastIndexOf('/'))}`, { recursive: true })
          await writeFile(`${root}/${record.path}`, bytes)
        } else if (response.status !== 404) throw new Error(`HTTP ${response.status}`)
        results.set(id, record)
        if (results.size % 100 === 0) {
          console.log(`${results.size}/${jobs.size} tiles verified`)
          await checkpoint()
        }
        break
      } catch (error) {
        if (attempt === 2) { failures++; console.warn(`${url}: ${error.message}`) }
        else await pause(2000 * 2 ** attempt)
      }
    }
    await pause(350)
  }
}))
if (results.size) await checkpoint()
console.log(`${results.size} verified tile responses; ${failures} failures remain unknown`)
if (failures) process.exitCode = 1
