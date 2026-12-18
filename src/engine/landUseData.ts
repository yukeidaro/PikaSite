import { parcelPercent } from '../format'
import { area, bbox, bboxPolygon, featureCollection, intersect, union } from '@turf/turf'
import type { Feature, FeatureCollection, Polygon, MultiPolygon } from 'geojson'
import { text, type Lang } from '../types'
import { boundaryDistance } from './fillRegulation'

export const landNames = {
  5:text('農業地域','Agricultural region'), 6:text('農用地区域','Designated agricultural land'),
  11:text('自然公園地域','Natural park'), 12:text('自然公園 特別地域','Special park zone'),
  13:text('自然公園 特別保護地区','Special park protection district'), 14:text('自然保全地域','Nature conservation area'),
  15:text('原生自然環境保全地域','Wilderness area'), 16:text('自然保全地域 特別地区','Special conservation district'),
}
type Layer = keyof typeof landNames
export const landSources = ['A12','A10-2015','A11'].map(id=>'https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-'+id+'.html')
export const landBasis = text('国土数値情報 農業地域・自然公園地域・自然保全地域（原典は約5万分の1の土地利用基本計画図）。古く粗いデータで、境界付近は判定できません','MLIT agricultural regions, natural parks and conservation areas. The original land-use plans are about 1:50,000. Their age and scale prevent reliable decisions near boundaries.')
export const okayamaNote = text('岡山県は公開データの利用条件により未収録','Okayama is excluded under the source licence.')
type Parcel = Feature<Polygon|MultiPolygon>
export type LandFile = FeatureCollection<Polygon|MultiPolygon,{l:Layer;y:string;n?:string}>
type Measurement = {share:number;sliver?:boolean;years:string[];names:string[];metres?:number}
export type LandResult = {state:'missing'|'failed'|'loading'} | {state:'ready';retrievedAt?:string;layers:Partial<Record<Layer,Measurement>>}
export function landUseData(site:Parcel,file:LandFile|null|undefined):LandResult {
  if (!file) return {state:file===null?'missing':'failed'}
  const total=area(site)
  if (!(total>0)) return {state:'failed'}
  const [w,s,e,n]=bbox(site)
  const window=bboxPolygon([w-.003,s-.003,e+.003,n+.003])
  const layers:Partial<Record<Layer,Measurement>>={}
  const overlaps=new Map<Layer,Parcel[]>()
  for (const f of file.features) {
    const [west,south,east,north]=bbox(f)
    if (east<w-.003 || west>e+.003 || north<s-.003 || south>n+.003) continue
    const local=intersect(featureCollection<Polygon|MultiPolygon>([window,f]))
    if (!local) continue
    const {l,y,n:name}=f.properties
    const m=layers[l] ??= {share:0,years:[],names:[]} as Measurement
    const hit=intersect(featureCollection([site,local]))
    if (hit) {
      const parts=overlaps.get(l) ?? []
      parts.push(hit)
      overlaps.set(l,parts)
      if (/^[1-9]\d{3}$/.test(y) && !m.years.includes(y)) m.years.push(y)
      if (name && !m.names.includes(name)) m.names.push(name)
    }
    if (!hit || (area(hit)<Math.min(500,total*.05))) {
      const distance=boundaryDistance(site,local)
      if (distance<100) m.metres=Math.min(distance,m.metres??100)
    }
  }
  for (const [layer,parts] of overlaps) {
    const hit=parts.length===1 ? parts[0] : union(featureCollection(parts))
    const m=layers[layer]!
    const squareMetres=hit ? area(hit) : 0
    m.share=Math.min(1,squareMetres/total)
    m.sliver=m.share<.05 && squareMetres<500
    m.years.sort()
    if (!m.sliver) delete m.metres
  }
  return {state:'ready',layers}
}
export function farmHint(r?:LandResult) {
  if (r?.state!=='ready') return
  for (const id of [6,5] as const) {
    const hit=r.layers[id]
    if (hit?.share && !hit.sliver) return text('公開されている概略図'+(hit.years.length?'（'+hit.years.join('・')+'年度時点）':'')+'では'+landNames[id].ja+'に入っているように見えます。','The published map '+hit.years.join(', ')+' appears to place the site in '+landNames[id].en+'.')
  }
}
export function landValue(r:LandResult,farm:boolean,lang:Lang) {
  const t=(ja:string,en:string)=>text(ja,en)[lang]
  if (r.state!=='ready') return r.state==='missing'?okayamaNote[lang]:r.state==='loading'?t('取得中…','Loading…'):t('取得できませんでした','Could not retrieve data')
  const ids:Layer[]=farm?[5,6]:[11,12,13,14,15,16]
  const values:string[]=[]
  for (const id of ids) {
    const m=r.layers[id]
    if (!m?.share || m.sliver) continue
    if (id===5 && (r.layers[6]?.share ?? 0)>=1-1e-8 && m.years.every(y=>r.layers[6]?.years.includes(y))) continue
    const name=landNames[id][lang]
    const pct=parcelPercent(m.share,lang,true)
    const parts = [m.share>=1-1e-8 ? name+t('の内側',' (inside)') :
      m.share>.99 ? t('大部分（99%超）が'+name,name+' (over 99% of site)') :
      t('一部が'+name+'（敷地の'+pct+'）',name+' ('+pct+' of site)')]
    if (m.names.length) parts.push(t('（'+m.names.join('・')+'）',' ('+m.names.join(', ')+')'))
    if (id === 5 && !r.layers[6]?.share) parts.push(t('・農用地区域の外',', outside designated agricultural land'))
    parts.push(m.years.length
      ? t('（'+m.years.join('・')+'年度時点の概略図）',' (approximate map, FY '+m.years.join(', ')+')')
      : t('（作成年度不明の概略図）',' (map year unknown)'))
    values.push(parts.join(''))
  }
  if (!values.length) {
    const years=[...new Set(ids.flatMap(id=>r.layers[id]?.years ?? []))].sort()
    const edition=years.length ? t('（'+years.join('・')+'年度時点の概略図）',' (approximate map, FY '+years.join(', ')+')') : ids.some(id=>r.layers[id]?.share) ? t('（作成年度不明の概略図）',' (map year unknown)') : t('（2015年度版の概略図）',' (FY2015 map edition)')
    const edge=ids.some(id=>r.layers[id]?.sliver)
    values.push((edge?t('境界付近・要確認','Boundary requires verification'):farm?t('農業地域の外','Outside agricultural regions'):t('自然公園地域・自然保全地域の外','Outside natural parks and conservation areas'))+edition)
  }
  for (const id of ids) {
    const d=r.layers[id]?.metres
    if (r.layers[id]?.sliver) values.push(landNames[id][lang]+t('とわずかに重なります',' overlaps the edge of the site'))
    else if (d!==undefined) values.push(landNames[id][lang]+(d < 1 ? t('の境界に接しています',' boundary touches the site') : t('の境界まで約',' boundary about ')+Math.round(d)+' m'))
  }
  values.push(farm?t('農用地区域（農振農用地）かどうかと農地転用の要否は窓口で確認','Confirm agricultural land designation and conversion requirements with the office'):t('条例・景観計画は市町村に確認','Confirm ordinances and landscape plans with the municipality'))
  return values.join(t('。','. '))
}
