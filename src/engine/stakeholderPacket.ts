import { centroid } from '@turf/turf'
import { coordinates } from '../format'
import { sitePlace } from './addressLots'
import { utilityRegion } from './inquiryState'
import { demand } from './project'
import type { Assumptions, Evaluation, Lang, Nearest, Site } from '../types'
import { text } from '../types'
import type { Inquiry } from './inquiries'

export type StakeholderPacket = ReturnType<typeof stakeholderPacket>

export function stakeholderPacket(item: Inquiry, site: Site, result: Evaluation, a: Assumptions, lang: Lang) {
  const facts: { label: string; value: string }[] = []
  const unknown = text('未入力・要確認', 'Not entered — confirm')[lang]
  const add = (ja: string, en: string, value: string) => facts.push({ label: text(ja, en)[lang], value })
  const quantity = (value: number | undefined, unit: string) => value === undefined ? unknown : `${value} ${unit}`
  const metric = (id: string) => result.categories.flatMap(category => category.metrics).find(metric => metric.id === id)?.value[lang] ?? unknown
  const boundaryBasis = site.localityVerified ? text('GSIの所在地。地番は要確認。', 'GSI locality; confirm lot number.')
    : text('参考所在地。地番は要確認。', 'Indicative locality; confirm lot number.')
  add('所在地', 'Location', `${sitePlace(site,lang)} · ${coordinates(centroid(site.polygon).geometry.coordinates, lang)} · ${boundaryBasis[lang]}`)
  const showLayout = item.id === 'fire' || item.id === 'fuel'
  const asset = (candidate: Nearest | null) => candidate
    ? `${candidate.name} · ${text('直線距離（経路ではありません）', 'Straight-line distance (not a route)')[lang]} ${candidate.km.toFixed(2)} km${candidate.voltage === null ? '' : ` · ${candidate.voltage / 1000} kV`}`
    : text('利用可能な地図データに候補なし。現地・電力会社に要確認。', 'No candidate in the available map data; confirm with the utility.')[lang]
  if (item.id === 'utility') {
    const requested = demand(result.fit, a, utilityRegion(site))
    add('希望受電', 'Requested receiving capacity', requested.kva > 0 ? `${requested.kva} kVA` : text('規模は未定','Capacity undecided')[lang])
    if (requested.kva > 0) add('受電電圧の目安', 'Indicative voltage', requested.voltage)
    add('希望受電開始日', 'Requested energization date', a.supplyDate || unknown)
    add('最寄りの変電所候補', 'Nearest candidate substation', asset(result.nearestSupply))
    add('最寄りの送電線候補', 'Nearest candidate line', asset(result.nearestLine))
    add('地図情報の限界', 'Map evidence limits', text('OpenStreetMapの候補のみ。接続先・ルート・受電余力・開始日・工事費は未確認。', 'OpenStreetMap candidates only. Connection point, route, receiving capacity, timing and charges are unconfirmed.')[lang])
  } else if (showLayout) {
    add('設備の概念数量', 'Concept equipment quantities', text(`蓄電池：${quantity(a.batteryKwh, 'kWh')} ／ 燃料：${quantity(a.fuelLitres, 'L')} ／ 発電機：${result.fit.generators}台`, `Battery: ${quantity(a.batteryKwh, 'kWh')} / fuel: ${quantity(a.fuelLitres, 'L')} / generators: ${result.fit.generators}`)[lang])
    add('蓄電池離隔の仮定（建物／境界）', 'Assumed battery separation (building / boundary)', `${a.batteryBuildingM} m / ${a.batteryBoundaryM} m`)
    add('燃料離隔の仮定（建物／境界）', 'Assumed fuel separation (building / boundary)', `${a.fuelBuildingM} m / ${a.fuelBoundaryM} m`)
    add('未確定の条件', 'Unresolved conditions', text('燃料の品名・区分、設備単位・同一場所の合算、測定点、適用距離は窓口確認。離隔は法定値ではありません。', 'Confirm fuel product and class, equipment grouping, same-place aggregation, measurement points and applicable separation. Distances above are not legal requirements.')[lang])
  } else {
    add('敷地面積（開発・施工・転用面積ではない）', 'Parcel area (not development, works or conversion area)', `${Math.round(result.areaM2)} m²`)
    const context: Record<string, ReturnType<typeof text>> = {
      building: text('計画した建物', 'Proposed building'),
      earthwork: text('概念上の切土・盛土', 'Concept cut and fill'),
      farmland: text('公表地図上の農地', 'Farmland on public maps'),
    }
    if (item.id === 'planning' || item.id === 'development') {
      add('用途地域','Zoning',text('現行の指定を確認したいです。','Please confirm the current zoning designation.')[lang])
    } else if (item.id === 'water') {
      add('冷却方式','Cooling',text('水冷','Water cooling')[lang])
    } else if (item.id !== 'building' || result.fit.itMw > 0) add(context[item.id]?.ja ?? '計画資料', context[item.id]?.en ?? 'Project context', item.why[lang])
    if (item.id === 'earthwork') add('公表DEM（測量値ではない）', 'Published DEM (not surveyed)', metric('terrain'))
  }
  return {
    title: text('PikaSite 窓口別の事前相談資料', 'PikaSite stakeholder packet')[lang],
    inquiryId: item.id, office: item.office[lang], topic: item.topic[lang], site: site.name[lang], facts, showLayout,
    status: text('事前相談用・未送信。概念・仮定値であり、個別の許可・供給承諾ではありません。', 'Prepared for preliminary consultation; not sent. Concept and assumptions only, not site approval or a supply offer.')[lang],
    questionsTitle: text('窓口に確認すること', 'Questions for the office')[lang],
    questions: item.questions.map(question => question[lang]),
    layoutNote: text('概念配置図：印刷・PDF版に収録。測量図・法規適合図ではありません。', 'Concept layout: included in the print/PDF version; not a survey or compliance drawing.')[lang],
  }
}

export function stakeholderPacketText(packet: StakeholderPacket, includeStatus = true) {
  return [packet.title, `${packet.office} · ${packet.topic}`, packet.site, ...(includeStatus ? [packet.status] : []), '',
    ...packet.facts.map(fact => `${fact.label}: ${fact.value}`),
    '', `${packet.questionsTitle}:`, ...packet.questions.map((question, index) => `${index + 1}. ${question}`),
    ...(packet.showLayout ? ['', packet.layoutNote] : []),
  ].join('\n')
}
