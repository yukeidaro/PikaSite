import { lotText, lotNote } from './lots'
import { SCREENING } from '../config'
import { text, type Assumptions, type Evaluation, type Evidence, type HazardKey, type Lang } from '../types'
import { earthworkLevelText } from './earthwork'

export const lotsLabel = text('筆数・地権者', 'Lots and landowners')
export const registryCheck = text('法務局の登記所備付地図で筆界を確認し、登記情報提供サービス（有料）で所有者を確認。', 'Check lot boundaries on the Legal Affairs Bureau registry map and obtain ownership from the paid registry information service.')
type Mark = 'noneFound' | 'yes' | 'no' | 'unknown'
export const marks = { noneFound: text('見つからず（要現地確認）', 'None found (verify on site)'), yes: text('該当', 'Applies'), no: text('非該当', 'Does not apply'), unknown: text('不明', 'Unknown') }
export function checklist(r: Evaluation, e: Evidence | null, a: Assumptions, lang: Lang) {
  const metrics = r.categories.flatMap(c => c.metrics)
  const rows: { group:'constraint'|'condition'; label: string; mark: Mark; remarks: string }[] = []
  const add = (ja: string, en: string, mark: Mark, remarks: string, group:'constraint'|'condition'='constraint') => rows.push({ group,label: text(ja, en)[lang], mark, remarks: mark === 'no' ? '' : remarks })
  const hazard = (ja: string, en: string, keys: HazardKey[], severe = false) => {
    const layers = keys.map(k => e?.hazards[k])
    const affected = layers.some(s => s && (severe ? s.severe : s.affected) > 0)
    const complete = layers.every(s => s && s.total > 0 && s.total === s.known)
    const remark = layers.flatMap((s,i) => s ? [`${metrics.find(m => m.id === keys[i])?.label[lang] ?? en} ${severe ? s.severe : s.affected}/${s.total}`] : []).join(' · ')
    add(ja, en, affected ? 'yes' : complete ? 'no' : 'unknown', [remark, text('該当画素／全画素。自治体ハザード図で確認。','affected / sampled pixels. Check municipal hazard maps.')[lang]].filter(Boolean).join(' · '))
  }
  hazard(`洪水 ≥${SCREENING.severeDepthM} m`, `Flood ≥${SCREENING.severeDepthM} m`, ['flood'], true)
  hazard('高潮', 'Storm surge', ['surge'])
  hazard('津波', 'Tsunami', ['tsunami'])
  hazard('土砂災害・急傾斜区域', 'Landslide / steep-slope zones', ['debris','steep','landslip'])
  const zone = metrics.find(m => m.id === 'zoning')
  add('住居系用途地域', 'Residential zoning', r.residentialOverlap ? 'yes' : r.residentialOverlap === false && zone && !zone.partial ? 'no' : 'unknown', zone?.value[lang] ?? text('自治体で用途指定を確認','Confirm designation with municipality')[lang])
  add('最小面積未満', 'Below minimum area', r.areaM2 < a.minAreaHa * 10000 ? 'yes' : 'no', `${(r.areaM2 / 10000).toFixed(2)} ha < ${a.minAreaHa} ha`)
  const grid = metrics.find(m => m.id === 'specialHv')
  add(`特別高圧設備 ≤${a.maxPowerKm} km`, `Extra-high-voltage grid ≤${a.maxPowerKm} km`, grid?.verdict === 'pass' ? 'yes' : 'unknown', `OSM · ${grid?.value[lang] ?? marks.unknown[lang]} · ${text('電力会社確認','Confirm with utility')[lang]}`, 'condition')
  const roads = r.existing?.crossings.filter(c => c.kind === 'road').length ?? 0
  const buildings = r.existing?.buildings.features.length ?? 0
  add('敷地内の道路・建物（OSM）', 'Mapped roads / buildings inside parcel', roads || buildings ? 'yes' : r.existing?.state === 'known' && !e?.power.roadsUnknown ? 'noneFound' : 'unknown', r.existing?.state === 'known' ? `OSM · ${roads} / ${buildings} ${text('件検出。現地確認','mapped. Verify on site.')[lang]}` : text('現況データ未取得。航空写真・現地確認。','Existing features unavailable. Check imagery and inspect on site.')[lang])
  add('農地', 'Farmland', r.farmland?.state === 'detected' ? 'yes' : 'unknown', `${r.farmland?.areaM2 ? `OSM ${Math.round(r.farmland.areaM2)} m² · ` : ''}${text('農業委員会で確認','Confirm with agricultural committee')[lang]}`)
  const terrain = e?.terrain
  add('高低差・造成', 'Large relief / earthwork', r.earthworkLikely ? 'yes' : terrain && terrain.count === terrain.requested && terrain.relief !== null && terrain.maxSlope !== null ? 'no' : 'unknown', `${r.earthwork ? earthworkLevelText[r.earthwork.level][lang] + ' · ' : ''}GSI DEM · ${terrain?.relief?.toFixed(1) ?? '—'} m / ${terrain?.maxSlope?.toFixed(1) ?? '—'}° · ${text('造成計画確認','Check grading plan')[lang]}`)
  add(lotsLabel.ja, lotsLabel.en, 'unknown', `${lotText(r.siteLots)[lang]} · ${lotNote[lang]}`)
  return rows
}
