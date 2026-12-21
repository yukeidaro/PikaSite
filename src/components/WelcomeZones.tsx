import { tr } from '../i18n'
import { text, type Lang, type UtilityArea } from '../types'

const sources = {
  hokkaido: ['北海道', 'Hokkaido', 'https://hello.hepco.co.jp/map/?v=es'],
  tohoku: ['東北', 'Tohoku', 'https://nw.tohoku-epco.co.jp/danchi/pdf/energy_resource.pdf'],
  kanto: ['東京エリア', 'Tokyo area', 'https://www.tepco.co.jp/pg/consignment/zonemap/'],
  chubu: ['中部', 'Chubu', 'https://powergrid.chuden.co.jp/youchi/'],
  hokuriku: ['北陸', 'Hokuriku', 'https://www.rikuden.co.jp/nw_youchi/'],
  kansai: ['関西', 'Kansai', 'https://www.kansai-td.co.jp/consignment/welcome-zone-map/index.html'],
  chugoku: ['中国', 'Chugoku', 'https://www.energia.co.jp/nw/service/supply/zonemap/'],
  shikoku: ['四国', 'Shikoku', 'https://www.yonden.co.jp/nw/industrial_area/'],
  kyushu: ['九州', 'Kyushu', 'https://www.kyuden.co.jp/td/application/firm-location.html'],
  okinawa: ['沖縄', 'Okinawa', 'https://www.okiden.co.jp/business-support/service/welcome_zonemap/index.html'],
} satisfies Record<UtilityArea, [string, string, string]>

export default function WelcomeZones({ area, lang, expanded }: { area?: UtilityArea; lang: Lang; expanded?: boolean }) {
  const entries = Object.entries(sources)
  if (area) entries.sort(([a], [b]) => Number(b === area) - Number(a === area))
  const links = <>
    <p className="small">{text('電力会社の立地検討用資料です。受電を保証するものではありません。', 'Utility siting references, not a guarantee of grid service.')[lang]}</p>
    <ul className="small">{entries.map(([key, [ja, en, url]]) => <li key={key}><a href={url} target="_blank" rel="noreferrer">{text(ja, en)[lang]} ↗</a></li>)}</ul>
    <p className="small"><a href="https://www.tdgc.jp/areainfo/zonemap/" target="_blank" rel="noreferrer">{text('送配電網協議会の公式リンク集', 'Official utility directory (TDGC)')[lang]}</a> · {tr('retrieved', lang)} <time dateTime="2026-12-21">2026-12-21</time></p>
  </>
  return expanded ? <div className="dialog-content">{links}</div> : <details className="official-group"><summary>{tr('welcomeZone', lang)}</summary>{links}</details>
}
