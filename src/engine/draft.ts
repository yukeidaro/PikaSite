import { utilityRegion } from './inquiryState'
import { demand } from './project'
import { centroid } from '@turf/turf'
import { text, type Assumptions, type Evaluation, type Lang, type Site } from '../types'
import { tr } from '../i18n'
import { sitePlace } from './addressLots'
import { coordinates, jstDate } from '../format'

export function consultationDraft(site: Site, result: Evaluation, assumptions: Assumptions, lang: Lang, address: string | null, addressVerified: boolean): string {
  const requested = demand(result.fit, assumptions, utilityRegion(site))
  const nearest = result.nearestSupply
  const location = `${sitePlace(address && !site.addressText ? {...site,reverseLocality:address} : site,lang)} / ${coordinates(centroid(site.polygon).geometry.coordinates, lang)}`
  if (!(requested.itMw > 0)) return text(`候補地：${site.name.ja}\n所在地：${location}\n規模は未定。受電できる容量の目安と時期を教えてください。`, `Site: ${site.name.en}\nLocation: ${location}\nCapacity is undecided. What capacity could you supply, and when?`)[lang]
  if (lang === 'ja') return `電力供給の事前相談（下書き・未送信）

データセンターの新設を検討しております。以下の計画について、供給可否、接続点、工事条件および受電可能時期をご相談させてください。

候補地：${site.name.ja}
所在地：${location}
所在地照合：${addressVerified ? '国土地理院の逆ジオコーディングによる地域名（地番は未確認）' : '未確認。座標・地域名から所在地を確認してください。'}
敷地面積：約${result.areaM2.toFixed(0)}m²（入力境界から算出）
希望受電電力：約${Math.round(requested.kw)}kW（IT ${requested.itMw.toFixed(2)}MW × 仮定PUE ${assumptions.pue} × 1000）
想定受電容量：約${(requested.kva / 1000).toFixed(2)}MVA（力率 ${assumptions.powerFactor} の仮定）
希望受電電圧：${requested.voltage}（ピーク受電需要kWに基づく一次目安。地域の供給条件・貴社の指定に従います）
希望受電時期：${assumptions.supplyDate || tr('unspecified', lang)}
段階的な増設計画：${assumptions.phasing || tr('unspecified', lang)}
最寄り変電所の候補：${nearest ? `${nearest.name || nearest.id}（${nearest.voltage ? `${nearest.voltage / 1000}kV` : '電圧不明'}、直線距離（経路ではありません） 約${nearest.km.toFixed(2)}km）` : '不明'}
${nearest?.outsideGuide ? 'この候補は需要電圧の一次目安外ですが除外しません。貴社に受電電圧・接続条件を確認します。' : ''}

変電所はOSM由来の地理的な候補であり、電力会社の指定や接続可能性を示すものではありません。需要側の空き容量・受電時期は不明です。
${tr('coolingUnknown', lang)}
評価日：${jstDate(result.evaluatedAt, lang)} JST
出典：国土地理院、ハザードマップポータル、国土数値情報A29、© OpenStreetMap contributors。`;
  return `Electricity supply pre-consultation (DRAFT — NOT SENT)

We are considering a new data center and would like to discuss supply availability, the connection point, construction conditions and feasible energization dates.

Candidate: ${site.name.en}
Location: ${location}
Location check: ${addressVerified ? 'GSI reverse-geocoded locality; cadastral address unverified.' : 'Unverified. Confirm the location using the coordinates and region.'}
Site area: approximately ${result.areaM2.toFixed(0)}m² (input boundary)
Requested receiving demand: approximately ${Math.round(requested.kw)}kW (IT ${requested.itMw.toFixed(2)}MW × assumed PUE ${assumptions.pue} × 1000)
Indicative apparent power: ${(requested.kva / 1000).toFixed(2)}MVA (assumed power factor ${assumptions.powerFactor})
Requested voltage: ${requested.voltage} (peak receiving-demand guide in kW, subject to regional utility conditions and your designation)
Requested energization: ${assumptions.supplyDate || tr('unspecified', lang)}
Phased expansion plan: ${assumptions.phasing || tr('unspecified', lang)}
Nearby substation candidate: ${nearest ? `${nearest.name || nearest.id} (${nearest.voltage ? `${nearest.voltage / 1000}kV` : 'voltage unknown'}, approximately ${nearest.km.toFixed(2)}km straight-line distance (not a route))` : 'Unknown'}
${nearest?.outsideGuide ? 'This candidate is outside the indicative demand-voltage guide, not excluded. Please confirm the receiving voltage and connection conditions.' : ''}

The OSM-derived substation is a geographic candidate, NOT a utility-designated connection point or evidence of connectability. Available grid capacity and supply timing are unknown.
${tr('coolingUnknown', lang)}
Screening date: ${jstDate(result.evaluatedAt, lang)} JST
Sources: GSI, Hazard Map Portal, MLIT A29, © OpenStreetMap contributors.`
}
