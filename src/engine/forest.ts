import { area, bbox, booleanIntersects, featureCollection, intersect, polygon } from '@turf/turf'
import type { Feature, Polygon } from 'geojson'
import { dataUrl } from '../data'
import { text, type Lang, type Site } from '../types'
import { okayamaNote } from './landUseData'

export const forestSource = 'https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-A13-2015.html'
export const eadas = 'https://eadas.env.go.jp/eiadb/ebidbs/'
export const forestCredit = text('国土数値情報 森林地域（国土交通省・2015年度版）を簡略化・加工 · CC BY 4.0',
  'Adapted and simplified from MLIT forest regions, FY2015 · CC BY 4.0')
export const forestNames = {
  8: text('国有林', 'National forest'),
  9: text('地域森林計画対象民有林', 'Private forest in regional plan'),
  10: text('保安林', 'Protected forest'),
}
type Layer = keyof typeof forestNames
type Forest = Feature<Polygon, { layer: Layer; year: string }>
type Entry = [Layer, string, number[][]]
export type ForestResult = {state:'missing'|'failed'|'loading'|'unknown'} | {
  state:'ready'; features:Forest[]; available:Layer[]; hits:Layer[]; years:string[]; fringe:boolean; retrievedAt:string
}

export function forestCells([w,s,e,n]:number[], cells:string[]) {
  // The source files are clipped to quarter-degree cells. Include both sides of seams.
  return cells.filter(key => {
    const [x,y] = key.split('-').map(Number)
    return x <= e*4 && x+1 >= w*4 && y <= n*4 && y+1 >= s*4
  })
}

export function decodeForest(entries:Entry[]):Forest[] {
  if (!entries.length) throw Error('Empty forest cell')
  return entries.map(([layer,year,rings]) => {
    if (!Object.hasOwn(forestNames,layer) || !rings.length) throw Error('Bad forest layer')
    return polygon(rings.map(ring => {
      let x=0,y=0
      const points = []
      for (let i=0;i<ring.length;i+=2) {
        x+=ring[i]
        y+=ring[i+1]
        if (!Number.isFinite(x+y)) throw Error('Bad forest coordinate')
        points.push([x/1e5,y/1e5])
      }
      return points
    }),{layer,year})
  })
}

export function measureForest(site:Site['polygon'], features:Forest[], available:Layer[], retrievedAt:string):ForestResult {
  const hits = new Set<Layer>(), years = new Set<string>()
  const threshold = Math.min(500,area(site)*.05)
  let fringe = false
  for (const f of features) {
    if (!booleanIntersects(site,f)) continue
    const clipped = intersect(featureCollection([site,f]))
    if (!clipped || area(clipped)<threshold) fringe = true
    else hits.add(f.properties.layer)
    if (/^[12]\d{3}$/.test(f.properties.year)) years.add(f.properties.year)
  }
  return {state:'ready',features,available,hits:[...hits].sort((a,b)=>a-b),years:[...years].sort(),fringe,retrievedAt}
}

export async function loadForest(site:Site['polygon'], code:string, signal:AbortSignal):Promise<ForestResult> {
  if (code==='33') return {state:'missing'}
  if (!/^\d{2}$/.test(code)) return {state:'unknown'}
  async function read(name:string) {
    const response = await fetch(dataUrl('forest/'+code+'/'+name),{signal})
    if (!response.ok || !response.body) throw Error('Forest file unavailable')
    return response
  }
  const index:{layers:Layer[];cells:string[]} = await (await read('index.json')).json()
  if (!index.layers.length || !index.cells.length) throw Error('Incomplete forest index')
  const [w,s,e,n] = bbox(site)
  const bounds = [w-.025,s-.025,e+.025,n+.025]
  const keys = forestCells(bounds,index.cells)
  if (!keys.length || keys.length>12) return {state:'unknown'}
  const parts = await Promise.all(keys.map(async key => {
    const response = await read(key+'.bin')
    const stream = response.body!.pipeThrough(new DecompressionStream('gzip'))
    const entries = await new Response(stream).json()
    signal.throwIfAborted()
    return decodeForest(entries).filter(f=>{
      const [a,b,c,d] = bbox(f)
      return a<=bounds[2] && b<=bounds[3] && c>=bounds[0] && d>=bounds[1]
    })
  }))
  return measureForest(site,parts.flat(),index.layers,new Date().toISOString())
}

export function forestValue(r:ForestResult,lang:Lang) {
  const t = (ja:string,en:string) => text(ja,en)[lang]
  const check = t('現在の指定は森林担当に確認','Confirm current designations with the forestry office')
  if (r.state!=='ready') {
    const reason = r.state==='missing' ? okayamaNote[lang] : r.state==='loading' ? t('取得中…','Loading…')
      : r.state==='failed' ? t('森林図を取得できませんでした','Forest map unavailable') : t('森林図の範囲を特定できません','Forest map coverage unknown')
    return reason+' · '+check
  }
  const list = (ids:Layer[]) => ids.map(id=>forestNames[id][lang]).join(t('・',', '))
  const missing = ([8,9,10] as const).filter(id=>!r.available.includes(id))
  return [
    t('2015年度版の概略図','FY2015 reference map')+(r.years.length?t('（原図 '+r.years.join('・')+'年度）',' (source FY '+r.years.join(', ')+')'):''),
    r.hits.length ? list(r.hits)+t('と重なりあり',' overlap') : !r.fringe && t('収録図形に重なりは見当たりません','No overlap found in mapped features'),
    r.fringe && t('境界付近の重なりは要確認','Check boundary contact or small overlaps'),
    missing.length && list(missing)+t('は未収録',' unavailable'),
    check,
  ].filter(Boolean).join(' · ')
}
