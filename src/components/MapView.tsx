import { BriefMap, ring } from './BriefMap'
import { depthRange } from '../format'
import { lazyRetry } from '../lazyRetry'
import { assetLabel, stationDistanceNote } from '../engine/powerLabels'
import { briefCallouts, voltageLegend, type Section } from './siteBrief'
import { faultCatalog, officialLayers, type OverlayId } from '../officialLayers'
import { visiblePadding } from './mapFrame'
import { text } from '../types'
import { aerialFallbackTiles, unavailableHazardTiles } from '../data'
import { fittingTarget, capacityNote } from '../engine/project'
import { boundsOverlap, lotCredit, lotSourceUrl } from '../engine/lots'
import { loadLandUse,loadPlanning,loadFill, loadLotCells } from '../data'
import { lotCaption } from './LotSource'
import { candidateLines, straightLabel, routeNote, routeSummary } from '../engine/roadRoute'
import { Suspense, forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import maplibregl from 'maplibre-gl'
import type { GeoJSONSource, Map as GLMap } from 'maplibre-gl'
import { area, bbox, buffer, centroid, difference, featureCollection, pointOnFeature } from '@turf/turf'
import type { FeatureCollection, Position } from 'geojson'
import type { Assumptions, Discipline, Evaluation, HazardKey, Lang, LayoutProperties, PowerData, RasterStats, Sample, Site, TerrainStats } from '../types'
import { GSI_POWER_LAYER, GSI_POWER_SOURCE, BASEMAP_MAX_ZOOM, DISPLAY_LAYERS, HAZARD_KEYS, TILE_LAYERS, REGIONS, retryTileManifest, samplePolygon, SAMPLES } from '../data'
import { isExistingDc, parseVoltage } from '../engine/evaluate'
import { campus } from './campusModel'
import { SiteLens } from './SiteLens'
import { separationBands } from '../engine/layout'
import { SCREENING } from '../config'
import { DISCIPLINES, ROLE_LABELS, sampleShortName, tr } from '../i18n'
import { Icon, SectionBoundary, Tip } from './ui'
const InquiryMapUpdates = lazyRetry(() => import('./InquiryMapUpdates').then(module => ({ default: module.InquiryMapUpdates })))
import type { InquiryMapUpdate } from '../engine/inquiryMap'
import { disciplineGeometry, disciplineFigures } from './discipline'

import { RouteLegend } from './RouteCandidates'
import SlopeLegend from './SlopeLayer'
import { displayTile } from '../tileProtocol'

const mapLayers = [...DISPLAY_LAYERS, 'slope'] as const


function overviewPoints(evaluation?: Evaluation | null) {
  return [
    ...(evaluation?.candidates?.flatMap(route => route.road ?? route.straight) ?? []),
    ...(evaluation?.nearestSupply ? [evaluation.nearestSupply.coordinates] : []),
  ]
}

export type DrawMode = 'none' | 'polygon' | 'rectangle' | 'edit' | 'block'
export type Layers = { registry:boolean; landUseZones:boolean;planningZones:boolean;fillZones:boolean; lots: boolean; slope: boolean; flood: boolean; surge: boolean; tsunami: boolean; landslide: boolean; lines: boolean; gsiLines: boolean; substations: boolean; dc: boolean }
export type MapHandle = { capture: () => Promise<string | null>; center: () => Position; zoom: () => number; focus: (site?: Site) => void; retryTiles: () => void; resetJapan: () => void }
type Props = { compareHost?:React.Ref<HTMLDivElement>; registryResults:import('../engine/lotSearch').RegistryLot[];selectedLots:string[];onRegistryClick:(p:Record<string,string>,center:Position)=>void; displayTools:React.ReactNode;layoutTools:React.ReactNode;jump:(section:Section)=>void;onBrief:()=>void;
  corridorActive?: boolean; onMapReady?: (map: GLMap | null) => void
  fillPrefecture?:string;fillRetry:number
  lotsInView:boolean; onLotCoverage:(visible:boolean)=>void
  items: import('../engine/inquiries').Inquiry[]
  change: (a: Assumptions) => void
  onPlant: (a: Assumptions) => void
  onOffice: (id?: string) => void
  onCloseUp?: () => void
  inquiryUpdate: InquiryMapUpdate | null
  initialFocus?: [number, number]
  initialZoom?: number
  view: string; onRegion: (region: string) => void; onSample: (sample: Sample) => void
  editingLayout: boolean; onMoveModule: (id: string, to: Position, preview: boolean) => void; terrain?: TerrainStats
  site: Site | null; vertices: Position[]; mode: DrawMode; power: PowerData | null; evaluation: Evaluation | null
  lang: Lang; basemap: 'pale' | 'std' | 'seamlessphoto'; layers: Layers; overlays: OverlayId[]; overlayOpacity: number; assumptions: Assumptions; flood?: RasterStats; external: boolean
  discipline: Discipline; setDiscipline: (value: Discipline) => void; onAerial: () => void
  addressFocus?: Position; onJapan: () => void; onClick: (point: Position) => void; onMoveVertex: (index: number, position: Position) => void
  onCancel: () => void; onError: (message: 'tileError' | 'mapError' | 'dataFailed') => void
  onSeabed?: () => void
}
const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] }
let installed = false
function installProtocol(onError: () => void) {
  if (installed) return
  installed = true
  maplibregl.addProtocol('sitecheck', async (request, controller) => {
    return displayTile(request.url, controller.signal, onError)
  })
}
function setData(map: GLMap, id: string, data: Parameters<GeoJSONSource['setData']>[0]) {
  map.getSource<GeoJSONSource>(id)?.setData(data)
}
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

const frameObstacles = '.map-bottom-stack,.map-message-row,.power-coverage-notice,.live-osm-loading,.maplibregl-ctrl-attrib,.site-ready-chip,.evaluation-panel'

// The tilt the last frame() call asked for, so a resize during the opening flight keeps it.
const tiltIntent = new WeakMap<GLMap, boolean>()
function frame(map: GLMap, site: Site, tilted: boolean, duration = 850, overview?: Position[], maxZoom = 18.5) {
  tiltIntent.set(map, tilted)
  map.stop()
  const [w, s, e, n] = bbox(site.polygon)
  const bounds = new maplibregl.LngLatBounds([w, s], [e, n])
  for (const p of overview ?? []) bounds.extend([p[0], p[1]])
  const container = map.getContainer()
  const width = container.clientWidth
  const rect = container.getBoundingClientRect()
  const obstacles = container.closest('.workspace-grid')?.querySelectorAll(frameObstacles) ?? []
  const viewport = window.visualViewport
  const top = viewport?.offsetTop ?? 0
  const padding = visiblePadding(rect,{top,bottom:top+(viewport?.height ?? window.innerHeight)},Array.from(obstacles,el=>el.getBoundingClientRect()))
  if (!padding) return
  const camera = map.cameraForBounds(bounds, {
    padding,
    bearing: tilted ? -18 : 0, maxZoom,
  })
  if (camera) map.flyTo({ ...camera, pitch: tilted ? (width < 768 ? 32 : 58) : 0, padding: { left: 0, right: 0, top: 0, bottom: 0 }, duration: reducedMotion() ? 0 : duration })
}
function frameBrief(map: GLMap, site: Site) {
  const bounds = new maplibregl.LngLatBounds()
  for (const [lng,lat] of ring(site,4)) bounds.extend([lng,lat])
  const padding = Math.min(32,map.getContainer().clientHeight*.1,map.getContainer().clientWidth*.1)
  const camera = map.cameraForBounds(bounds,{padding,bearing:0,maxZoom:15})
  const [lng,lat] = centroid(site.polygon).geometry.coordinates
  if (camera) map.stop().jumpTo({...camera,center:[lng,lat],pitch:0})
}
function frameDiscipline(map: GLMap, site: Site, discipline: Exclude<Discipline, 'all' | 'power'>) {
  map.stop()
  const bearing = { cooling: 30, building: -40, civil: 0, access: 90 }[discipline]
  const pitch = { cooling: 45, building: 65, civil: 35, access: 25 }[discipline]
  const [w, s, e, n] = bbox(site.polygon)
  const padding = Math.min(70, map.getContainer().clientHeight * .15, map.getContainer().clientWidth * .1)
  const camera = map.cameraForBounds([[w, s], [e, n]], { padding, bearing, maxZoom: 18 })
  if (camera) map.flyTo({ ...camera, pitch, padding: { top: 0, bottom: 0, left: 0, right: 0 }, duration: reducedMotion() ? 0 : 1000 })
}
function frameJapan(map: GLMap, duration = 2500) {
  map.stop()
  map.fitBounds([[128.2, 30.1], [146.2, 46]], { padding: Math.min(70,map.getContainer().clientHeight*.15,map.getContainer().clientWidth*.1), maxZoom: 5.2, bearing: 0, pitch: 0, duration: reducedMotion() ? 0 : duration })
}
function frameRegion(map: GLMap, region: string) {
  const samples = SAMPLES.filter(sample => sample.region === region)
  const bounds = bbox(featureCollection(samples.map(samplePolygon)))
  map.stop()
  const vertical = Math.min(map.getContainer().clientHeight * .36, samples.length * 24 + 12)
  const horizontal = Math.min(map.getContainer().clientWidth * .25, 105)
  map.fitBounds([[bounds[0], bounds[1]], [bounds[2], bounds[3]]], { padding: {top:vertical, bottom:vertical, left:horizontal, right:horizontal}, maxZoom: 12.8, bearing: 0, pitch: 0, duration: reducedMotion() ? 0 : 2500 })
}

function equipmentPlacement(p: LayoutProperties, result: Evaluation, lang: Lang) {
  const transformer = p.role === 'substation'
  const total = transformer ? result.fit.transformers : result.fit.generators
  const placed = p.units ?? 0
  const count = placed === total && total > 0
    ? text(`${total}台すべて配置`, `All ${total} placed`)
    : text(`${total}台中${placed}台を配置`, `${placed} of ${total} placed`)
  const spare = total > 1 && !result.ocean ? text('（予備1台を含む）', ' (including one spare)')[lang] : ''
  const voltage = result.fit.voltage.replaceAll(' / ', text(' kV または ', ' kV or ')[lang])
  return (transformer ? text('変圧器 ', 'Transformers: ')[lang] : '') + count[lang] + spare + (transformer ? ' · ' + voltage : '')
}

