import { area, bbox, featureCollection, intersect, polygon } from '@turf/turf'
import { dataUrl } from '../data'
import { text, type Lang, type Site } from '../types'
import { boundsOverlap } from './lots'

export const fieldSource='https://www.maff.go.jp/j/tokei/census/shuraku_data/2025/mb/index.html'
export const fieldCredit=text('農林水産省「筆ポリゴンデータ」2026年版を抽出・加工','Adapted from MAFF field polygons, 2026')
type Row = [100 | 200, number[][]]
type Window = {bounds:number[];rows:Row[]}
export type FieldResult = 'outside'|'failed'|{rice:number;other:number}
export function fieldValue(status:FieldResult,lang:Lang) {
  if(status==='outside') return text('この範囲の筆ポリゴンは未収録です。','Field polygons are not bundled for this extent.')[lang]
  if(status==='failed') return text('筆ポリゴンを取得できませんでした。','Field polygons could not be loaded.')[lang]
  const size=(n:number)=>n>0 && n<1?'<1':Math.round(n).toLocaleString(lang)
  return text('敷地と重なる田 約'+size(status.rice)+' m²・畑 約'+size(status.other)+' m²',
    'Approx. site overlap · paddies '+size(status.rice)+' m² · other fields '+size(status.other)+' m²')[lang]
}
export function fieldWindow(index:Record<string,number[]>,[w,s,e,n]:number[]) {
  // Never report zero overlap from a partial window.
  return Object.keys(index).find(key=>{
    const [a,b,c,d]=index[key]
    return a<=w && b<=s && c>=e && d>=n
  })
}
export function localFields(data:Window,extent:number[],site:Site['polygon']) {
  const bounds=bbox(site)
  let rice=0,other=0
  const fields=[]
  for (const [type,rings] of data.rows) {
    if(type!==100 && type!==200 || !rings.length) throw Error('Invalid field layer')
    const [x,y]=rings[0]
    // Decode once per visible field. A bounding box on the outer ring excludes distant fields.
    let a=x,b=y,w=x,s=y,e=x,n=y
    for(let i=2;i<rings[0].length;i+=2) {
      a+=rings[0][i]; b+=rings[0][i+1]
      w=Math.min(w,a);s=Math.min(s,b);e=Math.max(e,a);n=Math.max(n,b)
    }
    const box=[w/1e6,s/1e6,e/1e6,n/1e6]
    if(!boundsOverlap(extent,box)) continue
    const f=polygon(rings.map(ring=>{
      const points=[]
      let x=0,y=0
      for(let i=0;i<ring.length;i+=2) {
        x+=ring[i];y+=ring[i+1]
        points.push([x/1e6,y/1e6])
      }
      return points
    }),{type})
    fields.push(f)
    if(!boundsOverlap(bounds,box)) continue
    const overlap=intersect(featureCollection([site,f]))
    if(overlap) {
      if(type===100) rice+=area(overlap)
      else other+=area(overlap)
    }
  }
  return {fields,status:{rice,other}}
}

let cached:{key:string;data:Window}|undefined
export async function loadFields(extent:number[],site:Site['polygon'],signal?:AbortSignal) {
  async function read(name:string) {
    const response=await fetch(dataUrl('fields/'+name),{signal})
    if(!response.ok || !response.body) throw Error('Field data unavailable')
    return response
  }
  const index=await (await read('index.json')).json()
  const key=fieldWindow(index,extent)
  if(!key) return
  if(cached?.key!==key) {
    const stream=(await read(key+'.bin')).body!.pipeThrough(new DecompressionStream('gzip'))
    const data:Window=await new Response(stream).json()
    signal?.throwIfAborted()
    if(!data.rows?.length || String(data.bounds)!==String(index[key])) throw Error('Incomplete field window')
    cached={key,data}
  }
  return localFields(cached.data,extent,site)
}
