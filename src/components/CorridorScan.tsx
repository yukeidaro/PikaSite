import { use, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { bbox, featureCollection } from '@turf/turf'
import type { FeatureCollection, Position } from 'geojson'
import type { GeoJSONSource, Map as GLMap, MapMouseEvent } from 'maplibre-gl'
import { tr } from '../i18n'
import { dataUrl } from '../data'
import type { Lang } from '../types'
import { jstDate } from '../format'
import { ASSUMPTION_FIELDS, SCREENING } from '../config'
import { CORRIDOR, scanMap, type Candidate, type Rating } from '../engine/corridor'
import { CLUSTER_GAP_M, clusterOpenLand } from '../engine/corridorClusters'
import { drawnLine, loadCorridorMunicipalities, railPreview, routeMap, runCorridor, type CorridorResult, type RailPreview } from '../engine/corridorData'
import { candidateMunicipality, disclosedIds, onlyDisclosed, previewMap, sizeBand, summarizeCorridor, summaryRows, type Municipality } from '../engine/corridorDisclosure'
import { blankChoice, corridorCities, railOptions, type ScanChoice } from '../engine/corridorOptions'
import { planningSource } from '../engine/planningData'
import { downloadCsv, downloadFile, spreadsheet } from '../engine/deliverable'
import { PROPOSAL, compareReuse, reuseTier, scanConstraints, shortlistOrder } from '../engine/corridorRank'
import type { Proposal } from '../engine/corridorProposal'
import { breakdown, constraintLabels, floodLabel, photoHint, proposalHtml, substationLabel, useLabels, zoneLabel, type RankedProposal, type SheetRow } from '../engine/corridorSheet'
import { loadCorridorCopy, type TranslateCorridor } from '../engine/corridorCopy'
import { proposalWorker } from '../engine/corridorWorkerClient'
import { Icon } from './ui'
import './corridor.css'
import type { WorkspaceSettings } from '../backend/workspaces'

const labels = loadCorridorCopy()
const colors: Record<Rating | 'corridor', string> = {
  corridor: '#0369a1', promising: '#047857', review: '#b45309', unsuitable: '#b91c1c', missing: '#64748b',
}
const floodSource = 'https://disaportal.gsi.go.jp/hazardmapportal/hazardmap/copyright/opendata.html'
const osmSource = 'https://www.openstreetmap.org/copyright'
const empty = featureCollection([])
const sourceId = 'corridor-shapes', routeId = 'corridor-route'
const fillId = 'corridor-fill', outlineId = 'corridor-outline', lineId = 'corridor-line', dotId = 'corridor-start'
const lockedId = 'corridor-locked'
const parcelArea = ASSUMPTION_FIELDS.find(field => field.key === 'minAreaHa')!
const shortlist = (result: CorridorResult, count: number) => [...result.candidates].sort(shortlistOrder).slice(0, count)

function rankProposals(proposals: Proposal[], result?: CorridorResult) {
  const byId = new Map(result?.candidates.map(candidate => [candidate.id, candidate]))
  return proposals.flatMap(proposal => {
    const candidate = byId.get(proposal.id)
    return candidate ? [{ candidate, proposal }] : []
  }).sort((a, b) => compareReuse(a.candidate, b.candidate) || Number(!!a.proposal.rank.constraints.length) - Number(!!b.proposal.rank.constraints.length)
    || b.proposal.rank.score - a.proposal.rank.score
    || b.proposal.rank.confidence - a.proposal.rank.confidence || shortlistOrder(a.candidate, b.candidate))
    .map((row, i): RankedProposal => ({ ...row, rank: i + 1 }))
}

type Props = {
  active: boolean; map: GLMap | null; lang: Lang; external: boolean; onClose: () => void
  onCandidate: (candidate: Candidate, minimumArea: number, registryBoundary: boolean) => void
  preset?: WorkspaceSettings['corridor']
  previewTopN?: number
}

export default function CorridorScan({ active, map, lang, external, onClose, onCandidate, preset, previewTopN }: Props) {
  const limited = previewTopN !== undefined
  const copy = use(labels)
  const t = (key: Parameters<TranslateCorridor>[0], value?: number) => copy(key, lang, value)
  const [choice, setChoice] = useState(() => preset ? { ...blankChoice, city: preset.region, track: preset.line } : blankChoice)
  const [width, setWidth] = useState(String(CORRIDOR.widthM))
  const [minimum, setMinimum] = useState(String(CORRIDOR.minAreaM2))
  const [blocks, setBlocks] = useState(false)
  const [loaded, setLoaded] = useState<{ key: string; preview?: RailPreview; error?: string }>()
  const [result, setResult] = useState<CorridorResult>()
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [retry, setRetry] = useState(0)
  const [sort, setSort] = useState('rank')
  const [count, setCount] = useState(String(PROPOSAL.shortlist))
  const [proposals, setProposals] = useState<Proposal[]>([])
  const [associated, setAssociated] = useState<Proposal[]>([])
  const [municipalities, setMunicipalities] = useState<Municipality[]>([])
  const [progress, setProgress] = useState<{ done: number; total: number }>()
  const [assessmentErrors, setAssessmentErrors] = useState<string[]>([])
  const [sheetBusy, setSheetBusy] = useState(false)
  const scan = useRef<AbortController | null>(null)
  const assess = useRef<AbortController | null>(null)
  const { city, track, regional, points } = choice
  const key = `${city}/${track}/${regional}/${retry}`
  const preview = loaded?.key === key ? loaded.preview : undefined
  const previewError = loaded?.key === key ? loaded.error : undefined
  const drawing = track === 'draw'
  const usableDrawnLine = drawing && drawnLine(points)
  const ranked = useMemo(() => rankProposals(proposals, result), [proposals, result])
  const rankedById = useMemo(() => new Map(ranked.map(row => [row.candidate.id, row])), [ranked])
  const candidates = useMemo(() => [...(result?.candidates ?? [])].sort((a, b) => {
    const byArea = b.areaM2 - a.areaM2
    if (sort === 'rank') return (rankedById.get(a.id)?.rank ?? Infinity) - (rankedById.get(b.id)?.rank ?? Infinity) || shortlistOrder(a, b)
    if (sort === 'sortRating') return Number(a.rating === 'review') - Number(b.rating === 'review') || byArea
    if (sort === 'sortPower') return (a.substation?.km ?? Infinity) - (b.substation?.km ?? Infinity) || byArea
    if (sort === 'sortResidential') return (b.residentialM ?? -1) - (a.residentialM ?? -1) || byArea
    return byArea
  }), [result, sort, rankedById])
  const clusters = useMemo(() => clusterOpenLand(result?.candidates ?? []), [result])
  const visibleIds = useMemo(() => previewTopN === undefined ? undefined : disclosedIds(ranked, clusters, previewTopN), [ranked, clusters, previewTopN])
  const disclosed = useMemo(() => onlyDisclosed(candidates, visibleIds), [candidates, visibleIds])
  const locked = useMemo(() => visibleIds ? (result?.candidates.filter(candidate => !visibleIds.has(candidate.id)) ?? []) : [], [result, visibleIds])
  const lockedLocality = useMemo(() => new Map(locked.map(candidate => [candidate.id, municipalities.length ? candidateMunicipality(candidate, municipalities) : undefined])), [locked, municipalities])
  const summary = useMemo(() => limited && result ? summarizeCorridor(result, clusters, !blocks && !!result.openSources) : undefined, [limited, result, clusters, blocks])
  const sheets = useMemo(() => {
    if (!limited) return ranked
    const additional = new Map(associated.map(proposal => [proposal.id, proposal]))
    return disclosed.map((candidate): SheetRow => rankedById.get(candidate.id) ?? { candidate, proposal: additional.get(candidate.id), rank: null })
  }, [limited, ranked, rankedById, associated, disclosed])
  const sheetById = useMemo(() => new Map(sheets.map(row => [row.candidate.id, row])), [sheets])
  const candidateGroups = useMemo(() => {
    const groups = new Map<number, Candidate[]>()
    for (const candidate of disclosed) {
      const key = clusters.get(candidate.id) ?? candidate.id
      const group = groups.get(key) ?? []
      group.push(candidate)
      groups.set(key, group)
    }
    return [...groups]
  }, [disclosed, clusters])
  const areaFormat = new Intl.NumberFormat(lang, { maximumFractionDigits: 0 })
  const distance = (metres: number | null) => metres === null ? t('unknown') : `${areaFormat.format(metres)} m`
  const depth = (candidate: Candidate) => floodLabel(candidate, lang, t)
  const dateRange = (dates: string[]) => [...new Set(dates.map(date => jstDate(date, lang)))].filter((_, i, list) => i === 0 || i === list.length - 1).join(' – ')
  const reset = () => {
    scan.current?.abort()
    assess.current?.abort()
    setBusy(false); setResult(undefined); setError(undefined); setProposals([]); setAssociated([]); setProgress(undefined); setAssessmentErrors([])
  }
  const change = (patch: Partial<ScanChoice>) => { reset(); setChoice(previous => ({ ...previous, ...patch })) }
  const close = () => {
    if (busy) { scan.current?.abort(); setBusy(false) }
    assess.current?.abort()
    onClose()
  }
  useEffect(() => {
    if (!active) return
    return () => { scan.current?.abort(); assess.current?.abort() }
  }, [active])
  useEffect(() => {
    if (!active || !limited || !result) return
    let current = true
    void loadCorridorMunicipalities().then(areas => {
      if (current) setMunicipalities(areas)
    }, error => console.warn('Corridor municipality boundaries:', error))
    return () => { current = false }
  }, [active, limited, result])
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
  const openCandidate = (candidate: Candidate) => {
    if (visibleIds && !visibleIds.has(candidate.id)) return
    const snapped = sheetById.get(candidate.id)?.proposal?.registry.snap
    onCandidate(snapped ? { ...candidate, polygon: snapped } : candidate, Number(minimum), !!snapped)
  }
  const clickMap = useEffectEvent((event: MapMouseEvent) => {
    const hit = map?.queryRenderedFeatures(event.point, { layers: [fillId] })
      .find(feature => typeof feature.properties.id === 'number')
    const candidate = result?.candidates.find(candidate => candidate.id === hit?.properties.id)
    if (candidate) openCandidate(candidate)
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
    if (limited) map.addLayer({ id: lockedId, type: 'circle', source: sourceId, filter: ['==', ['get', 'rating'], 'locked'],
      paint: { 'circle-color': colors.missing, 'circle-radius': 6, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.5 } })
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
      for (const id of [lockedId, dotId, lineId, outlineId, fillId]) if (map.getLayer(id)) map.removeLayer(id)
      for (const id of [routeId, sourceId]) if (map.getSource(id)) map.removeSource(id)
    }
  }, [active, map, drawing, limited])
  useEffect(() => {
    if (!active || !map) return
    map.getSource<GeoJSONSource>(routeId)?.setData(routeMap(preview?.lines ?? [], drawing ? points : []))
    map.getSource<GeoJSONSource>(sourceId)?.setData(result ? limited
      ? previewMap(scanMap({ ...result, candidates: disclosed, unsuitable: null }), locked)
      : scanMap(result) : empty)
  }, [active, map, drawing, points, preview, result, limited, disclosed, locked])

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
      const next = await runCorridor(choice, preview, Number(width), Number(minimum), request.signal, blocks)
      if (request.signal.aborted) return
      setResult(next); focus(next.corridor)
      if (previewTopN && next.candidates.length) assessPreview(next, previewTopN)
    } catch (error) {
      if (!request.signal.aborted) setError(String(error))
    } finally {
      if (scan.current === request) setBusy(false)
    }
  }

  async function assessCandidates(list: Candidate[], single = false, source = result) {
    if (!source || (!limited && progress)) return
    const controller = new AbortController()
    assess.current = controller
    const { signal } = controller
    if (!single) { setProposals([]); setAssociated([]); setAssessmentErrors([]); setSort('rank') }
    setProgress({ done: 0, total: list.length })
    let worker: Awaited<ReturnType<typeof proposalWorker>> | undefined
    try {
      const { current, planning, powerDate, powerCity, utilityArea } = source
      const evaluator = worker = await proposalWorker([{ current, planning, powerDate, powerCity, utilityArea }, city, Number(minimum), external], signal)
      const evaluate = async (candidate: Candidate) => {
        signal.throwIfAborted()
        try {
          const proposal = await evaluator.evaluate(candidate)
          signal.throwIfAborted()
          if (proposal.errors.length) setAssessmentErrors(previous => [...previous, `${candidate.id}: ${proposal.errors.join(' / ')}`])
          return proposal
        } catch (error) {
          signal.throwIfAborted()
          setAssessmentErrors(previous => [...previous, `${candidate.id}: ${String(error)}`])
        }
      }
      const rankedInputs: Proposal[] = [], siblings: Proposal[] = []
      for (const [index, candidate] of list.entries()) {
        const proposal = await evaluate(candidate)
        if (proposal && limited) rankedInputs.push(proposal)
        if (proposal && !limited) setProposals(previous => [...previous.filter(row => row.id !== candidate.id), proposal])
        setProgress({ done: index + 1, total: list.length })
      }
      if (previewTopN !== undefined) {
        const ids = disclosedIds(rankProposals(rankedInputs, source), clusterOpenLand(source.candidates), previewTopN)
        const assessed = new Set(rankedInputs.map(proposal => proposal.id))
        for (const candidate of onlyDisclosed(source.candidates, ids)) if (!assessed.has(candidate.id)) {
          const proposal = await evaluate(candidate)
          if (proposal) siblings.push(proposal)
        }
        signal.throwIfAborted()
        setAssociated(siblings); setProposals(rankedInputs)
      }
    } catch (error) {
      if (!signal.aborted) setAssessmentErrors(previous => [...previous, String(error)])
    } finally {
      worker?.close()
      if (assess.current === controller) setProgress(undefined)
    }
  }

  const assessPreview = (source: CorridorResult, topN: number) =>
    void assessCandidates(shortlist(source, Math.max(PROPOSAL.shortlist, topN)), false, source)

  function cancelAssessment() {
    assess.current?.abort()
    assess.current = null
    setProgress(undefined)
  }

  const context = `${t(city)} · ${t(track)}${drawing ? '' : ` · ${t(regional ? 'regional' : 'station')}`} · ±${width} m`
  async function exportSheets(rows: SheetRow[], combined: boolean) {
    if (!result || sheetBusy) return
    setSheetBusy(true)
    try {
      downloadFile(await proposalHtml(rows, result, lang, context, combined, t, summary),
        `corridor-${city}-${track}-${regional ? 'full' : 'station'}-${combined ? 'proposals' : `area-${rows[0].candidate.id}`}.html`, 'text/html;charset=utf-8')
    } catch (error) {
      setAssessmentErrors(previous => [...previous, String(error)])
    } finally { setSheetBusy(false) }
  }

  function exportCandidates(format: 'csv' | 'geojson' | 'json') {
    if (!result) return
    const metadata = {
      city, track, regional, width_m_each_side: Number(width), minimum_area_m2: Number(minimum), excluded_zoning_candidate_flood_depth_m: SCREENING.severeDepthM,
      zoning_source: planningSource, zoning_vintage: 'FY2024', flood_source: floodSource, flood_retrieved_dates: result.floodDates,
      osm_source: result.railSource, rail_retrieved_at: result.railDate, osm_base: result.osmBase,
      power_retrieved_at: result.powerDate ?? null, power_resource: result.powerResource ?? null, power_osm_base: result.powerSnapshot ?? null,
      missing_fraction: result.missingShare, flood_missing_fraction: result.floodMissingShare,
      mapped_use_source: result.current?.source ?? null, mapped_use_retrieved_at: result.current?.retrievedAt ?? null,
      mapped_use_osm_base: result.current?.osmBase ?? null, proposal_assumptions: PROPOSAL, assessment_errors: limited ? undefined : assessmentErrors,
      candidate_mode: blocks ? 'blocks' : 'open', open_land_sources: result.openSources, open_land_missing_fraction: result.openMissingShare,
      open_land_cluster_gap_m: blocks ? null : CLUSTER_GAP_M,
      exclusion_counts: blocks || !result.openSources ? null : Object.fromEntries(Object.entries(result.excludedPatches).map(([key, ids]) => [key, ids.length])),
    }
    const debug = { metadata, ...(summary ? { summary } : { excluded_patches: metadata.exclusion_counts ? result.excludedPatches : null }) }
    const rows = limited ? disclosed : [...ranked.map(row => row.candidate), ...candidates.filter(candidate => !rankedById.has(candidate.id))]
    const properties = (candidate: Candidate) => {
      const row = sheetById.get(candidate.id)
      const p = row?.proposal
      const constraints = p?.rank.constraints ?? scanConstraints(candidate)
      const land = candidate.openLand
      const station = candidate.substation
      const traction = candidate.traction
      return { id: candidate.id, area_m2: candidate.areaM2, zoning_code_a29: candidate.zone, zoning: zoneLabel(candidate, lang, t),
          source: candidate.source, railway_land: candidate.railwayLand ?? null,
          open_land_type: land?.type ?? null, open_land_label: land ? t(land.type) : null, reuse_tier: land ? reuseTier(land) : null,
          open_patch_id: land?.patch ?? null, readjustment_district_id: candidate.district ?? null, open_land_cluster_id: clusters.get(candidate.id) ?? null,
          likely_freight_yard: land?.freightYard || null,
          land_use_warning: land?.freightYard ? t('freightYard') : land?.aerial.suggestsStorage ? t('storageYard') : null,
          likely_attached_parking: land?.attachedParking ?? null, aerial: land?.aerial ?? null, public_plans: candidate.publicPlans ?? null,
          readjustment: candidate.readjustment ? t('readjustment') : null,
          mapped_parking_share: land?.type === 'parking' ? 1 : null,
          flood_class: depth(candidate), flood_band_m: candidate.flood, flood_coverage: candidate.floodKnown,
          elevated_osm_proximity: candidate.elevated === null ? 'unknown' : candidate.elevated ? 'tagged' : 'not_tagged',
          substation_m: station ? station.km * 1000 : null, substation_osm_id: station?.id ?? null,
          substation_name: station?.name ?? null, substation_voltage_tag: station?.voltageTag ?? null,
          traction_substation_m: traction ? traction.km * 1000 : null, traction_substation_osm_id: traction?.id ?? null,
          traction_substation_voltage_tag: traction?.voltageTag ?? null,
          residential_zone_m: p ? p.residentialZoneM : candidate.residentialM, rating: candidate.rating, reason: t(candidate.reason), owner_checked: false, ownership: t('owner'),
          proposal_rank: row?.rank ?? null, proposal_score: p?.rank.score ?? null, confidence: p?.rank.confidence ?? null, breakdown: p?.rank.points ?? null,
          constrained: constraints.length ? true : p ? false : null, constraints: p || constraints.length ? constraints : null,
          constraint_labels: p || constraints.length ? constraintLabels(candidate, p, lang, t) : null, current_use: p?.land ?? null, registry: p?.registry ?? null,
          assessed_area_m2: p?.mappedAreaM2 ?? null, unconfirmed: t('limits'),
          hazards: p?.hazards ?? null, power: p?.power ?? null, home_m: p?.homeM ?? null, road: p?.road ?? null, frontage: p?.frontage ?? null,
          terrain_known: p?.terrainKnown ?? null, evaluation: p?.evaluation ?? null, center: p?.center ?? null }
    }
    if (format === 'geojson') downloadFile(JSON.stringify({ type: 'FeatureCollection', ...debug, features: rows.map(candidate => ({
      ...(sheetById.get(candidate.id)?.proposal?.registry.snap ?? candidate.polygon), properties: properties(candidate),
    })) }), 'corridor-candidates.geojson', 'application/geo+json')
    else if (format === 'json') downloadFile(JSON.stringify({ ...debug, candidates: rows.map(properties) }), 'corridor-candidates.json', 'application/json')
    else {
      const values = rows.map(properties)
      const context = JSON.stringify(summary ? { ...metadata, summary } : metadata)
      downloadCsv(spreadsheet([
        [...Object.keys(values[0] ?? {}), t('vintage')],
        ...(values.length ? values.map(value => [...Object.values(value).map(v => v == null ? t('unknown') : typeof v === 'object' ? JSON.stringify(v) : String(v)), context]) : [[context]]),
      ]), 'corridor-candidates.csv')
    }
  }

  const candidateCard = (candidate: Candidate) => {
    const row = sheetById.get(candidate.id)
    const p = row?.proposal
    const land = candidate.openLand
    const reasons = constraintLabels(candidate, p, lang, t)
    return <li key={candidate.id}>
      <button className="corridor-candidate" data-testid="corridor-candidate" onClick={() => openCandidate(candidate)} title={t('evaluation')}>
        <span className="corridor-title"><strong>{t('candidate')} {candidate.id} · {zoneLabel(candidate, lang, t)}</strong><b className={reasons.length ? 'review' : candidate.rating}>{t(reasons.length ? 'constraints' : candidate.rating)}</b></span>
        {candidate.source === 'railway' && <strong>{t('railwayLand')}</strong>}
        {row && <span>{row.rank === null ? t('clusterMember') : `${t('rank')} ${row.rank}`}{p && ` · ${p.rank.score}/100 · ${t('confidence')} ${p.rank.confidence}%`}{p && !land && ` · ${t(useLabels[p.land.currentUse])}`}</span>}
        {land && <span>{t(land.type)}{land.freightYard ? ` · ${t('freightYard')}` : land.attachedParking ? ` · ${t('attachedParking')}` : ''}
          {!land.freightYard && (land.aerial.suggestsBare || land.aerial.suggestsInUse || land.aerial.suggestsStructures || land.aerial.suggestsStorage) && ` · ${photoHint(land, t)}`}</span>}
        {candidate.readjustment && <span>{t('readjustment')}</span>}
        <span>{areaFormat.format(candidate.areaM2)} m² · {depth(candidate)}</span>
        <span>{t('power')} {candidate.substation ? `${distance(candidate.substation.km * 1000)} · ${substationLabel(candidate.substation, t)}` : t('unknown')}</span>
        {candidate.traction && <span>{t('traction')} {candidate.traction.km.toLocaleString(lang, { maximumFractionDigits: 2 })} km</span>}
        <span>{t('residential')} {distance(candidate.residentialM)} · {reasons.length ? reasons.join(' / ') : t(candidate.reason)}
          {candidate.elevated ? ` · ${t('elevatedTag')}` : candidate.elevated === null ? ` · ${t('elevatedUnknown')}` : ''}</span>
        <span>{t('owner')} <Icon name="arrow" size={15} /></span>
      </button>
      {row ? <details className="corridor-candidate-details"><summary>{t('breakdown')}</summary>
        <p>{p ? breakdown({ candidate, proposal: p }, t) : t('unknown')}</p>
        {land && <figure className="corridor-photo">{land.thumbnail && <img loading="lazy" src={dataUrl(land.thumbnail.path)} alt={t('photoAlt')} />}
          <figcaption>{t('photoSource')} · {photoHint(land, t)}</figcaption></figure>}
        <button className="text-button" disabled={sheetBusy} onClick={() => void exportSheets([row], false)}>{t('sheet')}</button>
      </details> : <button className="text-button corridor-candidate-details" disabled={!!progress} onClick={() => void assessCandidates([candidate], true)}>{t('assessOne')}</button>}
      {candidate.publicPlans?.map(plan => <a className="corridor-candidate-details" href={plan.source} target="_blank" rel="noreferrer" key={plan.id}>
        {t(plan.status)} · {plan.publishedOn}</a>)}
    </li>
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
      <label className="corridor-wide">{t('mode')}<select value={blocks ? 'blocks' : 'open'} onChange={event => {
        reset()
        const legacy = event.target.value === 'blocks'
        if (!legacy && Number(minimum) < CORRIDOR.minAreaM2) setMinimum(String(CORRIDOR.minAreaM2))
        setBlocks(legacy)
      }}><option value="open">{t('openMode')}</option><option value="blocks">{t('blockMode')}</option></select></label>
      <label>{t('width')}<input type="number" min="1" max={CORRIDOR.maxWidthM} step="1" value={width} required onChange={event => { reset(); setWidth(event.target.value) }} /></label>
      <label>{t('minArea')}<input type="number" min={blocks ? parcelArea.min * 10000 : CORRIDOR.minAreaM2} max={parcelArea.max * 10000} step="1" value={minimum} required onChange={event => { reset(); setMinimum(event.target.value) }} /></label>
      {drawing && <div className="corridor-wide corridor-draw"><p>{t(points.length >= 2 && !usableDrawnLine ? 'invalidDraw' : 'drawHint', CORRIDOR.maxDrawKm)}</p>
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
          <span key={rating} title={rating === 'unsuitable' ? t('excluded', SCREENING.severeDepthM) : undefined}><i style={{ background: colors[rating] }} />{t(rating)}</span>)}
        {limited && <span><i className="corridor-locked-dot" />{t('lockedLegend')}</span>}
      </div>
      <p data-testid="corridor-missing" role="status">{t('missing')} · {result.missingShare > 0 ? fraction : '0.0'}%</p>
      {(result.openMissingShare ?? 0) >= .001 && <p role="status">{t('openCoverage')} · {((result.openMissingShare ?? 0) * 100).toFixed(1)}%</p>}
      {!!result.badTiles && <p role="status">{t('someFailed')}</p>}
      <details className="corridor-sources">
        <summary>{t('vintage')} · {t('planning')}</summary>
        <a href={planningSource} target="_blank" rel="noreferrer">{t('planning')}</a>
        <a href={result.railSource} target="_blank" rel="noreferrer">{t('railSource')} · {jstDate(result.railDate, lang)}</a>
        <a href={floodSource} target="_blank" rel="noreferrer">{t('floodClass')} · {dateRange(result.floodDates) || t('missing')}</a>
        <a href={result.powerResource ?? osmSource} target="_blank" rel="noreferrer">{t('powerSource')} · {result.powerDate ? jstDate(result.powerDate, lang) : t('unknown')}</a>
        {result.openSources && (['osm', 'buildings', 'aerial'] as const).map((key, i) => {
          const { source, retrievedAt } = result.openSources![key]
          return <a key={key} href={source} target="_blank" rel="noreferrer">{t((['openOsm', 'gsiBuildings', 'photoSource'] as const)[i])} · {jstDate(retrievedAt, lang)}</a>
        })}
        {result.openSources && (['schools', 'planning'] as const).map(key => {
          const { source, retrievedAt } = result.openSources!.screening[key]
          return <a key={key} href={source} target="_blank" rel="noreferrer">{t(key === 'schools' ? 'schoolSource' : 'readjustmentSource')} · {jstDate(retrievedAt, lang)}</a>
        })}
        <p>{t('notes')}</p>
      </details>
      {summary && <section aria-label={t('scanSummary')} className="corridor-summary" data-testid="corridor-summary">
        <dl>{summaryRows(summary, lang, t).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      </section>}
      {!limited && candidates.length > 0 && <form className="corridor-list-tools" onSubmit={event => {
          event.preventDefault()
          void assessCandidates(shortlist(result, Number(count)))
        }}>
          <label>{t('shortlist')} <input type="number" min="1" max={PROPOSAL.maximum} step="1" value={count} required
            disabled={!!progress} onChange={event => setCount(event.target.value)} /></label>
          {progress ? <button key="cancel" type="button" className="button secondary" onClick={cancelAssessment}>{t('cancel')}</button>
            : <button key="assess" type="submit" className="button primary">{t('assess')}</button>}
        </form>}
      {!!previewTopN && candidates.length > 0 && !progress && !ranked.length && <button className="button secondary" onClick={() => assessPreview(result, previewTopN)}>{t('assess')}</button>}
      <p role="status" data-testid="corridor-progress">{progress ? `${progress.done}/${progress.total}` : limited ? `${t('disclosedCount')} · ${disclosed.length}` : ranked.length ? `${t('rank')} · ${ranked.length}` : ''}</p>
      {!!assessmentErrors.length && (limited ? <p className="corridor-error" role="status">{t('partial')}</p>
        : <details className="corridor-error"><summary>{t('partial')}</summary>{assessmentErrors.join(' · ')}</details>)}
      {!limited && candidates.length > 0 && <div className="corridor-list-tools">
          <strong>{t('count')} {candidates.length}</strong>
          <select aria-label={t('sort')} value={sort} onChange={event => setSort(event.target.value)}>
            {(['rank', 'sortArea', 'sortRating', 'sortPower', 'sortResidential'] as const).map(sort => <option key={sort} value={sort}>{t(sort)}</option>)}
          </select>
        </div>}
      <div className="corridor-export">
        <button className="button secondary" onClick={() => exportCandidates('csv')}>CSV</button>
        <button className="button secondary" onClick={() => exportCandidates('geojson')}>GeoJSON</button>
        <button className="button secondary" onClick={() => exportCandidates('json')}>JSON</button>
        {(summary || ranked.length > 0) && <button className="button secondary" disabled={!!progress || sheetBusy} onClick={() => void exportSheets(sheets, true)}>{t(summary ? 'previewSheets' : 'combined')}</button>}
      </div>
      {candidates.length > 0 ?
        <ul className="corridor-list">{candidateGroups.map(([id, members]) => members.length === 1 ? candidateCard(members[0]) :
          <li key={id}><details className="corridor-cluster" data-cluster={id}>
            <summary><strong>{t('openCluster')}</strong> · {areaFormat.format(members.reduce((sum, lot) => sum + lot.areaM2, 0))} m² · {t('clusterLots', members.length)}</summary>
            <ul className="corridor-list">{members.map(candidateCard)}</ul>
          </details></li>)}
          {locked.map(candidate => <li key={candidate.id} className="corridor-candidate corridor-locked" data-testid="corridor-locked">
            <strong>{t('candidate')} #{candidate.id} · {t(sizeBand(candidate.areaM2))} · {lockedLocality.get(candidate.id) ?? t('unknownMunicipality')}</strong>
            <span>{t('lockedDetails')}</span>
          </li>)}</ul>
      : result.missingShare < .999 && (result.openMissingShare ?? 0) < .999 && <p role="status">{t('noCandidates')}</p>}
    </section>}
  </aside>
}
