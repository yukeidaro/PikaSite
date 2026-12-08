import { bbox, lineString } from '@turf/turf'
import { VectorTile } from '@mapbox/vector-tile'
import Pbf from 'pbf'
import type { Feature, Polygon } from 'geojson'
import { boundaryDistanceKm, nearestFrontage } from './frontage'
import type { Site } from '../types'

const z = 14
function tileRange(west:number,south:number,east:number,north:number,limit:number) {
  const scale = 2 ** z
  const x = (lon:number) => Math.floor((lon+180)/360*scale)
  const y = (lat:number) => Math.floor((1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2*scale)
  const left = x(west), right = x(east), top = y(north), bottom = y(south)
  if ((right-left+1)*(bottom-top+1) > limit) throw new Error('Tile coverage limit')
  const tiles:[number,number][] = []
  for (let i=left;i<=right;i++) for (let j=top;j<=bottom;j++) tiles.push([i,j])
  return tiles
}

function tileUrl(template:string,x:number,y:number) {
  return template.replace('{z}',String(z)).replace('{x}',String(x)).replace('{y}',String(y))
}

export async function nearestGsiLine(site: Feature<Polygon>, template: string, signal: AbortSignal) {
  const rings = site.geometry.coordinates.map(coords => lineString(coords))
  const [west,south,east,north] = bbox(site)
  const dy = 5/110, dx = dy/Math.cos((north+dy)*Math.PI/180)
  const tiles = tileRange(west-dx,south-dy,east+dx,north+dy,256)
  let decoded = 0
  let nearest = Infinity
  async function worker() {
    while (tiles.length) {
      signal.throwIfAborted()
      const [i, j] = tiles.pop()!
      const response = await fetch(tileUrl(template,i,j), { signal })
      if (response.status === 404) continue
      if (!response.ok) throw new Error(`GSI HTTP ${response.status}`)
      const layer = new VectorTile(new Pbf(await response.arrayBuffer())).layers.structurel
      decoded++
      for (let k = 0; layer && k < layer.length; k++) {
        const feature = layer.feature(k)
        if (feature.type !== 2 || Number(feature.properties.ftCode) !== 8202) continue
        const geometry = feature.toGeoJSON(i, j, z).geometry
        const lines = geometry.type === 'LineString' ? [geometry.coordinates] : geometry.type === 'MultiLineString' ? geometry.coordinates : []
        for (const line of lines) nearest = Math.min(nearest, boundaryDistanceKm(rings, line))
      }
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker))
  if (!decoded) throw new Error('No GSI tiles available')
  return nearest <= 5 ? nearest : null
}

// Read road tiles for the parcel itself, independent of map zoom and animation.
export async function fetchFrontage(site: Site, template: string, signal: AbortSignal) {
  const [west,south,east,north] = bbox(site.polygon)
  const tiles = tileRange(west-.003,south-.003,east+.003,north+.003,64)
  const roads = await Promise.all(tiles.map(async ([x,y]) => {
    const response = await fetch(tileUrl(template,x,y),{signal})
    if (!response.ok) throw new Error('Road tiles unavailable')
    const layer = new VectorTile(new Pbf(await response.arrayBuffer())).layers.road
    return Array.from({length:layer?.length ?? 0},(_,i)=>layer.feature(i).toGeoJSON(x,y,z))
  }))
  const nearest = nearestFrontage(site,roads.flat())
  return nearest ? {...nearest,retrievedAt:new Date().toISOString()} : null
}
