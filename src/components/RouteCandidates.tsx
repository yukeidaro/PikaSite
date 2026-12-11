import { lotText } from '../engine/lots'
import { assetLabel } from '../engine/powerLabels'
import { useEffect, useState } from 'react'
import { text, type Evaluation, type Lang } from '../types'
import { roadLabel, roadMissing, roadReasons, routeNote, straightLabel, utilityNote } from '../engine/roadRoute'
import { sampleProfile, type Profile } from '../engine/routeTerrain'

const headers = [
  text('候補', 'Candidate'), straightLabel, roadLabel,
  text('通る筆数', 'Lots crossed'), text('水路横断', 'Waterway crossings'), text('上り / 下り / 経路の標本点間の最大勾配', 'Gain / loss / Max grade between samples'),
]
const noElevation = text('標高データなし', 'No elevation data')

function RouteProfile({ profile, lang }: { profile?: Profile | null; lang: Lang }) {
  if (profile === undefined) return text('読込中', 'Loading')[lang]
  if (!profile) return noElevation[lang]
  const { heights, gain, loss, gradient } = profile
  const low = Math.min(...heights)
  const range = Math.max(...heights) - low || 1
  const points = heights.map((h, i) => `${100 * i / (heights.length - 1)},${22 - 20 * (h - low) / range}`).join(' ')
  return <>
    <svg viewBox="0 0 100 24" width="90" height="22" aria-hidden="true">
      <polyline fill="none" stroke="currentColor" points={points} />
    </svg><br />
    {gain.toFixed(1)} m / {loss.toFixed(1)} m / {gradient.toFixed(1)}° · {text('標本間隔', 'Sample spacing')[lang]} {profile.spacing.toFixed(1)} m
  </>
}

export function RouteCandidates({ result, lang, external }: { result: Evaluation; lang: Lang; external: boolean }) {
  const routes = result.candidates
  const [profiles, setProfiles] = useState<{ routes: typeof routes; values: (Profile | null)[]; external: boolean }>()
  useEffect(() => {
    if (!routes?.length) return
    const controller = new AbortController()
    const requests = routes.map(route => route.road ? sampleProfile(route.road, controller.signal) : null)
    void Promise.all(requests).then(values => {
      if (!controller.signal.aborted) setProfiles({ routes, values, external })
    })
    return () => controller.abort()
  }, [routes, external])
  const measured = routes?.filter(r => r.roadKm != null) ?? []
  const values = profiles && profiles.routes === routes && profiles.external === external ? profiles.values : []
  const hasYard = result.fit.features.features.some(f => f.properties.role === 'substation')
  return <section className="route-candidates">
    <h4>{text('接続ルートの候補', 'Connection route candidates')[lang]}</h4>
    {result.nearestSupply && <p>{text('最寄り変電所（全電圧）','Nearest substation (any voltage)')[lang]} · {assetLabel(result.nearestSupply,'substation')[lang]} · {result.nearestSupply.km.toFixed(2)} km</p>}
    <div className="route-scroll"><table>
      <thead><tr>{headers.map(h => <th scope="col" key={h.en}>{h[lang]}</th>)}</tr></thead>
      <tbody><tr><th scope="row">{text('敷地', 'Site')[lang]}</th><td colSpan={2}>—</td><td>{lotText(result.siteLots)[lang]}</td><td colSpan={2}>—</td></tr>{routes?.map((r, i) => <tr key={r.kind}>
        <th scope="row">{r.label?.[lang]} {r.voltage ? r.voltage/1000+' kV' : ''}</th>
        <td>{r.kind === 'substation' && text('敷地境界から ','From parcel boundary: ')[lang]}{r.km.toFixed(2)} km</td>
        <td>{r.roadKm == null
          ? <>{roadMissing[lang]} · {roadReasons[r.reason ?? 'disconnected'][lang]}</>
          : `${r.roadKm.toFixed(2)} km`}</td>
        <td>{lotText(result.routeLots?.[i], true)[lang]}</td>
        <td>{r.crossings ?? (r.road ? text('水路データなし', 'No waterway data')[lang] : '—')}</td>
        <td>{r.road ? <RouteProfile profile={values[i]} lang={lang} /> : '—'}</td>
      </tr>)}</tbody>
    </table></div>
    {!routes?.length && <p>{hasYard ? text('接続候補なし', 'No eligible grid asset mapped')[lang]
      : text('受電設備を配置できません', 'No receiving yard in this layout')[lang]}</p>}
    {routes?.length === 1 && <p>{routes[0].kind === 'tap'
      ? text('66 kV以上の変電所なし', 'No mapped substation at or above 66 kV')[lang]
      : text('対象の送電線なし', 'No eligible line mapped')[lang]}</p>}
    {measured.length === 1 && <p>{text('道路沿いで算定できた候補', 'Only road route computed')[lang]} · {measured[0].label?.[lang]}</p>}
    {measured.length === 2 && <p>{measured[0].roadKm === measured[1].roadKm
      ? text('道路沿いは同じ距離です。', 'Both road routes have the same length.')[lang]
      : <>{text('道路沿いで短い候補', 'Shorter along roads')[lang]} · {result.gridEstimate?.label?.[lang]}</>}</p>}
    {routes?.length === 2 && result.routeLots?.length === 2 && result.routeLots.every(r => r.state === 'counted') && <p>{result.routeLots[0].lots === result.routeLots[1].lots
      ? text('両ルートが通る筆数は同じです。', 'Both routes cross the same number of lots.')[lang]
      : <>{text('通る筆数が少ない候補', 'Fewer lots crossed')[lang]} · {routes[result.routeLots[0].lots < result.routeLots[1].lots ? 0 : 1].label?.[lang]}</>}</p>}
    <p>{text('道路沿いのルートは、道路そのものの筆（管理者は国・県・市など）も数に含みます。', 'Road routes also count road lots, which may be managed by national, prefectural or city offices.')[lang]}</p>
    <p>{routeNote[lang]}</p>
    <p>{utilityNote[lang]}</p>
  </section>
}

export function RouteLegend({lang, candidates}: {lang: Lang; candidates: NonNullable<Evaluation['candidates']>}) {
  return <div className="map-layout-key">
    <span style={{color:'#855015'}}>┄ {text('接続ルート候補（直線）','Connection route (straight)')[lang]}</span>
    {(['substation','tap'] as const).map(kind => candidates.some(r => (r.kind ?? 'substation') === kind && r.road) && <span key={kind} style={{color:kind === 'tap' ? '#7349a5' : '#007b71'}}>━ {text('接続ルート候補（道路沿い）','Connection route (along roads)')[lang]}</span>)}
  </div>
}
