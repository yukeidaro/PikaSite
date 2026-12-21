import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { bbox, featureCollection } from '@turf/turf'
import type { FeatureCollection, Position } from 'geojson'
import type { GeoJSONSource, Map as GLMap, MapMouseEvent } from 'maplibre-gl'
import { tr } from '../i18n'
import { text, type Lang } from '../types'
import { depthRange, jstDate } from '../format'
import { ASSUMPTION_FIELDS, SCREENING } from '../config'
import { CORRIDOR, scanMap, type Candidate, type Rating } from '../engine/corridor'
import { drawnLine, railPreview, routeMap, runCorridor, type CorridorResult, type RailPreview } from '../engine/corridorData'
import { blankChoice, corridorCities, railOptions, type ScanChoice } from '../engine/corridorOptions'
import { planningSource, zoneNames } from '../engine/planningData'
import { downloadCsv, downloadFile, spreadsheet } from '../engine/deliverable'
import { Icon } from './ui'
import './corridor.css'
import type { WorkspaceSettings } from '../backend/workspaces'

const labels = {
  region: text('駅・地域', 'Station / region'), track: text('路線', 'Railway'), extent: text('対象区間', 'Stretch'),
  hamamatsu: text('浜松', 'Hamamatsu'), shizuoka: text('静岡', 'Shizuoka'), nagoya: text('名古屋', 'Nagoya'),
  shinkansen: text('東海道新幹線', 'Tokaido Shinkansen'), main: text('東海道本線（在来線）', 'Tokaido Main Line (conventional)'),
  chuo: text('中央本線（在来線）', 'Chuo Main Line (conventional)'),
  draw: text('地図で区間を描く', 'Draw a stretch on the map'),
  station: text('駅周辺', 'Near the station'), regional: text('地域内の収録区間', 'Full bundled stretch'),
  width: text('線路の片側幅（m）', 'Width on each side (m)'), minArea: text('最小面積（m²）', 'Minimum area (m²)'),
  undo: text('最後の点を取り消す', 'Undo last point'),
  drawHint: text('地図をクリックして線路に沿って点を置きます。Enterで地図の中心に追加できます。', 'Click along the track, or press Enter on the map to add its center.'),
  invalidDraw: text(`異なる点を置き、区間を ${CORRIDOR.maxDrawKm} km 以内にしてください。`, `Use distinct points and keep the stretch within ${CORRIDOR.maxDrawKm} km.`),
  start: text('スキャンする', 'Run scan'), scanning: text('沿線をスキャン中…', 'Scanning the corridor…'),
  failed: text('データを読み込めませんでした。再試行してください。', 'Could not load the data. Try again.'),
  someFailed: text('一部の洪水タイルを読み込めませんでした。', 'Some flood tiles could not be loaded.'),
  promising: text('有望', 'Promising'), review: text('要確認', 'Review'), unsuitable: text('不向き', 'Unsuitable'),
  missing: text('データ未収録', 'Data not bundled'), noCandidates: text('条件に合う候補地はありません。', 'No candidates meet these criteria.'),
  excluded: text(`住居系・浸水 ${SCREENING.severeDepthM} m 以上・最小面積未満`, `Residential zoning, flood depths ≥${SCREENING.severeDepthM} m, or below minimum area`),
  eligible: text('対象の用途地域・公表浸水区域外', 'Eligible zoning; outside published inundation zones'),
  flood: text('浸水対策を確認', 'Check flood mitigation'), elevated: text('高架の構造・離隔を確認', 'Check elevated structure and clearance'),
  proximityUnknown: text('周辺データが一部不明', 'Some nearby evidence is unknown'),
  owner: text('所有者未確認', 'Owner not checked'), elevatedTag: text('高架下・高架沿い', 'Under / next to elevated track'),
  elevatedUnknown: text('高架の有無は未確認', 'Elevated track unverified'), outside: text('公表浸水区域外', 'Outside published inundation zones'),
  unknown: text('不明・要確認', 'Unknown / confirm'), area: text('面積', 'Area'), zoning: text('用途地域', 'Zoning'),
  floodClass: text('洪水（想定最大規模）', 'Flood (maximum scenario)'), power: text('変電所まで', 'To substation'),
  residential: text('住居系用途地域まで', 'To residential zoning'), reason: text('判定理由', 'Reason'),
  sort: text('並べ替え', 'Sort by'), sortArea: text('面積が大きい順', 'Largest area'), sortRating: text('有望な順', 'Most promising'),
  sortPower: text('変電所が近い順', 'Nearest substation'), sortResidential: text('住居系から遠い順', 'Farthest from residential zoning'),
  count: text('候補地', 'Candidates'), candidate: text('候補', 'Area'), evaluation: text('区画を評価', 'Evaluate parcel'),
  vintage: text('出典・データ時点', 'Sources & vintage'), planning: text('国土数値情報 A55（2024年度）', 'MLIT A55 (FY2024)'),
  powerSource: text('変電所（OSM）', 'Substations (OSM)'), railSource: text('線路（OSM）', 'Railways (OSM)'),
  notes: text(
    `用途地域は浜松・静岡・名古屋の収録範囲のみ。距離は候補地の代表点から収録データへの概算直線距離です。高架表示はOSMで橋または地上階より上に登録された線路から ${CORRIDOR.elevationM} m 以内の重なりを示します。洪水以外の災害、地番・現況、高圧受電（2 MW未満）の可否は未確認です。`,
    `Zoning is limited to bundled coverage for Hamamatsu, Shizuoka and Nagoya. Distances are approximate straight-line distances from a representative point to bundled features. Elevated tags indicate overlap within ${CORRIDOR.elevationM} m of track mapped as a bridge or above ground level. Other hazards, parcel boundaries, current use and high-voltage intake under 2 MW are unverified.`,
  ),
}
const colors: Record<Rating | 'corridor', string> = {
  corridor: '#0369a1', promising: '#047857', review: '#b45309', unsuitable: '#b91c1c', missing: '#64748b',
}
const floodSource = 'https://disaportal.gsi.go.jp/hazardmapportal/hazardmap/copyright/opendata.html'
const osmSource = 'https://www.openstreetmap.org/copyright'
const empty = featureCollection([])
const sourceId = 'corridor-shapes', routeId = 'corridor-route'
const fillId = 'corridor-fill', outlineId = 'corridor-outline', lineId = 'corridor-line', dotId = 'corridor-start'
const parcelArea = ASSUMPTION_FIELDS.find(field => field.key === 'minAreaHa')!

