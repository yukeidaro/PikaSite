import { longDate, parcelPercent } from '../format'
import { area, bbox, bboxPolygon, difference, featureCollection, intersect, lineString, pointToLineDistance, booleanIntersects, union } from '@turf/turf'
import type { Feature, FeatureCollection, MultiPolygon, Polygon, Position } from 'geojson'
import { text } from '../types'
import type { Lang } from '../types'

type Parcel = Feature<Polygon | MultiPolygon>
export type FillData = FeatureCollection<Polygon | MultiPolygon, {m:string;n:string;k:'1'|'2'|'9';no:string;d:string}>
export const fillSource = 'https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-A56-2025.html'
export const fillBasis = text('国土数値情報 盛土規制区域データ（2025年7月18日時点）。概略の位置で、法的な図面ではありません','MLIT embankment regulation zones as of July 18, 2025. Approximate boundaries, not legal maps.')
export const fillKinds = {'1':text('宅地造成等工事規制区域','Residential land development regulation zone'),'2':text('特定盛土等規制区域','Specified embankment regulation zone'),'9':text('記載なし','Kind unspecified')}
const kinds = ['1','2','9'] as const
export type FillResult = {state:'missing'|'failed'} | {state:'1'|'2'|'both'|'partial'|'outside'|'unspecified';retrievedAt?:string;shares:Record<typeof kinds[number],number>; outsideShare:number; notices:string[];dates:string[];metres?:number}

function rings(parcel:Parcel):Position[][] {
  return parcel.geometry.type === 'Polygon' ? parcel.geometry.coordinates : parcel.geometry.coordinates.flat()
}
export function boundaryDistance(site:Parcel,zone:Parcel, limit = 100) {
  let nearest = limit
  for (const a of rings(site)) for (const b of rings(zone)) {
    const left = lineString(a), right = lineString(b)
    if (booleanIntersects(left,right)) return 0
    for (const [points,line] of [[a,right],[b,left]] as const) for (const p of points)
      nearest = Math.min(nearest,pointToLineDistance(p,line,{units:'meters'}))
  }
  return nearest
}

export function fillRegulation(site:Parcel,data:FillData|null|undefined):FillResult {
  if (!data) return {state:data === null ? 'missing' : 'failed'}
  const [w,s,e,n] = bbox(site)
  // The clip edges are over 100 m away throughout Japan. Dissolve same-kind seams locally.
  const window = bboxPolygon([w-.003,s-.003,e+.003,n+.003])
  const shares = {'1':0,'2':0,'9':0}
  const notices = new Set<string>(), dates = new Set<string>()
  let nearest = 100
  const covered:Parcel[] = []
  const total = area(site)
  if (!(total > 0)) return {state:'failed'}
  for (const kind of kinds) {
    const parts:Parcel[] = []
    for (const f of data.features) {
      if (f.properties.k !== kind) continue
      const [west,south,east,north] = bbox(f)
      if (east<w-.003 || west>e+.003 || north<s-.003 || south>n+.003) continue
      const local = intersect(featureCollection<Polygon|MultiPolygon>([window,f]))
      if (!local) continue
      parts.push(local)
      if (intersect(featureCollection([site,local]))) {
        if (f.properties.no) notices.add(f.properties.no)
        if (f.properties.d) dates.add(f.properties.d)
      }
    }
    const zone = parts.length > 1 ? union(featureCollection(parts)) : parts[0]
    if (!zone) continue
    const overlap = intersect(featureCollection([site,zone]))
    if (overlap) {
      covered.push(overlap)
      shares[kind] = Math.min(1,area(overlap)/total)
    }
    nearest = Math.min(nearest,boundaryDistance(site,zone))
  }
  const outside = covered.length ? difference(featureCollection([site,...covered])) : site
  const outsideShare = outside ? Math.min(1,area(outside)/total) : 0
  let state:Extract<FillResult,{shares:unknown}>['state']
  if (shares['9']) state = 'unspecified'
  else if (shares['1'] && shares['2']) state = 'both'
  else if (!covered.length) state = 'outside'
  else if (outsideShare > 1e-8) state = 'partial'
  else state = shares['1'] ? '1' : '2'
  return {state,shares,outsideShare,notices:[...notices],dates:[...dates],metres:nearest<100 ? nearest : undefined}
}

export function fillValue(r:FillResult,lang:Lang) {
  if (!('shares' in r)) return (r.state === 'missing' ? text('未確認（公開データ未整備）','Unverified (public data unavailable for this municipality)') : text('取得できませんでした','Could not retrieve data'))[lang]
  const values = kinds.filter(k=>r.shares[k]>0).map(k=>{
    const pct = parcelPercent(r.shares[k],lang)
    if (k === '9') return text('区域の種類は記載なし（敷地の'+pct+'）。窓口で確認','Zone kind unspecified ('+pct+' of site). Confirm with the office.')[lang]
    return text((r.shares[k]>=1-1e-8 ? fillKinds[k].ja+'の内側' : '一部が'+fillKinds[k].ja)+'（敷地の'+pct+'）',fillKinds[k].en+' ('+pct+' of site)')[lang]
  })
  if (r.state === 'outside' || r.outsideShare > 1e-8) values.push((r.state === 'outside' ? text('区域の外側','Outside mapped zones') : text('一部は区域の外側','Partly outside mapped zones'))[lang])
  values.push(...r.notices,...r.dates.map(d=>lang==='ja' ? (longDate(d,lang)||d)+'施行' : 'effective '+(longDate(d,lang)||d)))
  if (r.metres !== undefined) values.push(r.metres < 1 ? text('境界に接しています。窓口で確認', 'Touches the boundary. Confirm with the office.')[lang] : text('区域の境界まで約'+Math.round(r.metres)+ ' m。窓口で確認','Zone boundary about '+Math.round(r.metres)+' m away. Confirm with the office.')[lang])
  else if (r.state === 'both' || r.state === 'partial') values.push(text('区域をまたぐため窓口で確認','Confirm the split designation with the office')[lang])
  return values.join(' · ')
}
