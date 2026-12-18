import { bbox, distance } from '@turf/turf'
import type { Position } from 'geojson'
import { confidence, omittedAza, lotKey, matchLots, normalizeLot, type RegistryLot, type parseLotQuery } from './lotSearch'
import { externalServicesEnabled, loadRegistryLots } from '../data'

export const LOT_URL = import.meta.env.VITE_LOT_TILES_URL || 'https://habs.rad.naro.go.jp/spatial_data/amx/a.pmtiles'

// The PMTiles directory may be shared by every tile in a search. Retry a
// transient range failure once, before a rejected lookup is cached.
export async function registryRange<T>(read:()=>Promise<T>,signal:AbortSignal) {
  signal.throwIfAborted()
  try { return await read() } catch(error) {
    signal.throwIfAborted()
    if (!(error instanceof TypeError || error instanceof Error && /^Bad response code: 5\d\d$/.test(error.message))) throw error
    return read()
  }
}

const cache = new Map<string, RegistryLot[] | null>()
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

/** Bounds of a circle in degrees, for picking bundled registry cells. */
export function circleBounds([lon,lat]:Position,radius:number) {
  const dy = radius/110540, dx = radius/(111320*Math.cos(lat*Math.PI/180))
  return [lon-dx,lat-dy,lon+dx,lat+dy]
}

/**
 * Find lots by number near a point. Registry parcels bundled with the app (whole lots, scripts/moj/registry.py)
 * are read first; the national registry tiles are read only for numbers the bundle does not settle.
 */
export async function searchTiles(center:Position,radius:number,query:ReturnType<typeof parseLotQuery>,cancel:AbortSignal,progress:(done:number,total:number)=>void,
  bundledLots:(bounds:number[],signal:AbortSignal)=>Promise<RegistryLot[]|null> = loadRegistryLots) {
  const signal = AbortSignal.any([cancel,AbortSignal.timeout(45000)])
  const parcels = new Map<string, RegistryLot[]>()
  const pending = new Set(query.lots)
  if (cancel.aborted) return {ok:false as const,error:'cancelled' as const}
  try {
    const bundled = (await bundledLots(circleBounds(center,radius),signal).catch(()=>null)) ?? []
    // The same radius as the tile search, so lots far across the municipality are not offered as suggestions.
    const near = (lot:RegistryLot) => { const [west,south,east,north] = bbox(lot); return distance(center,[(west+east)/2,(south+north)/2],{units:'meters'})<=radius }
    for (const lot of bundled) if (pending.has(normalizeLot(lot.properties.地番)) && near(lot)) parcels.set(lotKey(lot.properties),[lot])
    const exact = [...parcels.values()].map(group=>group[0]).filter(f=>confidence(f.properties,query)==='exact')
    for (const number of [...pending]) {
      const candidates = exact.filter(f=>normalizeLot(f.properties.地番)===number)
      // A number typed without its 字 can sit in several 字: the bundle holds the whole municipality, so all of them are here.
      if (candidates.length) pending.delete(number)
    }
  } catch { /* fall back to the registry tiles */ }
  if (cancel.aborted) return {ok:false as const,error:'cancelled' as const}
  const found = (badTiles:number,incomplete=badTiles>0) => ({ok:true as const,badTiles,incomplete,...matchLots([...parcels.values()].flat(),query)})
  if (!pending.size) return found(0)
  if (!externalServicesEnabled()) return found(0,true)
  let badTiles=0
  try {
    const {PMTiles,FetchSource} = await import('pmtiles')
    const source = new FetchSource(LOT_URL)
    // Directory reads do not forward getZxy's signal.
    const reader = new PMTiles({
      getKey:()=>source.getKey(),
      getBytes:(offset,length,_signal,etag)=>registryRange(()=>source.getBytes(offset,length,signal,etag),signal)
    })
    let readTiles = 0
    let done = 0
    for(const z of [16,15,14]) {
      const tiles = tilesAround(center,radius * 2**(16-z),z)
      const total = done+tiles.length
      const pieces:RegistryLot[] = []
      const required = new Map<string,Set<string>>()
      const visited = new Set<string>()
      let scanRadius = false
      const seenNumbers = new Set<string>()
      for(const [x,y] of tiles) {
        signal.throwIfAborted()
        const key = [z,x,y].join('/')
        let lots = cache.get(key)
        try {
          if (lots === undefined) {
            const tile = await reader.getZxy(z,x,y,signal)
            lots = tile ? await decodeTile(tile.data,x,y,z) : null
            if(cache.size>=180) cache.delete(cache.keys().next().value!)
            cache.set(key,lots)
          }
        } catch {
          signal.throwIfAborted()
          badTiles++
          progress(++done,total)
          continue
        }
        if (lots) readTiles++
        visited.add(x+'/'+y)
        for(const lot of lots ?? []) {
          const number = normalizeLot(lot.properties.地番)
          const id = lotKey(lot.properties)
          if(!pending.has(number)) continue
          pieces.push(lot)
          if(confidence(lot.properties,query)==='exact') {
            seenNumbers.add(number)
            if(omittedAza(lot.properties,query.addressText)) scanRadius = true
          }
          if(!required.has(id)) required.set(id,new Set())
          for(const neighbour of touchedTiles(lot,z)) required.get(id)!.add(neighbour)
        }
        progress(++done,total)
        if(!scanRadius && [...pending].every(n=>seenNumbers.has(n)) &&
          [...required.values()].every(keys=>[...keys].every(k=>visited.has(k)))) break
      }
      const whole = new Set([...required].filter(([,keys])=>[...keys].every(k=>visited.has(k))).map(([id])=>id))
      // Keep the finest complete geometry for each registry identity.
      const fresh = new Set([...whole].filter(id=>!parcels.has(id)))
      for (const lot of pieces) {
        const id = lotKey(lot.properties)
        if (!fresh.has(id)) continue
        if (!parcels.has(id)) parcels.set(id,[])
        parcels.get(id)!.push(lot)
      }
      const exact = [...parcels.values()].map(group=>group[0]).filter(f=>confidence(f.properties,query)==='exact')
      for (const number of pending) {
        const candidates = exact.filter(f=>normalizeLot(f.properties.地番)===number)
        if (candidates.length && !candidates.some(f=>omittedAza(f.properties,query.addressText))) pending.delete(number)
      }
      if (!pending.size) break
    }
    signal.throwIfAborted()
    if((!readTiles || badTiles*2>done) && !parcels.size) return {ok:false as const,error:'network' as const,badTiles}
    return found(badTiles,badTiles>0 || !readTiles && pending.size>0)
  } catch {
    if (!cancel.aborted && parcels.size) return found(badTiles,true)
    return {ok:false as const,error:cancel.aborted?'cancelled' as const:signal.aborted?'timeout' as const:'network' as const}
  }
}
