import { bbox, pointOnFeature } from '@turf/turf'
import type { Feature, LineString, Polygon, Position } from 'geojson'
import { dataUrl, worldPixel } from '../data'
import { depthRange, jstDate } from '../format'
import { VERDICTS } from '../i18n'
import type { Lang, TileManifest } from '../types'
import type { Candidate, Substation } from './corridor'
import type { CorridorResult } from './corridorData'
import { zoneNames } from './planningData'
import type { Proposal } from './corridorProposal'
import { PROPOSAL, scanConstraints, weightsFor } from './corridorRank'
import type { TranslateCorridor } from './corridorCopy'
import { summaryRows, type CorridorSummary } from './corridorDisclosure'
import printStyleUrl from '../components/corridorPrint.css?url&no-inline'

type Copy = (key: Parameters<TranslateCorridor>[0]) => string
export const useLabels = { parking: 'parking', built: 'built', unknown: 'undetermined' } as const
const pointLabels = {
  railway: 'railway', vacancy: 'vacancy', hazards: 'hazards', power: 'powerPoint', homes: 'homes', road: 'road', area: 'areaPoint', zoning: 'zoning',
  photo: 'photoPoint',
} as const
export const photoHint = (land: NonNullable<Candidate['openLand']>, t: Copy) =>
  t(land.aerial.suggestsStorage ? 'storageYard' : land.aerial.suggestsStructures === null ? 'noPhotoSignal' : land.aerial.suggestsInUse ? 'inUseHint' : land.aerial.suggestsStructures ? 'structureHint'
    : land.aerial.suggestsBare ? 'bareHint' : 'noStructureHint')
export function substationLabel(station: Substation | null, t: Copy) {
  if (!station) return t('unknown')
  const { id, name, voltages } = station
  return [name, `OSM ${id}`, voltages.length ? `${voltages.map(v => v / 1000).join(' / ')} kV` : t('stationVoltage')].filter(Boolean).join(' · ')
}

export function constraintLabels(candidate: Candidate, p: Proposal | undefined, lang: Lang, t: Copy) {
  return (p?.rank.constraints ?? scanConstraints(candidate)).map(code => {
    if (code === 'residentialZoning' || code === 'trafficOnly' || code === 'publicPlan') return t(code)
    const hazard = p?.hazards.find(h => h?.id === code)
    const name = code === 'liquefaction' ? t(code) : hazard?.label?.[lang]
    const inundation = code === 'flood' || code === 'surge' || code === 'tsunami'
    const share = hazard?.material == null ? '' : (hazard.material * 100).toLocaleString(lang, { maximumFractionDigits: 1 }) + '%'
    return [name, inundation ? `≥${PROPOSAL.materialInundationDepthM} m` : hazard?.pl != null ? `${t('maximumPl')} ${hazard.pl}` : '',
      hazard?.pl != null && share ? `PL>${PROPOSAL.liquefactionPl}: ${share}` : share].filter(Boolean).join(' · ')
  })
}
export function breakdown({ candidate, proposal }: Pick<RankedProposal, 'candidate' | 'proposal'>, t: Copy) {
  const weights = weightsFor(candidate)
  return (Object.keys(pointLabels) as (keyof typeof pointLabels)[]).filter(key => weights[key] > 0)
    .map(key => `${t(candidate.openLand && key === 'vacancy' ? 'openType' : pointLabels[key])} ${proposal.rank.points[key]}/${weights[key]}`).join(' · ')
}
export const zoneLabel = (candidate: Candidate, lang: Lang, t: Copy) => (candidate.zone === null ? undefined : zoneNames[candidate.zone]?.[lang]) ?? t('unknown')
export const floodLabel = (candidate: Candidate, lang: Lang, t: Copy) => [
  candidate.flood ? depthRange(candidate.flood.lower, candidate.flood.upper, lang) : t(candidate.floodKnown >= .999 ? 'outside' : 'unknown'),
  candidate.flood && candidate.floodKnown < .999 ? t('partialCoverage') : '',
].filter(Boolean).join(' · ')
export type RankedProposal = { candidate: Candidate; proposal: Proposal; rank: number }
export type SheetRow = { candidate: Candidate; proposal?: Proposal; rank: number | null }
const html = (value: string | number) => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)