function moduleText(p: LayoutProperties, result: Evaluation, lang: Lang, compact = false, discipline: Discipline = 'all', a?: Assumptions) {
  const halls = result.fit.features.features.filter(f => f.properties.role === 'hall')
  if (result.ocean && p.role === 'hall') return `${lang === 'ja' ? 'ポッド' : 'Pod'} ${halls.findIndex(f => f.properties.id === p.id) + 1}`
  const f = result.fit.features.features.find(f => f.properties.id === p.id)
  const peers = result.fit.features.features.filter(f => f.properties.role === p.role)
  const index = peers.findIndex(f => f.properties.id === p.id)
  if (p.moduleId) return text('コンテナ', 'Container')[lang] + ' ' + (index + 1) + (compact ? '' : ' · ' + p.itKw + ' kW')
  const figure = p.role === 'hall' && f ? `${result.fit.itMw * area(f) / result.fit.hallFootprintM2} MW`
    : p.role === 'generator' || p.role === 'substation' ? equipmentPlacement(p, result, lang)
    : p.role === 'cooling' && f ? text('想定する負荷 ', 'Estimated load ')[lang] + (result.fit.supplyKw / 1000 * area(f) / peers.reduce((sum, yard) => sum + area(yard), 0)).toFixed(1) + text(' MW（推定）', ' MW')[lang]
    : `${f ? area(f).toFixed(0) : '—'} m²`
  const value = p.role === 'hall' ? `${parseFloat(figure).toFixed(1)} MW` : figure
  if (p.role === 'hall' && f && a && (discipline === 'cooling' || discipline === 'building')) {
    const mw = result.fit.itMw * area(f) / result.fit.hallFootprintM2
    const floor = area(f) * a.floors
    const white = Math.max(0, floor - a.floors * SCREENING.hallCoreM2PerFloor) * a.whiteSpace / 100
    return discipline === 'cooling' ? `${ROLE_LABELS.hall[lang]} ${index + 1} · ${(mw * a.pue).toFixed(1)} MW ${tr('heatRejection', lang)}`
      : `${ROLE_LABELS.hall[lang]} ${index + 1} · ${floor.toFixed(0)} m² / ${tr('whiteSpaceArea', lang)} ${white.toFixed(0)} m² / ${Math.floor(white / a.rackAreaM2)} ${tr('racks', lang)} / ${mw.toFixed(1)} MW`
  }
  if (compact) {
    const name = p.role === 'hall' ? lang === 'ja' ? 'ホール' : 'Hall'
      : p.role === 'substation' ? lang === 'ja' ? '受電' : 'Receiving'
      : ROLE_LABELS[p.role][lang]
    return `${name}${peers.length > 1 ? ` ${index + 1}` : ''}`
  }
  return `${ROLE_LABELS[p.role][lang]}${p.role === 'hall' ? ` ${halls.findIndex(f => f.properties.id === p.id) + 1}` : ''} · ${value}`
}

const aerialNote = text('航空写真なし — 標準地図を表示', 'Aerial unavailable — standard map shown')
function showsFallback(map: GLMap) {
  return map.coveringTiles({ tileSize: 256, roundZoom: true, minzoom: 4, maxzoom: BASEMAP_MAX_ZOOM.seamlessphoto }).some(({ canonical: t }) => aerialFallbackTiles.has(`${t.z}/${t.x}/${t.y}`))
}
async function reportCapture(source: GLMap, props: Props): Promise<string | null> {
  if (!props.site || !props.evaluation) return null
  const host = document.createElement('div')
  host.style.cssText = 'position:fixed;left:-2000px;top:0;width:1200px;height:280px;pointer-events:none'
  document.body.append(host)
  let map: GLMap | undefined
  try {
    const fullStyle = source.getStyle()
    const layers = fullStyle.layers.filter(layer => ['background', props.basemap, 'site-fill', 'site-outline', 'layout'].includes(layer.id))
    const sourceIds = new Set(layers.flatMap(layer => 'source' in layer && typeof layer.source === 'string' ? [layer.source] : []))
    const style = { ...fullStyle, layers, sources: Object.fromEntries(Object.entries(fullStyle.sources).filter(([id]) => sourceIds.has(id))) }
    map = new maplibregl.Map({ container: host, style, pixelRatio: 1, interactive: false, attributionControl: false, canvasContextAttributes: { preserveDrawingBuffer: true } })
    const captureMap = map
    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => reject(new Error('Report map load deadline')), 3500)
      captureMap.once('load', () => { clearTimeout(timeout); resolve() })
    })
    const [w, s, e, n] = bbox(props.site.polygon)
    const camera = map.cameraForBounds([[w, s], [e, n]], { padding: { left: 60, right: 60, top: 25, bottom: 35 }, bearing: 0, maxZoom: 18.4 })
    if (!camera) throw new Error('Report camera unavailable')
    map.jumpTo({ ...camera, pitch: 0 })
    setData(map, 'site', props.site.polygon)
    setData(map, 'layout', campus(props.evaluation, props.assumptions, false))
    map.setPaintProperty('layout', 'fill-extrusion-height', ['get', 'height'])
    map.setFilter('layout', null)
    await new Promise<void>(resolve => {
      const timeout = window.setTimeout(resolve, 2000)
      captureMap.once('idle', () => { clearTimeout(timeout); resolve() })
    })
    if (!map.isSourceLoaded('site') || !map.isSourceLoaded('layout')) throw new Error('Report geometry not ready')
    const vertices = props.site.polygon.geometry.coordinates[0].map(p => captureMap.project([p[0], p[1]]))
    if (vertices.some(p => p.x < 15 || p.x > 1185 || p.y < 15 || p.y > 265)) throw new Error('Report parcel outside frame')
    map.redraw()
    const output = document.createElement('canvas')
    output.width = 1200; output.height = 320
    const context = output.getContext('2d')
    if (!context) throw new Error('Report canvas unavailable')
    context.drawImage(map.getCanvas(), 0, 0, 1200, 280)
    if (props.basemap === 'seamlessphoto' && showsFallback(map)) {
      context.font = 'bold 16px sans-serif'
      const label = aerialNote[props.lang]
      context.fillStyle = 'white'; context.fillRect(0, 0, context.measureText(label).width + 16, 26)
      context.fillStyle = '#20383f'; context.fillText(label, 8, 19)
    }
    const codes: Record<LayoutProperties['role'], string> = { hall: 'H', substation: 'R', generator: 'G', cooling: 'C', admin: 'A', road: '—', battery: 'B', fuel: 'F' }
    context.font = 'bold 20px sans-serif'
    for (const feature of props.evaluation.fit.features.features.filter(f => f.properties.role !== 'road' && !props.evaluation?.ocean)) {
      const position = map.project(centroid(feature).geometry.coordinates as [number, number])
      const peers = props.evaluation.fit.features.features.filter(f => f.properties.role === feature.properties.role)
      const label = `${codes[feature.properties.role]}${peers.length > 1 ? peers.indexOf(feature) + 1 : ''}`
      const width = context.measureText(label).width + 12
      context.fillStyle = '#ffffffed'; context.fillRect(position.x - width / 2, position.y - 12, width, 25)
      context.fillStyle = '#20383f'; context.fillText(label, position.x - width / 2 + 6, position.y + 6)
    }
    context.fillStyle = '#fff'; context.fillRect(0, 280, 1200, 40)
    context.font = '20px sans-serif'
    let legendX = 20
    for (const role of Object.keys(codes) as LayoutProperties['role'][]) {
      const feature = props.evaluation.fit.features.features.find(f => f.properties.role === role)
      if (!feature) continue
      context.fillStyle = feature.properties.color; context.fillRect(legendX, 293, 15, 15)
      const label = props.evaluation.ocean && role === 'hall' ? (props.lang === 'ja' ? `ポッド ${props.evaluation.ocean.pods}基（海底）` : `${props.evaluation.ocean.pods} pods (seabed)`) : `${codes[role]}: ${ROLE_LABELS[role][props.lang]}`
      context.fillStyle = '#20383f'; context.fillText(label, legendX + 22, 308)
      legendX += 44 + context.measureText(label).width
    }
    const center = map.getCenter()
    const metersPerPixel = 156543.03392 * Math.cos(center.lat * Math.PI / 180) / 2 ** (map.getZoom() + 1)
    const length = 50 / metersPerPixel
    context.fillStyle = '#ffffffed'; context.fillRect(1120 - length, 230, length + 40, 45)
    context.fillStyle = '#20383f'; context.fillRect(1135 - length, 240, length, 3)
    context.fillText('50 m', 1135 - length, 265)
    const blob = await new Promise<Blob>((resolve, reject) => output.toBlob(value => value ? resolve(value) : reject(new Error('Report image encoding failed')), 'image/png'))
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Report image read failed'))
      reader.onerror = () => reject(reader.error)
      reader.readAsDataURL(blob)
    })
  } catch {
    return null
  } finally { map?.remove(); host.remove() }
}