type Props = {
  active: boolean; map: GLMap | null; lang: Lang; onClose: () => void
  onCandidate: (candidate: Candidate, minimumArea: number) => void
  preset?: WorkspaceSettings['corridor']
}

export default function CorridorScan({ active, map, lang, onClose, onCandidate, preset }: Props) {
  const t = (key: keyof typeof labels) => labels[key][lang]
  const [choice, setChoice] = useState(() => preset ? { ...blankChoice, city: preset.region, track: preset.line } : blankChoice)
  const [width, setWidth] = useState(String(CORRIDOR.widthM))
  const [minimum, setMinimum] = useState(String(CORRIDOR.minAreaM2))
  const [loaded, setLoaded] = useState<{ key: string; preview?: RailPreview; error?: string }>()
  const [result, setResult] = useState<CorridorResult>()
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [retry, setRetry] = useState(0)
  const [sort, setSort] = useState('sortArea')
  const scan = useRef<AbortController | null>(null)
  const { city, track, regional, points } = choice
  const key = `${city}/${track}/${regional}/${retry}`
  const preview = loaded?.key === key ? loaded.preview : undefined
  const previewError = loaded?.key === key ? loaded.error : undefined
  const drawing = track === 'draw'
  const usableDrawnLine = drawing && drawnLine(points)
  const candidates = useMemo(() => [...(result?.candidates ?? [])].sort((a, b) => {
    const byArea = b.areaM2 - a.areaM2
    if (sort === 'sortRating') return Number(a.rating === 'review') - Number(b.rating === 'review') || byArea
    if (sort === 'sortPower') return (a.powerM ?? Infinity) - (b.powerM ?? Infinity) || byArea
    if (sort === 'sortResidential') return (b.residentialM ?? -1) - (a.residentialM ?? -1) || byArea
    return byArea
  }), [result, sort])
  const areaFormat = new Intl.NumberFormat(lang, { maximumFractionDigits: 0 })
  const distance = (metres: number | null) => metres === null ? t('unknown') : `${areaFormat.format(metres)} m`
  const depth = (candidate: Candidate) => candidate.flood ? depthRange(candidate.flood.lower, candidate.flood.upper, lang) : t('outside')
  const dateRange = (dates: string[]) => [...new Set(dates.map(date => jstDate(date, lang)))].filter((_, i, list) => i === 0 || i === list.length - 1).join(' – ')
  const reset = () => {
    scan.current?.abort()
    setBusy(false); setResult(undefined); setError(undefined)
  }
  const change = (patch: Partial<ScanChoice>) => { reset(); setChoice(previous => ({ ...previous, ...patch })) }
  const close = () => {
    if (busy) { scan.current?.abort(); setBusy(false) }
    onClose()
  }
  useEffect(() => {
    if (!active) return
    return () => scan.current?.abort()
  }, [active])
  useEffect(() => {
    if (!active) return
    let current = true
    void railPreview({ city, track, regional, points: [] }).then(value => {
      if (current) setLoaded({ key, preview: value })
    }, error => {
      if (current) setLoaded({ key, error: String(error) })
    })
    return () => { current = false }
  }, [active, city, track, regional, key])

  const addPoint = useEffectEvent((point: Position) => {
    if (busy || !drawing) return
    change({ points: [...points, point] })
  })
  const clickMap = useEffectEvent((event: MapMouseEvent) => {
    const hit = map?.queryRenderedFeatures(event.point, { layers: [fillId] })
      .find(feature => typeof feature.properties.id === 'number')
    const candidate = result?.candidates.find(candidate => candidate.id === hit?.properties.id)
    if (candidate) onCandidate(candidate, Number(minimum))
    else addPoint([event.lngLat.lng, event.lngLat.lat])
  })
  useEffect(() => {
    if (!active || !map) return
    map.addSource(sourceId, { type: 'geojson', data: empty, tolerance: 0, maxzoom: 17 })
    map.addSource(routeId, { type: 'geojson', data: empty })
    map.addLayer({ id: fillId, type: 'fill', source: sourceId, filter: ['!=', ['get', 'rating'], 'corridor'], paint: {
      'fill-color': ['match', ['get', 'rating'], 'promising', colors.promising, 'review', colors.review, 'unsuitable', colors.unsuitable, colors.missing],
      'fill-opacity': ['match', ['get', 'rating'], 'missing', .28, 'unsuitable', .34, .6],
    } })
    map.addLayer({ id: outlineId, type: 'line', source: sourceId, filter: ['==', ['get', 'rating'], 'corridor'],
      paint: { 'line-color': colors.corridor, 'line-width': 2, 'line-dasharray': [3, 2] } })
    map.addLayer({ id: lineId, type: 'line', source: routeId, paint: { 'line-color': colors.corridor, 'line-width': 2, 'line-opacity': .85 } })
    map.addLayer({ id: dotId, type: 'circle', source: routeId, filter: ['==', ['geometry-type'], 'Point'],
      paint: { 'circle-color': colors.corridor, 'circle-radius': 4 } })
    const click = (event: MapMouseEvent) => clickMap(event)
    let removed = false
    const remove = () => { removed = true }
    const canvas = map.getCanvas()
    const keydown = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || !drawing) return
      event.preventDefault()
      const center = map.getCenter()
      addPoint([center.lng, center.lat])
    }
    canvas.addEventListener('keydown', keydown)
    map.on('click', click)
    map.on('remove', remove)
    return () => {
      canvas.removeEventListener('keydown', keydown)
      map.off('click', click)
      map.off('remove', remove)
      if (removed) return
      for (const id of [dotId, lineId, outlineId, fillId]) if (map.getLayer(id)) map.removeLayer(id)
      for (const id of [routeId, sourceId]) if (map.getSource(id)) map.removeSource(id)
    }
  }, [active, map, drawing])
  useEffect(() => {
    if (!active || !map) return
    map.getSource<GeoJSONSource>(routeId)?.setData(routeMap(preview?.lines ?? [], drawing ? points : []))
    map.getSource<GeoJSONSource>(sourceId)?.setData(result ? scanMap(result) : empty)
  }, [active, map, drawing, points, preview, result])

  const focus = (data: FeatureCollection | CorridorResult['corridor']) => {
    if (!map) return
    const [w, s, e, n] = bbox(data)
    map.stop().fitBounds([[w, s], [e, n]], { padding: 45, duration: 0, maxZoom: !drawing && regional ? 11.2 : 15.1, pitch: 0, bearing: 0 })
  }
  const frameChoice = useEffectEvent(() => {
    if (!active || !map || !preview) return
    if (result) focus(result.corridor)
    else if (preview.lines.length) focus(featureCollection(preview.lines))
    else map.stop().jumpTo({ center: preview.region.center, zoom: 14, pitch: 0, bearing: 0 })
  })
  useEffect(() => { frameChoice() }, [active, map, preview])
  useEffect(() => {
    if (!active || !map || !drawing) return
    const canvas = map.getCanvas()
    canvas.style.cursor = 'crosshair'
    return () => { canvas.style.cursor = '' }
  }, [active, map, drawing])

  async function start() {
    if (!preview || drawing && !usableDrawnLine) return
    reset()
    const request = new AbortController()
    scan.current = request
    setBusy(true)
    try {
      await new Promise(resolve => setTimeout(resolve, 0))
      const next = await runCorridor(choice, preview, Number(width), Number(minimum), request.signal)
      if (request.signal.aborted) return
      setResult(next); focus(next.corridor)
    } catch (error) {
      if (!request.signal.aborted) setError(String(error))
    } finally {
      if (scan.current === request) setBusy(false)
    }
  }

  function exportCandidates(format: 'csv' | 'geojson') {
    if (!result) return
    const metadata = {
      width_m_each_side: Number(width), minimum_area_m2: Number(minimum), excluded_flood_depth_m: SCREENING.severeDepthM,
      zoning_source: planningSource, zoning_vintage: 'FY2024', flood_source: floodSource, flood_retrieved_dates: result.floodDates,
      osm_source: result.railSource, rail_retrieved_at: result.railDate, osm_base: result.osmBase,
      power_retrieved_at: result.powerDate ?? null, missing_fraction: result.missingShare,
    }
    if (format === 'geojson') {
      downloadFile(JSON.stringify({ type: 'FeatureCollection', metadata, features: candidates.map(candidate => ({
        ...candidate.polygon,
        properties: { id: candidate.id, area_m2: candidate.areaM2, zoning_code_a29: candidate.zone, zoning: zoneNames[candidate.zone][lang],
          flood_class: depth(candidate), flood_band_m: candidate.flood,
          elevated_osm_proximity: candidate.elevated === null ? 'unknown' : candidate.elevated ? 'tagged' : 'not_tagged', substation_m: candidate.powerM,
          residential_zone_m: candidate.residentialM, rating: candidate.rating, reason: t(candidate.reason), owner_checked: false, ownership: t('owner') },
      })) }), 'corridor-candidates.geojson', 'application/geo+json')
    } else {
      downloadCsv(spreadsheet([
        [t('candidate'), `${t('area')} (m²)`, t('zoning'), t('floodClass'), `${t('power')} (m)`, `${t('residential')} (m)`, t('elevatedTag'), t('reason'), t('owner'), t('vintage')],
        ...candidates.map(candidate => [String(candidate.id), candidate.areaM2.toFixed(1), zoneNames[candidate.zone][lang], depth(candidate),
          candidate.powerM?.toFixed(1) ?? t('unknown'), candidate.residentialM?.toFixed(1) ?? t('unknown'),
          candidate.elevated ? t('elevatedTag') : candidate.elevated === null ? t('elevatedUnknown') : '',
          `${t(candidate.rating)}: ${t(candidate.reason)}`, t('owner'), JSON.stringify(metadata)]),
      ]), 'corridor-candidates.csv')
    }
  }

  if (!active) return null
  const failure = error ?? previewError
  const fraction = result && (result.missingShare < .001 ? '<0.1' : (result.missingShare * 100).toFixed(1))
  return <aside className="evaluation-panel corridor-panel" aria-label={tr('corridorScan', lang)}>
    <header><h2>{tr('corridorScan', lang)}</h2><button className="icon-button" aria-label={tr('close', lang)} onClick={close}><Icon name="close" size={17} /></button></header>
    <form onSubmit={event => { event.preventDefault(); void start() }} className="corridor-form">
      <label>{t('region')}<select value={city} onChange={event => {
        const city = corridorCities.find(id => id === event.target.value)
        if (city) change({ city, track: railOptions(city).includes(track) ? track : 'shinkansen', points: [] })
      }}>
        {corridorCities.map(city => <option key={city} value={city}>{t(city)}</option>)}
      </select></label>
      <label>{t('track')}<select value={track} onChange={event => {
        const track = railOptions(city).find(track => track === event.target.value)
        if (track) change({ track, points: [] })
      }}>{railOptions(city).map(track => <option key={track} value={track}>{t(track)}</option>)}</select></label>
      {!drawing && <label className="corridor-wide">{t('extent')}<select value={regional ? 'regional' : 'station'} onChange={event => change({ regional: event.target.value === 'regional' })}>
        <option value="station">{t('station')}</option><option value="regional">{t('regional')}</option>
      </select></label>}
      <label>{t('width')}<input type="number" min="1" max={CORRIDOR.maxWidthM} step="1" value={width} required onChange={event => { reset(); setWidth(event.target.value) }} /></label>
      <label>{t('minArea')}<input type="number" min={parcelArea.min * 10000} max={parcelArea.max * 10000} step="1" value={minimum} required onChange={event => { reset(); setMinimum(event.target.value) }} /></label>
      {drawing && <div className="corridor-wide corridor-draw"><p>{t(points.length >= 2 && !usableDrawnLine ? 'invalidDraw' : 'drawHint')}</p>
        <button type="button" className="text-button" disabled={!points.length || busy} onClick={() => change({ points: points.slice(0, -1) })}>{t('undo')}</button>
      </div>}
      <button type="submit" className="button primary corridor-wide" aria-live="polite" disabled={busy || !map || !preview || drawing && !usableDrawnLine}>{t(busy ? 'scanning' : 'start')}</button>
    </form>
    {failure && <div className="corridor-error" role="alert">{t('failed')} <button type="button" className="text-button" onClick={() => { setError(undefined); setRetry(value => value + 1) }}>{tr('retry', lang)}</button>
      <details><summary>{tr('dataSources', lang)}</summary>{failure}</details>
    </div>}
    {result && <section className="corridor-results" aria-label={t('count')} data-testid="corridor-results">
      <div className="corridor-legend">
        {(['promising', 'review', 'unsuitable', 'missing'] as const).map(rating =>
          <span key={rating} title={rating === 'unsuitable' ? t('excluded') : undefined}><i style={{ background: colors[rating] }} />{t(rating)}</span>)}
      </div>
      {result.missingShare > 0 && <p data-testid="corridor-missing" role="status">{t('missing')} · {fraction}%</p>}
      {!!result.badTiles && <p role="status">{t('someFailed')}</p>}
      <details className="corridor-sources">
        <summary>{t('vintage')} · {t('planning')}</summary>
        <a href={planningSource} target="_blank" rel="noreferrer">{t('planning')}</a>
        <a href={result.railSource} target="_blank" rel="noreferrer">{t('railSource')} · {jstDate(result.railDate, lang)}</a>
        <a href={floodSource} target="_blank" rel="noreferrer">{t('floodClass')} · {dateRange(result.floodDates) || t('missing')}</a>
        <a href={osmSource} target="_blank" rel="noreferrer">{t('powerSource')} · {result.powerDate ? jstDate(result.powerDate, lang) : t('unknown')}</a>
        <p>{t('notes')}</p>
      </details>
      {candidates.length > 0 ? <>
        <div className="corridor-list-tools">
          <strong>{t('count')} {candidates.length}</strong>
          <select aria-label={t('sort')} value={sort} onChange={event => setSort(event.target.value)}>
            {(['sortArea', 'sortRating', 'sortPower', 'sortResidential'] as const).map(sort => <option key={sort} value={sort}>{t(sort)}</option>)}
          </select>
        </div>
        <div className="corridor-export">
          <button className="button secondary" onClick={() => exportCandidates('csv')}>CSV</button>
          <button className="button secondary" onClick={() => exportCandidates('geojson')}>GeoJSON</button>
        </div>
        <ul className="corridor-list">{candidates.map(candidate => <li key={candidate.id}>
          <button className="corridor-candidate" data-testid="corridor-candidate" onClick={() => onCandidate(candidate, Number(minimum))} title={t('evaluation')}>
            <span className="corridor-title"><strong>{zoneNames[candidate.zone][lang]}</strong><b className={candidate.rating}>{t(candidate.rating)}</b></span>
            <span>{areaFormat.format(candidate.areaM2)} m² · {depth(candidate)}</span>
            <span>{t('power')} {distance(candidate.powerM)} / {t('residential')} {distance(candidate.residentialM)}</span>
            <span>{t(candidate.reason)}{candidate.elevated ? ` · ${t('elevatedTag')}` : candidate.elevated === null ? ` · ${t('elevatedUnknown')}` : ''}</span>
            <span>{t('owner')} <Icon name="arrow" size={15} /></span>
          </button>
        </li>)}</ul>
      </> : result.missingShare < .999 && <p role="status">{t('noCandidates')}</p>}
    </section>}
  </aside>
}
