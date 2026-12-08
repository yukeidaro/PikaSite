import { isInzai } from '../engine/inquiryState'
import type { Site } from '../types'
import { lotCount, approximateTotalLots } from '../../public/data/lots/manifest.json'
import { lotCredit, lotSourceUrl } from '../engine/lots'
import { text, type Lang } from '../types'

const percent = Math.round(100 * lotCount / approximateTotalLots)
export const lotCaption = (site:Site | null, lotsInView:boolean) => (site ? isInzai(site) : lotsInView) ? text(`位置を重ねられる区域（印西市の約${percent}%の筆）だけを表示します。`, `Only mapped areas are shown, about ${percent}% of lots in Inzai.`) : text('この地域の筆データは未収録です','Lot data is unavailable for this area.')
export function LotSource({ lang }: { lang: Lang }) {
  return <p><a href={lotSourceUrl} target="_blank" rel="noreferrer">{lotCredit[lang]}</a></p>
}
