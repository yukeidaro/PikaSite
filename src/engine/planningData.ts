import { parcelPercent } from '../format'
import { area, bbox, bboxPolygon, featureCollection, intersect, union, booleanIntersects, lineString } from '@turf/turf'
import type { Feature, FeatureCollection, Polygon, MultiPolygon } from 'geojson'
import { text, type Text, type Lang } from '../types'
import { boundaryDistance } from './fillRegulation'
import { isResidentialZone, nearestResidentialFeature } from './residenceSeparation'

export const planningSource = 'https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-A55-2024.html'
export const planningBasis = text('国土数値情報 都市計画決定情報データ（2024年度）。概ねの位置で、建築確認や重要事項説明の根拠にはなりません', 'MLIT city planning decisions (FY2024). Approximate locations, unsuitable for building approval or real estate disclosures.')
export const layers = ['youto', 'tokei', 'senbiki', 'bouka'] as const
type Layer = typeof layers[number]
type Props = { t: Layer; YoutoName?: string; YoutoCode?: number; BCR?: string; FAR?: string; TokeiName?: string; TokeiType?: string; AreaType?: string }
export type PlanningFile = FeatureCollection<Polygon | MultiPolygon, Props>
type Parcel = Feature<Polygon | MultiPolygon>
type Value = { name: string; share: number; properties: Props }
type Measurement = { present: boolean; values: Value[]; outside: number; touchingSliver?: boolean; metres?: number }
export type PlanningResult = { state: 'missing' | 'failed' | 'loading' } | { state: 'ready'; retrievedAt?: string; layers: Record<Layer, Measurement>; zones: FeatureCollection; residentialZoneM?: number | null }
export const zoneNames: Record<number, Text> = {
  1: text('第一種低層住居専用地域', 'Category I low-rise exclusive residential'),
  2: text('第二種低層住居専用地域', 'Category II low-rise exclusive residential'),
  3: text('第一種中高層住居専用地域', 'Category I mid/high-rise exclusive residential'),
  4: text('第二種中高層住居専用地域', 'Category II mid/high-rise exclusive residential'),
  5: text('第一種住居地域', 'Category I residential'), 6: text('第二種住居地域', 'Category II residential'),
  7: text('準住居地域', 'Quasi-residential'), 8: text('近隣商業地域', 'Neighborhood commercial'),
  9: text('商業地域', 'Commercial'), 10: text('準工業地域', 'Quasi-industrial'),
  11: text('工業地域', 'Industrial'), 12: text('工業専用地域', 'Exclusive industrial'),
  13: text('田園住居地域', 'Rural residential'),
}

