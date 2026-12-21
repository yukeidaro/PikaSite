import { depthRange } from '../format'
import { assetLabel, stationDistanceNote } from '../engine/powerLabels'
import { text, type Evaluation, type Lang, type RasterStats } from '../types'
import { planningValue } from '../engine/planningData'

export type Section = 'power' | 'hazards' | 'regulation' | 'fit'
export type Callout = { section: Section; label: string; point?: number[] }
export function facts(r: Evaluation | null, lang: Lang, targetMw?: number) {
  const t = (ja: string, en: string) => text(ja,en)[lang]
  const unknown = t('不明','Unknown')
  const station = r?.nearestSupply
  const hazards = r?.categories.find(c => c.id === 'hazards')?.metrics.filter(m => m.decisive) ?? []
  const worst = hazards.find(m => m.verdict === 'fail') ?? hazards.find(m => m.verdict === 'caution')
  const clear = hazards.length > 0 && hazards.every(m => m.verdict === 'pass' && !m.partial)
  const zone = r?.zoningNames?.[lang]
  const plan = r?.planning
  return [
    { section:'power', title:t('電力','Power'), value:station ? station.km.toFixed(2)+' km' : unknown, note:station ? assetLabel(station, 'substation')[lang]+' · '+stationDistanceNote[lang] : t('最寄り変電所','Nearest substation'), status:station ? 'estimate' : 'unknown' },
    { section:'hazards', hazardId:worst?.id, title:t('災害','Hazards'), value:worst?.label[lang] ?? (clear ? t('該当なし','None mapped') : unknown), note:worst?.surveyValue?.[lang].split(' · ')[0] ?? t('公表された想定区域','Published hazard areas'), tooltip:(worst ?? hazards.find(m => m.partial || m.verdict === 'unknown') ?? hazards[0])?.detail[lang], status:worst || clear ? 'estimate' : 'unknown' },
    { section:'regulation', title:t('法規制','Regulation'), value:zone || (plan?.state === 'loading' ? t('取得中…','Loading…') : unknown), note:plan?.state === 'ready' ? planningValue(plan,'classification',lang).split(' / ').slice(0,2).join(' / ') : plan?.state === 'loading' ? t('都市計画区域を確認中','Checking planning area') : t('都市計画区域は要確認','Confirm planning area'), status:plan?.state === 'loading' ? 'pending' : zone || plan?.state === 'ready' ? 'office' : 'unknown' },
    { section:'fit', title:t('規模','Size'), value:r ? (r.areaM2/10000).toFixed(2)+' ha' : unknown, note:t('配置案での容量','Layout capacity')+' · '+(r ? r.fit.itMw.toFixed(1)+' MW'+(targetMw ? t(`（目標${targetMw} MW）`,` (target ${targetMw} MW)`) : '') : unknown), status:r ? 'estimate' : 'unknown' },
  ] as const
}

export function briefCallouts(r: Evaluation, lang: Lang, flood?: RasterStats, narrow = false) {
  const items: Callout[] = []
  const station = r.nearestSupply
  const addAsset = (asset: typeof station, label: string, note?: string) => {
    if (asset && Number.isFinite(asset.km)) items.push({section:'power',point:asset.coordinates,label:[label, asset.voltage && asset.voltage/1000+' kV',asset.km.toFixed(2)+' km',note].filter(Boolean).join(' · ')})
  }
  addAsset(station, assetLabel(station,'substation')[lang], stationDistanceNote[lang])
  if (flood && flood.affected > 0 && flood.maxLower !== null) items.push({section:'hazards',label:text('洪水','Flood')[lang]+' · '+depthRange(flood.maxLower, flood.maxUpper, lang)})
  addAsset(r.nearestLine,text('送電線','Transmission line')[lang])
  if (r.zoningNames?.[lang]) items.push({section:'regulation',label:r.zoningNames[lang]})
  if (Number.isFinite(r.areaM2)) items.push({section:'fit',label:text('敷地','Parcel')[lang]+' · '+(r.areaM2/10000).toFixed(2)+' ha'})
  return items.slice(0,narrow ? 2 : 5)
}

export function voltageLegend(lang: Lang) {
  return [
    ['#9b5b98', '≥154 kV'],
    ['#ac7121', '66–<154 kV'],
    ['#718a8d', '<66 kV'],
    ['#9ca5ac', text('電圧不明', 'Voltage unknown')[lang]],
  ]
}