const photoZoom = 14
let photos: Promise<TileManifest> | undefined
const dataImages = new Map<string, Promise<string | null>>()
async function aerial(candidate: Candidate, site: Feature<Polygon>) {
  let tile = candidate.openLand?.thumbnail
  if (!tile) {
    const [x, y] = worldPixel(pointOnFeature(site).geometry.coordinates, photoZoom).map(p => Math.floor(p / 256))
    const manifest = await (photos ??= fetch(dataUrl('corridor/photos.json'), { signal: AbortSignal.timeout(5000) }).then(response => {
      if (!response.ok) throw new Error(`GSI thumbnail manifest HTTP ${response.status}`)
      return response.json() as Promise<TileManifest>
    }).catch(error => { photos = undefined; throw error }))
    const record = manifest.tiles[`seamlessphoto/${photoZoom}/${x}/${y}`]
    if (record?.path) tile = { ...record, path: record.path }
  }
  if (!tile?.path) return null
  const key = tile.path
  if (!dataImages.has(key)) dataImages.set(key, fetch(dataUrl(key), { signal: AbortSignal.timeout(5000) }).then(async response => {
    if (!response.ok) throw new Error(`GSI thumbnail HTTP ${response.status}`)
    const blob = await response.blob()
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(reader.error)
      reader.readAsDataURL(blob)
    })
  }).catch(error => { dataImages.delete(key); throw error }))
  const image = await dataImages.get(key)
  return { image, retrievedAt: tile.retrievedAt, source: tile.url }
}

function miniMap(site: Feature<Polygon>, lines: Feature<LineString>[], t: Copy) {
  const [w, s, e, n] = bbox(site)
  const cos = Math.cos((s + n) / 2 * Math.PI / 180)
  const k = Math.min(360 / Math.max(.0001, (e - w) * cos), 200 / Math.max(.0001, n - s)) * .86
  const path = (points: Position[]) => points.map(([x, y], i) =>
    `${i ? 'L' : 'M'}${(180 + (x - (w + e) / 2) * cos * k).toFixed(1)} ${(100 - (y - (s + n) / 2) * k).toFixed(1)}`).join('')
  const near = lines.filter(line => {
    const [x, y, x2, y2] = bbox(line)
    return x <= e + .004 && x2 >= w - .004 && y <= n + .004 && y2 >= s - .004
  })
  return `<svg viewBox="0 0 360 200" role="img" aria-label="${t('outline')}">
    <path fill="#e0f2fe" fill-rule="evenodd" stroke="#0369a1" stroke-width="2" d="${site.geometry.coordinates.map(ring => path(ring) + 'Z').join('')}"/>
    <path fill="none" stroke="#334155" stroke-width="2" d="${near.map(line => path(line.geometry.coordinates)).join('')}"/>
    <text x="10" y="18" font-size="11">↑ N</text><text x="10" y="191" font-size="10">${t('legend')}</text></svg>`
}

