import { readFile, writeFile } from 'node:fs/promises'
import { bbox, bboxPolygon, booleanIntersects, buffer, truncate } from '@turf/turf'
import osmToGeoJSON from 'osmtogeojson'
import { userAgent } from './regions.mjs'

const root = 'public/data/corridor'
const read = async path => JSON.parse(await readFile(`${root}/${path}`, 'utf8'))
const write = (path, value) => writeFile(`${root}/${path}`, JSON.stringify(value) + '\n')
const { regions, endpoint: defaultEndpoint } = await read('index.json')
const endpoint = process.env.CORRIDOR_OVERPASS_URL || defaultEndpoint
const source = 'https://www.openstreetmap.org/copyright'
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const railwayOnly = process.argv.includes('--railway')
const selectedRegions = process.argv.slice(2).filter(value => !value.startsWith('--'))
const step = .045
const padded = ([w, s, e, n], amount) => [w - amount, s - amount, e + amount, n + amount]
const cell = (x, y) => [x, y, x + 1, y + 1].map(v => +((v * step).toFixed(6)))
const overlaps = (a, b) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1]

for (const { id } of regions) {
  if (selectedRegions.length && !selectedRegions.includes(id)) continue
  const { features: tracks } = await read(`${id}.geojson`)
  const bands = tracks.flatMap(track => {
    const band = buffer(track, 1, { units: 'kilometers', steps: 6 })
    return band ? [{ band, bounds: bbox(band) }] : []
  })
  const jobs = new Map()
  for (const { band, bounds: [w, s, e, n] } of bands) {
    for (let x = Math.floor(w / step); x <= Math.floor(e / step); x++) {
      for (let y = Math.floor(s / step); y <= Math.floor(n / step); y++) {
        const key = `${x}-${y}`
        if (!jobs.has(key) && booleanIntersects(band, bboxPolygon(cell(x, y)))) jobs.set(key, cell(x, y))
      }
    }
  }
  const file = `${id}-${railwayOnly ? 'railway' : 'overpass'}.geojson`
  const previous = await read(file).catch(error => {
    if (error.code !== 'ENOENT') throw error
    return null
  })
  const snapshots = new Map(previous?.snapshots.map(item => [item.key, item]) ?? [])
  const features = new Map(previous?.features.map(feature => [feature.id, feature]) ?? [])
  const save = () => write(file, { type: 'FeatureCollection', source, license: 'ODbL 1.0', snapshots: [...snapshots.values()], features: [...features.values()] })
  console.log(`${id}: ${jobs.size} OSM query windows`)
  for (const [key, bounds] of jobs) {
    if (snapshots.has(key)) continue
    const [w, s, e, n] = padded(bounds, .005)
    const q = `(${s},${w},${n},${e})`
    const areas = filter => `way${filter}${q};relation${filter}${q};`
    const query = `[out:json][timeout:30];(${areas('[landuse=railway]')}${areas('[railway~"^(yard|depot|works|siding)$"]')}${railwayOnly ? '' :
      `${areas('[building]')}${areas('[amenity=parking]')}${areas('[landuse=parking]')}way[railway=rail]${q};way[highway]${q};way[waterway]${q};`});out geom;`
    try {
      const response = await fetch(`${endpoint}?data=${encodeURIComponent(query)}`, {
        headers: { 'User-Agent': userAgent }, signal: AbortSignal.timeout(65000),
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const raw = await response.json()
      if (raw.remark || !Array.isArray(raw.elements) || !Number.isFinite(Date.parse(raw.osm3s?.timestamp_osm_base))) throw new Error('Incomplete Overpass reply')
      const local = bands.filter(({ bounds: extent }) => overlaps(extent, [w, s, e, n]))
      for (const feature of osmToGeoJSON(raw, { flatProperties: true }).features) {
        const g = feature.geometry?.type
        if (!['Polygon', 'MultiPolygon', 'LineString', 'MultiLineString'].includes(g) || feature.properties.tainted) continue
        const p = feature.properties
        const bounds = bbox(feature)
        const area = g.endsWith('Polygon')
        const railwayArea = area && (p.landuse === 'railway' || ['yard', 'depot', 'works', 'siding'].includes(p.railway)
          || ['yard', 'depot', 'works', 'siding'].includes(p.service))
        const parking = area && (p.amenity === 'parking' || p.landuse === 'parking')
        if (railwayOnly && !railwayArea || (area ? !(railwayArea || parking || p.building && p.building !== 'no') : !(p.highway || p.railway === 'rail' || p.waterway))) continue
        if (features.has(feature.id) || !local.some(({ band, bounds: extent }) => overlaps(extent, bounds) && booleanIntersects(band, feature))) continue
        const classes = ['yard', 'depot', 'works', 'siding']
        const home = ['residential', 'apartments', 'house', 'detached', 'semidetached_house', 'terrace', 'bungalow', 'dormitory']
        const keep = area ? { ...(railwayArea && { railwayArea: classes.find(value => value === p.railway || value === p.service) ?? 'railway', operatorTagged: !!p.operator, nameTagged: !!p.name }),
          ...(parking && { amenity: 'parking' }), ...(!railwayOnly && p.building && { building: home.includes(p.building) ? p.building : 'yes' }) }
          : Object.fromEntries(['highway', 'access', 'railway', 'service', 'width', 'bridge', 'tunnel', 'layer', 'waterway']
            .filter(tag => typeof p[tag] === 'string').map(tag => [tag, p[tag]]))
        features.set(feature.id, truncate({ type: 'Feature', id: feature.id, geometry: feature.geometry, properties: keep }, { precision: 7, coordinates: 2 }))
      }
      snapshots.set(key, { key, bounds, endpoint, query, retrievedAt: new Date().toISOString(), osmBase: raw.osm3s.timestamp_osm_base })
      await save()
      console.log(`${id}/${key}: ${features.size} unique mapped features (${snapshots.size}/${jobs.size})`)
    } catch (error) {
      console.warn(`${id}/${key} not acquired: ${error.message}`)
      await pause(10000)
    }
    await pause(2000)
  }
  if (snapshots.size < jobs.size) {
    console.warn(`${id}: ${jobs.size - snapshots.size} missing OSM windows; rerun to retry`)
    process.exitCode = 1
  }
}
