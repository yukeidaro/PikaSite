import { text } from '../types'

export const gsiLineLabel = (km: number) => text(
  `送電線まで 約${km.toFixed(1)} km（国土地理院の地図データ。鉄塔の位置データなし）`,
  `Transmission line about ${km.toFixed(1)} km away (GSI map data, tower locations unavailable)`,
)

export const gsiFailure = text('地理院の送電線データを取得できませんでした。','Could not retrieve GSI transmission line data.')
export const gsiEmpty = text('地理院の地図では約5 km以内に送電線の表示がありません。','No transmission line is mapped in the available GSI tiles within about 5 km.')
export const gsiBasis = text('敷地境界から約5 km以内の送電線を確認。','Transmission lines checked within about 5 km of the site boundary.')
export const utilitySubject = text('供給側接続事前検討（需要設備の受電）についてのご相談','Preliminary connection study for receiving power at a demand facility')