function details(candidate: Candidate, p: Proposal, lang: Lang, t: Copy) {
  const unknown = t('unknown')
  const number = (x: number | null | undefined, unit = '') => x == null ? unknown
    : `${x.toLocaleString(lang, { maximumFractionDigits: 1 })}${unit}`
  const fraction = (x: number | null) => number(x === null ? null : x * 100, '%')
  const habitats = [...p.hazards].map(h => h?.label && h.value
    ? `${h.label[lang]}: ${h.value[lang]}`
    : `${t('liquefaction')}: ${h?.pl == null ? unknown : `${h.value?.[lang]} · ${t('assessed')} ${fraction(h.known)}`}`)
  const evidence = p.power
  const width = p.road?.widthM != null ? number(p.road.widthM, ' m') : p.frontage?.width?.[lang] ?? unknown
  return [
    [t('source'), [t(candidate.source === 'railway' ? 'railwayLand' : candidate.openLand ? 'openMode' : 'cut'),
      ...(candidate.openLand ? [t(candidate.openLand.type)] : []), ...(candidate.openLand?.attachedParking ? [t('attachedParking')] : []),
      ...(candidate.openLand?.freightYard ? [t('freightYard')] : []),
      ...(candidate.readjustment ? [t('readjustment')] : [])].join(' · ')],
    [t('areaZone'), `${number(candidate.areaM2, ' m²')} · ${zoneLabel(candidate, lang, t)} · ${p.center.map(x => x.toFixed(5)).join(', ')}`],
    [t('use'), `${t(useLabels[p.land.currentUse])} · ${t('buildings')} ${fraction(p.land.buildingShare)} · ${t('parking')} ${fraction(p.land.parkingShare)} · ${t('traffic')} ${fraction(p.land.roadTrackShare)}`],
    [t('contiguous'), `${t('buildingFree')} ${number(p.land.buildingFreeM2, ' m²')} · ${t('clear')} ${number(p.land.clearM2, ' m²')}`],
    [t('registry'), p.registry.areaM2 === null ? unknown : `${t('overlap')} ${number(p.registry.areaM2, ' m²')} · ${p.registry.snap ? `${t('snap')} ${number(p.mappedAreaM2, ' m²')} · ` : ''}${p.registry.ids.length} ${t('lots')}: ${p.registry.ids.slice(0, 5).join(', ')}${p.registry.ids.length > 5 ? t('moreLots') : ''}`],
    [t('hazards'), [floodLabel(candidate, lang, t), ...habitats].join(' / ')],
    [t('intake'), `${t('scenario')} ${PROPOSAL.receivingKw} kW / ${evidence.indicative.map(v => v / 1000).join(' / ')} kV · ${t('power')} ${number(evidence.straightKm, ' km')} · ${substationLabel(candidate.substation, t)} · ${t('fit')} ${t(evidence.voltageMatches == null ? 'unknown' : evidence.voltageMatches ? 'match' : 'mismatch')} · ${t('route')} ${number(evidence.roadKm, ' km')}`],
    [t('traction'), candidate.traction ? `${number(candidate.traction.km, ' km')} · ${substationLabel(candidate.traction, t)}` : unknown],
    [t('surroundings'), `${t('home')} ${number(p.homeM, ' m')} · ${t('zoneDistance')} ${number(p.residentialZoneM, ' m')} · ${t('road')} ${number(p.road?.distanceM, ' m')} · ${t('roadWidth')} ${width}`],
    [t('assessment'), `${p.evaluation.score}/100 · ${VERDICTS[p.evaluation.verdict][lang]}`],
    ...(p.rank.constraints.length ? [[t('constraints'), constraintLabels(candidate, p, lang, t).join(' / ')]] : []),
  ]
}

