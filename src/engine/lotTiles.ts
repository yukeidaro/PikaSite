import { bbox } from '@turf/turf'
import type { Position } from 'geojson'
import { confidence, lotKey, matchLots, normalizeLot, type RegistryLot, type parseLotQuery } from './lotSearch'

export const LOT_URL = import.meta.env.VITE_LOT_TILES_URL || 'https://habs.rad.naro.go.jp/spatial_data/amx/a.pmtiles'

const cache = new Map<string, RegistryLot[]>()
function xy([lon,lat]:Position,z:number) {
  const n = 2**z
  return [Math.floor((lon+180)/360*n),Math.floor((1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)*n/2)]
}
export function tilesAround(center:Position,radius:number,z:number) {
  const [cx,cy] = xy(center,z)
  const dy = radius/110540, dx = radius/(111320*Math.cos(center[1]*Math.PI/180))
  const [west,north] = xy([center[0]-dx,center[1]+dy],z), [east,south] = xy([center[0]+dx,center[1]-dy],z)
  const tiles:number[][] = []
  for(let ring=0;ring<=Math.max(cx-west,east-cx,cy-north,south-cy) && tiles.length<150;ring++)
    for(let y=Math.max(north,cy-ring);y<=Math.min(south,cy+ring);y++)
      for(let x=Math.max(west,cx-ring);x<=Math.min(east,cx+ring);x++)
        if(Math.max(Math.abs(cx-x),Math.abs(cy-y))===ring && tiles.length<150) tiles.push([x,y])
  return tiles
}
export async function decodeTile(data:ArrayBuffer,x:number,y:number,z:number) {
  const [{VectorTile},{default:Pbf}] = await Promise.all([import('@mapbox/vector-tile'),import('pbf')])
  const layer = new VectorTile(new Pbf(new Uint8Array(data))).layers.fude
  const lots:RegistryLot[] = []
  for(let i=0;i<(layer?.length ?? 0);i++) {
    const f = layer.feature(i)
    if(f.type===3 && typeof f.properties.地番==='string') lots.push(f.toGeoJSON(x,y,z) as RegistryLot)
  }
  return lots
}
// Buffered vector-tile polygons may extend beyond all four tile edges.
// Read their neighbours before treating a fragment as a complete parcel.
function touchedTiles(lot:RegistryLot,z:number) {
  const [west,south,east,north] = bbox(lot)
  const epsilon = 1e-10
  const [left,top] = xy([west-epsilon,north+epsilon],z)
  const [right,bottom] = xy([east+epsilon,south-epsilon],z)
  const keys:string[] = []
  for(let x=left;x<=right;x++) for(let y=top;y<=bottom;y++) keys.push(x+'/'+y)
  return keys
}

export async function searchTiles(center:Position,radius:number,query:ReturnType<typeof parseLotQuery>,cancel:AbortSignal,progress:(done:number,total:number)=>void) {
  const signal = AbortSignal.any([cancel,AbortSignal.timeout(45000)])
  try {
    const {PMTiles,FetchSource} = await import('pmtiles')
    const source = new FetchSource(LOT_URL)
    // Directory reads do not forward getZxy's signal.
    const reader = new PMTiles({
      getKey:()=>source.getKey(),
      getBytes:(offset,length,_signal,etag)=>source.getBytes(offset,length,signal,etag)
    })
    const complete = new Map<string,RegistryLot>()
    const exact = new Set<string>()
    let done = 0
    for(const z of [16,15,14]) {
      const tiles = tilesAround(center,radius,z).slice(0,150-done)
      const total = done+tiles.length
      const pieces:RegistryLot[] = []
      const required = new Map<string,Set<string>>()
      const visited = new Set<string>()
      const seenNumbers = new Set(exact)
      for(const [x,y] of tiles) {
        signal.throwIfAborted()
        const key = [z,x,y].join('/')
        let lots = cache.get(key)
        if (!lots) {
          const tile = await reader.getZxy(z,x,y,signal)
          lots = tile ? await decodeTile(tile.data,x,y,z) : []
          if(cache.size>=180) cache.delete(cache.keys().next().value!)
          cache.set(key,lots)
        }
        visited.add(x+'/'+y)
        for(const lot of lots) {
          const number = normalizeLot(lot.properties.地番)
          const id = lotKey(lot.properties)
          if(!query.lots.includes(number) || complete.has(id)) continue
          pieces.push(lot)
          if(confidence(lot.properties,query)==='exact') seenNumbers.add(number)
          if(!required.has(id)) required.set(id,new Set())
          for(const neighbour of touchedTiles(lot,z)) required.get(id)!.add(neighbour)
        }
        progress(++done,total)
        if(query.lots.every(n=>seenNumbers.has(n)) &&
          [...required.values()].every(keys=>[...keys].every(k=>visited.has(k)))) break
      }
      const whole = new Set([...required].filter(([,keys])=>[...keys].every(k=>visited.has(k))).map(([id])=>id))
      const result = matchLots(pieces.filter(f=>whole.has(lotKey(f.properties))),query)
      for(const lot of [...result.matches,...result.suggestions]) complete.set(lotKey(lot.properties),lot)
      for(const lot of result.matches) exact.add(normalizeLot(lot.properties.地番))
      if(query.lots.every(n=>exact.has(n)) || done===150) break
    }
    signal.throwIfAborted()
    return {ok:true as const,...matchLots([...complete.values()],query)}
  } catch {
    return {ok:false as const,error:cancel.aborted?'cancelled' as const:signal.aborted?'timeout' as const:'network' as const}
  }
}
