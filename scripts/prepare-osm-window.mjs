import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { DOMParser } from '@xmldom/xmldom'
import osmtogeojson from 'osmtogeojson'

const [regionId, input, retrievedAt] = process.argv.slice(2)
const manifestPath = 'public/data/power-manifest.json'
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
const region = manifest.regions.find(region => region.id === regionId)
if (!region || !input || !Number.isFinite(Date.parse(retrievedAt))) throw new Error('Usage: prepare-osm-window.mjs REGION OSM_XML_FILE RETRIEVAL_TIMESTAMP')
const doc = new DOMParser({ onError: (level, message) => { throw new Error(`${level}: ${message}`) } }).parseFromString(await readFile(input, 'utf8'), 'text/xml')
const bounds = doc.getElementsByTagName('bounds')[0]
if (!bounds || !doc.documentElement.getAttribute('copyright').startsWith('OpenStreetMap')) throw new Error('Expected an OpenStreetMap API map response with bounds')
const bbox = ['minlon', 'minlat', 'maxlon', 'maxlat'].map(key => Number(bounds.getAttribute(key)))
if (!bbox.every(Number.isFinite) || !(bbox[0] < bbox[2] && bbox[1] < bbox[3])) throw new Error('Invalid map bounds')

const keys = ['highway', 'building', 'railway', 'waterway', 'landuse', 'bridge', 'tunnel', 'layer', 'service', 'access', 'height', 'building:levels']
const farmland = new Set(['farmland', 'farm', 'orchard'])
const features = osmtogeojson(doc, { flatProperties: true }).features.flatMap(({ id, type, geometry, properties: p }) => {
  if (!geometry || p.tainted || !(p.highway || p.building || p.railway || p.waterway || farmland.has(p.landuse))) return []
  return [{ id, type, geometry, properties: Object.fromEntries(keys.filter(key => p[key] !== undefined).map(key => [key, p[key]])) }]
})
if (!features.some(f => f.properties.highway) || !features.some(f => f.properties.building)) throw new Error('Missing mapped roads or building footprints')
const file = `features/${regionId}-window.geojson`
const url = `https://api.openstreetmap.org/api/0.6/map?bbox=${bbox.join(',')}`
await mkdir('public/data/features', { recursive: true })
await writeFile(`public/data/${file}`, JSON.stringify({ type: 'FeatureCollection', features }))
region.featureFiles = [...(region.featureFiles ?? []).filter(entry => entry.file !== file), { file, bbox, retrievedAt, endpoint: url }]
await writeFile(manifestPath, JSON.stringify(manifest, null, 2))
console.log(`Prepared ${features.length} features from ${url} retrieved ${retrievedAt}`)