export async function proposalHtml(rows: SheetRow[], scan: CorridorResult, lang: Lang, context: string, combined: boolean, t: Copy, summary?: CorridorSummary) {
  const response = await fetch(printStyleUrl, { headers: { Accept: 'text/css' }, signal: AbortSignal.timeout(5000) })
  if (!response.ok) throw new Error(`Print style HTTP ${response.status}`)
  const style = await response.text()
  const unknown = t('unknown')
  const sheets = await Promise.all(rows.map(async row => {
    const { candidate, proposal: p, rank } = row
    const site = p?.site ?? candidate.polygon
    const photo = await aerial(candidate, site).catch(error => { console.warn('Corridor aerial:', error); return null })
    const rankTitle = `${rank === null ? t('clusterMember') : `${t('rank')} ${rank}`} · ${t('candidate')} ${candidate.id}`
    const fields = p ? details(candidate, p, lang, t) : [
      [t('areaZone'), `${Math.round(candidate.areaM2).toLocaleString(lang)} m² · ${zoneLabel(candidate, lang, t)}`],
      [t('floodClass'), floodLabel(candidate, lang, t)],
      [t('assessment'), unknown],
    ]
    const facts = fields.map(([key, value]) => `<tr><th>${html(key)}</th><td>${html(value)}</td></tr>`).join('')
    const { buildings, screening } = scan.openSources ?? {}
    const sources = [...new Map([
      ['https://www.openstreetmap.org/copyright', scan.current?.retrievedAt ?? scan.railDate],
      ...(scan.powerResource && scan.powerDate ? [[scan.powerResource, scan.powerDate]] : []),
      ['https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-A55-2024.html', 'FY2024'],
      ...Object.values(screening ?? {}).map(({ source, retrievedAt }) => [source, retrievedAt]),
      ...(p?.hazards.flatMap(h => h?.source ? [[h.source, h.retrievedAt]] : []) ?? []),
      ...(p?.registry.sources ?? []), ...(photo ? [[photo.source, photo.retrievedAt]] : []),
    ].map(([url, date]) => [url, date])).entries()]
    return `<article class="sheet"><h1>${html(rankTitle)}</h1><p>${html(context)}${p ? ` · ${t('score')} ${p.rank.score}/100 · ${t('confidence')} ${p.rank.confidence}%` : ''}</p>
      <div class="maps">${miniMap(site, scan.lines, t)}<figure>${photo?.image ? `<img src="${photo.image}" alt="${t('photoAlt')}">` : `<p>${unknown}</p>`}<figcaption>${t('photoSource')}${candidate.openLand ? ` · ${photoHint(candidate.openLand, t)}` : ''}</figcaption></figure></div>
      <table>${facts}</table>${p ? `<h2>${t('breakdown')}</h2><p>${html(breakdown({ candidate, proposal: p }, t))}</p>` : ''}
      <h2>${t('unconfirmed')}</h2><p>${t('limits')}</p><p>${t('safety')}</p>
      <footer>${t('sheetSources')}: ${sources.map(([url, date], i) => `<a href="${html(url)}">${i + 1} · ${html(date?.startsWith('20') && date.length > 4 ? jstDate(date, lang) : date || unknown)}</a>`).join(' / ')}${buildings
        ? ` / <a href="${html(buildings.source)}">${t('gsiBuildings')} · ${html(jstDate(buildings.retrievedAt, lang))}</a>` : ''}${(candidate.publicPlans ?? []).map(plan =>
        ` / <a href="${html(plan.source)}">${t(plan.status)} · ${plan.publishedOn}</a>`).join('')}</footer></article>`
  }))
  const aggregate = summary ? `<h2>${t('scanSummary')}</h2><table>${summaryRows(summary, lang, t)
    .map(([label, value]) => `<tr><th>${html(label)}</th><td>${html(value)}</td></tr>`).join('')}</table>` : ''
  const cover = combined || summary ? `<article class="sheet cover"><h1>${t('sheetTitle')}</h1><p>${html(context)} · ${rows.length} ${t('item')}</p>${aggregate}${rows.length ? `<table>
    <tr><th>${t('rankArea')}</th><th>${t('zoning')}</th><th>${t('area')}</th><th>${t('scoreConfidence')}</th></tr>
    ${rows.map(({ candidate, proposal: p, rank }) => `<tr><td>${rank ?? t('clusterMember')} / ${candidate.id}${candidate.source === 'railway' ? ` · ${t('railway')}` : ''}</td><td>${html(zoneLabel(candidate, lang, t))}</td><td>${Math.round(candidate.areaM2).toLocaleString(lang)} m²</td><td>${p ? `${p.rank.score}/100 · ${p.rank.confidence}%${p.rank.constraints.length ? ` · ${t('constraints')}` : ''}` : unknown}</td></tr>`).join('')}</table>` : ''}<p>${t('limits')}</p></article>` : ''
  return `<!doctype html><html lang="${lang}"><meta charset="utf-8"><title>${t('sheetTitle')}</title><style>${style}</style><body>${cover}${sheets.join('')}</body></html>`
}
