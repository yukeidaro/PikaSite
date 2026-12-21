import { text } from '../types'

export function parseVoltages(value: unknown): number[] {
  if (typeof value !== 'string' && typeof value !== 'number') return []
  const parsed = String(value).split(';').map(part => {
    const match = part.trim().match(/^(\d+(?:\.\d+)?)\s*(kv|v)?$/i)
    if (!match) return NaN
    const n = Number(match[1]) * (match[2]?.toLowerCase() === 'kv' ? 1000 : 1)
    return n >= 1000 ? n : NaN
  }).filter(Number.isFinite)
  return [...new Set(parsed)].sort((a, b) => a - b)
}

export const stationDistanceNote = text('直線距離・接続可否は要確認', 'Straight-line distance · confirm connection with the utility')

export const gsiLineLabel = (km: number) => text(
  `送電線まで 約${km.toFixed(1)} km（国土地理院の地図データ。鉄塔の位置データなし）`,
  `Transmission line about ${km.toFixed(1)} km away (GSI map data, tower locations unavailable)`,
)

export const gsiFailure = text('地理院の送電線データを取得できませんでした。','Could not retrieve GSI transmission line data.')
export const gsiEmpty = text('地理院の地図では約5 km以内に送電線の表示がありません。','No transmission line is mapped in the available GSI tiles within about 5 km.')
export const gsiBasis = text('敷地境界から約5 km以内の送電線を確認。','Transmission lines checked within about 5 km of the site boundary.')
export const utilitySubject = text('供給側接続事前検討（需要設備の受電）についてのご相談','Preliminary connection study for receiving power at a demand facility')

const OSM_ID = /^(node|way|relation)\/\d+$/
type Named = { name?: string | null; id?: string; power?: string }
/** OSM assets without a name tag carry their raw id (way/157104397) in `name`; show a readable label instead. */
export function hasAssetName(asset: Named | null | undefined) {
  const name = asset?.name?.trim()
  return !!name && name !== asset?.id && !OSM_ID.test(name)
}
export function assetLabel(asset: Named | null | undefined, kind?: 'substation' | 'line' | 'road' | 'dc') {
  if (hasAssetName(asset)) return text(asset!.name!.trim(), asset!.name!.trim())
  const type = kind ?? asset?.power
  if (type === 'substation') return text('名称不明の変電所', 'Unnamed substation')
  if (type === 'line' || type === 'minor_line') return text('名称不明の送電線', 'Unnamed power line')
  if (type === 'plant') return text('名称不明の発電所', 'Unnamed power plant')
  if (type === 'tower') return text('名称不明の鉄塔', 'Unnamed tower')
  if (type === 'road') return text('名称不明の道路', 'Unnamed road')
  if (type === 'dc') return text('名称不明のデータセンター', 'Unnamed data center')
  return text('名称不明の設備', 'Unnamed asset')
}