export const MapView = forwardRef<MapHandle, Props>(function MapView(props, ref) {
  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<GLMap | null>(null)
  const latest = useRef(props)
  latest.current = props
  const [mapBusy,setMapBusy] = useState(true)
  const [briefSelected,setBrief] = useState(true)
  const [ready, setReady] = useState(false)
  const [hiddenCall, setHiddenCall] = useState<string | null>(null)
  const showInquiry = props.inquiryUpdate && (props.inquiryUpdate.live || hiddenCall !== props.inquiryUpdate.callId)
  const brief = briefSelected && !!props.site && props.view === 'site' && props.mode === 'none' && !showInquiry && props.basemap === 'pale'
  const [hazardMissing, setHazardMissing] = useState(false)
  const [fallback, setFallback] = useState(false)
  const [tilted, setTilted] = useState(false)
  const [overview, setOverview] = useState(false)
  const [visibleBuildings, setVisibleBuildings] = useState<Record<string,string>>({})
  const [inspection, setInspection] = useState<LayoutProperties | null>(null)
  const [lens, setLens] = useState<'model' | null>(null)
  const canInspect = props.mode === 'none' && props.site && props.evaluation && !props.evaluation.ocean && !props.editingLayout && !props.inquiryUpdate?.live
  const openLens = (mode: 'model', module?: LayoutProperties) => {
    setBrief(false); setOverview(false); setAutoRotate(false)
    setInspection(module ?? null)
    setHiddenCall(latest.current.inquiryUpdate?.callId ?? null)
    latest.current.onAerial()
    if (latest.current.discipline !== 'all') latest.current.setDiscipline('all')
    setLens(mode)
  }
  const exitLens = () => { setLens(null); setInspection(null) }
  const closeLens = () => {
    exitLens()
    if (mapRef.current && props.site) frame(mapRef.current, props.site, true)
  }
  const [mapFailed, setMapFailed] = useState(false)
  const [waterVisible, setWaterVisible] = useState(true)
  const [detailLimit, setDetailLimit] = useState(false)
  const [autoRotate, setAutoRotate] = useState(false)
  const captureCache = useRef<{ key: string; image: Promise<string | null> } | null>(null)
  const attribution = useRef<maplibregl.AttributionControl | null>(null)
  const navigation = useRef<maplibregl.NavigationControl | null>(null)
  useImperativeHandle(ref, () => ({
    capture: () => {
      if (!mapRef.current) return Promise.resolve(null)
      const p = latest.current
      const key = JSON.stringify([p.site?.polygon, p.evaluation?.evaluatedAt, p.evaluation?.fit, p.basemap, p.lang, p.external])
      if (captureCache.current?.key === key) return captureCache.current.image
      const image = reportCapture(mapRef.current, p)
      captureCache.current = { key, image }
      image.then(value => { if (!value && captureCache.current?.key === key) captureCache.current = null })
      return image
    },
    center() { const center = mapRef.current?.getCenter(); return center ? [center.lng, center.lat] : SAMPLES[0].center },
    focus(site) { exitLens(); if (mapRef.current && (site ?? latest.current.site)) frame(mapRef.current, (site ?? latest.current.site)!, !!latest.current.evaluation && latest.current.basemap === 'seamlessphoto', 850, undefined, latest.current.basemap === 'seamlessphoto' ? 18.5 : 15) },
    zoom() { return mapRef.current?.getZoom() ?? 0 },
    resetJapan() { if (mapRef.current) { mapRef.current.stop(); frameJapan(mapRef.current) } },
    retryTiles() {
      retryTileManifest()
      captureCache.current = null
      for (const layer of mapLayers) mapRef.current?.getSource<maplibregl.RasterTileSource>(layer)?.setTiles([`sitecheck://${layer}/{z}/{x}/{y}`])
    },
  }), [])
  useEffect(() => {
    if (!container.current) return
    installProtocol(() => latest.current.onError('tileError'))
    let map: GLMap
    try {
      map = new maplibregl.Map({
        container: container.current, center: [137.2, 38.5], zoom: 4, maxZoom: 19, minZoom: 3, maxPitch: 75,
        canvasContextAttributes: { preserveDrawingBuffer: true }, attributionControl: false,
        style: { version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#e5eceb' } }] },
      })
    } catch { setMapFailed(true); latest.current.onError('mapError'); return }
    mapRef.current = map
    navigation.current = new maplibregl.NavigationControl({ showCompass: true })
    map.addControl(navigation.current, 'bottom-right')
    map.addControl(new maplibregl.ScaleControl({ maxWidth: 100, unit: 'metric' }), 'bottom-left')
    map.on('render', () => {
      if (container.current) container.current.dataset.basemapLoaded = String(!!map.getSource(latest.current.basemap) && map.isSourceLoaded(latest.current.basemap))
    })
    map.on('error', () => latest.current.onError('tileError'))
    map.on('movestart', () => {
      if (container.current) container.current.dataset.cameraMoving = 'true'
    })
    map.on('load', () => {
      for (const layer of mapLayers) {
        const basemap = ['pale', 'std', 'seamlessphoto'].includes(layer)
        map.addSource(layer, { type: 'raster', tiles: [`sitecheck://${layer}/{z}/{x}/{y}`], tileSize: 256, minzoom: layer === 'slope' ? TILE_LAYERS.dem.z : basemap ? 4 : 10, maxzoom: layer === 'slope' ? TILE_LAYERS.dem.z : basemap ? BASEMAP_MAX_ZOOM[layer as keyof typeof BASEMAP_MAX_ZOOM] : TILE_LAYERS[layer as HazardKey].z })
        map.addLayer({ id: layer, type: 'raster', source: layer, layout: { visibility: layer === 'pale' ? 'visible' : 'none' }, paint: { 'raster-opacity': basemap ? 1 : .6, 'raster-fade-duration': 0 } })
      }
      for (const id of ['registry-results','lots', 'assets', 'asset-points', 'site', 'setback', 'draft', 'along-road', 'connection', 'connection-endpoints', 'layout', 'separation', 'water', 'water-edge', 'samples', 'discipline-objects', 'discipline-lines', 'context-assets', 'unused']) map.addSource(id, { type: 'geojson', data: EMPTY, ...(id === 'layout' && { tolerance: .04, maxzoom: 20 }) })
      for (const {id, minzoom, maxzoom} of officialLayers) {
        map.addSource(id, {type: 'raster', tiles: [`sitecheck://${id}/{z}/{x}/{y}`], tileSize: 256, minzoom, maxzoom})
        map.addLayer({id, type: 'raster', source: id, layout: {visibility: 'none'},
          paint: {'raster-opacity': .6, 'raster-resampling': 'nearest', 'raster-fade-duration': 0}})
      }
      map.addLayer({ id: 'lot-fill', type: 'fill', source: 'lots', paint: { 'fill-color': '#e6a638', 'fill-opacity': .10 } })
      map.addLayer({ id: 'lot-outline', type: 'line', source: 'lots', paint: { 'line-color': '#916015', 'line-width': 1 } })
      map.addLayer({ id: 'lot-label', type: 'symbol', source: 'lots', minzoom: 16, layout: { 'text-field': ['get', 'b'], 'text-font': ['sans-serif'], 'text-size': 11 }, paint: { 'text-color': '#523500', 'text-halo-color': '#ffffff', 'text-halo-width': 1 } })
      map.addLayer({ id: 'sample-fill', type: 'fill', source: 'samples', paint: { 'fill-color': '#246f64', 'fill-opacity': .3 } })
      map.addLayer({ id: 'sample-outline', type: 'line', source: 'samples', paint: { 'line-color': '#19584f', 'line-width': 2 } })
      map.addLayer({ id: 'substation-area', type: 'fill', source: 'assets', filter: ['all', ['==', ['get', 'power'], 'substation'], ['==', ['geometry-type'], 'Polygon']], paint: { 'fill-color': '#c08e3c', 'fill-opacity': .23 } })
      map.addLayer({ id: 'power-lines', type: 'line', source: 'assets', filter: ['all', ['in', ['get', 'power'], ['literal', ['line', 'minor_line']]], ['==', ['geometry-type'], 'LineString']], paint: { 'line-color': ['case', ['>=', ['get', '_voltage'], 154000], '#9b5b98', ['>=', ['get', '_voltage'], 66000], '#ac7121', ['>', ['get', '_voltage'], 0], '#718a8d', '#9ca5ac'], 'line-width': 2.2, 'line-opacity': .85 } })
      map.addSource('planning',{type:'geojson',data:EMPTY})
      map.addLayer({id:'planning-zones',source:'planning',type:'fill',filter:['==','t','youto'],paint:{'fill-color':['match',['get','YoutoCode'],[1,2,3,4,8],'#72ac67',[5,6,7],'#ddd273',[9,10],'#e47990',[11,12,13],'#8196ce','#aaa'],'fill-opacity':0.45}},'lot-fill')
      map.addLayer({id:'planning-outline',source:'planning',type:'line',filter:['==','t','tokei'],paint:{'line-color':'#53565a','line-dasharray':[4,3]}},'lot-fill')
      map.addSource('land-use',{type:'geojson',data:EMPTY})
      for (const id of [5,6]) map.addLayer({id:'land-use-'+id,source:'land-use',type:'fill',filter:['==','l',id],paint:{'fill-color':id===5?'#cbe4a8':'#76aa49','fill-opacity':id===5?.22:.42}},'lot-fill')
      map.addLayer({id:'land-use-parks',source:'land-use',type:'line',filter:['>=','l',11],paint:{'line-color':['case',['<',['get','l'],14],'#157c79','#845e98'],'line-width':2}},'lot-fill')
      map.addSource('fill-zones',{type:'geojson',data:EMPTY})
      map.addLayer({id:'fill-zones',source:'fill-zones',type:'fill',filter:['in','k','1','2'],paint:{'fill-color':['match',['get','k'],'1','#0072b2','#e69f00'],'fill-opacity':0.36}},'lot-fill')
      map.addSource('gsiLines', GSI_POWER_SOURCE)
      map.addLayer(GSI_POWER_LAYER)
      map.addLayer({ id: 'substation-points', type: 'circle', source: 'asset-points', filter: ['==', ['get', 'kind'], 'substation'], paint: { 'circle-radius': 5, 'circle-color': '#a9742f', 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.5 } })
      map.addLayer({ id: 'dc-points', type: 'circle', source: 'asset-points', filter: ['in', ['get', 'kind'], ['literal', ['dc', 'dc-uncommissioned']]], paint: { 'circle-radius': 5, 'circle-color': ['case', ['==', ['get', 'kind'], 'dc'], '#346e9c', '#858d96'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } })
      map.addLayer({ id: 'site-fill', type: 'fill', source: 'site', paint: { 'fill-color': '#35877e', 'fill-opacity': .1 } })
      map.addLayer({ id: 'site-outline', type: 'line', source: 'site', paint: { 'line-color': '#12574f', 'line-width': 3 } })
      map.addLayer({ id: 'setback-line', type: 'line', source: 'setback', paint: { 'line-color': '#355e50', 'line-width': 1.5, 'line-dasharray': [3, 2] } })
      map.addLayer({ id: 'unused-space', type: 'fill', source: 'unused', paint: { 'fill-color': '#b3aa8a', 'fill-opacity': .3 } })
      map.addLayer({ id: 'context-lines', type: 'line', source: 'context-assets', paint: { 'line-color': ['case', ['has', 'highway'], '#c07232', ['has', 'railway'], '#755ba0', '#338bb8'], 'line-width': 3 } })
      map.addLayer({ id: 'discipline-lines', type: 'line', source: 'discipline-lines', paint: { 'line-color': ['get', 'color'], 'line-width': ['get', 'width'] } })
      map.addLayer({ id: 'discipline-objects', type: 'fill-extrusion', source: 'discipline-objects', paint: { 'fill-extrusion-color': ['get', 'color'], 'fill-extrusion-base': ['get', 'base'], 'fill-extrusion-height': ['get', 'height'], 'fill-extrusion-opacity': .92 } })
      map.addLayer({ id: 'draft-line', type: 'line', source: 'draft', paint: { 'line-color': '#186b61', 'line-width': 2.5, 'line-dasharray': [2, 1] } })
      map.addLayer({ id: 'connection-casing', type: 'line', source: 'connection', layout: { 'line-cap': 'round' }, paint: { 'line-color': '#fff', 'line-width': 5.5, 'line-opacity': .85 } })
      map.addLayer({ id: 'connection-line', type: 'line', source: 'connection', paint: { 'line-color': '#855015', 'line-width': 2.5, 'line-dasharray': [3, 2] } })
      map.addLayer({ id: 'along-road-casing', type: 'line', source: 'along-road', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#fff', 'line-width': 7, 'line-opacity': .85, 'line-offset': ['match', ['get', 'kind'], 'tap', 1.5, -1.5] } })
      map.addLayer({ id: 'along-road', type: 'line', source: 'along-road', paint: { 'line-color': ['match', ['get', 'kind'], 'tap', '#7349a5', '#007b71'], 'line-width': 4, 'line-offset': ['match', ['get', 'kind'], 'tap', 1.5, -1.5] } })
      map.addLayer({ id: 'connection-endpoints', type: 'circle', source: 'connection-endpoints', paint: { 'circle-radius': 7, 'circle-color': '#855015', 'circle-stroke-width': 3, 'circle-stroke-color': '#fff' } })
      for (const id of ['layout-muted', 'layout']) map.addLayer({ id, type: 'fill-extrusion', source: 'layout', paint: { 'fill-extrusion-color': id === 'layout' ? ['get', 'color'] : '#c1caca', 'fill-extrusion-height': ['get', 'height'], 'fill-extrusion-base': ['coalesce', ['get', 'base'], 0], 'fill-extrusion-opacity': id === 'layout' ? .98 : .18 } })
      map.addLayer({ id: 'separation-bands', type: 'fill-extrusion', source: 'separation', paint: { 'fill-extrusion-color': '#ce9253', 'fill-extrusion-height': ['get', 'height'], 'fill-extrusion-opacity': .3 } })
      map.addLayer({ id: 'separation-outline', type: 'line', source: 'separation', paint: { 'line-color': '#b76d24', 'line-width': 2, 'line-dasharray': [2, 2] } })
      map.addLayer({ id: 'water-volume', type: 'fill-extrusion', source: 'water', paint: { 'fill-extrusion-color': '#087eee', 'fill-extrusion-height': ['get', 'height'], 'fill-extrusion-opacity': .55 } })
      map.addLayer({ id: 'water-top-edge', type: 'fill-extrusion', source: 'water-edge', paint: { 'fill-extrusion-color': '#075eb2', 'fill-extrusion-height': ['get', 'height'], 'fill-extrusion-base': ['max', 0, ['-', ['get', 'height'], .15]], 'fill-extrusion-opacity': 1 } })
      map.addLayer({id:'brief-fill',type:'fill',source:'site',paint:{'fill-color':'#ffd66a','fill-opacity':.35}})
      map.addLayer({id:'brief-halo',type:'line',source:'site',paint:{'line-color':'#fff3cf','line-width':6,'line-blur':1}})
      map.addLayer({id:'brief-outline',type:'line',source:'site',paint:{'line-color':'#76500e','line-width':2.5}})
      frameJapan(map, 0)
      setReady(true)
      latest.current.onMapReady?.(map)
    })
    map.on('click', event => {
      if (latest.current.corridorActive) return
      setInspection(null)
      if (latest.current.mode !== 'none') { latest.current.onClick([event.lngLat.lng, event.lngLat.lat]); return }
      const clickLayers=[...(map.getLayer('result-fill')?['result-fill']:[]),...(map.getLayer('registry-fill')?['registry-fill']:[])]
      const registryHit=map.queryRenderedFeatures(event.point,{layers:clickLayers})[0]
      if(registryHit){latest.current.onRegistryClick(registryHit.properties,[event.lngLat.lng,event.lngLat.lat]);return}
      const sampleHit = map.queryRenderedFeatures(event.point, { layers: ['sample-fill'] })[0]
      const sample = SAMPLES.find(sample => sample.id === sampleHit?.properties?.id)
      if (sample) { latest.current.onSample(sample); return }
      const box: [[number, number], [number, number]] = [[event.point.x - 6, event.point.y - 6], [event.point.x + 6, event.point.y + 6]]
      if (map.queryRenderedFeatures(box, { layers: ['connection-line', 'along-road', 'connection-endpoints'] }).length) { latest.current.jump('power'); return }
      const hit = map.queryRenderedFeatures(event.point, { layers: ['layout', 'layout-muted'] })[0]
      const module = latest.current.evaluation?.fit.features.features.find(f => f.properties.id === String(hit?.properties?.id).split('-unit-')[0])
      if (module && module.properties.role !== 'road' && !latest.current.evaluation?.ocean && !latest.current.editingLayout && !latest.current.inquiryUpdate?.live) openLens('model', module.properties)
      else setInspection(module?.properties ?? null)
    })
    map.on('idle', () => {
      const buildings: Record<string,string> = {}
      for (const feature of map.queryRenderedFeatures({layers:['layout','layout-muted']})) {
        const {role,color} = feature.properties
        if (role in ROLE_LABELS) buildings[role] = feature.layer.id === 'layout' ? (feature.properties.legendColor ?? color) : '#c1caca'
      }
      setVisibleBuildings(previous => JSON.stringify(previous) === JSON.stringify(buildings) ? previous : buildings)
      setMapBusy(false)
      setFallback(showsFallback(map))
      const layers = latest.current.layers
      const active = HAZARD_KEYS.filter(k => k === 'flood' || k === 'surge' || k === 'tsunami' ? layers[k] : layers.landslide)
      setHazardMissing(active.some(k => map.coveringTiles({tileSize:256, roundZoom:true, minzoom:10, maxzoom:TILE_LAYERS[k].z}).some(({canonical:t}) => unavailableHazardTiles.has(`${k}/${t.z}/${t.x}/${t.y}`))))
    })
    map.on('moveend', () => {
      setTilted(map.getPitch() > 1)
      setDetailLimit(map.getZoom() >= 17 - .01)
      if (container.current) {
        container.current.dataset.cameraZoom = String(map.getZoom())
        container.current.dataset.cameraPitch = String(map.getPitch())
        container.current.dataset.cameraBearing = String(map.getBearing())
        container.current.dataset.cameraMoving = 'false'
        container.current.dataset.cameraBounds = JSON.stringify(map.getBounds().toArray())
      }
      const site = latest.current.site
      if (!site || !container.current) return
      container.current.dataset.parcelScreen = JSON.stringify(site.polygon.geometry.coordinates[0].map(p => {
        const point = map.project([p[0], p[1]])
        return [point.x, point.y]
      }))
      container.current.dataset.cameraPitch = String(map.getPitch())
      container.current.dataset.cameraBearing = String(map.getBearing())
      container.current.dataset.cameraZoom = String(map.getZoom())
      container.current.dataset.basemapSourceMaxzoom = String(BASEMAP_MAX_ZOOM[latest.current.basemap])
      const campusPoints = latest.current.evaluation?.fit.features.features.flatMap(f => f.geometry.coordinates[0].map(p => map.project([p[0], p[1]]))) ?? []
      container.current.dataset.campusWidth = String(campusPoints.length ? (Math.max(...campusPoints.map(p => p.x)) - Math.min(...campusPoints.map(p => p.x))) / container.current.clientWidth : 0)
      container.current.dataset.siteId = site.id
      const evaluation = latest.current.evaluation
      const coordinates = evaluation?.candidates?.flatMap(r => r.straight) ?? (evaluation?.ocean && evaluation.nearestSupply ? [centroid(site.polygon).geometry.coordinates, evaluation.nearestSupply.coordinates] : [])
      container.current.dataset.connectionScreen = JSON.stringify(coordinates.map(p => {
        const point = map.project([p[0], p[1]]); return [point.x, point.y]
      }))
    })
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && latest.current.mode !== 'none') latest.current.onCancel()
      if (event.key === 'Enter' && ['polygon', 'rectangle'].includes(latest.current.mode)) {
        event.preventDefault()
        const center = map.getCenter(); latest.current.onClick([center.lng, center.lat])
      }
    }
    map.getCanvas().addEventListener('keydown', onKey)
    map.on('pitchstart', event => { if (event.originalEvent) setBrief(false) })
    map.on('dragstart', () => setAutoRotate(false))
    return () => { map.getCanvas().removeEventListener('keydown', onKey); latest.current.onMapReady?.(null); map.remove(); mapRef.current = null }
  }, [])
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    // The native control listens for zoom, not changes to the zoom limits.
    const maxZoom = props.basemap === 'seamlessphoto' ? (lens ? 22 : 19) : BASEMAP_MAX_ZOOM[props.basemap] - 1
    if (map.getMaxZoom() !== maxZoom) {
      map.setMaxZoom(maxZoom)
      if (navigation.current) map.removeControl(navigation.current)
      navigation.current = new maplibregl.NavigationControl({ showCompass: true })
      map.addControl(navigation.current, 'bottom-right')
    }
    if (attribution.current) map.removeControl(attribution.current)
    const faultCredit = props.external && props.overlays.includes('afm')
      ? ` · <a href="${faultCatalog}" target="_blank" rel="noreferrer">${tr('faultSource', props.lang)}</a>` : ''
    attribution.current = new maplibregl.AttributionControl({ compact: false, customAttribution: `<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noreferrer">${tr('gsiAttribution', props.lang)}</a> · <a href="https://disaportal.gsi.go.jp/" target="_blank" rel="noreferrer">${tr('hazardAttribution', props.lang)}</a> · © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>${props.layers.landUseZones || props.layers.fillZones || props.layers.planningZones ? ' · '+text('国土数値情報（国土交通省）をもとに作成','Based on National Land Numerical Information (MLIT)')[props.lang] : ''}${props.external && props.layers.registry || props.registryResults.some(f=>!f.properties.出典) ? ' · 登記所備付地図データ（法務省）を加工して作成（amx-project）' : ''}${props.registryResults.some(f=>f.properties.出典) ? ' · 法務省 登記所備付地図データ（AIGID変換）を加工' : ''}${props.layers.lots ? ` · <a href="${lotSourceUrl}" target="_blank" rel="noreferrer">${lotCredit[props.lang]}</a>` : ''}${props.layers.gsiLines && props.external ? ` · ${tr('gsiVectorCredit', props.lang)}` : ''}${faultCredit}` })
    map.addControl(attribution.current, 'bottom-right')
    for (const [selector, key] of [['.maplibregl-ctrl-zoom-in', 'zoomIn'], ['.maplibregl-ctrl-zoom-out', 'zoomOut'], ['.maplibregl-ctrl-compass', 'resetBearing'], ['.maplibregl-ctrl-attrib-button', 'attribution']] as const) {
      const control = container.current?.querySelector(selector)
      control?.setAttribute('title', tr(key, props.lang)); control?.setAttribute('aria-label', tr(key, props.lang))
    }
    map.getCanvas().setAttribute('aria-label', tr('mapLabel', props.lang))
  }, [ready, lens, props.lang, props.basemap, props.layers.registry, props.registryResults, props.layers.gsiLines, props.layers.lots, props.layers.landUseZones, props.layers.fillZones, props.layers.planningZones, props.external, props.overlays])
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map || props.basemap === 'seamlessphoto') return
    if (props.view === 'site' && props.site) {
      if (brief) frameBrief(map,props.site)
      else frame(map, props.site, false, 850, undefined, 15)
    }
    setOverview(false)
  }, [ready, props.basemap])
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    const normal = new Map<string, boolean>([
      ['pale', props.basemap === 'pale'], ['std', props.basemap === 'std'], ['seamlessphoto', props.basemap === 'seamlessphoto'],
      ['slope', props.layers.slope],
      ['gsiLines', props.layers.gsiLines && props.external], ['power-lines', props.layers.lines && props.view !== 'japan'],
      ['substation-points', props.layers.substations && props.view !== 'japan'], ['substation-area', props.layers.substations && props.view !== 'japan'],
      ['dc-points', props.layers.dc && props.view !== 'japan'], ['water-volume', waterVisible], ['water-top-edge', waterVisible],
    ])
    for (const id of HAZARD_KEYS) normal.set(id, id === 'flood' || id === 'surge' || id === 'tsunami' ? props.layers[id] : props.layers.landslide)
    for (const {id} of officialLayers) {
      normal.set(id, props.external && props.overlays.includes(id))
      map.setPaintProperty(id, 'raster-opacity', props.overlayOpacity)
    }
    const briefLayers = new Set(['pale','flood','power-lines','substation-points','brief-fill','brief-halo','brief-outline'])
    for (const id of map.getLayersOrder()) {
      if (id === 'background') continue
      const visible = brief ? briefLayers.has(id) || id.startsWith('registry-') || id.startsWith('result-') : normal.get(id) ?? !id.startsWith('brief-')
      map.setLayoutProperty(id,'visibility',visible ? 'visible' : 'none')
    }
    map.setPaintProperty('pale','raster-opacity',brief ? .6 : 1)
    map.setPaintProperty('pale','raster-saturation',brief ? -.7 : 0)
    map.setPaintProperty('pale','raster-contrast',brief ? -.12 : 0)
    map.setPaintProperty('flood','raster-opacity',brief ? .32 : .6)
    map.setPaintProperty('power-lines','line-width',brief ? ['step',['get','_voltage'],1.5,154000,2,275000,2.5] : props.discipline === 'power' ? 4 : 2.2)
    map.setPaintProperty('substation-points','circle-radius',brief ? ['case',['==',['get','assetId'],props.evaluation?.nearestSupply?.id ?? '__none__'],6,3] : 5)
    map.setPaintProperty('substation-points','circle-color',brief ? '#fff3cf' : '#a9742f')
    map.setPaintProperty('substation-points','circle-stroke-color',brief ? '#76500e' : '#fff')
  }, [ready, brief, waterVisible, props.basemap, props.layers, props.view, props.external, props.overlays, props.overlayOpacity,props.discipline,props.evaluation?.nearestSupply?.id])
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    for (const layer of mapLayers) {
      map.getSource<maplibregl.RasterTileSource>(layer)?.setTiles([`sitecheck://${layer}/{z}/{x}/{y}`])
    }
  }, [ready, props.external])
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    const assets = props.power?.assets.features ?? []
    setData(map, 'assets', { type: 'FeatureCollection', features: assets.filter(f => f.properties.power).map(f => ({ ...f, properties: { ...f.properties, _voltage: parseVoltage(f.properties.voltage) ?? 0 } })) })
    setData(map, 'asset-points', { type: 'FeatureCollection', features: assets.flatMap(asset => {
      const kind = asset.properties.power === 'substation' ? 'substation' : ['telecom', 'building', 'man_made', 'industrial'].some(key => asset.properties[key] === 'data_center') ? isExistingDc(asset, props.evaluation?.evaluatedAt ?? new Date().toISOString()) ? 'dc' : 'dc-uncommissioned' : null
      return kind ? [{ ...pointOnFeature(asset), properties: { kind, assetId:String(asset.id ?? asset.properties.id ?? '') } }] : []
    }) })
  }, [ready, props.power])
  useEffect(()=>{
    const source = ready && mapRef.current?.getSource<GeoJSONSource>('fill-zones')
    if (!source) return
    let active = true
    source.setData(EMPTY)
    if (props.layers.fillZones && props.fillPrefecture) void loadFill(props.fillPrefecture).then(data=>{
      if (active && data) source.setData(data)
    }).catch(()=>{if (active) latest.current.onError('dataFailed')})
    return ()=>{active=false}
  },[ready,props.fillPrefecture,props.layers.fillZones,props.fillRetry])
  useEffect(()=>{
    const source = ready && mapRef.current?.getSource<GeoJSONSource>('land-use')
    if (!source) return
    let active = true
    source.setData(EMPTY)
    if (props.layers.landUseZones && props.fillPrefecture) void loadLandUse(props.fillPrefecture).then(data=>{
      if (active && data) source.setData(data)
    }).catch(()=>{if (active) latest.current.onError('dataFailed')})
    return ()=>{active=false}
  },[ready,props.fillPrefecture,props.layers.landUseZones,props.fillRetry])
  const planningCode=props.site?.municipalityCode
  useEffect(()=>{
    const source=ready && mapRef.current?.getSource<GeoJSONSource>('planning')
    if (!source) return
    let active=true
    source.setData(EMPTY)
    if (props.layers.planningZones && planningCode) void loadPlanning(planningCode).then(data=>{
      if (active && data) source.setData(data.file)
    }).catch(()=>{if (active) latest.current.onError('dataFailed')})
    return ()=>{active=false}
  },[ready,planningCode,props.layers.planningZones,props.fillRetry])
  const hasEvaluation = !!props.evaluation
  useEffect(() => {
    if (ready && hasEvaluation && mapRef.current && !mapRef.current.loaded()) setMapBusy(true)
  }, [ready, hasEvaluation, props.basemap])
  const previousDiscipline = useRef(props.discipline)
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map || !container.current) return
    let previousBox = ''
    const refit = () => {
      if (!container.current) return
      const {clientWidth, clientHeight} = container.current
      const box = [clientWidth,clientHeight,window.visualViewport?.height,container.current.getBoundingClientRect().top,...Array.from(obstacles,el=>el.getBoundingClientRect().top)].join(',')
      if (box === previousBox) return
      previousBox = box
      map.resize()
      if (latest.current.corridorActive || container.current.closest('.has-site-lens') || latest.current.inquiryUpdate || latest.current.mode !== 'none' || latest.current.addressFocus) return
      if (latest.current.view === 'japan') frameJapan(map, 0)
      else if (props.site && latest.current.mode === 'none') {
        const photo = latest.current.basemap === 'seamlessphoto'
        if (brief) frameBrief(map,props.site)
        else if (photo && props.discipline !== 'all' && props.discipline !== 'power') frameDiscipline(map, props.site, props.discipline)
        else frame(map, props.site, !brief && photo && (map.getPitch() > 1 || (map.isMoving() && !!tiltIntent.get(map))), 0, overview ? overviewPoints(props.evaluation) : undefined, photo ? 18.5 : 15)
      }
    }
    const observer = new ResizeObserver(refit)
    const obstacles = container.current.closest('.workspace-grid')!.querySelectorAll(frameObstacles)
    for (const el of obstacles) observer.observe(el)
    observer.observe(container.current)
    window.visualViewport?.addEventListener('resize',refit)
    return () => { observer.disconnect(); window.visualViewport?.removeEventListener('resize',refit) }
  }, [ready, props.site, props.evaluation, props.discipline, overview,brief])
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map || props.mode !== 'none' || props.corridorActive) return
    setBrief(props.view !== 'site'); exitLens(); setOverview(false)
    setAutoRotate(false)
    setMapBusy(true)
    if (props.view === 'japan') frameJapan(map)
    else if (props.view === 'research' && props.initialFocus) {
      map.stop().jumpTo({ center: props.initialFocus, zoom: props.initialZoom ?? 12, pitch: 0, bearing: 0 })
    } else if (props.view !== 'site') frameRegion(map, props.view)
    else if (props.site) {
      setData(map, 'site', props.site.polygon)
      frame(map, props.site, latest.current.basemap === 'seamlessphoto', 2500, undefined, latest.current.basemap === 'seamlessphoto' ? 18.5 : 15)
    }
  }, [ready, props.view, props.site?.id, props.corridorActive, props.initialFocus, props.initialZoom])
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    if (props.mode !== 'none') return
    if (props.corridorActive) { setData(map, 'samples', EMPTY); return }
    const visible = props.view !== 'japan' && props.view !== 'site'
    const samples = visible ? SAMPLES.filter(s => s.region === props.view) : []
    setData(map, 'samples', featureCollection(samples.map(sample => ({ ...samplePolygon(sample), properties: { id: sample.id } }))))
    const markers = props.view === 'japan' ? REGIONS.map(region => {
      const element = document.createElement('button')
      element.className = `region-marker region-${region.id}`
      element.dataset.testid = `region-marker-${region.id}`
      const count = SAMPLES.filter(s => s.region === region.id && s.kind !== 'ocean').length
      const label = `${region.name[props.lang]} · ${count} ${tr('regionSamples', props.lang)}`
      element.setAttribute('aria-label', label)
      const title = document.createElement('strong'); title.textContent = region.shortName[props.lang]
      const subtitle = document.createElement('span'); subtitle.textContent = String(count)
      element.append(title, subtitle)
      element.onclick = event => { event.stopPropagation(); latest.current.onRegion(region.id) }
      // Keep the dot on the real location; offset only its label so nearby
      // regions remain separate, readable touch targets on a narrow map.
      const anchor = document.createElement('div')
      anchor.className = 'region-marker-anchor'
      const dot = document.createElement('span')
      dot.className = 'region-marker-dot'
      dot.setAttribute('aria-hidden', 'true')
      const x = region.id === 'tama' ? -14 : region.id === 'kitakyushu' ? 0 : 14
      const y = region.id === 'tama' ? -66 : region.id === 'inzai' ? -44 : region.id === 'osaka' ? 16 : region.id === 'kitakyushu' ? 28 : -22
      element.style.top = `${y}px`
      element.style[x < 0 ? 'right' : 'left'] = `${Math.abs(x)}px`
      const leader = document.createElement('span'); leader.className = 'region-marker-leader'; leader.setAttribute('aria-hidden', 'true')
      const endpointY = y + 16
      leader.style.width = `${Math.hypot(x, endpointY)}px`
      leader.style.transform = `rotate(${Math.atan2(endpointY, x)}rad)`
      anchor.append(leader, dot, element)
      return new maplibregl.Marker({ element: anchor, anchor: 'center' }).setLngLat(region.center as [number, number]).addTo(map)
    }).concat(SAMPLES.filter(s => s.kind === 'ocean').map(sample => {
      // Undersea concept sites get their own marker out at sea so they are visible from the Japan overview.
      const element = document.createElement('button')
      element.className = 'region-marker ocean-marker'
      element.dataset.testid = `ocean-marker-${sample.id}`
      element.setAttribute('aria-label', sample[props.lang])
      const title = document.createElement('strong'); title.textContent = props.lang === 'ja' ? '海底DC' : 'Undersea DC'
      const badge = document.createElement('span'); badge.textContent = 'NEW'
      element.append(title, badge)
      element.onclick = event => { event.stopPropagation(); latest.current.onSample(sample) }
      const anchor = document.createElement('div')
      anchor.className = 'region-marker-anchor ocean-marker-anchor'
      const dot = document.createElement('span'); dot.className = 'region-marker-dot'; dot.setAttribute('aria-hidden', 'true')
      const x = 0, y = 82
      element.style.top = `${y}px`; element.style.left = `${x}px`
      const leader = document.createElement('span'); leader.className = 'region-marker-leader'; leader.setAttribute('aria-hidden', 'true')
      leader.style.width = `${Math.hypot(x, y + 16)}px`
      leader.style.transform = `rotate(${Math.atan2(y + 16, x)}rad)`
      anchor.append(leader, dot, element)
      return new maplibregl.Marker({ element: anchor, anchor: 'center' }).setLngLat(sample.center as [number, number]).addTo(map)
    })) : [...samples].sort((a,b) => b.center[1] - a.center[1]).map((sample,index) => {
      const element = document.createElement('button')
      element.className = 'region-sample-marker'
      element.textContent = sampleShortName(sample, props.lang)
      element.setAttribute('aria-label', sample[props.lang])
      element.onclick = event => { event.stopPropagation(); latest.current.onSample(sample) }
      return new maplibregl.Marker({ element, offset: [0, (index - (samples.length - 1) / 2) * 48] }).setLngLat(sample.center as [number, number]).addTo(map)
    })
    return () => markers.forEach(marker => marker.remove())
  }, [ready, props.view, props.lang, props.mode, props.corridorActive])
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map || (props.mode === 'none' && !props.addressFocus)) return
    if (props.mode !== 'none') {
      map.stop().jumpTo({pitch:0, bearing:0})
    } else if (props.addressFocus) {
      setBrief(false)
      const [lng, lat] = props.addressFocus
      const results=latest.current.registryResults
      const camera={pitch:0,bearing:0,duration:reducedMotion()?0:800}
      if (results.length) {
        const [w,s,e,n]=bbox(featureCollection(results))
        const width=map.getContainer().clientWidth
        map.fitBounds([[w,s],[e,n]],{...camera,maxZoom:18,padding:{left:width>850?450:36,top:50,right:50,bottom:50}})
      } else map.flyTo({...camera,center:[lng,lat],zoom:15})
    }
    setAutoRotate(false)
    setOverview(false); setInspection(null)
  }, [ready, props.mode, props.addressFocus])
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    const showSite = props.mode === 'none' || props.mode === 'edit'
    setData(map, 'site', showSite && props.site ? props.site.polygon : EMPTY)
    setData(map, 'setback', showSite && props.site ? buffer(props.site.polygon, -props.assumptions.setbackM, { units: 'meters', steps: 4 }) ?? EMPTY : EMPTY)
    setData(map, 'draft', props.vertices.length >= 2 && props.mode === 'polygon' ? { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: props.vertices.length > 2 ? [...props.vertices,props.vertices[0]] : props.vertices } } : EMPTY)
    map.getCanvas().style.cursor = ['polygon', 'rectangle', 'block'].includes(props.mode) ? 'crosshair' : ''
    if (props.mode === 'polygon') map.doubleClickZoom.disable(); else map.doubleClickZoom.enable()
  }, [ready, props.site, props.vertices, props.mode, props.assumptions.setbackM])
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    const points = props.mode === 'edit' && props.site ? props.site.polygon.geometry.coordinates[0].slice(0, -1) : props.mode === 'polygon' ? props.vertices : []
    const markers = points.map((position, index) => {
      const element = document.createElement('button')
      element.className = 'vertex-marker'; element.textContent = String(index + 1)
      element.setAttribute('aria-label', `${tr('vertex', props.lang)} ${index + 1}`)
      element.addEventListener('click', event => event.stopPropagation())
      const marker = new maplibregl.Marker({ element, draggable: props.mode === 'edit' }).setLngLat([position[0], position[1]]).addTo(map)
      marker.on('dragend', () => { const p = marker.getLngLat(); latest.current.onMoveVertex(index, [p.lng, p.lat]) })
      return marker
    })
    return () => markers.forEach(marker => marker.remove())
  }, [ready, props.mode, props.site, props.vertices, props.lang])
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    const drawing = brief || props.mode !== 'none'
    setData(map, 'layout', !drawing && props.evaluation ? campus(props.evaluation, props.assumptions) : EMPTY)
    setData(map, 'separation', !drawing && props.evaluation ? separationBands(props.evaluation.fit.features, props.assumptions, props.site?.polygon) : EMPTY)
    const nearest = !drawing ? props.evaluation?.nearestSupply : null
    const yard = props.evaluation?.fit.features.features.find(f => f.properties.role === 'substation')
    const landing = props.evaluation?.ocean?.landing?.coordinates
    const estimate = !drawing ? props.evaluation?.gridEstimate : undefined
    const candidates = drawing ? [] : props.evaluation?.candidates ?? []
    setData(map, 'along-road', candidateLines(candidates, true))
    setData(map, 'connection', estimate ? candidateLines(candidates, false) : landing && nearest && props.site ? { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [yard ? centroid(yard).geometry.coordinates : centroid(props.site.polygon).geometry.coordinates, ...(landing ? [landing] : []), nearest.coordinates] } } : EMPTY)
    setData(map, 'connection-endpoints', estimate ? { type: 'Feature', properties: {}, geometry: { type: 'MultiPoint', coordinates: candidates.flatMap(r => r.straight) } } : landing && nearest && props.site ? { type: 'FeatureCollection', features: [centroid(props.site.polygon), { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: nearest.coordinates } }] } : EMPTY)
    const waterHeight = !drawing ? props.flood?.maxLower ?? 0 : 0
    setData(map, 'water', props.site && waterHeight > 0 ? { ...props.site.polygon, properties: { height: waterHeight } } : EMPTY)
    if (props.site && waterHeight > 0) {
      const inner = buffer(props.site.polygon, -1.2, { units: 'meters', steps: 4 })
      const edge = inner ? difference(featureCollection([props.site.polygon, inner])) : props.site.polygon
      setData(map, 'water-edge', edge ? { ...edge, properties: { height: waterHeight } } : EMPTY)
    } else setData(map, 'water-edge', EMPTY)
    const markers: maplibregl.Marker[] = []
    const endpoints = candidates.map(r => ({ point: r.straight[1], name: r.label?.[props.lang], tap: r.kind === 'tap' }))
    if (landing && nearest) endpoints.push({ point: nearest.coordinates, name: assetLabel(nearest)[props.lang], tap: false })
    const distinctNearest = nearest && !landing && !candidates.some(r => r.kind === 'substation' && r.candidateId === nearest.id)
    if (!brief && overview && distinctNearest) {
      const element = document.createElement('button')
      element.className = 'supply-endpoint'
      element.dataset.testid = 'nearest-station'
      element.textContent = assetLabel(nearest, 'substation')[props.lang]
      element.title = stationDistanceNote[props.lang]
      element.onclick = event => { event.stopPropagation(); latest.current.jump('power') }
      markers.push(new maplibregl.Marker({ element, anchor: 'top', offset: [0, 7] }).setLngLat([nearest.coordinates[0], nearest.coordinates[1]]).addTo(map))
    }
    if (!brief && overview) for (const endpoint of endpoints) {
      const element = document.createElement('button')
      element.className = 'supply-endpoint'
      element.dataset.testid = endpoint.tap ? 'tap-endpoint' : 'supply-endpoint'
      element.textContent = endpoint.name || tr('candidateOnly', props.lang)
      element.title = text('右側の「電力」を開く', 'Open Power on the right')[props.lang]
      element.addEventListener('click', event => { event.stopPropagation(); latest.current.jump('power') })
      markers.push(new maplibregl.Marker({ element, anchor: endpoint.tap ? 'bottom' : 'top', offset: [0, endpoint.tap ? -10 : 10] }).setLngLat([endpoint.point[0], endpoint.point[1]]).addTo(map))
    }
    const labels: { element: HTMLButtonElement; priority: number; polygon: Position[] }[] = []
    if (!brief && props.evaluation && props.mode === 'none') for (const f of props.evaluation.fit.features.features.filter(f => f.properties.role !== 'road' && !(props.evaluation?.ocean && !['pod-1'].includes(f.properties.id)))) {
      const element = document.createElement('button')
      element.className = `module-label ${props.discipline !== 'all' && props.discipline !== f.properties.discipline ? 'dimmed' : ''}`
      element.textContent = moduleText(f.properties, props.evaluation, props.lang, props.discipline !== 'building' && props.discipline !== 'cooling', props.discipline, props.assumptions)
      element.setAttribute('aria-label', moduleText(f.properties, props.evaluation, props.lang))
      element.title = moduleText(f.properties, props.evaluation, props.lang)
      element.setAttribute('data-module-id', f.properties.id)
      element.addEventListener('click', event => {
        event.stopPropagation()
        if (!props.editingLayout && !props.evaluation?.ocean && !latest.current.inquiryUpdate?.live) openLens('model', f.properties)
        else setInspection(f.properties)
      })
      const p = centroid(f).geometry.coordinates
      const marker = new maplibregl.Marker({ element, draggable: props.editingLayout, offset: [0, -10], opacity: 1, opacityWhenCovered: 1 }).setLngLat([p[0], p[1]]).addTo(map)
      marker.on('drag', () => { const to = marker.getLngLat(); latest.current.onMoveModule(f.properties.id, [to.lng, to.lat], true) })
      marker.on('dragend', () => {
        const to = marker.getLngLat()
        latest.current.onMoveModule(f.properties.id, [to.lng, to.lat], false)
        marker.setLngLat([p[0], p[1]])
      })
      markers.push(marker)
      labels.push({ element, priority: (props.discipline === f.properties.discipline ? 0 : 10) + (f.properties.role === 'hall' ? 1 : 0), polygon: f.geometry.coordinates[0] })
    }
    const placeLabels = () => {
      const occupied: DOMRect[] = []
      for (const { element, polygon } of [...labels].sort((a, b) => Number(b.element.matches(':focus')) - Number(a.element.matches(':focus')) || a.priority - b.priority)) {
        const points = polygon.map(p => map.project([p[0], p[1]]))
        element.dataset.gridYScreen = JSON.stringify([points[3].x - points[0].x, points[3].y - points[0].y])
        const rect = element.getBoundingClientRect()
        const overlaps = occupied.some(other => rect.left < other.right + 5 && rect.right + 5 > other.left && rect.top < other.bottom + 5 && rect.bottom + 5 > other.top)
        element.style.visibility = overlaps ? 'hidden' : 'visible'
        if (!overlaps) occupied.push(rect)
      }
    }
    map.on('render', placeLabels)
    placeLabels()
    let animation = 0
    if (!brief && props.evaluation && !reducedMotion()) {
      const started = performance.now()
      const rise = (now: number) => {
        const progress = Math.min(1, (now - started) / 850)
        for (const id of ['layout', 'layout-muted']) {
          const scale = 1 - (1 - progress) ** 3
          map.setPaintProperty(id, 'fill-extrusion-height', ['*', ['get', 'height'], scale])
          map.setPaintProperty(id, 'fill-extrusion-base', ['*', ['coalesce', ['get', 'base'], 0], scale])
        }
        if (progress < 1) animation = requestAnimationFrame(rise)
      }
      animation = requestAnimationFrame(rise)
    } else for (const id of ['layout', 'layout-muted']) {
      map.setPaintProperty(id, 'fill-extrusion-height', ['get', 'height'])
      map.setPaintProperty(id, 'fill-extrusion-base', ['coalesce', ['get', 'base'], 0])
    }
    return () => { map.off('render', placeLabels); cancelAnimationFrame(animation); markers.forEach(marker => marker.remove()) }
  }, [ready, props.evaluation, props.site, props.assumptions, props.lang, props.flood, props.discipline, props.mode, overview, waterVisible, props.editingLayout,brief])
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    const discipline = props.discipline
    map.setFilter('layout', discipline === 'all' ? null : ['==', ['get', 'discipline'], discipline])
    map.setFilter('layout-muted', discipline === 'all' ? ['==', ['get', 'id'], '__none__'] : ['!=', ['get', 'discipline'], discipline])
    map.setPaintProperty('site-outline', 'line-width', discipline === 'civil' ? 5 : 3)
    map.setPaintProperty('setback-line', 'line-width', discipline === 'civil' ? 3 : 1.5)
  }, [ready, props.discipline])
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    if (brief || !props.site || !props.evaluation || props.mode !== 'none') {
      for (const source of ['discipline-objects', 'discipline-lines', 'context-assets', 'unused']) setData(map, source, EMPTY)
      return
    }
    const geometry = disciplineGeometry(props.discipline, props.site, props.evaluation, props.assumptions, props.terrain, props.power)
    setData(map, 'discipline-objects', geometry.objects)
    setData(map, 'discipline-lines', geometry.lines)
    setData(map, 'context-assets', geometry.context)
    setData(map, 'unused', geometry.unused)
    container.current?.setAttribute('data-discipline', props.discipline)
    container.current?.setAttribute('data-discipline-objects', String(geometry.objects.features.length))
    container.current?.setAttribute('data-discipline-kinds', JSON.stringify([...new Set([...geometry.objects.features, ...geometry.lines.features].map(f => f.properties.kind))]))
    container.current?.setAttribute('data-discipline-context', String(geometry.context.features.length))
    container.current?.setAttribute('data-layout-modules', JSON.stringify(props.evaluation.fit.features.features.filter(f => f.properties.role !== 'road').map(f => ({ id: f.properties.id, role: f.properties.role, center: centroid(f).geometry.coordinates }))))
    const projectedCampus = props.evaluation.fit.features.features.flatMap(f => f.geometry.coordinates[0].map(p => map.project([p[0], p[1]])))
    container.current?.setAttribute('data-campus-width', String(projectedCampus.length ? (Math.max(...projectedCampus.map(p => p.x)) - Math.min(...projectedCampus.map(p => p.x))) / map.getContainer().clientWidth : 0))
    map.setPaintProperty('layout-muted', 'fill-extrusion-opacity', ['civil', 'access'].includes(props.discipline) ? .05 : .18)
    if (props.discipline !== 'all') {
      const campus = props.evaluation.fit.features.features
      map.setFilter('layout', props.discipline === 'cooling' ? ['in', ['get', 'role'], ['literal', ['hall', 'cooling']]] : props.discipline === 'civil' ? ['==', ['get', 'id'], '__none__'] : props.discipline === 'access' ? ['==', ['get', 'role'], 'road'] : ['==', ['get', 'discipline'], props.discipline])
      if (props.discipline === 'cooling') {
        const halls = campus.filter(f => f.properties.role === 'hall')
        const max = Math.max(...halls.map(area), 1)
        map.setPaintProperty('layout', 'fill-extrusion-color', ['case', ['==', ['get', 'role'], 'hall'], ['match', ['get', 'id'],
          ...halls.flatMap(f => [f.properties.id, `hsl(${Math.round(40 - area(f) / max * 28)},70%,${Math.round(75 - area(f) / max * 25)}%)`]), '#d59465'], ['get', 'color']])
      }
      else map.setPaintProperty('layout', 'fill-extrusion-color', ['get', 'color'])
      if (!campus.length) setAutoRotate(false)
    } else map.setPaintProperty('layout', 'fill-extrusion-color', ['get', 'color'])
  }, [ready, props.evaluation, props.discipline, props.site, props.assumptions, props.terrain, props.power, props.mode,brief])
  useEffect(() => {
    const map = mapRef.current
    const changed = previousDiscipline.current !== props.discipline
    previousDiscipline.current = props.discipline
    if (!ready || !map || brief || !props.site || !props.evaluation || props.mode !== 'none') return
    if (props.discipline === 'power') {
      frame(map, props.site, true, 1000, overviewPoints(props.evaluation))
      setOverview(true)
    } else {
      if (props.discipline === 'all' && changed) frame(map, props.site, true, 1000)
      else if (props.discipline !== 'all') frameDiscipline(map, props.site, props.discipline)
      setOverview(false)
    }
  }, [ready, props.discipline, hasEvaluation])
  useEffect(() => {
    if (!autoRotate || !ready || props.corridorActive || reducedMotion()) return
    const map = mapRef.current
    if (!map) return
    map.stop()
    let previous = performance.now(), raf = 0
    const orbit = (now: number) => {
      map.jumpTo({ bearing: map.getBearing() + (now - previous) * .006 })
      previous = now
      raf = requestAnimationFrame(orbit)
    }
    raf = requestAnimationFrame(orbit)
    return () => cancelAnimationFrame(raf)
  }, [ready, autoRotate, props.corridorActive])
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready || brief || !props.layers.lots) return
    let sequence = 0
    const update = () => {
      const id = ++sequence
      const view = map.getBounds()
      const bounds = [view.getWest(), view.getSouth(), view.getEast(), view.getNorth()]
      if (map.getZoom() < 9) {
        latest.current.onLotCoverage(false)
        setData(map, 'lots', EMPTY)
        return
      }
      void loadLotCells(bounds).then(lots => {
        if (sequence !== id) return
        const features = (lots ?? []).filter(lot => boundsOverlap(lot.bbox!, bounds))
        latest.current.onLotCoverage(features.length > 0)
        setData(map, 'lots', { type: 'FeatureCollection', features })
      }).catch(() => {
        if (sequence !== id) return
        setData(map, 'lots', EMPTY)
        latest.current.onError('tileError')
      })
    }
    update()
    map.on('moveend', update)
    return () => {
      sequence++
      latest.current.onLotCoverage(false)
      map.off('moveend', update)
      if (mapRef.current === map) setData(map, 'lots', EMPTY)
    }
  }, [ready, brief, props.layers.lots])
  useEffect(()=>{
    const map=mapRef.current
    if(!map || !ready || !props.layers.registry || !props.external)return
    let active=true
    void import('./registryLayer').then(({installRegistry})=>{if(active)installRegistry(map)}).catch(()=>{if(active)latest.current.onError('tileError')})
    return ()=>{active=false;if(mapRef.current===map && map.getSource('registry')){
      for(const id of ['registry-fill','registry-outline','registry-label'])if(map.getLayer(id))map.removeLayer(id)
      map.removeSource('registry')
    }}
  },[ready,props.layers.registry,props.external])
  useEffect(()=>{
    const map=mapRef.current
    if(!map || !ready)return
    if(!props.registryResults.length){setData(map,'registry-results',EMPTY);return}
    let active=true
    void import('./registryResults').then(({showResults})=>{if(active)showResults(map,props.registryResults,props.selectedLots)})
    return ()=>{active=false}
  },[ready,props.registryResults,props.selectedLots])
  useEffect(()=>{
    const map=mapRef.current
    if (!ready || !map) return
    if (brief && props.site)
      frameBrief(map,props.site)
  },[ready,brief,props.site])
  const voltageKey = voltageLegend(props.lang)
  const editingSummary = props.editingLayout && props.discipline === 'all'
  useEffect(() => {
    if (!inspection && !lens) return
    const dismiss = (event: KeyboardEvent) => { if (event.key === 'Escape' && !document.querySelector('dialog[open], :popover-open')) { if (lens) closeLens(); else setInspection(null) } }
    window.addEventListener('keydown', dismiss)
    return () => window.removeEventListener('keydown', dismiss)
  }, [inspection, lens, props.site])
  useEffect(() => {
    if (lens && (!canInspect || props.discipline !== 'all' || props.basemap !== 'seamlessphoto' || showInquiry)) exitLens()
  }, [lens, !!canInspect, props.discipline, props.basemap, !!showInquiry])
  const disciplineCard = props.mode === 'none' && props.evaluation && !props.evaluation.ocean && <details className={`discipline-card ${editingSummary ? 'layout-editing-card' : ''}`} data-testid={`discipline-card-${props.discipline}`}><summary>{DISCIPLINES[props.discipline][props.lang]}</summary><section className="chip-popup"><p>{fittingTarget(props.evaluation,props.assumptions,props.lang)}</p>{disciplineFigures(props.discipline, props.evaluation, props.assumptions, props.terrain, props.lang).map(([label, value]) => <div key={label}><span>{label}</span><b>{value}</b></div>)}</section></details>
  return <section className={`map-stage ${lens && canInspect ? 'has-site-lens' : ''} ${showInquiry ? 'has-inquiry-update' : ''}`} aria-label={tr('mapLabel', props.lang)}>
    <div className="map-command-row">
    {props.view !== 'japan' && <button className="map-tool" onClick={props.onJapan}>{text('← 日本全体','← All Japan')[props.lang]}</button>}
    {autoRotate && <button className="map-tool" onClick={() => setAutoRotate(false)}>{text('回転を止める','Stop rotation')[props.lang]}</button>}
    {props.site && <><button className="map-tool" popoverTarget="brief-display">{text('表示','Display')[props.lang]}</button>
    <div className="brief-menu" popover="auto" id="brief-display">{props.displayTools}<button className="map-tool" onClick={()=>{setBrief(false);props.onAerial()}}>{tr('aerialView', props.lang)}</button>{brief && disciplineCard}<div className="map-view-tools">
      {props.inquiryUpdate && !showInquiry && <button className="map-tool icon-button" title={props.lang === 'ja' ? '通話による地図の更新' : 'Call update on map'} aria-label={props.lang === 'ja' ? '通話による地図の更新' : 'Call update on map'} onClick={() => setHiddenCall(null)}><Icon name="phone" size={16} /></button>}
      <div className="dimension-switch">{[false,true].map(three => <button key={String(three)} className="map-tool" aria-label={tr(three ? 'switch3d' : 'switch2d', props.lang)} aria-pressed={tilted === three} onClick={() => { setBrief(false); mapRef.current?.easeTo({pitch:three ? 58 : 0, duration:reducedMotion() ? 0 : 350}) }}>{three ? '3D' : '2D'}</button>)}</div>
      <button className="map-tool icon-button" title={tr('focus', props.lang)} aria-label={tr('focus', props.lang)} onClick={() => { if (mapRef.current && props.site) { setBrief(false); frame(mapRef.current, props.site, tilted, 850, undefined, props.basemap === 'seamlessphoto' ? 18.5 : 15); setOverview(false) } }}><Icon name="focus" /></button>
    </div>
      {props.mode === 'none' && props.evaluation && <>

      {props.evaluation.fit.features.features.length > 0 && <div className="orbit-controls" aria-label={tr('resetView', props.lang)}>
        {(['rotateLeft', 'rotateRight', 'tiltUp', 'tiltDown'] as const).map((key, i) => <button key={key} className="icon-button" title={tr(key, props.lang)} aria-label={tr(key, props.lang)} onClick={() => {
          const map = mapRef.current
          if (!map) return
          setAutoRotate(false)
          setBrief(false)
          map.easeTo({ bearing: map.getBearing() + (i === 0 ? -45 : i === 1 ? 45 : 0), pitch: Math.max(0, Math.min(75, map.getPitch() + (i === 2 ? 10 : i === 3 ? -10 : 0))), duration: reducedMotion() ? 0 : 600 })
        }}><Icon name={key} size={16} /></button>)}
        <button className="icon-button" title={tr('resetView', props.lang)} aria-label={tr('resetView', props.lang)} onClick={() => { setBrief(false);setAutoRotate(false); if (mapRef.current && props.site) frame(mapRef.current, props.site, true); setOverview(false) }}><Icon name="resetView" size={16} /></button>
        <button className="icon-button" title={tr('autoRotate', props.lang)} aria-label={tr('autoRotate', props.lang)} aria-pressed={autoRotate} disabled={reducedMotion()} onClick={() => {setBrief(false);setAutoRotate(value => !value)}}><Icon name="autoRotate" size={16} /></button>
        <Tip label={tr('cameraHelp', props.lang)} placement="end">{tr('orbitHint', props.lang)}</Tip>
      </div>}
      </>}
    {props.mode === 'none' && props.evaluation && !props.evaluation.ocean && <>
      {props.evaluation.fit.features.features.length > 0 ? <div><div className="discipline-buttons">{(Object.keys(DISCIPLINES) as Discipline[]).map(key => <button key={key} className={props.discipline === key ? 'selected' : ''} aria-pressed={props.discipline === key} onClick={() => {setBrief(false);props.setDiscipline(key);document.getElementById('brief-display')?.hidePopover()}}><Icon name={key} size={17} />{DISCIPLINES[key][props.lang]}</button>)}</div>
        <div className={`discipline-legend legend-${props.discipline}`} data-testid={`discipline-legend-${props.discipline}`}><span>{tr(`${props.discipline}Scene`, props.lang)}</span>{props.discipline === 'power' && <Tip label={straightLabel[props.lang]} placement="up end">{routeNote[props.lang]}</Tip>}{props.discipline === 'power' && <span className="brief-key">{voltageKey.map(([color,label])=><span key={label}><i style={{background:color}}/>{label}</span>)}</span>}{props.discipline === 'civil' && <span>{tr('unusedCorners', props.lang)}</span>}
          {['civil', 'access', 'cooling'].includes(props.discipline) && <Tip label={tr('moreInfo', props.lang)} placement="up end">{props.discipline === 'civil' ? tr('civilHint', props.lang) : props.discipline === 'access' ? props.evaluation.fit.accessWarning?.[props.lang] ?? tr('accessHint', props.lang) : tr('coolingUnknown', props.lang)}</Tip>}</div>
      </div> : <div className="discipline-dock no-layout" role="status"><strong>{tr('noLayout', props.lang)}</strong>{props.evaluation.fit.reason && <p>{props.evaluation.fit.reason[props.lang]}</p>}</div>}
    </>}</div>
    {props.evaluation && !props.evaluation.ocean && <><button className="map-tool" popoverTarget="brief-layout">{text('配置','Layout')[props.lang]}</button><div id="brief-layout" onToggle={e=>{if(e.newState==='open' && mapRef.current && props.site){exitLens();setBrief(false);props.onAerial();frame(mapRef.current,props.site,true)}}} className="brief-menu" popover="auto">{props.layoutTools}</div></>}
    {props.mode==='none' && props.evaluation && <div className="camera-controls" onClick={exitLens}><button aria-pressed={brief} className={brief?'selected':''} onClick={()=>{props.onBrief();setBrief(true);setOverview(false);setAutoRotate(false);if(brief && mapRef.current && props.site)frameBrief(mapRef.current,props.site)}}>{text('概要','Site brief')[props.lang]}</button><button aria-pressed={!lens && !brief && !overview} className={!lens && !brief && !overview ? 'selected' : ''} onClick={() => { setBrief(false); props.onAerial(); if (mapRef.current && props.site) frame(mapRef.current, props.site, true); setOverview(false) }}>{tr('siteView', props.lang)}</button><button aria-pressed={!brief && overview} className={!brief && overview ? 'selected' : ''} onClick={() => { setBrief(false); if (mapRef.current && props.site) frame(mapRef.current, props.site, false, 850, overviewPoints(props.evaluation)); setOverview(true) }}>{tr('overview', props.lang)}</button></div>}</>}
    {canInspect && <div className="lens-tools">
      {!!props.evaluation?.fit.features.features.length && <button aria-pressed={lens === 'model'} onClick={() => lens === 'model' ? closeLens() : openLens('model')}>{text('3D設備','3D equipment')[props.lang]}</button>}
      <button onClick={() => props.onOffice()}>{text('窓口の進捗','Office progress')[props.lang]}</button>
    </div>}
    </div>
    <div className="comparison-host" ref={props.compareHost}/>
    <div className="map-viewport">
    <div ref={container} className={`map-canvas ${overview ? 'overview' : ''} ${tilted ? '' : 'flat'}`} data-testid="map" />
    {ready && mapRef.current && brief && props.site && <BriefMap map={mapRef.current} site={props.site} items={props.evaluation ? briefCallouts(props.evaluation,props.lang,props.flood) : []} jump={props.jump}/>}
    {ready && mapRef.current && lens && canInspect && props.site && props.evaluation && !showInquiry && <SectionBoundary lang={props.lang}>
      <SiteLens key={props.site.id + lens} map={mapRef.current} site={props.site} result={props.evaluation} lang={props.lang} assumptions={props.assumptions} items={props.items} change={props.change} onPlant={props.onPlant}
        selected={inspection?.id} onSelect={setInspection} onClose={closeLens} onOffice={props.onOffice} onCloseUp={props.onCloseUp} onEdit={() => props.jump('fit')} />
    </SectionBoundary>}
    {mapBusy && !mapFailed && <span role="status" className="map-loading">{text("地図を読み込み中…","Loading map…")[props.lang]}</span>}
    {mapFailed && <div className="map-failed"><Icon name="hazards" size={32} /><p>{tr('mapError', props.lang)}</p></div>}
    {ready && mapRef.current && props.site && props.inquiryUpdate && showInquiry && <SectionBoundary lang={props.lang}><Suspense fallback={null}><InquiryMapUpdates key={`${props.site.id}:${props.inquiryUpdate.callId}`} map={mapRef.current} site={props.site} update={props.inquiryUpdate} lang={props.lang} onHide={() => setHiddenCall(props.inquiryUpdate!.callId)} /></Suspense></SectionBoundary>}
    {props.mode === 'none' && props.evaluation?.ocean && <div className="discipline-card ocean-card-figures" data-testid="ocean-card"><strong>{props.lang === 'ja' ? '海底データセンター（概念配置）' : 'Underwater DC (concept)'}</strong>{([
      [props.lang === 'ja' ? 'ポッド数' : 'Pods', `${props.evaluation.ocean.pods} ${props.lang === 'ja' ? '基' : ''}`],
      [props.lang === 'ja' ? '1基あたり' : 'Per pod', `${props.evaluation.ocean.podRacks} ${props.lang === 'ja' ? 'ラック' : 'racks'} · ${props.evaluation.ocean.podKw} kW`],
      [props.lang === 'ja' ? 'IT容量' : 'IT capacity', `${props.evaluation.fit.itMw.toFixed(1)} MW`],
      [props.lang === 'ja' ? '水深' : 'Depth', `${props.evaluation.ocean.assumedDepthM} m${props.evaluation.ocean.depthMeasured ? (props.lang === 'ja' ? '（推定）' : ' (est.)') : (props.lang === 'ja' ? '（仮定）' : ' (assumed)')}`],
      [props.lang === 'ja' ? '水圧' : 'Pressure', `≈ ${(1 + props.evaluation.ocean.pressureMpa / 0.101325).toFixed(1)} ${props.lang === 'ja' ? '気圧' : 'atm'}`],
      [props.lang === 'ja' ? 'ケーブル長' : 'Cable length', props.evaluation.ocean.cableKm === null ? '—' : `≈ ${props.evaluation.ocean.cableKm.toFixed(1)} km`],
    ] as [string, string][]).map(([label, value]) => <div key={label}><span>{label}</span><b>{value}</b></div>)}<button className="button primary seabed-open" data-testid="open-seabed" onClick={props.onSeabed}>{props.lang === 'ja' ? '海底を3Dで見る' : 'View seabed in 3D'} →</button></div>}
    </div>
    <div className="map-message-row">
    {!lens && inspection && props.evaluation && props.mode === 'none' && <div className="module-inspection" role="status"><strong>{moduleText(inspection, props.evaluation, props.lang)}</strong><span>{inspection.height} m · {tr('conceptCapacity', props.lang)}</span><button className="icon-button" aria-label={tr('close', props.lang)} onClick={() => setInspection(null)}><Icon name="close" size={14} /></button></div>}

    {capacityNote(props.evaluation, props.lang) && <p className="capacity-note">{capacityNote(props.evaluation, props.lang)}</p>}
    {fallback && props.basemap === 'seamlessphoto' && <span className="aerial-fallback">{aerialNote[props.lang]}</span>}
      {props.mode === 'none' && props.evaluation && <>
        {!brief && waterVisible && props.flood && (props.flood.maxLower ?? 0) > 0 && <span data-testid="water-volume">{depthRange(props.flood.maxLower, props.flood.maxUpper, props.lang)} · {tr('waterVolume',props.lang)}</span>}
      {overview && !props.evaluation.ocean && <div className="connection-caption mono">{routeSummary(props.evaluation.gridEstimate, props.lang)}</div>}
      {overview && props.evaluation.ocean && props.evaluation.nearestSupply && <div className="connection-caption mono">{props.evaluation.nearestSupply.km.toFixed(2)} km · {props.evaluation.nearestSupply.voltage ? `${props.evaluation.nearestSupply.voltage / 1000} kV` : tr('voltageUnknown', props.lang)} · {tr('candidateOnly', props.lang)}</div>}
      </>}
    </div>
    <div className="map-bottom-stack">
      {props.basemap !== 'seamlessphoto' && props.site && <button className="cartographic-note" aria-label={tr(detailLimit ? 'maxDetailReached' : 'cartographicZoom', props.lang)} onClick={props.onAerial}><Icon name="layers" size={14} />{tr(detailLimit ? 'maxDetailShort' : 'cartographicShort', props.lang)}<span className="tip-bubble" aria-hidden="true">{tr(detailLimit ? 'maxDetailReached' : 'cartographicZoom', props.lang)}</span></button>}
    {!brief && disciplineCard}
    {props.mode === "none" && (props.evaluation || props.layers.lots || props.layers.slope || props.layers.flood || props.layers.surge || props.layers.tsunami || props.layers.landslide) && <details className="map-legends" key={`${brief}-${overview}-${lens}`} open={!lens && window.innerWidth >= 768}><summary>{text("凡例","Legend")[props.lang]}</summary><div className="map-layer-notes chip-popup">
      {brief && <div className="brief-key">{[
        ...voltageKey,
        ['#ffd66a',text('敷地','Parcel')[props.lang]],
        ['#76500e',text('変電所（大は最寄り）','Substation (larger = nearest)')[props.lang]],
        ['#60594d','1 / 2 / 4 km'],
        ['#ffc0bc',text('洪水','Flood')[props.lang]]
      ].map(([color,label])=><span key={label}><i className={color === '#76500e' ? 'station-swatch' : undefined} style={{background:color === '#76500e' ? '#fff3cf' : color}}/>{label}</span>)}</div>}
      {!brief && <>{props.site && <div className="parcel-key"><span>{text('敷地境界','Parcel boundary')[props.lang]}</span><span>{text('建築可能範囲／セットバック','Buildable area / setback')[props.lang]}</span></div>}{props.layers.lots && <div className="overlay-coverage-note">{lotCaption(props.site,props.lotsInView)[props.lang]}</div>}
      {ready && props.layers.slope && mapRef.current && <SlopeLegend map={mapRef.current} lang={props.lang} terrain={props.terrain} />}
      {props.layers.lines && props.power?.assets.features.some(f => ['line','minor_line'].includes(f.properties.power ?? '')) && <span className="power-line-key">{text('送電線','Transmission line')[props.lang]}</span>}
      {props.layers.substations && props.power?.assets.features.some(f => f.properties.power === 'substation') && <span className="station-key">{text('変電所','Substation')[props.lang]}</span>}
      {!!props.evaluation?.candidates?.length && !props.evaluation.ocean && <RouteLegend candidates={props.evaluation.candidates} lang={props.lang} />}
      {(props.layers.flood || props.layers.surge || props.layers.tsunami || props.layers.landslide) && <div className="overlay-coverage-note"><span>{hazardMissing ? text('この地域では重ね表示を取得できません（評価は別に取得した結果です）','Overlay unavailable in this area. The evaluation uses separately retrieved results.')[props.lang] : tr('overlayCoverageShort', props.lang)}</span><Tip label={tr('aboutHazards', props.lang)} placement="up">{tr('overlayCoverage', props.lang)}</Tip></div>}
      {props.mode === 'none' && props.evaluation && !props.evaluation.ocean && props.evaluation.fit.features.features.length > 0 && <div className="map-layout-key">{Object.entries(visibleBuildings).map(([role,color]) => <span key={role}><i style={{background:color}} /> {ROLE_LABELS[role as LayoutProperties['role']][props.lang]}</span>)}<span>┄ {props.lang === 'ja' ? '消防離隔（仮定）' : 'Fire separation (assumed)'}</span>{props.evaluation.fit.features.features.some(f => f.properties.id === 'provisional-access') && <span><i className="gate-key" /> {tr('provisionalGate', props.lang)}</span>}{(props.flood?.maxLower ?? 0) > 0 && <label><input type="checkbox" checked={waterVisible} onChange={event => setWaterVisible(event.target.checked)} />{tr('conceptWater', props.lang)}</label>}</div>}
      {props.mode === 'none' && props.evaluation?.ocean && <div className="map-layout-key ocean-key"><i className="pod-key" />{props.lang === 'ja' ? 'ポッド（海底に設置）' : 'Pods (seabed)'}<i className="cable-key" />{props.lang === 'ja' ? '海底ケーブル → 陸揚げ → 変電所' : 'Subsea cable → landing → substation'}<span>┄ {tr('setback', props.lang)}</span></div>}
    </>}</div></details>}

    </div>
  </section>
})
