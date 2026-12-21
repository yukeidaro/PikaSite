import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { bbox } from '@turf/turf'
import { regions } from './regions.mjs'

const directory = 'public/data'
const read = async file => JSON.parse(await readFile(`${directory}/${file}`, 'utf8'))
const write = (file, value) => writeFile(`${directory}/${file}`, JSON.stringify(value))
const round = value => Array.isArray(value) ? value.map(round) : Math.round(value * 1e6) / 1e6
const properties = new Set(['id', 'power', 'voltage', 'name', 'name:en', 'operator', 'ref', 'highway', 'railway', 'waterway', 'landuse', 'bridge', 'tunnel', 'layer', 'service', 'access', 'height', 'building:levels', 'telecom', 'building', 'man_made', 'industrial', 'construction', 'proposed', 'start_date', 'opening_date', 'disused', 'abandoned'])
const collection = features => ({ type: 'FeatureCollection', features })
const slim = feature => ({
  ...feature,
  properties: Object.fromEntries(Object.entries(feature.properties).filter(([key]) => properties.has(key) || /^(construction|proposed|disused|abandoned):/.test(key))),
  geometry: { ...feature.geometry, coordinates: round(feature.geometry.coordinates) },
})

const manifest = await read('power-manifest.json')
await mkdir(`${directory}/roads`, { recursive: true })
for (const region of manifest.regions) {
  region.utilityArea ??= regions.find(item => item.id === region.id)?.utilityArea
  if (!['kanto', 'kansai', 'chubu', 'hokkaido', 'kyushu'].includes(region.utilityArea)) throw new Error(`Missing receiving-voltage policy for ${region.id}`)
  const data = await read(region.file)
  const roads = data.features.filter(feature => feature.properties.highway)
  if (roads.length) {
    const cells = new Map()
    for (const feature of roads.map(slim)) {
      const [w, s, e, n] = bbox(feature)
      for (let x = Math.floor(w * 10); x <= Math.floor(e * 10); x++) for (let y = Math.floor(s * 10); y <= Math.floor(n * 10); y++) {
        const key = `${x}-${y}`
        if (!cells.has(key)) cells.set(key, [])
        cells.get(key).push(feature)
      }
    }
    region.roadFiles = []
    for (const [key, features] of cells) {
      const [x, y] = key.split('-').map(Number)
      const file = `roads/${region.id}-${key}.geojson`
      await write(file, collection(features))
      region.roadFiles.push({ file, bbox: [x / 10, y / 10, (x + 1) / 10, (y + 1) / 10] })
    }
  }
  await write(region.file, collection(data.features.filter(feature => !feature.properties.highway && (
    feature.properties.power || ['telecom', 'building', 'man_made', 'industrial'].some(key => feature.properties[key] === 'data_center')
  )).map(slim)))
  for (const item of region.featureFiles ?? []) {
    const features = await read(item.file)
    await write(item.file, collection(features.features.map(slim)))
  }
}
manifest.processing = 'Retain evaluation properties and all bus voltages; coordinates rounded to 6 decimals. Roads are losslessly partitioned into 0.1-degree cells; the app loads cells within 5km of the parcel.'
await write('power-manifest.json', manifest)
const zoning = await read('zoning.geojson')
await write('zoning.geojson', collection(zoning.features.map(feature => ({
  ...feature, properties: Object.fromEntries(Object.entries(feature.properties).filter(([key]) => ['A29_004', 'A29_006', 'A29_007'].includes(key))),
  geometry: { ...feature.geometry, coordinates: round(feature.geometry.coordinates) },
}))))
const tiles = await read('tile-manifest.json')
await write('tile-index.json', {
  retrievedAt: tiles.retrievedAt, catalog: tiles.catalog,
  tiles: Object.fromEntries(Object.entries(tiles.tiles).map(([key, record]) => [key, [record.status, record.retrievedAt, record.error ?? null]])),
})
console.log('Prepared compact power / zoning data, local road cells and tile index; original source dates retained.')