// A55 inserts 田園住居地域 at 8. A29 places it after the industrial zones.
export function regionalZoneCode(code: number | undefined) {
  if (code === undefined || code < 1 || code > 13) return undefined
  return code === 8 ? 13 : code > 8 ? code - 1 : code
}
export function planningData(site: Parcel, file: PlanningFile | null | undefined, available?: readonly Layer[], checkResidences = false): PlanningResult {
  if (!file) return { state: file === null ? 'missing' : 'failed' }
  const total = area(site)
  if (!(total > 0)) return { state: 'failed' }
  const [w, s, e, n] = bbox(site)
  const window = bboxPolygon([w - .003, s - .003, e + .003, n + .003])
  const measured = {} as Record<Layer, Measurement>
  const zones: FeatureCollection = { type: 'FeatureCollection', features: [] }
  for (const layer of layers) {
    const groups = new Map<string, { name: string; properties: Props; parts: Parcel[] }>()
    const m: Measurement = { present: available?.includes(layer) ?? file.features.some(f => f.properties.t === layer), values: [], outside: 1 }
    measured[layer] = m
    const covered: Parcel[] = []
    for (const f of file.features) {
      const p = f.properties
      if (p.t !== layer) continue
      const [west, south, east, north] = bbox(f)
      if (east < w - .003 || west > e + .003 || north < s - .003 || south > n + .003) continue
      const part = intersect(featureCollection<Polygon | MultiPolygon>([window, f]))
      if (!part) continue
      const name = (layer === 'youto' ? p.YoutoName : layer === 'tokei' ? [p.TokeiType, p.TokeiName].filter(Boolean).join(' ') : p.AreaType) || ''
      const key = JSON.stringify([name, p.BCR?.trim(), p.FAR?.trim()])
      const group = groups.get(key) ?? { name, properties: p, parts: [] }
      group.parts.push(part)
      groups.set(key, group)
    }
    for (const { name, properties, parts } of groups.values()) {
      const zone = parts.length === 1 ? parts[0] : union(featureCollection(parts))
      if (!zone) continue
      const clip = intersect(featureCollection([site, zone]))
      if (clip) {
        const share = Math.min(1, area(clip) / total)
        if (share < .05 && area(clip) < 500) {
          m.touchingSliver = true
          m.metres = 0
          covered.push(clip)
          continue
        }
        m.values.push({ name, properties, share })
        covered.push(clip)
        if (layer === 'youto') zones.features.push({ ...clip, properties: { A29_004: regionalZoneCode(properties.YoutoCode), A29_006: properties.BCR, A29_007: properties.FAR } })
      }
      const rings = zone.geometry.type === 'Polygon' ? zone.geometry.coordinates : zone.geometry.coordinates.flat()
      const crossesParcel = clip && rings.some(ring => booleanIntersects(site, lineString(ring)))
      const distance = crossesParcel ? 0 : boundaryDistance(site, zone)
      if (distance < 50) m.metres = Math.min(m.metres ?? 50, distance)
    }
    const overlap = covered.length > 1 ? union(featureCollection(covered)) : covered[0]
    if (overlap && m.values.length) m.outside = Math.max(0, 1 - area(overlap) / total)
  }
  const residentialZoneM = checkResidences ? nearestResidentialFeature(site, file.features.filter(({ properties: p }) =>
    p.t === 'youto' && isResidentialZone(regionalZoneCode(p.YoutoCode)))) : undefined
  return { state: 'ready', layers: measured, zones, ...(checkResidences && { residentialZoneM }) }
}
const areaNames: Record<string, Text> = {
  市街化区域: text('市街化区域', 'Urbanization area'),
  市街化調整区域: text('市街化調整区域', 'Urbanization control area'),
  非線引き: text('非線引き', 'Planning area without an urbanization division'),
  防火地域: text('防火地域', 'Fire prevention zone'),
  準防火地域: text('準防火地域', 'Quasi-fire prevention zone'),
  都市計画区域: text('都市計画区域', 'Planning area'),
  準都市計画区域: text('準都市計画区域', 'Quasi-planning area'),
}
function displayName(v: Value, lang: Lang) {
  const code = regionalZoneCode(v.properties.YoutoCode)
  return (lang === 'en' && code && zoneNames[code]?.en) || areaNames[v.name]?.[lang] || v.name.normalize('NFKC') || text('名称不明', 'Unnamed')[lang]
}
export function planningValue(r: PlanningResult, field: 'zone' | 'classification' | 'limits' | 'fire', lang: Lang, combinedZoneRow = false) {
  const t = (ja: string, en: string) => text(ja, en)[lang]
  if (r.state !== 'ready') return r.state === 'missing' ? t('公開データ未収録', 'Municipality absent from public data') : r.state === 'failed' ? t('取得できませんでした', 'Could not retrieve data') : t('取得中…', 'Loading…')
  const { youto, tokei, senbiki, bouka } = r.layers
  const pct = (share: number) => {
    const shown = parcelPercent(share, lang)
    return t('（敷地の' + shown + '）', ' (' + shown + ' of site)')
  }
  const list = (m: Measurement) => m.values.map(v => displayName(v, lang) + pct(v.share))
  const values: string[] = []
  const relevant = field === 'zone' ? [youto] : field === 'classification' ? [tokei, senbiki] : field === 'fire' ? [bouka] : [youto, bouka]
  if (field === 'classification') {
    for (const v of tokei.values) {
      const type = areaNames[v.properties.TokeiType ?? '']?.[lang] || v.properties.TokeiType || t('都市計画区域', 'Planning area')
      values.push(type + t('内', ' (inside)') + (v.properties.TokeiName?.trim() ? '（' + v.properties.TokeiName.trim() + '）' : '') + (v.share < 1 - 1e-8 ? pct(v.share) : ''))
    }
    if (senbiki.present) values.push(...list(senbiki))
    else if (tokei.values.length) values.push(t('区域区分の収録なし（非線引きの可能性。窓口で確認）', 'Area classification unavailable. Confirm with the office.'))
    if (senbiki.present && tokei.values.length && senbiki.outside > tokei.outside + 1e-8) values.push(senbiki.outside>=1-1e-8 ? t('区域区分の収録なし（敷地全体）','No mapped area classification across the parcel') : t('区域区分を確認できない部分があります。窓口で確認', 'Part of the planning area has no mapped classification. Confirm with the office.'))
    if (!tokei.present) values.push(t('都市計画区域の収録なし。窓口で確認', 'Planning-area layer unavailable. Confirm with the office.'))
    else if (tokei.outside > 1e-8) values.push(t('都市計画区域外（この市町村の公開データ上）', 'Outside planning areas in this municipality’s data') + (tokei.values.length ? pct(tokei.outside) : ''))
  } else if (field === 'zone') {
    values.push(...list(youto))
    if (!youto.present) values.push(t('用途地域の収録なし。窓口で確認','Use zone layer unavailable. Confirm with the office.'))
    else if (youto.outside > 1e-8) values.push(t('用途地域の指定なし（公開データ上）', 'No use zone in public data') + (youto.values.length ? pct(youto.outside) : ''))
  } else if (field === 'fire') {
    values.push(...list(bouka))
    if (!bouka.present) values.push(t('防火・準防火地域の収録なし', 'Fire zone layer unavailable'))
    else if (bouka.outside > 1e-8) values.push(t('防火・準防火地域の指定なし（公開データ上）', 'Outside mapped fire zones') + (bouka.values.length ? pct(bouka.outside) : ''))
  } else {
    const unknown = t('公開データでは不明', 'Unknown in public data')
    for (const v of youto.values) values.push(displayName(v, lang) + ' ' + t('建蔽率', 'BCR') + ' ' + (v.properties.BCR?.trim() ? v.properties.BCR + '%' : unknown) + ' / ' + t('容積率', 'FAR') + ' ' + (v.properties.FAR?.trim() ? v.properties.FAR + '%' : unknown))
    if (youto.outside > 1e-8) values.push(t('用途地域の指定がない部分の建蔽率・容積率', 'BCR and FAR outside use zones') + ' ' + unknown)
    values.push(...list(bouka))
    if (!bouka.present) values.push(t('防火・準防火地域の収録なし', 'Fire zone layer unavailable'))
    else if (bouka.outside > 1e-8) values.push(t('防火・準防火地域の指定なし（公開データ上）', 'Outside mapped fire zones') + (bouka.values.length ? pct(bouka.outside) : ''))
  }
  const boundaryLayers = combinedZoneRow && field==='zone' ? [youto,tokei,senbiki] : relevant
  const distance = Math.min(...boundaryLayers.map(m => m.metres ?? Infinity))
  if (combinedZoneRow && field==='classification') return values.join(' / ')
  if (distance < 50) values.push(distance < 1 ? text('境界に接しています。窓口で確認', 'Touches the boundary. Confirm with the office.')[lang] : t('境界まで約' + Math.round(distance) + ' m。窓口で確認', 'Boundary about ' + Math.round(distance) + ' m away. Confirm with the office.'))
  else if (boundaryLayers.some(m => m.values.length > 1 || m.values.length && m.outside > 1e-8)) values.push(t('区域をまたぐため窓口で確認', 'Confirm the split designation with the office.'))
  return values.join(' / ')
}
