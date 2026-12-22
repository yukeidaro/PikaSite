import { acceptsSavedConversation } from './engine/agentRun'
import { loadOverlaySelection, officialLayers, overlayGroups, type OverlayId } from './officialLayers'
import { Feedback, FeedbackView } from './backend/launcher'
import { backendConfigured, recordEvent, recordUsage } from './backend/client'
import { cloudAccount, deviceKey } from './backend/cloudStore'
import { Account, AccountHeader, TrialBanner, WorkspaceChip } from './backend/account'
import { previewLimit } from './backend/trials'
import type { WorkspaceTool } from './backend/workspaces'
import { useLotEvaluation } from './components/useLotEvaluation'
import { lotCaption, LotSource } from './components/LotSource'
import { Suspense, useContext, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { area, centroid } from '@turf/turf'
import type { Position } from 'geojson'
import type { Map as GLMap } from 'maplibre-gl'
import { DEFAULTS, HAZARD_CATALOG } from './config'
import { usePlanningEvaluation } from './components/usePlanningEvaluation'
import { planningBasis,planningSource } from './engine/planningData'
import { useLandUseEvaluation } from './components/useLandUseEvaluation'
import { useSurveyForest } from './components/useSurveyForest'
import { useFaultEvaluation } from './components/useFaultEvaluation'
import { landNames, landBasis, landSources, okayamaNote } from './engine/landUseData'
import { useFillEvaluation } from './components/useFillEvaluation'
import { fillBasis, fillKinds, fillSource } from './engine/fillRegulation'
import { combinedAddressName, importedAddress, addressLots, geocoderLocality, lotSearchPlaceLabel, sitePlace } from './engine/addressLots'
import { collectEvidence, GSI_POWER_SOURCE, dataUrl, loadPower, mergeAssets, REGIONS, reverseAddress, samplePolygon, registryCenter, REGISTRY_SOURCE_PROPERTY, searchAddress, setExternalServices, SAMPLES } from './data'
import { jstDate } from './format'
import { intersectZoning } from './engine/evaluate'
import { evaluateSite, projectDecision } from './engine/project'
import { bathyStats } from './bathymetry'
import { editLayout, validateLayout, type LayoutAction } from './engine/layout'
import { pickBlock } from './engine/features'
import { addressBoundary, bundledAddressLot } from './engine/addressBoundary'
import { polygonFromVertices, rectangle, revisedSite } from './engine/geometry'
import { sampleShortName, tr } from './i18n'
import type { UiKey } from './i18n'
import { snapshotDiffers, readUrlTarget, writeUrlTarget, readWorkingSite, saveWorkingSite, clearLocalSiteData, readExternalServices, readLanguage, readSaved, writeExternalServices, writeLanguage, writeSaved } from './storage'
import type { Assets, Assumptions, Discipline, Evidence, InquiryRecord, LayoutInput, PowerData, Sample, SavedSite, Site, Text } from './types'
import { text } from './types'
import { FLOOD_LEGEND } from './engine/raster'
import type { DrawMode, Layers, MapHandle } from './components/MapView'
import { PikaAvatar } from './components/PikaAvatar'
import { EvaluationPanel } from './components/EvaluationPanel'
import { LoginRequired } from './components/LoginRequired'
import { CoordinateField, Icon, Modal, RecoveryBoundary, SectionBoundary, Tip } from './components/ui'
import { lazyRetry } from './lazyRetry'
import type { LotSeed } from './components/LotLookup'
import type { RegistryLot } from './engine/lotSearch'
const LotLookup = lazyRetry(()=>import('./components/LotLookup'))
const LayoutEditor = lazyRetry(() => import('./components/LayoutEditor').then(module => ({ default: module.LayoutEditor })))
import { useMunicipalData } from './components/useMunicipalData'
import { useVoiceAvailability } from './components/useVoiceAvailability'
import { AgentHome } from './components/AgentHome'
import { boundaryRecords, hasRecordedAnswer } from './engine/inquiryAnswers'
import { generateInquiries } from './engine/inquiries'
import { PROGRESS_TITLE, withHistory } from './engine/officeProgress'
import { latestMapCall, type InquiryMapUpdate } from './engine/inquiryMap'
import { inquiryIds, inquiryProgress } from './engine/inquiryState'
const Inquiries = lazyRetry(() => import('./components/Inquiries').then(module => ({ default: module.Inquiries })))
const AnswerLog = lazyRetry(() => import('./components/Inquiries').then(module => ({ default: module.AnswerLog })))
const FacilityEditor = lazyRetry(() => import('./components/FacilityEditor').then(module => ({ default: module.FacilityEditor })))

const AssumptionsEditor = lazyRetry(() => import('./components/Assumptions').then(module => ({ default: module.AssumptionsEditor })))
const OfficeProgress = lazyRetry(() => import('./components/OfficeProgress').then(module => ({ default: module.OfficeProgress })))
const Comparison = lazyRetry(() => import('./components/Comparison').then(module => ({ default: module.Comparison })))
const BulkImport = lazyRetry(() => import('./components/BulkImport'))
const Survey = lazyRetry(() => import('./components/SurveyDeliverable').then(m => ({ default: m.SurveyDeliverable })))
const Report = lazyRetry(() => import('./components/Report').then(module => ({ default: module.Report })))
const FacilityView = lazyRetry(() => import('./components/FacilityView').then(module => ({ default: module.FacilityView })))
const SeabedView = lazyRetry(() => import('./components/SeabedView').then(module => ({ default: module.SeabedView })))
const MapView = lazyRetry(() => import('./components/MapView').then(module => ({ default: module.MapView })))
const WelcomeZones = lazyRetry(() => import('./components/WelcomeZones'))
const CorridorScan = lazyRetry(() => import('./components/CorridorScan'))
const WorkspaceTools = lazyRetry(() => import('./components/WorkspaceTools'))

const startsInAgent = (params: URLSearchParams, tenant: boolean) => location.hash === '#agent'
  || (location.hash !== '#map' && (params.get('workspace') === 'agent' || !tenant && params.get('workspace') !== 'map'))

export default function App() {
  const account = useContext(Account)
  const workspaceSettings = account?.workspace?.settings
  const [sectionRequest, jumpSection] = useState<{section: import('./components/siteBrief').Section} | null>(null)
  const [languagePreference] = useState(readLanguage)
  const [lang, setLang] = useState(languagePreference.lang)
  const [agent, setAgent] = useState(() => startsInAgent(new URLSearchParams(location.search), !!workspaceSettings))
  const [leftTab, setLeftTab] = useState<'sites' | 'layers'>('sites')
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [parcelToolsOpen, setParcelToolsOpen] = useState(false)
  const [corridor, setCorridor] = useState<'open' | 'closed' | null>(null)
  const [corridorMap, setCorridorMap] = useState<GLMap | null>(null)
  const corridorToggle = useRef<HTMLButtonElement>(null)
  const corridorOpen = corridor === 'open'
  const parcelToolsToggle = useRef<HTMLButtonElement>(null)
  const [liveMapUpdate, setLiveMapUpdate] = useState<InquiryMapUpdate | null>(null)
  const [site, setSite] = useState<Site | null>(null)
  const [mapFocus] = useState(() => {
    const raw = new URLSearchParams(location.search).get('focus')?.split(',').map(Number)
    if (raw?.length === 2 && raw.every(Number.isFinite) && Math.abs(raw[0]) <= 180 && Math.abs(raw[1]) <= 85) return { center: raw as [number, number], zoom: 12 }
    return workspaceSettings?.focus
  })
  const initialFocus = mapFocus?.center
  const [view, setView] = useState(initialFocus ? 'research' : 'japan')
  const [layout, setLayout] = useState<LayoutInput>({ option: 'A', rotation: 0, edited: false })
  const [editingLayout, setEditingLayout] = useState(false)
  const [layoutReason, setLayoutReason] = useState<Text | null>(null)
  const removedHalls = useRef<NonNullable<LayoutInput['features']>['features']>([])
  const [blockMessage, setBlockMessage] = useState<Text | null>(null)
  const [blockLoading, setBlockLoading] = useState(false)
  const [evidence, setEvidence] = useState<Evidence | null>(null)
  const [power, setPower] = useState<PowerData | null>(null)
  const [assumptions, setAssumptions] = useState<Assumptions>({ ...DEFAULTS })
  const [mode, setMode] = useState<DrawMode>('none')
  const [vertices, setVertices] = useState<Position[]>([])
  const [rectangleHa, setRectangleHa] = useState(6)
  const [rectangleInput, setRectangleInput] = useState('6')
  const [rectangleValid, setRectangleValid] = useState(true)
  const [evaluationError,setEvaluationError] = useState(false)
  const [loading, setLoading] = useState(false)
  const [stages, setStages] = useState<string[]>([])
  const [notice, setNotice] = useState<UiKey | null>(null)
  const [basemap, setBasemap] = useState<'pale' | 'std' | 'seamlessphoto'>('pale')
  const [lotsInView,setLotsInView] = useState(false)
  const [overlays, setOverlays] = useState<OverlayId[]>(loadOverlaySelection)
  const [overlayOpacity, setOverlayOpacity] = useState(.6)
  useEffect(() => {
    try { sessionStorage.setItem(deviceKey('pika-official-layers'), JSON.stringify(overlays)) } catch { /* Storage may be disabled. */ }
  }, [overlays])
  const [layers, setLayers] = useState<Layers>({ registry:false,landUseZones:false,planningZones:false,fillZones:false, lots: false, slope: false, flood: false, surge: false, tsunami: false, landslide: false, lines: true, gsiLines: false, substations: true, dc: true })
  const [discipline, setDiscipline] = useState<Discipline>('all')
  const [progressTopic,setProgressTopic]=useState<string>()
  const [facilityPick, setFacilityPick] = useState<string | null>(null)
  const [modal, setModal] = useState<'assumptions' | 'compare' | 'matching' | 'bulk' | 'welcome' | 'survey' | 'report' | 'sources' | 'answers' | 'progress' | 'seabed' | 'facility' | null>(null)
  const [bulkOpened, setBulkOpened] = useState<boolean | string>(false)
  const [openFaults, setOpenFaults] = useState(false)
  const [snapshot, setSnapshot] = useState<string | null>(null)
  const [capturing, setCapturing] = useState(false)
  const [inquiriesOpen, setInquiriesOpen] = useState(false)
  const [reportTab, setReportTab] = useState<'report' | 'draft'>('report')
  const [externalPreference] = useState(() => {
    const preference = readExternalServices()
    setExternalServices(preference.enabled)
    return preference
  })
  const [external, setExternal] = useState(externalPreference.enabled)
  const [boundaryEdited, setBoundaryEdited] = useState(false)
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null),4000)
    return () => clearTimeout(timer)
  },[notice])
  useEffect(() => {
    const menu = document.querySelector<HTMLDetailsElement>('details.mobile-agent-menu')
    const outside = (e: PointerEvent) => { if (menu && !menu.contains(e.target as Node)) menu.open = false }
    const escape = (e: KeyboardEvent) => { if (menu?.open && e.key === 'Escape') { menu.open = false; menu.querySelector('summary')?.focus() } }
    document.addEventListener('pointerdown',outside)
    document.addEventListener('keydown',escape)
    return () => { document.removeEventListener('pointerdown',outside); document.removeEventListener('keydown',escape) }
  },[])
  const [agentVersion,setAgentVersion]=useState(0)
  const [initialStorage] = useState(readSaved)
  const [saved, setSaved] = useState(initialStorage.sites)
  useEffect(() => {
    const refresh = (event:Event) => {
      const key=(event as CustomEvent<string>).detail
      if (key.startsWith('site:')) setSaved(readSaved().sites)
      if (key==='pika:agent-conversation' && acceptsSavedConversation()) setAgentVersion(n=>n+1)
    }
    window.addEventListener('pika:projects',refresh)
    return () => window.removeEventListener('pika:projects',refresh)
  },[])
  const sequence = useRef(Math.max(0, ...initialStorage.sites.map(s => Number(s.site.name.en.match(/^Parcel (\d+)/)?.[1] ?? 0))) + 1)
  const [confirmClear, setConfirmClear] = useState(false)
  const [addressFocus, setAddressFocus] = useState<Position>()
  const [intake, setIntake] = useState<ReturnType<typeof addressLots>>(null)
  const [lotSeed,setLotSeed]=useState<LotSeed>()
  const [lotResults,setLotResults]=useState<RegistryLot[]>([])
  const [selectedLots,setSelectedLots]=useState<string[]>([])
  const [clickedLot,setClickedLot]=useState<{p:Record<string,string>;center:Position}>()
  const [parsedSearch,setParsedSearch]=useState<LotSeed>()
  function closeLookup(){setClickedLot(undefined);setLotSeed(undefined);setLotResults([]);setSelectedLots([])}
  const [searchInput, setSearchInput] = useState('')
  const frontageRequest = useRef<AbortController | null>(null)
  const [roadLoading,setRoadLoading] = useState(false)
  const [compareHost,setCompareHost] = useState<HTMLDivElement|null>(null)
  const [sheetView,setSheetView] = useState<import('./components/SurveyDeliverable').SurveyTab>('results')
  // The screen a signed-in person is looking at: a dialog if one is open, else the AI home, the map or a site.
  const screen = modal === 'survey' ? 'survey:' + sheetView : modal ?? (agent ? 'agent' : view === 'site' ? 'site' : 'map')
  const accountId = account?.id
  useEffect(() => {
    if (accountId) recordEvent('screen', lang, screen)
  // A language switch is not a new screen.
  }, [screen, accountId])
  const [frontage, setFrontage] = useState<import('./engine/frontage').Frontage>()
  const [reportInquiry, setReportInquiry] = useState<{id: string} | null>(null)
  const [query, setQuery] = useState('')
  const [searchState, setSearchState] = useState<'idle' | 'loading' | 'empty' | 'error' | 'invalid'>('idle')
  const [addresses, setAddresses] = useState<Awaited<ReturnType<typeof searchAddress>>>([])
  const map = useRef<MapHandle>(null)
  const request = useRef(0)
  const controller = useRef<AbortController | null>(null)
  const searchController = useRef<AbortController | null>(null)
  const [roadExtras, setRoadExtras] = useState<{ parcel: Site['polygon']; roads?: Assets; failed?:boolean }>()
  const parcel = site?.polygon
  const routeAssets = external && parcel === roadExtras?.parcel ? roadExtras?.roads : undefined
  const siteId = site?.id, ocean = site?.ocean, powerAnswer = site?.powerAnswer
  const [fillRetry,setFillRetry] = useState(0)
  const [localityAttempt,setLocalityAttempt]=useState<{parcel:Site['polygon'];retry:number}>()
  const localityCached = !!(site?.localityVerified && site.municipalityCode && site.municipality && site.reverseLocality)
  useEffect(() => {
    if (!external || !siteId || !parcel || mode !== 'none' || localityCached) return
    const abort = new AbortController()
    const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(12000)])
    const applyLocality = (address: Awaited<ReturnType<typeof reverseAddress>>) => {
      if (signal.aborted) return
      setSite(current => {
        if (current?.id !== siteId || current.polygon !== parcel) return current
        const municipality = address.municipality ?? (current.municipalityCode === address.code ? current.municipality : undefined)
        return {...current, reverseLocality:address.address, municipalityCode:address.code, municipality, localityVerified:!!municipality}
      })
    }
    void reverseAddress(centroid(parcel).geometry.coordinates,signal,applyLocality).then(applyLocality).catch(() => {
      if (!abort.signal.aborted) setSite(current => current?.polygon === parcel ? {...current,localityVerified:false} : current)
    }).finally(()=>{if (!abort.signal.aborted) setLocalityAttempt({parcel,retry:fillRetry})})
    return () => abort.abort()
  }, [external,siteId,parcel,mode,localityCached,fillRetry])
  const planning = usePlanningEvaluation(ocean ? null : site,fillRetry,external && mode==='none' && !localityCached && (localityAttempt?.parcel!==parcel || localityAttempt?.retry!==fillRetry), !!assumptions.residenceSeparationM)
  const calculation = useMemo(() => {
    if (!siteId || !parcel || !evidence) return null
    try { return { result: evaluateSite({id:siteId, polygon:parcel, ocean, powerAnswer}, assumptions, {...evidence,planning}, layout, routeAssets) } }
    catch { return { failed: true } }
  }, [siteId, parcel, ocean, powerAnswer, assumptions, evidence, planning, layout, routeAssets])
  const computationFailed = calculation?.failed === true
  useEffect(() => { if (calculation?.failed) setNotice('evaluateError') }, [calculation])
  const baseEvaluation = calculation?.result ?? null
  const evaluated = useLotEvaluation(site, baseEvaluation)
  const {pp,fill} = useFillEvaluation(site,!!evaluated && !ocean,fillRetry)
  const landUse = useLandUseEvaluation(evaluated && !ocean ? site : null,pp,fillRetry)
  const fault = useFaultEvaluation(agent || ocean || mode !== 'none' ? undefined : parcel, assumptions.faultRadiusKm, external, fillRetry)
  const { metric: faultMetric } = fault
  const result = useMemo(()=>evaluated && {...evaluated,fill,landUse,
    categories: ocean ? evaluated.categories : evaluated.categories.map(category => category.id === 'hazards'
      ? {...category, metrics: [...category.metrics, faultMetric]} : category),
  },[evaluated,fill,landUse,ocean,faultMetric])
  const needsRoads = external && !loading && !evidence?.power.roadsPending && evidence?.power.state === 'bundled'
    && result?.candidates?.some(route => route.roadKm == null)
  const bundledAssets = evidence?.power.assets
  useEffect(() => {
    if (!needsRoads || !parcel || !bundledAssets || roadExtras?.parcel === parcel) return
    const controller = new AbortController()
    // The same local OSM query includes minor streets omitted by regional road shards.
    void loadPower(parcel, controller.signal, true, undefined, true).then(live => {
      if (controller.signal.aborted) return
      if (live.state !== 'live') {setRoadExtras({parcel,failed:true});return}
      const extra = live.assets.features.filter(f => f.properties.highway || f.properties.waterway)
      setRoadExtras({ parcel, roads: mergeAssets([bundledAssets, { type: 'FeatureCollection', features: extra }]) })
    })
    return () => controller.abort()
  }, [parcel, needsRoads, bundledAssets, roadExtras])
  const municipal = useMunicipalData(site)
  const voice = useVoiceAvailability()
  const [workingReplies, setWorkingReplies] = useState<Pick<SavedSite, "site" | "inquiries">>()
  const inquiryRecords = useMemo(() => {
    const direct = saved.find(s => s.site.id === site?.id)
    const parent = saved.find(s => s.site.id === site?.parentSiteId)
    const working = workingReplies && (workingReplies.site.id === site?.id || workingReplies.site.id === site?.parentSiteId) ? workingReplies : undefined
    return boundaryRecords(working ?? direct ?? parent, site)
  }, [site,saved,workingReplies])
  useEffect(()=>{
    function refresh(event:Event) {
      const key=(event as CustomEvent<string>).detail
      if (!site && key==='pika:working:'+new URLSearchParams(location.search).get('site')) {
        restoreLocation()
        return
      }
      if (!site || key !== 'pika:working:'+site.id) return
      const restored=readWorkingSite(site.id)
      if (!restored) return
      const {assumptions:scenario,inquiries,...parcel}=restored
      setSite(parcel)
      if (scenario) setAssumptions(scenario)
      setWorkingReplies({site:parcel,inquiries})
    }
    window.addEventListener('pika:projects',refresh)
    return ()=>window.removeEventListener('pika:projects',refresh)
  },[site])
  const savedEntry = saved.find(s=>s.site.id === site?.id)
  const dirty = useMemo(()=>!!(site && result && savedEntry && snapshotDiffers(savedEntry,{
    site, assumptions, evaluation:result, layout, inquiries:inquiryRecords,
  })),[site,result,savedEntry,assumptions,layout,inquiryRecords])
  const inquiryItems = site && result ? generateInquiries(site, result, assumptions, municipal.data) : []
  const mapUpdate = liveMapUpdate?.siteId === site?.id ? liveMapUpdate : site && result
    ? latestMapCall(site.id, inquiryRecords, inquiryItems) : null
  const ids = result ? inquiryIds(result, assumptions) : []
  const pending = ids.filter(id => inquiryRecords[id]?.status !== 'answered' || inquiryRecords[id].beforeBoundary || !hasRecordedAnswer(inquiryRecords[id]))
  const progress = site && result ? inquiryProgress(ids.map(id => ({ id })), inquiryRecords, lang) : ''
  const drawingPolygon = useMemo(() => polygonFromVertices(vertices), [vertices])
  const drawnArea = drawingPolygon ? area(drawingPolygon) / 10000 : null
  useEffect(() => {
    document.documentElement.lang = lang
    document.title = `PikaSite — ${tr('appTitle', lang)}`
  }, [lang])
  useEffect(() => {
    let active = true
    if (initialStorage.error || externalPreference.error || languagePreference.error) setNotice('storageError')
    const initialRequest = request.current
    loadPower(rectangle(SAMPLES[0].center, 280, 220), undefined, false).then(value => { if (active && initialRequest === request.current) setPower(value) })
    return () => { active = false }
  }, [initialStorage.error, externalPreference.error, languagePreference.error])
  useEffect(() => () => { controller.current?.abort(); searchController.current?.abort(); frontageRequest.current?.abort() }, [])
  useEffect(() => {
    if ((mode === 'none' && !parcelToolsOpen) || modal || drawerOpen) return
    const cancel = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        if (parcelToolsOpen) setParcelToolsOpen(false)
        else { setMode('none'); setVertices([]); setNotice(null) }
        parcelToolsToggle.current?.focus()
      }
    }
    document.addEventListener('keydown', cancel)
    return () => document.removeEventListener('keydown', cancel)
  }, [mode, modal, drawerOpen, parcelToolsOpen])

  const chooseDrawMode = (next: DrawMode) => {
    if (blockLoading) {
      controller.current?.abort()
      request.current++
      setLoading(false); setBlockLoading(false); setIntake(null)
    }
    setAddressFocus(undefined)
    setMode(mode === next ? 'none' : next)
    setVertices([]); setBlockMessage(null); setNotice(null); setParcelToolsOpen(false)
    parcelToolsToggle.current?.focus()
  }

  const restoring = useRef(false)
  const updateMapUrl = (id?: string, region?: string, scenario = assumptions) => {
    const url = new URL(location.href)
    if (restoring.current) return
    if (id || region) { url.searchParams.set('workspace', 'map'); url.hash = '' }
    writeUrlTarget(url.searchParams,id ? scenario : undefined)
    if (id) url.searchParams.set('site', id)
    else url.searchParams.delete('site')
    if (region) url.searchParams.set('region', region)
    else url.searchParams.delete('region')
    if (url.href !== location.href) history.pushState(null, '', url)
  }
  useEffect(() => {
    if (!site) return
    const url = new URL(location.href)
    if (url.searchParams.get('workspace') === 'map' && url.searchParams.get('site') === site.id) {
      writeUrlTarget(url.searchParams,assumptions)
      if (url.href !== location.href) history.replaceState(history.state,'',url)
    }
    try { saveWorkingSite(site, assumptions, inquiryRecords) }
    catch { setNotice('storageError') }
  }, [site, assumptions, inquiryRecords])
  const invalidate = (next: Site) => {
    controller.current?.abort()
    request.current++
    updateMapUrl(next.id)
    setBasemap('seamlessphoto'); setSite(next); setView('site'); setEvidence(null); setLoading(false); setBlockLoading(false); setNotice(null)
    setLayout({ option: 'A', rotation: 0, edited: false }); setLayoutReason(null); removedHalls.current = []
  }
  const runEvaluation = async (next: Site, nextAssumptions?: Assumptions, allowLive = external, animate = true) => {
    controller.current?.abort()
    const abort = new AbortController()
    controller.current = abort
    const id = ++request.current
    updateMapUrl(next.id,undefined,nextAssumptions ?? assumptions)
    setEvaluationError(false); setBlockLoading(false)
    setRoadExtras(undefined)
    setSite(next); if (site?.polygon !== next.polygon) setEvidence(null); setPower(null); setLoading(true); setStages([]); setMode('none'); setVertices([]); setNotice(null); setDiscipline('all')
    setView('site')
    if (nextAssumptions) setAssumptions(nextAssumptions)
    const signal = abort.signal
    const started = performance.now()
    const complete = new Set<string>()
    let fast = !animate
    const presentation = (async () => {
      for (const stage of ['power', 'hazards', 'site', 'regulation', 'fit']) {
        while (!complete.has(stage)) {
          if (fast || id !== request.current || signal.aborted) return
          await new Promise(resolve => setTimeout(resolve, 25))
        }
        if (fast || id !== request.current || signal.aborted) return
        setStages(previous => [...previous, stage])
        if (performance.now() - started < 7500) await new Promise(resolve => setTimeout(resolve, 360))
      }
    })()
    const publish = (collected: Evidence) => {
      if (id !== request.current || signal.aborted) return
      setEvidence(collected); setPower(collected.power)
      const utilityArea = collected.power.region?.utilityArea
      if (utilityArea) setSite(previous => previous?.id === next.id ? { ...previous, utilityArea } : previous)
    }
    try {
      const collected = await collectEvidence(next.polygon, stage => complete.add(stage), signal, allowLive, publish)
      if (next.ocean) collected.bathy = await Promise.race([bathyStats(next.polygon), new Promise<undefined>(resolve => setTimeout(resolve, 6000))])
      complete.add('fit')
      fast ||= !!collected.pending?.length || performance.now() - started >= 7500
      if (!fast) await presentation
      if (id !== request.current) return
      setStages([...complete])
      publish(collected)
      void recordUsage('evaluate', next.id,abort)
    } catch {
      if (id === request.current && !abort.signal.aborted) { abort.abort(); setEvaluationError(true); setNotice('evaluateError') }
    } finally { fast = true; if (id === request.current) setLoading(false) }
  }
  const activeTarget = { targetMw:assumptions.targetMw, targetStated:assumptions.targetStated }
  const chooseSample = (sample: Sample, nextAssumptions?: Assumptions) => {
    closeLookup(); setIntake(null); setReportInquiry(null); setFileQueue(null)
    setDrawerOpen(false)
    setParcelToolsOpen(false)
    setModal(null)
    setBoundaryEdited(false)
    setLayout({ option: 'A', rotation: 0, edited: false }); setLayoutReason(null); setEditingLayout(false); removedHalls.current = []
    setBasemap('seamlessphoto')
    const currentUse = sample.id === 'tama' ? text('現況は運動場。再開発・管理者の権利は未確認。', 'Existing sports ground; redevelopment / administrator rights unverified.')
      : sample.id === 'sagamihara' ? text('現況は駐車場。再開発・管理者の権利は未確認。', 'Existing parking ground; redevelopment / administrator rights unverified.') : text('現況利用・取得・所有権は未確認。', 'Current use / acquisition / ownership unverified.')
    const ocean = sample.kind === 'ocean'
    const next: Site = { id: sample.id, name: text(sample.ja, sample.en), location: text(sample.locationJa, sample.locationEn), polygon: samplePolygon(sample),
      ...(ocean ? { ocean: true } : {}),
      boundaryBasis: sample.id === 'inzai-kaguro' ? text('登記所備付地図を加工した例示区画です。現況と出入りは現地で確認します。', sample.boundaryBasis ?? '') : ocean ? text('国土地理院の航空写真（z16）で響灘の防波堤の西側の開けた海面をなぞった例示区画。許可・測量・漁業権の調整済みの区域ではありません。', sample.boundaryBasis ?? '')
        : text(`GSI航空写真とOSMの道路・地物に沿った例示ブロック。地籍・空き地の証明ではありません。${currentUse.ja}`, `${sample.boundaryBasis ?? 'Illustrative GSI aerial / OSM block, not cadastral.'} ${currentUse.en}`) }
    try {
      const cached = readWorkingSite(sample.id)
      if (cached) {
        const { assumptions: previous, inquiries, ...workingSite } = cached
        setWorkingReplies(inquiries ? {site:workingSite,inquiries} : undefined)
        void runEvaluation(workingSite,nextAssumptions ?? {...DEFAULTS,...previous,...activeTarget})
        return
      }
    } catch { setNotice('storageError') }
    const existing = saved.find(s => s.site.id === sample.id)
    setWorkingReplies(existing)
    void runEvaluation(existing?.site ?? next, nextAssumptions ?? {...(existing?.assumptions ?? DEFAULTS),...activeTarget})
  }
  const openWorkspace = (showAgent: boolean) => {
    if (showAgent && corridorOpen) setCorridor('closed')
    const url = new URL(location.href)
    url.searchParams.set('workspace', showAgent ? 'agent' : 'map')
    if (url.hash === '#agent' || url.hash === '#map') url.hash = ''
    if (url.href !== location.href) history.pushState(null, '', url)
    setAgent(showAgent)
  }
  const japan = () => {
    updateMapUrl()
    closeLookup(); setIntake(null); setReportInquiry(null); setFileQueue(null)
    setParcelToolsOpen(false)
    map.current?.resetJapan()
    controller.current?.abort(); request.current++
    setPower(null); setView('japan'); setSite(null); setEvidence(null); setLoading(false); setMode('none'); setVertices([]); setBasemap('pale')
    setEditingLayout(false); setBlockLoading(false); setBlockMessage(null); setLayoutReason(null); setDiscipline('all')
  }
  const chooseRegion = (region: string) => {
    updateMapUrl(undefined, region)
    closeLookup(); setIntake(null); setReportInquiry(null); setFileQueue(null)
    setDrawerOpen(false)
    setParcelToolsOpen(false)
    controller.current?.abort()
    const id = ++request.current
    setPower(null); setView(region); setSite(null); setEvidence(null); setLoading(false); setMode('none'); setVertices([]); setBasemap('pale'); setNotice(null); setBlockLoading(false); setBlockMessage(null)
    const sample = SAMPLES.find(sample => sample.region === region && sample.kind !== 'ocean')!
    loadPower(samplePolygon(sample), undefined, false).then(value => { if (request.current === id) setPower(value) })
  }
  const restoreLocation = useEffectEvent(() => {
    if (corridorOpen) setCorridor('closed')
    setModal(null); setDrawerOpen(false); setParcelToolsOpen(false)
    const params = new URLSearchParams(location.search)
    setAgent(startsInAgent(params, !!workspaceSettings))
    const id = params.get('site')
    const target = readUrlTarget(params)
    if (id && site?.id === id) {
      if (target && (assumptions.targetMw !== target.targetMw || !!assumptions.targetStated !== target.targetStated)) {
        setAssumptions(current => ({...current,...target}))
      }
      return
    }
    const sample = SAMPLES.find(item => item.id === id)

    if (id) {
      try {
        const stored = readWorkingSite(id)
        if (stored) {
          const { assumptions: scenario, inquiries, ...restored } = stored
          setWorkingReplies(inquiries ? { site: restored, inquiries } : undefined)
          invalidate(restored); setEditingLayout(false); void runEvaluation(restored, { ...DEFAULTS, ...scenario, ...target }); return
        }
      } catch { setNotice('storageError') }
    }
    const savedSite = saved.find(entry => entry.site.id === id)
    if (savedSite) { openSaved({...savedSite,assumptions:{...savedSite.assumptions,...target}},false); return }
    if (sample) { chooseSample(sample, target ? {...DEFAULTS,...target} : undefined); return }
    const region = REGIONS.find(item => item.id === params.get('region'))
    if (region) chooseRegion(region.id)
    else if (site || view !== 'japan' && !initialFocus) japan()
  })
  useEffect(() => {
    const restore = () => {
      restoring.current = true
      try { restoreLocation() } finally { restoring.current = false }
    }
    restore()
    window.addEventListener('popstate', restore)
    return () => window.removeEventListener('popstate', restore)
  }, [])
  const layoutAction = (action: LayoutAction, preview = false) => {
    if (!site || !result || !evidence) return
    const zoning = intersectZoning(site.polygon, evidence.zoning)
    const coverage = zoning.coverage ? Math.min(assumptions.coverage, zoning.coverage) : undefined
    let changed
    if (action.type === 'add' && removedHalls.current.length) {
      const next = { ...result.fit, features: { ...result.fit.features, features: [...result.fit.features.features, removedHalls.current.at(-1)!] } }
      const reason = validateLayout(site.polygon, assumptions, next.features, result.existing?.available, coverage, zoning.far)
      changed = reason ? { reason } : { features: next.features }
    } else changed = editLayout(site.polygon, assumptions, result.fit, action, result.existing?.available, coverage, zoning.far)
    setLayoutReason(changed.reason ?? null)
    if (!changed.features || preview) return
    if (action.type === 'remove') {
      const removed = result.fit.features.features.find(f => f.properties.id === action.id)
      if (removed) removedHalls.current.push(removed)
    } else if (action.type === 'add' && removedHalls.current.length) removedHalls.current.pop()
    setLayout(previous => ({ ...previous, features: changed.features, edited: true }))
  }
  const layoutTools = result ? <SectionBoundary lang={lang}><Suspense fallback={<p>{tr('loadingView', lang)}</p>}><LayoutEditor result={result} lang={lang} layout={layout} editing={editingLayout} setEditing={setEditingLayout} reason={layoutReason} onAction={layoutAction} onOption={option => {
    setLayout({ option, rotation: 0, edited: true }); setLayoutReason(null); removedHalls.current = []
  }} onReset={() => { setLayout({ option: 'A', rotation: 0, edited: false }); setLayoutReason(null); removedHalls.current = [] }} /></Suspense></SectionBoundary> : null
  const makeCustom = (polygon: Site['polygon']): Site => {
    setIntake(null)
    const number = String(sequence.current++).padStart(2, '0')
    const [lon, lat] = centroid(polygon).geometry.coordinates
    const ha = (area(polygon) / 10000).toFixed(2)
    return {
      ...intake, id: `parcel-${crypto.randomUUID()}`, name: text(`候補地 ${number} · ${ha} ha`, `Parcel ${number} · ${ha} ha`),
      location: text(`緯度 ${lat.toFixed(5)} · 経度 ${lon.toFixed(5)}（所在地未確認）`, `Lat ${lat.toFixed(5)} · lon ${lon.toFixed(5)} (address unverified)`), polygon,
    }
  }
  const placeRectangle = (position: Position) => {
    if (mode === 'rectangle' && !rectangleValid) { setNotice('invalidRectangle'); return }
    const width = Math.sqrt(rectangleHa * 10000 * 1.25)
    const next = { ...makeCustom(rectangle(position, width, width / 1.25)), boundaryBasis: text('ユーザー配置の矩形。地籍・所有境界ではありません。', 'Rectangle placed by user. Not cadastral or ownership boundaries.') }
    setBoundaryEdited(false); setBlockMessage(null)
    invalidate(next); setMode('none'); setVertices([])
    setPower(null)
  }
  const mapClick = (position: Position) => {
    if (mode === 'polygon') setVertices(previous => [...previous, position])
    else if (mode === 'rectangle') placeRectangle(position)
    else if (mode === 'block') {
      setBlockLoading(true); setBlockMessage(null)
      const id = request.current
      const fallbackToDrawing = (reason?: Text) => {
        if (request.current !== id) return
        setBlockMessage(reason
          ? text(`ブロックを提案できませんでした（${reason.ja}）敷地を描くに切り替えました。`, `Could not propose a block (${reason.en}) Switched to drawing the parcel.`)
          : text('ブロックを取得できませんでした。敷地を描くに切り替えました。','Could not retrieve the block. Switched to drawing the parcel.'))
        setMode('polygon'); setVertices([])
      }
      loadPower(rectangle(position, 100, 100), undefined, external).then(data => {
        if (request.current !== id) return
        const proposed = data.state === 'unavailable' || data.featuresUnknown
          ? { polygon: null, reason: data.featureReason ?? data.reason ?? text('現況データ不明。敷地を描画してください。', 'Existing-feature data unknown. Draw the parcel instead.') }
          : pickBlock(position, data.assets)
        if (proposed.polygon) { setPower(data); invalidate({ ...makeCustom(proposed.polygon), boundaryBasis: text('OSM道路・水路・鉄道で囲まれたブロック。地籍ではありません。筆界は登記所で確認します。', 'Road / waterway / railway-bounded OSM block, not cadastral. Check lot boundaries in the registry.') }); setMode('edit'); setBlockMessage(text('OSM道路ブロック。地籍ではありません。頂点を調整して評価してください。', 'OSM road-bounded block, not cadastral. Adjust vertices and evaluate.')) }
        else fallbackToDrawing(proposed.reason)
      }).catch(() => fallbackToDrawing()).finally(() => { if (request.current === id) setBlockLoading(false) })
    }
  }
  /**
   * Turn a searched address into a site at once, so it can be typed in during a meeting: the road block that holds the
   * point (as 「街区を選ぶ」 would give), or else a rectangle of the set area on the point. Then evaluate it.
   */
  const quickSite = (position: Position, seed: LotSeed) => {
    controller.current?.abort()
    const abort = new AbortController()
    controller.current = abort
    const id = ++request.current
    setBlockLoading(true); setBlockMessage(text('住所を含む区画を探しています…', 'Finding the block at this address…'))
    const finish = (polygon: Site['polygon'], basis: Text, message: Text, extra: Partial<Site> = {}) => {
      if (request.current !== id) return
      const next = { ...makeCustom(polygon), ...seed, ...extra, boundaryBasis: basis }
      setBoundaryEdited(false); setMode('none'); setVertices([]); invalidate(next); setBlockMessage(message)
      map.current?.focus(next); void runEvaluation(next, undefined, external, false)
    }
    const square = (why?: Text) => {
      const width = Math.sqrt(rectangleHa * 10000 * 1.25)
      finish(rectangle(position, width, width / 1.25),
        text('住所の位置に置いた仮の矩形。地籍・所有境界ではありません。', 'Provisional rectangle on the address. Not cadastral or ownership boundaries.'),
        text(`道路ブロックを取れなかったため${why ? `（${why.ja}）` : ''}、住所の位置に ${rectangleHa} ha の矩形を置いて評価しました。「区画を指定」から描き直せます。`,
          `No road block${why ? ` (${why.en})` : ''}, so a ${rectangleHa} ha rectangle was placed on the address and evaluated. Redraw it from "Select parcel".`))
    }
    const block = () => addressBoundary(position, rectangleHa, external, abort.signal).then(({ polygon, basis, kind, reason }) => {
      if (abort.signal.aborted) return
      finish(polygon, basis, kind === 'block'
        ? text('住所を含む道路ブロックを仮の敷地にして評価しました。地籍ではありません。「区画を指定」から調整できます。', 'Evaluated the road block that holds the address as a provisional site. Not cadastral; adjust it from "Select parcel".')
        : text(`道路ブロックを取れなかったため${reason ? `（${reason.ja}）` : ''}、住所の位置に ${rectangleHa} ha の矩形を置いて評価しました。「区画を指定」から描き直せます。`,
          `No road block${reason ? ` (${reason.en})` : ''}, so a ${rectangleHa} ha rectangle was placed on the address and evaluated. Redraw it from "Select parcel".`))
    }).catch(() => {
      if (!abort.signal.aborted) square(text('区画データの取得に失敗', 'Could not retrieve parcel data'))
    })
    // Where the registry map is bundled, the lot itself is the site: the typed lot number in the typed locality,
    // or else the lot under the address point when it meets the minimum area for automatic selection.
    const registryLot = async () => {
      const match = await bundledAddressLot(position, undefined, `${seed.addressText} ${seed.lotText}`)
      if (!match) return
      const { here, named } = match
      const p = here.properties
      const place = [p.大字名, p.丁目名, p.小字名].filter(Boolean).join('')
      const source = p[REGISTRY_SOURCE_PROPERTY].split('|')[0]
      finish({ type: 'Feature', properties: {}, geometry: here.geometry },
        text(`${source}。地番 ${p.地番}・精度区分 ${p.精度区分 || '—'}。測量した境界ではありません。筆界は現地と一致しないことがあります。`,
          `Registry map (MOJ, AIGID GeoJSON conversion). Lot ${p.地番}, accuracy ${p.精度区分 || '—'}. Map boundaries may differ on the ground. This is not a survey.`),
        named ? text(`登記所備付地図で ${place} ${p.地番} の筆を見つけて評価しました。所有者・権利関係は登記事項証明書で確かめてください。`, `Found lot ${p.地番} (${place}) in the registry map and evaluated it. Check ownership in the registry certificate.`)
          : text(`住所の位置にある筆（${place} ${p.地番}・図上 約${Math.round(area(here)).toLocaleString()} m²）を登記所備付地図から取って評価しました。別の筆は「区画を指定」から選べます。`, `Evaluated the registry lot under the address (${place} ${p.地番}, about ${Math.round(area(here)).toLocaleString()} m² on the map). Choose another from "Select parcel".`),
        { lotText: p.地番, municipalityCode: p.市区町村コード, registryParts: [here], registryRetrievedAt: new Date().toISOString() })
      return true
    }
    registryLot().catch(() => undefined).then(found => { if (!found && !abort.signal.aborted) return block() })
      .catch(() => square(text('区画データの取得に失敗','Could not retrieve parcel data')))
  }
  /** Use a search result: evaluate it at once, or open the lot-number lookup when that was asked for. */
  const pickAddress = (center: Position, input: string, parsed: LotSeed | undefined, code: string) => {
    const seed = { ...(parsed ?? addressLots(input) ?? { addressText: input, lotText: '' }), municipalityCode: code || undefined }
    setIntake(seed); setAddressFocus(center); setAddresses([]); setVertices([]); setParcelToolsOpen(false)
    setMode('none')
    quickSite(center, seed)
  }
  const importLabel = text('ファイルから読み込む', 'Import site from file')[lang]
  const japanTool = <span className="hover-tip japan-tip"><button className="map-tool" aria-label={tr('japanView', lang)} aria-describedby="national-coverage" onClick={japan}><Icon name="globe" size={16} />{tr('japanShort', lang)}</button><span id="national-coverage" role="tooltip" className="tip-bubble national-coverage">{text('日本全体を表示','Show all Japan')[lang]}</span></span>
  const exportLabel = text('KMLで書き出す', 'Export KML')[lang]
  const fileInput = useRef<HTMLInputElement>(null)
  const [fileQueue, setFileQueue] = useState<{ files: File[]; index: number } | null>(null)
  const [readingFile, setReadingFile] = useState(false)
  const importSequence = useRef(0)
  const [choices, setChoices] = useState<{ entries: Awaited<ReturnType<typeof import('./engine/siteFile').readSite>>; merged: ReturnType<typeof import('./engine/siteFile').combinedSite>; filename: string } | null>(null)
  const selectImport = (shape: Site['polygon'], name: string, file: string, total: number, index?: number) => {
    setChoices(null)
    const boundaryBasis = index === undefined
      ? text(`読み込んだファイル（${file}）の${total}区画を結合した範囲`, `All ${total} parcels from the imported file (${file}), joined`)
      : total === 1 ? text(`読み込んだファイル（${file}）の区画`, `Parcel from the imported file (${file})`)
      : text(`読み込んだファイル（${file}）の${total}区画のうち${index + 1}番目`, `Parcel ${index + 1} of ${total} from the imported file (${file})`)
    const base = makeCustom(shape)
    const parsed = importedAddress(name,file)
    const title = name === file ? parsed.addressText : name
    const next = { ...base, ...parsed, name: title ? text(title,title) : base.name, boundaryBasis }
    setBoundaryEdited(false); setBlockMessage(null); setPower(null); setParcelToolsOpen(false)
    setEditingLayout(false)
    invalidate(next)
    void recordUsage('import', next.id)
    map.current?.focus(next)
    void runEvaluation(next)
  }
  const importFile = async (file: File) => {
    const sequence = ++importSequence.current
    const current = request.current
    setReadingFile(true)
    let message = text('ファイルを読み込めません。','Could not read the file.')
    try {
      const { readSite, combinedSite, siteFileMessage } = await import('./engine/siteFile')
      const entries = await readSite(file).catch(error => { message = siteFileMessage(error); throw error })
      if (request.current !== current || sequence !== importSequence.current) return
      if (entries.length > 1) setChoices({ entries, merged: combinedSite(entries), filename: file.name })
      else selectImport(entries[0].shape, entries[0].name || file.name, file.name, 1, 0)
    } catch {
      if (request.current === current && sequence === importSequence.current) { setMode('none'); setBlockMessage(message) }
    } finally {
      if (sequence === importSequence.current) setReadingFile(false)
    }
  }
  const downloadKml = async () => {
    if (!site) return
    const { exportKml } = await import('./engine/siteFile')
    const url = URL.createObjectURL(new Blob([exportKml(site, result, lang)], { type: 'application/vnd.google-earth.kml+xml' }))
    const link = document.createElement('a')
    link.href = url; link.download = site.name[lang] + '.kml'; link.click(); void recordUsage('export', site.id)
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const finishDrawing = () => {
    const polygon = polygonFromVertices(vertices)
    if (!polygon) { setNotice('invalidPolygon'); return }
    if (area(polygon) > 1000000 || (map.current?.zoom() ?? 0) < 12) { setNotice('parcelTooLarge'); return }
    invalidate(makeCustom(polygon)); setBoundaryEdited(false); setBlockMessage(null); setVertices([]); setMode('none'); setNotice(null)
  }
  const editVertex = (index: number, position: Position | null) => {
    if (!site) return
    const points = site.polygon.geometry.coordinates[0].slice(0, -1)
    const next = points.flatMap((p, i) => i === index ? position ? [position] : [] : [p])
    const polygon = polygonFromVertices(next, site.polygon.geometry.coordinates.slice(1))
    if (!polygon) { setNotice('invalidPolygon'); return }
    if (area(polygon) > 1000000) { setNotice('parcelTooLarge'); return }
    invalidate(revisedSite(site, makeCustom(polygon))); setBoundaryEdited(true); setNotice(null)
  }
  const persist = (next: SavedSite[]) => {
    try { writeSaved(next,saved); setSaved(next); setNotice(previous => previous === 'saveFailed' ? null : previous); return true }
    catch { setNotice('saveFailed'); return false }
  }
  const saveBatchSite = (entry: SavedSite) => {
    const { sites } = readSaved()
    try {
      const next = [...sites, entry]
      writeSaved(next, sites)
      setSaved(next)
      return true
    } catch { return false }
  }
  const openBulk = (csv?: string) => {
    setDrawerOpen(false)
    setBulkOpened(csv ?? true)
    setModal('bulk')
  }
  const closeBulk = () => {
    setModal(null)
    if (typeof bulkOpened === 'string') setBulkOpened(false)
  }
  const openCorridor = () => {
    closeLookup(); setIntake(null); setDrawerOpen(false); setParcelToolsOpen(false); setMode('none'); setVertices([]); setNotice(null); setBlockMessage(null)
    setCorridor('open')
  }
  const openWorkspaceTool = (tool: WorkspaceTool) => {
    if (tool === 'bulk') openBulk()
    else if (tool === 'corridor') openCorridor()
    else if (tool === 'faults' && !external) { setOpenFaults(true); setLeftTab('layers') }
    else {
      setDrawerOpen(false)
      if (tool === 'envelope') jumpSection({ section: 'fit' })
      if (tool === 'matching' || tool === 'welcome') setModal(tool)
      if (tool === 'faults') setOverlays(current => current.includes('afm') ? current : [...current, 'afm'])
    }
  }
  const changeExternal = (enabled: boolean) => {
    setExternalServices(enabled)
    setExternal(enabled)
    if (!enabled) {
      closeLookup();searchController.current?.abort()
      setSearchState('idle')
      setAddresses([])
    }
    try { writeExternalServices(enabled) }
    catch { setNotice('preferenceSaveFailed') }
  }
  const save = () => {
    if (!site || !result || mode !== 'none') return
    const matchFacts = savedEntry?.matchFacts && JSON.stringify(savedEntry.site.polygon.geometry) === JSON.stringify(site.polygon.geometry) ? savedEntry.matchFacts : undefined
    const next = [...saved.filter(s => s.site.id !== site.id), structuredClone({ site, assumptions, evaluation: result, layout, inquiries: inquiryRecords, matchFacts, savedAt: new Date().toISOString() })]
    if (persist(next)) setNotice('savedToast')
  }
  const updateInquiry = (id: string, record: InquiryRecord) => {
    if (!site || !result) return false
    setWorkingReplies(current => {
      const previous = current && (current.site.id === site.id || current.site.id === site.parentSiteId) ? boundaryRecords(current, site) : inquiryRecords
      return { site, inquiries: { ...previous, [id]: withHistory(previous[id], record, new Date().toISOString()) } }
    })
    return true
  }
  const changeFacility = (next: Assumptions) => {
    setAssumptions(next); setLayout({ option: 'A', rotation: 0, edited: false }); removedHalls.current = []; setLayoutReason(null)
  }
  const openSaved = (savedSite: SavedSite, keepTarget = !!site || !!assumptions.targetStated) => {
    closeLookup(); setIntake(null); setReportInquiry(null); setFileQueue(null)
    setDrawerOpen(false)
    setParcelToolsOpen(false)
    setModal(null)
    setWorkingReplies(savedSite)
    setLayout(savedSite.layout ?? { option: 'A', rotation: 0, edited: false })
    setBasemap('seamlessphoto')
    void runEvaluation(savedSite.site.id.startsWith('parcel-') ? { ...savedSite.site, ocean: false } : savedSite.site, { ...DEFAULTS, ...savedSite.assumptions, ...(keepTarget && activeTarget) })
  }
  const search = (event: React.FormEvent) => { event.preventDefault(); void findAddress(query) }
  /** Look an address or lot number up. The home screen passes the address a request named. */
  const findAddress = async (query: string, auto = false) => {
    searchController.current?.abort()
    if (!query.trim()) { setSearchState('invalid'); setAddresses([]); return }
    const abort = new AbortController()
    searchController.current = abort
    closeLookup(); setSearchState('loading'); setAddresses([])
    try {
      const entered = query.trim()
      const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(7000)])
      const {parseLotQuery}=await import('./engine/lotSearch')
      const parsed=parseLotQuery(entered)
      const local=parsed.lots.length && parsed.addressText
        ? await registryCenter(parsed.addressText,signal).catch(()=>undefined) : undefined
      signal.throwIfAborted()
      if (local) {
        setLotSeed({...parsed,...local,start:true})
        setMode('none'); setParcelToolsOpen(false); setSearchState('idle')
        return
      }
      if (!external) { setSearchState('idle'); setNotice('enableForSearch'); return }
      setParsedSearch(parsed.lots.length?parsed:undefined)
      if(parsed.lots.length && !parsed.addressText){setLotSeed(parsed);setSearchState('idle');return}
      let found = parsed.lots.length === 1 && !parsed.unknown ? await searchAddress(entered, signal) : []
      if (!found.length) found = await searchAddress(parsed.addressText || entered, signal)
      const locality = geocoderLocality(parsed.addressText)
      if (!found.length && locality && locality !== parsed.addressText) found = await searchAddress(locality, signal)
      if (abort.signal.aborted) return
      setSearchInput(entered); setAddresses(found.slice(0, 6)); setSearchState(found.length ? 'idle' : 'empty')
      // From the home chat the first match is what was asked for: evaluate it without another click.
      if (auto && found[0]) pickAddress(found[0].geometry.coordinates, entered, parsed.lots.length ? parsed : undefined, found[0].properties.addressCode)
    } catch { if (!abort.signal.aborted) setSearchState('error') }
  }
  const jumpToInquiry = (id: string) => {
    setReportInquiry({id})
    setModal(null)
  }
  const readFrontage = async () => {
    frontageRequest.current?.abort()
    const abort = new AbortController()
    frontageRequest.current = abort
    const id = request.current
    setFrontage(undefined)
    setRoadLoading(!!site && external)
    if (!site || !external) return
    try {
      const {fetchFrontage} = await import('./engine/gsiTransmission')
      const road = await fetchFrontage(site,GSI_POWER_SOURCE.tiles[0],AbortSignal.any([abort.signal,AbortSignal.timeout(10000)]))
      if (!abort.signal.aborted && id === request.current) setFrontage(road)
    } catch { /* The header offers a retry and row 10 stays unconfirmed. */ }
    finally { if (!abort.signal.aborted) setRoadLoading(false) }
  }
  const evaluationFailed = !!(result?.powerFailed || computationFailed || evaluationError || evidence?.power.gsiFailed || evidence?.zoning.reason
    || evidence && Object.values(evidence.hazards).some(h=>h.state === 'error') || roadExtras?.parcel === parcel && roadExtras?.failed)
  const forest = useSurveyForest(!ocean && (modal==='survey' || modal==='report' || !!result && !agent) ? parcel : undefined,pp,fillRetry)
  const surveyState = {
    forest, prefecture:pp, allLoading:loading, roadLoading, offline:!external,
    pending:[...(fault.pending?['activeFault']:[]),...(forest?.state==='loading'?['forest']:[]),...(!ocean && result && landUse.state==="loading"?["landUse"]:[]),...(!ocean && planning.state==="loading"?["planning"]:[]),...(!ocean && result && !fill ? ["fill"] : []),...evidence?.pending ?? [], ...(municipal.loading ? ['offices'] : []), ...(needsRoads && roadExtras?.parcel !== parcel ? ['route'] : [])],
    failed:fault.failed || forest?.state==='failed' || (!ocean && planning.state==="failed") || (fill?.state === "failed" || !ocean && landUse.state === "failed") || evaluationFailed || municipal.error,
    // Name what failed, so a partial sheet reads as partial instead of as a failed sheet.
    failedParts:[
      ...(fault.failed ? [faultMetric.label] : []),
      ...(forest?.state==='failed' ? [text('森林地域','Forest regions')] : []),
      ...(result?.powerFailed || evaluationError ? [text('電力設備（OpenStreetMap）','Power assets (OpenStreetMap)')] : []),
      ...(computationFailed ? [text('評価の計算','Evaluation calculation')] : []),
      ...(evidence?.power.gsiFailed ? [text('送電線（国土地理院）','Transmission lines (GSI)')] : []),
      ...(!ocean && planning.state==="failed" || evidence?.zoning.reason ? [text('用途地域・都市計画','Zoning and city planning')] : []),
      ...(fill?.state === "failed" || !ocean && landUse.state === "failed" ? [text('土地利用・盛土規制','Land use and embankment zones')] : []),
      ...(evidence && Object.values(evidence.hazards).some(h=>h.state === 'error') ? [text('ハザード','Hazards')] : []),
      ...(roadExtras?.parcel === parcel && roadExtras?.failed ? [text('道路沿いの接続ルート','Road connection route')] : []),
      ...(municipal.error ? [text('窓口一覧','Office list')] : []),
    ],
    retry: () => {
      if (fault.failed || forest?.state==='failed' || planning.state==="failed" || (fill?.state === "failed" || !ocean && landUse.state === "failed")) setFillRetry(n=>n+1)
      if (site && evaluationFailed) { map.current?.retryTiles(); void runEvaluation(site) }
      if (municipal.error) municipal.retry()
      if (frontage === undefined) void readFrontage()
    },
  }
  const [initialMap,setInitialMap] = useState<number>()
  const openSurvey = (row?:4|15) => {
    setInitialMap(row); setSheetView(row?'maps':'results'); setModal('survey')
    void recordUsage('deliverable_open',site?.id)
    void readFrontage()
  }
  const openReport = async (tab: 'report' | 'draft' = 'report') => {
    if (mode !== 'none') return
    const id = request.current
    setCapturing(true)
    try {
      void readFrontage()
      const image = await map.current?.capture()
      if (id !== request.current) return
      setSnapshot(image ?? null); setReportTab(tab); setModal('report'); void recordUsage('report_open', site?.id)
    } finally { setCapturing(false) }
  }
  const dataLinks = [
    { href: dataUrl('power-manifest.json'), label: 'ledgerPower' },
    { href: dataUrl('tile-manifest.json'), label: 'ledgerTiles' },
    { href: dataUrl('zoning-manifest.json'), label: 'ledgerZoning' },
    { href: dataUrl('flood-legend.png'), label: 'ledgerLegend' },
    { href: HAZARD_CATALOG, label: 'ledgerCatalog' },
  ] satisfies { href: string; label: UiKey }[]
  const polygon = site?.polygon
  const feedbackPosition = useMemo(() => polygon ? centroid(polygon).geometry.coordinates : undefined, [polygon])
  const secondaryTools = <>
          <button className="map-tool file-tool" aria-label={importLabel} title={importLabel} onClick={() => fileInput.current?.click()}><Icon name="import" /><span>{importLabel}</span></button>
          {fileQueue && fileQueue.index + 1 < fileQueue.files.length && <button className="map-tool" disabled={readingFile || loading || !!choices} onClick={() => {
            const index = fileQueue.index + 1
            setFileQueue({...fileQueue, index})
            void importFile(fileQueue.files[index])
          }}>{text('次の区画へ','Next parcel')[lang]} ({fileQueue.index + 2}/{fileQueue.files.length})</button>}

          {result && !site?.ocean && <button className="map-tool" disabled={capturing} onClick={()=>void openSurvey()}>{text('調査成果表','Survey')[lang]}</button>}
  </>
  return <FeedbackView.Provider value={{
    page: inquiriesOpen ? 'inquiries' : 'map', siteName: site?.name[lang], position: feedbackPosition,
  }}><main className="app-shell">
    <TrialBanner lang={lang} />
    {agent && <AgentHome key={agentVersion} lang={lang} onSkip={() => openWorkspace(false)} onOpenSite={(sample, next) => { setAgent(false); chooseSample(sample, next) }} onAddress={(address, target) => { setAssumptions(previous => ({ ...previous, ...target })); openWorkspace(false); setQuery(address); void findAddress(address, true) }} />}
    <header className="app-header" inert={agent || undefined} style={agent ? { display: 'none' } : undefined}><a className="brand" href={import.meta.env.BASE_URL} aria-label="PikaSite"><PikaAvatar /><strong>PikaSite</strong><WorkspaceChip lang={lang} /></a><nav className="workspace-nav" aria-label={lang === 'ja' ? 'ワークスペース' : 'Workspace'}><button data-testid="open-sites" aria-expanded={drawerOpen && leftTab === 'sites'} onClick={() => { if (corridorOpen) setCorridor('closed'); setLeftTab('sites'); setParcelToolsOpen(false); setDrawerOpen(true) }}><Icon name="pin" size={17} />{tr('sites', lang)}</button><button data-testid="open-layers" aria-expanded={drawerOpen && leftTab === 'layers'} onClick={() => { setLeftTab('layers'); setParcelToolsOpen(false); setDrawerOpen(true) }}><Icon name="layers" size={17} />{tr('layers', lang)}</button><button className="corridor-nav" ref={corridorToggle} aria-expanded={corridorOpen} onClick={() => {
      if (corridorOpen) { setCorridor('closed'); return }
      openCorridor()
    }}><Icon name="draw" size={17} />{tr('corridorScan', lang)}</button><button data-testid="open-progress-nav" aria-expanded={modal === 'progress'} onClick={() => { setDrawerOpen(false); setParcelToolsOpen(false); setProgressTopic(undefined); setModal('progress') }}><Icon name="list" size={17} />{text('進捗', 'Progress')[lang]}</button></nav><div className="header-actions"><AccountHeader lang={lang} /><details className="mobile-agent-menu"><summary aria-label={text("メニュー","Menu")[lang]}>☰</summary><div className="mobile-menu-items"><AccountHeader lang={lang} /><button onClick={e => { e.currentTarget.closest('details')!.open = false; openWorkspace(true) }}>{text("AIに相談","Ask AI")[lang]}</button></div></details><button className="back-to-pika" data-testid="open-agent" onClick={() => openWorkspace(true)}>{lang === 'ja' ? 'AIに相談' : 'Ask AI'}</button><button className="language-toggle" aria-label={text('英語に切り替え','Switch to Japanese')[lang]} onClick={() => {
      const next = lang === 'ja' ? 'en' : 'ja'
      setLang(next)
      try { writeLanguage(next) } catch { setNotice('languageSaveFailed') }
    }}><Icon name="globe" size={15} /><span className={lang === 'ja' ? 'active' : ''}>JA</span><span className="language-separator">/</span><span className={lang === 'en' ? 'active' : ''}>EN</span></button>{!agent && <Feedback lang={lang} />}</div></header>
    <div className={`workspace-grid ${site || corridorOpen ? 'has-site' : 'map-first'} ${corridorOpen ? 'corridor-active' : ''}`} aria-hidden={modal==='survey'||modal==='report'||undefined} inert={agent || modal==='survey'||modal==='report'|| undefined} style={agent ? { display: 'none' } : undefined}>
      {drawerOpen && <Modal title={tr(leftTab === 'sites' ? 'sites' : 'layers', lang)} lang={lang} onClose={() => setDrawerOpen(false)} className="site-drawer">
      <aside className="sidebar">
        <div className="tabs sidebar-tabs"><button className={leftTab === 'sites' ? 'active' : ''} onClick={() => setLeftTab('sites')}><Icon name="pin" size={15} />{tr('sites', lang)}</button><button className={leftTab === 'layers' ? 'active' : ''} onClick={() => setLeftTab('layers')}><Icon name="layers" size={15} />{tr('layers', lang)}</button></div>
        <div className="sidebar-scroll">
          {leftTab === 'sites' ? <>
            {workspaceSettings && <SectionBoundary lang={lang}><Suspense fallback={null}><WorkspaceTools settings={workspaceSettings} lang={lang} canSeed={!saved.length && account?.save === 'saved'} canOpenEnvelope={!!result && !site?.ocean && mode === 'none'} onTool={openWorkspaceTool} onSeed={openBulk} /></Suspense></SectionBoundary>}
            <div className="section-label"><h3>{tr('samples', lang)}</h3><Tip label={tr('aboutSamples', lang)} placement="end"><p>{tr('regionHint', lang)}</p><p>{tr('illustrative', lang)}</p></Tip></div>
            <div className="sample-list"><section className="region-group ocean-group"><div className="region-list-heading ocean-heading">{lang === 'ja' ? '海底データセンター（構想）' : 'Underwater DC (concept)'}<span className="ocean-badge">NEW</span></div>{SAMPLES.filter(s => s.kind === 'ocean').map(sample => <button className={`sample-card ocean-card ${site?.id === sample.id ? 'selected' : ''}`} key={sample.id} aria-label={sample[lang]} data-testid={`sample-${sample.id}`} onClick={() => chooseSample(sample)}><span><strong>{lang === 'ja' ? '響灘 沖合' : 'Hibikinada offshore'}</strong><small>{lang === 'ja' ? '海域サンプル · 北九州市 響灘' : 'Sea-area sample · Kitakyushu'}</small></span><Icon name="chevron" size={13} /></button>)}</section>{REGIONS.map(region => <section className="region-group" key={region.id}><button className="region-list-heading" data-testid={`region-list-${region.id}`} title={tr('regionHint', lang)} onClick={() => chooseRegion(region.id)}>{region.name[lang]}<span>{SAMPLES.filter(s => s.region === region.id && s.kind !== 'ocean').length}</span></button>{SAMPLES.filter(s => s.region === region.id && s.kind !== 'ocean').map(sample => <button className={`sample-card ${site?.id === sample.id ? 'selected' : ''}`} key={sample.id} aria-label={sample[lang]} data-testid={`sample-${sample.id}`} onClick={() => chooseSample(sample)}><span><strong>{sampleShortName(sample, lang)}</strong><small>{lang === 'ja' ? sample.locationJa : sample.locationEn}</small></span><Icon name="chevron" size={13} /></button>)}</section>)}</div>
            <div className="section-label saved-heading"><h3>{tr('saved', lang)}</h3><span className="mono tiny">{saved.length}</span></div>
            {saved.length ? <div className="saved-list">{saved.map(s => <button key={s.site.id} aria-label={`${tr('openSite', lang)} ${s.site.name[lang]} ${sitePlace(s.site,lang)}`} onClick={() => openSaved(s)}><span className={`status-dot ${projectDecision(s.evaluation, s.assumptions, s.inquiries, lang).verdict}`} /><span>{s.site.name[lang]}<small>{sitePlace(s.site,lang)} · {projectDecision(s.evaluation,s.assumptions,s.inquiries,lang).label}</small></span><strong className="mono">{s.evaluation.score}</strong></button>)}</div> : <p className="sidebar-hint saved-empty">{tr('noSaved', lang)}</p>}
          </> : <>
            <div className="section-label"><h3>{tr('basemap', lang)}</h3><Tip label={tr('aboutBasemap', lang)} placement="end" className="basemap-note">{tr('aerialFallback', lang)}</Tip></div><div className="basemap-options">{(['pale', 'std', 'seamlessphoto'] as const).map(key => <button className={basemap === key ? 'selected' : ''} key={key} aria-pressed={basemap === key} onClick={() => setBasemap(key)}><span className={`basemap-preview ${key}`} /><span>{tr(key, lang)}</span></button>)}</div>
            <div className="layer-list">{(Object.keys(layers) as (keyof Layers)[]).map(key => <div key={key}><label className="layer-row"><span className={`layer-swatch ${key}`} /><span>{tr(key === 'landslide' ? 'landslide' : key === 'substations' ? 'substations' : key, lang)}</span><input type="checkbox" disabled={(key === 'gsiLines' || key==='registry') && !external} checked={layers[key] && ((key !== 'gsiLines' && key !== 'registry') || external)} onChange={event => setLayers(previous => ({ ...previous, [key]: event.target.checked }))} /><span className="switch" /></label>
              {(key === 'slope' || key === 'landslide') && (() => {
                const group = key === 'slope' ? 'terrain' : 'hazards'
                return <details className="official-group" open={group === 'hazards' && openFaults || undefined}><summary>{overlayGroups[group].label[lang]}</summary>
                  {officialLayers.filter(layer => layer.group === group).map(layer => <div key={layer.id}>
                    <label className="layer-row"><span aria-hidden="true" /><span>{layer.label[lang]}</span>
                      <input type="checkbox" disabled={!external} checked={external && overlays.includes(layer.id)} onChange={({target: {checked}}) => setOverlays(previous => checked ? [...previous, layer.id] : previous.filter(id => id !== layer.id))} /><span className="switch" /></label>
                    <p className="small">{layer.description[lang]} <a href={'legend' in layer ? layer.legend : overlayGroups[group].legend} target="_blank" rel="noreferrer">{text('凡例を開く','Open legend')[lang]}</a></p>
                  </div>)}
                  {!external && <p className="small">{text('外部サービスをオンにすると表示できます。','Enable external services to show these layers.')[lang]}</p>}
                </details>
              })()}
              {key === 'landslide' && <label className="overlay-opacity">{text('地形・災害レイヤーの不透明度','Terrain and hazard overlay opacity')[lang]} {Math.round(overlayOpacity * 100)}%
                <input type="range" min="0" max="100" value={Math.round(overlayOpacity * 100)} onChange={event => setOverlayOpacity(Number(event.target.value) / 100)} /></label>}
              {key === 'planningZones' && layers.planningZones && <div className="line-legend">{([
                [text('住居専用・田園住居','Exclusive or rural residential'),'#72ac67'],[text('その他の住居系','Other residential'),'#ddd273'],
                [text('商業系','Commercial'),'#e47990'],[text('工業系','Industrial'),'#8196ce'],
              ] as const).map(([label,color])=><span key={color}><i style={{background:color}}/>{label[lang]}</span>)}<span>{text('破線：都市計画区域','Dashed line: planning area')[lang]}</span></div>}
              {key === 'landUseZones' && layers.landUseZones && <div className="line-legend">{Object.entries(landNames).map(([id,name])=><span key={id}><i style={{background:id==='5'?'#cbe4a8':id==='6'?'#76aa49':Number(id)<14?'#157c79':'#845e98'}}/>{name[lang]}</span>)}<small>{pp==='33'?okayamaNote[lang]:text('2015年度版。原図は主に2002〜2013年度。','FY2015 edition. Most original maps date to FY2002–2013.')[lang]}</small></div>}
              {key === 'fillZones' && layers.fillZones && <div className="line-legend">{(['1','2'] as const).map(k=><span key={k}><i style={{background:k==='1'?'#0072b2':'#e69f00'}}/>{fillKinds[k][lang]}</span>)}</div>}
              {key === 'lots' && <p className="small">{lotCaption(site,lotsInView)[lang]}</p>}
              {key === 'gsiLines' && <p className="small">{!external ? text('外部サービスをオンにすると表示できます。', 'Enable external services to show this layer.')[lang] : text('拡大すると表示されます。電圧の情報はありません。線の折れ点は鉄塔の位置とは限りません。', 'Zoom in to see the lines. Voltage is unknown. A bend in a line may not mark a tower.')[lang]}</p>}
              {key === 'lines' && layers.lines && <div className="line-legend"><span><i style={{ background: '#9b5b98' }} />≥154kV</span><span><i style={{ background: '#ac7121' }} />≥66kV</span><span><i style={{ background: '#718a8d' }} />&lt;66kV</span><span><i style={{ background: '#9ca5ac' }} />{tr('voltageUnknown', lang)}</span></div>}
              {(['flood', 'surge', 'tsunami'].includes(key) && layers[key]) && <div className="depth-legends"><div className="legend-caption"><span>{tr('depthPalette', lang)}</span><Tip label={tr('aboutHazards', lang)} placement="end"><p>{tr('coastalThresholds', lang)}</p><p>{tr('hazardLegend', lang)}</p></Tip></div><div className="flood-legend">{FLOOD_LEGEND.filter((_, index) => ![0, 2].includes(index)).map(bin => <span key={bin.rgb.join(',')} className={bin.lower >= 3 ? 'severe-bin' : ''}><i style={{ background: `rgb(${bin.rgb.join(',')})` }} /><b className="mono">{bin.upper === null ? '≥20' : `${bin.lower}–${bin.upper}`} m</b></span>)}</div><details><summary>{tr('alternatePalette', lang)}</summary><div className="flood-legend">{FLOOD_LEGEND.filter((_, index) => [0, 2].includes(index)).map(bin => <span key={bin.rgb.join(',')}><i style={{ background: `rgb(${bin.rgb.join(',')})` }} /><b className="mono">{bin.lower}–{bin.upper} m</b></span>)}</div></details></div>}
              {key === 'landslide' && layers.landslide && <div className="line-legend"><span><i style={{ background: '#f4d45a', height: 7 }} /><i style={{ background: '#df5948', height: 7 }} />{tr('warningZone', lang)}</span></div>}
              {key === 'dc' && layers.dc && <div className="line-legend" title={tr('dcUncommissioned', lang)}><span><i className="dc-dot" />{tr('dcExisting', lang)}</span><span><i className="dc-dot other" />{tr('dcOther', lang)}</span></div>}
            </div>)}</div>{layers.landslide && !layers.flood && !layers.surge && !layers.tsunami && <p className="sidebar-hint">{tr('hazardLegend', lang)}</p>}
            <Suspense fallback={null}><WelcomeZones lang={lang} area={site?.utilityArea ?? power?.region?.utilityArea} /></Suspense>
          </>}
        </div>
<div className="drawer-actions"><button className="text-button" onClick={() => { setDrawerOpen(false); setModal('assumptions') }}><Icon name="settings" />{tr('assumptions', lang)}</button><button className="text-button" onClick={() => { setDrawerOpen(false); setModal('compare') }}><Icon name="compare" />{tr('compare', lang)} ({saved.length})</button><button className="text-button" onClick={() => openBulk()}><Icon name="list" />{tr('bulkImport', lang)}</button></div>
        <div className="sidebar-footer">
          <div className="privacy-disclosure"><label><input type="checkbox" checked={external} onChange={event => changeExternal(event.target.checked)} />{tr('externalServices', lang)}</label><Tip label={tr('aboutExternal', lang)} placement="up end">{external ? <><p><b>{tr('externalSummary', lang)}</b></p><p>{tr('externalNotice', lang)}</p></> : <p>{tr('bundledOnly', lang)}</p>}</Tip></div>
          <button className="text-button" data-testid="open-office-progress" onClick={() => { setDrawerOpen(false); setProgressTopic(undefined); setModal('progress') }}><Icon name="report" size={15} />{PROGRESS_TITLE[lang]}<Icon name="arrow" size={13} /></button>
          <button className="text-button" onClick={() => { setDrawerOpen(false); setModal('answers') }}><Icon name="report" size={15} />{lang === 'ja' ? '回答の記録' : 'Recorded replies'}<Icon name="arrow" size={13} /></button>
          <button className="text-button" title={`GSI / OSM / MLIT · ${jstDate(power?.retrievedAt, lang)} JST`} onClick={() => { setDrawerOpen(false); setModal('sources') }}><Icon name="layers" size={15} />{tr('dataSources', lang)}<Icon name="arrow" size={13} /></button>
        </div>
      </aside>
      </Modal>}
      <div className="map-column">
        {notice && <div className={`toast ${notice === 'savedToast' ? 'success' : 'warning'}`} role="status"><Icon name={notice === 'savedToast' ? 'check' : 'info'} /><span>{tr(notice, lang)}</span>{notice === 'enableForSearch' && <button className="text-button" onClick={() => { setLeftTab('layers'); setParcelToolsOpen(false); setDrawerOpen(true); setNotice(null) }}>{tr('searchSettings', lang)}</button>}{notice === 'tileError' && <button className="text-button" onClick={() => { map.current?.retryTiles(); setNotice(null); if (site) void runEvaluation(site) }}>{tr('retry', lang)}</button>}<button className="icon-button" aria-label={tr('dismiss', lang)} onClick={() => setNotice(null)}><Icon name="close" size={14} /></button></div>}
        {power && power.state !== 'bundled' && !evidence?.pending?.includes('power') && <div className="power-coverage-notice"><Icon name="info" size={14} /><span>{power.reason?.[lang] ?? tr('dataFailed', lang)}</span>{site && external && power.state !== 'live' && <button className="button secondary small-button" disabled={loading || evidence?.pending?.includes('power')} onClick={() => void runEvaluation(site, undefined, true)}>{tr('retry', lang)}</button>}{power.failure && <details><summary>{text('詳細','Details')[lang]}</summary>{power.failure}</details>}</div>}
        {(evidence?.pending?.includes('power') || loading && external && site?.id.startsWith('parcel-') && power?.state !== 'bundled') && <div className="live-osm-loading" role="status">{tr('liveOsmLoading', lang)}</div>}
        <div className="map-workspace">
        <div className="map-search">
        <form className="address-search" role="search" onSubmit={search}><Icon name="search" size={22} /><input placeholder={tr('search', lang)} aria-label={tr('search', lang)} value={query} onChange={event => { setQuery(event.target.value); if (!event.target.value) { searchController.current?.abort(); setAddresses([]); setSearchState('idle') } else if (event.target.value.trim() && searchState === 'invalid') setSearchState('idle') }} /><button type="submit" className="search-submit" aria-label={tr('searchButton', lang)} disabled={searchState === 'loading'}>{tr('searchButton', lang)}</button></form>
        {searchState !== 'idle' && <p className={`search-message ${searchState === 'error' || searchState === 'invalid' ? 'error-text' : ''}`} role="status">{tr(searchState === 'loading' ? 'searching' : searchState === 'empty' ? 'searchEmpty' : searchState === 'invalid' ? 'searchRequired' : 'searchError', lang)}</p>}
        {addresses.length > 0 && <div className="address-results">{addresses.map((address,i)=>{
          const center=address.geometry.coordinates
          const pick=(start=false)=>start && parsedSearch ? (setLotSeed({...parsedSearch,center,municipalityCode:address.properties.addressCode,start}),setIntake(parsedSearch),setAddressFocus(center),setAddresses([]),setVertices([]),setParcelToolsOpen(false),setMode('none')) : pickAddress(center,searchInput,parsedSearch,address.properties.addressCode)
          return <div key={i}><button onClick={()=>pick()}><Icon name="pin" size={14}/>{address.properties.title}</button>{parsedSearch && <button onClick={()=>pick(true)}>{lotSearchPlaceLabel(address.properties.title,parsedSearch.addressText,parsedSearch.lotText)} · {text('地番で区画を探す','Find parcels by lot number')[lang]}</button>}</div>
        })}</div>}
        {lotSeed && (external || lotSeed.municipalityCode) && !agent && <SectionBoundary lang={lang}><Suspense fallback={null}><LotLookup key={JSON.stringify(lotSeed)} seed={lotSeed} clicked={clickedLot} lang={lang} onClose={closeLookup} onMap={setLotResults} selected={selectedLots} setSelected={setSelectedLots} onFocus={setAddressFocus} onApply={(shape,details)=>{
          const next={...makeCustom(shape),...details}
          closeLookup();setIntake(null);setBoundaryEdited(false);setBlockMessage(null);setEditingLayout(false);invalidate(next);map.current?.focus(next);void runEvaluation(next)
        }}/></Suspense></SectionBoundary>}
        </div>
        <SectionBoundary lang={lang}><Suspense fallback={<div className="capture-status" role="status">{tr('loadingView', lang)}</div>}>
        {!agent && <MapView corridorActive={corridorOpen} onMapReady={setCorridorMap} compareHost={setCompareHost} items={inquiryItems} onPlant={setAssumptions} change={changeFacility} onOffice={id=>{setProgressTopic(id);setModal('progress')}} onCloseUp={()=>setModal('facility')} registryResults={lotResults} selectedLots={selectedLots} onRegistryClick={(props,center)=>{
          void import('./engine/lotSearch').then(({lotKey})=>{
            const key=lotKey(props)
            if(lotResults.some(f=>lotKey(f.properties)===key)){setSelectedLots(keys=>keys.includes(key)?keys.filter(k=>k!==key):[...keys,key]);return}
            setClickedLot({p:props,center});setMode('none');if(!lotSeed)setLotSeed({addressText:[props.市区町村名,props.大字名,props.丁目名,props.小字名].filter(Boolean).join(''),lotText:props.地番,center})
          })
        }} addressFocus={intake || lotSeed ? addressFocus : undefined} onJapan={japan} onBrief={()=>setBasemap('pale')} jump={section=>jumpSection({section})} displayTools={<>{secondaryTools}{japanTool}{site && <button className="map-tool file-tool" aria-label={exportLabel} title={exportLabel} onClick={downloadKml}><Icon name="export" /><span>{exportLabel}</span></button>} </>} layoutTools={layoutTools} overlays={overlays} overlayOpacity={overlayOpacity} fillPrefecture={pp} fillRetry={fillRetry} lotsInView={lotsInView} onLotCoverage={setLotsInView} onSeabed={() => setModal('seabed')} inquiryUpdate={corridorOpen ? null : mapUpdate} initialFocus={initialFocus} initialZoom={mapFocus?.zoom} ref={map} view={view} onRegion={chooseRegion} onSample={chooseSample} editingLayout={editingLayout} onMoveModule={(id, to, preview) => layoutAction({ type: 'move', id, to, snapToGrid: true }, preview)} terrain={evidence?.terrain} site={corridorOpen ? null : site} vertices={vertices} mode={mode} power={corridorOpen ? null : power} evaluation={corridorOpen ? null : result} lang={lang} layers={layers} basemap={corridorOpen ? 'pale' : basemap} discipline={discipline} setDiscipline={value => { setDiscipline(value); if (value === 'civil') setLayers(previous => ({ ...previous, slope: true })) }} assumptions={assumptions} flood={evidence?.hazards.flood} external={external} onAerial={() => setBasemap('seamlessphoto')} onClick={mapClick} onMoveVertex={editVertex} onCancel={() => { setMode('none'); setVertices([]); setNotice(null) }} onError={key => setNotice(previous => previous === key ? previous : key)} />}
        </Suspense></SectionBoundary>
        <div className="parcel-tools" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setParcelToolsOpen(false) }}>

          <button ref={parcelToolsToggle} className={`map-tool parcel-tools-toggle ${mode !== 'none' ? 'active' : ''}`} aria-expanded={parcelToolsOpen} aria-controls="parcel-tools-options" onClick={() => setParcelToolsOpen(open => !open)}><Icon name="draw" size={17} />{tr(mode === 'block' ? 'pickBlock' : mode === 'polygon' ? 'draw' : mode === 'rectangle' ? 'rectangle' : mode === 'edit' ? 'edit' : 'parcelTools', lang)}<Icon name="chevron" size={14} /></button>
          <input hidden multiple type="file" ref={fileInput} accept=".kml,.kmz,.geojson,.json" onChange={event => {
            const files = Array.from(event.target.files ?? [])
            event.target.value = ''
            if (files.length) {
              setChoices(null)
              setFileQueue({ files, index: 0 })
              void importFile(files[0])
            }
          }} />
          {!site && <>{secondaryTools}{japanTool}</>}
          {parcelToolsOpen && <div className="drawing-toolbar" id="parcel-tools-options" role="group" aria-label={tr('parcelTools', lang)}>
          <button className="map-tool" onClick={()=>{setParcelToolsOpen(false);if(!external){setNotice('enableForSearch');return}closeLookup();setMode('none');setLotSeed({addressText:intake?.addressText || '',lotText:intake?.lotText || ''})}}>{text('地番で探す','Find by lot number')[lang]}</button>
          <button className="map-tool" onClick={() => { setParcelToolsOpen(false); fileInput.current?.click() }}>{text('ファイルから読み込む（KML・KMZ・GeoJSON）','Import file (KML, KMZ or GeoJSON)')[lang]}</button>
          <button className={`map-tool ${mode === 'block' ? 'active' : ''}`} aria-pressed={mode === 'block'} onClick={() => chooseDrawMode('block')}><Icon name="pin" size={17} />{tr('pickBlock', lang)}</button>
          <button className={`map-tool ${mode === 'polygon' ? 'active' : ''}`} aria-pressed={mode === 'polygon'} onClick={() => chooseDrawMode('polygon')}><Icon name="draw" size={17} />{tr('draw', lang)}</button>
          <button className={`map-tool ${mode === 'rectangle' ? 'active' : ''}`} aria-pressed={mode === 'rectangle'} onClick={() => chooseDrawMode('rectangle')}><Icon name="rectangle" size={17} />{tr('rectangle', lang)}</button>
          {site && <button className={`map-tool ${mode === 'edit' ? 'active' : ''}`} aria-pressed={mode === 'edit'} onClick={() => chooseDrawMode('edit')}><Icon name="edit" size={17} />{tr('edit', lang)}</button>}
          </div>}
        </div>
        {intake && !lotSeed && <div className="cadastral-note" role="status">{text('地図の位置は住所検索の結果（大字までの一致のことがあります）です。筆の正確な位置と形は公図で確認し、区画を描くかファイルで読み込んでください。', 'The search may only match the locality. Check the lot position and shape on a cadastral map, then draw or import the parcel.')[lang]}</div>}
        {(mode === 'block' || blockLoading || blockMessage && mode !== 'polygon' && mode !== 'edit') && <div className="block-message" role="status">{blockLoading ? tr('blockLoading', lang) : blockMessage?.[lang] ?? tr('pickBlockHint', lang)}</div>}
        {(mode === 'polygon' || mode === 'rectangle') && <div className="draw-instructions">{blockMessage && <p className="block-message inline-block-message" role="status">{blockMessage[lang]}</p>}<p>{tr(mode === 'polygon' ? 'drawHint' : 'rectangleHint', lang)}</p>{mode === 'polygon' ? <><div className="draw-live"><span>{tr('liveArea', lang)}</span><strong className="mono">{drawnArea === null ? '—' : drawnArea.toFixed(2)} ha</strong><span className="tiny">{vertices.length} {tr(vertices.length === 1 ? 'vertexSingular' : 'vertices', lang)}</span></div><div className="draw-actions"><button className="button secondary small-button" disabled={!vertices.length} onClick={() => setVertices(previous => previous.slice(0, -1))}>{tr('undo', lang)}</button><button className="button primary small-button" disabled={vertices.length < 3} onClick={finishDrawing}>{tr('finish', lang)}<Icon name="check" size={15} /></button></div><button className="text-button center-vertex" onClick={() => map.current && mapClick(map.current.center())}>{tr('addCenter', lang)}</button></> : <><label className="rectangle-input">{tr('rectangleArea', lang)}<input type="number" value={rectangleInput} min={.1} max={100} step={.1} required aria-invalid={!rectangleValid} onChange={event => {
          setRectangleInput(event.target.value)
          const valid = event.currentTarget.validity.valid && Number.isFinite(event.currentTarget.valueAsNumber)
          setRectangleValid(valid)
          if (valid) { setRectangleHa(event.currentTarget.valueAsNumber); if (notice === 'invalidRectangle') setNotice(null) }
          else setNotice('invalidRectangle')
        }} />ha</label><button className="button primary small-button wide" disabled={!rectangleValid} onClick={() => map.current && placeRectangle(map.current.center())}>{tr('placeCenter', lang)}<Icon name="pin" size={15} /></button></>}<button className="draw-cancel icon-button" aria-label={tr('cancel', lang)} onClick={() => { setMode('none'); setVertices([]); setNotice(null) }}><Icon name="close" size={14} /></button></div>}
        {mode === 'edit' && site && <div className="vertex-editor">{blockMessage && <p className="block-message inline-block-message" role="status">{blockMessage[lang]}</p>}<p className="small">{tr('editHint', lang)}</p>
          {site.polygon.geometry.coordinates[0].slice(0, -1).map((position, index, list) => <div className="vertex-row" key={`${index}-${position.join(',')}`}>
            <span className="mono">{index + 1}</span>
            {position.map((coordinate, axis) => <CoordinateField key={axis} coordinate={coordinate} axis={axis} lang={lang} label={`${tr('vertex', lang)} ${index + 1} ${tr(axis ? 'latitude' : 'longitude', lang)}`} onCommit={value => { const changed = [...position]; changed[axis] = value; editVertex(index, changed) }} />)}
            <button className="icon-button" aria-label={`${tr('remove', lang)} ${tr('vertex', lang)} ${index + 1}`} disabled={list.length <= 3} onClick={() => editVertex(index, null)}><Icon name="close" size={13} /></button>
          </div>)}
          <button className="button secondary small-button wide" onClick={() => setMode('none')}>{tr('close', lang)}</button>
        </div>}
        {site && !result && !loading && mode === 'none' && <div className="site-ready-chip"><Icon name="site" /><span><b>{(area(site.polygon) / 10000).toFixed(2)} ha</b><small>{tr('siteArea', lang)}</small></span><button className="button primary small-button" onClick={() => runEvaluation(site)}>{tr('evaluate', lang)}<Icon name="arrow" size={14} /></button></div>}
        {capturing && <div className="capture-status" role="status">{tr('snapshotLoading', lang)}</div>}
        </div>
      </div>
      {corridor && !agent && <SectionBoundary lang={lang}><Suspense fallback={corridorOpen && <p className="evaluation-panel" role="status">{tr('loadingView', lang)}</p>}>
        <CorridorScan active={corridorOpen} map={corridorMap} lang={lang} external={external} preset={workspaceSettings?.corridor} previewTopN={previewLimit(account?.membership, workspaceSettings?.disclosure)} onClose={() => { setCorridor('closed'); corridorToggle.current?.focus() }} onCandidate={(candidate, minimum, registryBoundary) => {
          const next = { ...makeCustom(candidate.polygon), municipalityCode: candidate.planning ?? undefined,
            boundaryBasis: registryBoundary
              ? text('沿線候補に重なる登記所備付地図の筆界。測量・現況・所有者は要確認です。', 'Registry map boundaries matched to the corridor candidate. Survey, current use and ownership need verification.')
              : text('沿線スキャンで抽出した範囲。地番・現況・所有者は未確認です。', 'Area from corridor screening. Parcel boundaries, current use and owner are not checked.') }
          setCorridor('closed'); setBoundaryEdited(false); setEditingLayout(false); setReportInquiry(null)
          invalidate(next); setBasemap('pale')
          void runEvaluation(next, { ...DEFAULTS, facilityType: 'small', minAreaHa: minimum / 10000 })
        }} />
      </Suspense></SectionBoundary>}
{site && !corridorOpen && <EvaluationPanel comparison={mode==='none' && !agent && !editingLayout && compareHost ? {host:compareHost,state:surveyState,open:openSurvey} : undefined} onCheckMap={() => {
          setLayers(previous => ({ ...previous, lots: true }))
          map.current?.focus(site)
          document.querySelector<HTMLElement>('.maplibregl-canvas')?.focus()
        }} evaluationPending={!!evidence?.pending?.length} powerError={evaluationError} sectionRequest={sectionRequest} jump={section=>jumpSection({section})} dirty={dirty} isSaved={!!savedEntry} onInquiryView={setInquiriesOpen} requestedInquiry={reportInquiry} onAddress={(key,value) => setSite(current => current && ({ ...current, [key]: value, ...(key === "addressText" && {addressFromFile:false}) }))} records={inquiryRecords} items={inquiryItems} external={external} needsLotCounts={ids.includes('lots') && !inquiryRecords.lots?.lots} pending={pending} inquiryProgress={progress} inquiries={target => site && result && <SectionBoundary lang={lang}><Suspense fallback={<p>{tr('loadingView', lang)}</p>}><Inquiries onMapUpdate={setLiveMapUpdate} target={target} key={site.id} site={site} result={result} assumptions={assumptions} records={inquiryRecords} saved={saved} lang={lang} data={municipal.data} sourceError={municipal.error} voiceService={voice.service} probeVoice={voice.probe} onSupplyDate={supplyDate => setAssumptions(current => ({ ...current, supplyDate }))} onChange={updateInquiry} onProgress={() => {setProgressTopic(undefined);setModal('progress')}} /></Suspense></SectionBoundary>} layoutTools={site?.ocean ? undefined : <><SectionBoundary lang={lang}><Suspense fallback={<p>{tr('loadingView', lang)}</p>}><FacilityEditor onIdentity={setAssumptions} values={assumptions} onChange={changeFacility} lang={lang} result={result} /></Suspense></SectionBoundary><button className="button secondary" popoverTarget="brief-layout">{tr('editLayout',lang)}</button></>} site={site} result={result} assumptions={assumptions} lang={lang} loading={loading} stages={stages} boundaryEdited={boundaryEdited} drawing={mode !== 'none'} capturing={capturing} onRename={name => site && setSite({ ...site, name: text(name, name) })} onEvaluate={() => site && void runEvaluation(site)} onSample={() => chooseSample(SAMPLES[0])} onSave={save} onSurvey={()=>openSurvey()} onReport={() => void openReport()} onDraft={() => void openReport('draft')} onFlood={() => { setDrawerOpen(true); setLeftTab('layers'); setLayers(previous => ({ ...previous, flood: true })); map.current?.focus() }} onAssumptions={() => setModal('assumptions')} />}
    </div>
    <Suspense fallback={<div className="capture-status" role="status">{tr('loadingView', lang)}</div>}>
    {modal === 'assumptions' && <SectionBoundary lang={lang} modalTitle={tr('assumptions', lang)} onClose={() => setModal(null)}><Suspense fallback={null}><AssumptionsEditor values={assumptions} result={result} onChange={setAssumptions} onClose={() => setModal(null)} lang={lang} /></Suspense></SectionBoundary>}
    {(modal === 'compare' || modal === 'matching') && <RecoveryBoundary lang={lang} onClose={() => setModal(null)}><Comparison saved={saved} initialMatching={modal === 'matching'} onOpen={openSaved} onRemove={id => { if (site?.id === id) setWorkingReplies({site, inquiries: inquiryRecords}); persist(saved.filter(s => s.site.id !== id)) }} onMatchFacts={candidate => persist(saved.map(s => s.site.id === candidate.site.id ? candidate : s))} onClose={() => setModal(null)} lang={lang} /></RecoveryBoundary>}
    {modal === 'welcome' && <Modal title={tr('welcomeZone', lang)} lang={lang} onClose={() => setModal(null)}><SectionBoundary lang={lang}><Suspense fallback={null}><WelcomeZones expanded lang={lang} area={site?.utilityArea ?? power?.region?.utilityArea} /></Suspense></SectionBoundary></Modal>}
    {bulkOpened && <SectionBoundary lang={lang} modalTitle={tr('bulkImport', lang)} onClose={() => { setModal(null); setBulkOpened(false) }}><Suspense fallback={modal === 'bulk' && <Modal title={tr('bulkImport', lang)} lang={lang} onClose={closeBulk}><p className="dialog-content">{tr('loadingView', lang)}</p></Modal>}><BulkImport key={typeof bulkOpened} seedCsv={typeof bulkOpened === 'string' ? bulkOpened : undefined} open={modal === 'bulk'} lang={lang} assumptions={assumptions} external={external} rectangleHa={rectangleHa} onSave={saveBatchSite} onOpen={entry => { closeBulk(); openSaved(entry, false) }} onClose={closeBulk} /></Suspense></SectionBoundary>}
    {modal === 'seabed' && site && result && <Modal title={lang === 'ja' ? `海底3Dビュー · ${site.name.ja}` : `Seabed 3D · ${site.name.en}`} lang={lang} className="seabed-dialog" onClose={() => setModal(null)}><SectionBoundary lang={lang}><Suspense fallback={<div className="seabed-status">…</div>}><SeabedView site={site} evaluation={result} lang={lang} /></Suspense></SectionBoundary></Modal>}
    {modal === 'facility' && site && result && <Modal title={lang === 'ja' ? `設備3Dクローズアップ · ${site.name.ja}` : `Equipment close-up 3D · ${site.name.en}`} lang={lang} className="seabed-dialog facility-dialog" onClose={() => setModal(null)}><SectionBoundary lang={lang}><Suspense fallback={<div className="facility-status">…</div>}><FacilityView site={site} result={result} assumptions={assumptions} lang={lang} selected={facilityPick ?? undefined} onSelect={setFacilityPick} /></Suspense></SectionBoundary></Modal>}
    {choices && <Modal title={text(`区画を選択（${choices.entries.length}件）`, `Choose a parcel (${choices.entries.length})`)[lang]} onClose={() => setChoices(null)} lang={lang}>
      <div className="dialog-content parcel-choices">
      {choices.entries.map((entry, i) => <button key={i} disabled={entry.hectares < .1 || entry.hectares > 100} onClick={() => selectImport(entry.shape, entry.name || choices.filename, choices.filename, choices.entries.length, i)}>{entry.name || choices.filename} · {i + 1} · {entry.hectares.toFixed(2)} ha {(entry.hectares < .1 || entry.hectares > 100) && text('単独は0.1〜100 ha', 'Single site must be 0.1–100 ha')[lang]}</button>)}
      <button disabled={!choices.merged.shape} onClick={() => choices.merged.shape && selectImport(choices.merged.shape, combinedAddressName(choices.entries.map(e=>e.name),choices.filename), choices.filename, choices.entries.length)}>{text('すべてを1つの敷地として評価', 'Assess all as one site')[lang]}</button>
      {choices.merged.reason && <p>{choices.merged.reason[lang]}</p>}
      </div>
    </Modal>}
    {modal === 'survey' && site && result && <Modal title={(sheetView==='maps' ? text('根拠図','Evidence maps') : sheetView==='mail' ? text('窓口への問い合わせメール','Office inquiry emails') : sheetView==='screening' ? text('初期スクリーニング報告書','Initial screening report') : sheetView==='form' ? text('用地調査票','Land survey sheet') : text('調査成果表（15項目）','Survey deliverable (15 items)'))[lang]} className="report-dialog" lang={lang} onClose={() => setModal(null)}>
      <div className="report-document"><SectionBoundary lang={lang}><Suspense fallback={<p className="dialog-content" role="status">{tr('loadingView', lang)}</p>}><Survey initialMap={initialMap} state={surveyState} onForm={setSheetView} onInquiry={updateInquiry} assumptions={assumptions} standalone frontage={frontage} site={site} result={result} items={inquiryItems} records={inquiryRecords} lang={lang} open={jumpToInquiry} /></Suspense></SectionBoundary></div>
    </Modal>}
    {modal === 'report' && site && result && <SectionBoundary lang={lang} modalTitle={tr('report', lang)} onClose={() => setModal(null)}><Report key={site.id} updateInquiry={updateInquiry} surveyState={surveyState} frontage={frontage} onInquiry={jumpToInquiry} inquiries={inquiryRecords} municipal={municipal.data} site={site} result={result} evidence={evidence} assumptions={assumptions} onChange={setAssumptions} snapshot={snapshot} lang={lang} initialTab={reportTab} external={external} onClose={() => setModal(null)} /></SectionBoundary>}
    {modal === 'answers' && <SectionBoundary lang={lang} modalTitle={text('回答の記録', 'Recorded replies')[lang]} onClose={() => setModal(null)}><Suspense fallback={null}><AnswerLog saved={saved} lang={lang} onClose={() => setModal(null)} /></Suspense></SectionBoundary>}
    {modal === 'progress' && !account && backendConfigured() && <LoginRequired lang={lang} onClose={() => setModal(null)} />}
    {modal === 'progress' && (account || !backendConfigured()) && <RecoveryBoundary lang={lang} onClose={() => setModal(null)}><OfficeProgress initialTopic={progressTopic} lang={lang} data={municipal.data} unsavedId={site && !savedEntry ? site.id : undefined} currentId={site?.id} current={site && result ? { busy: loading || !!evidence?.pending?.length, unsaved: !savedEntry || dirty, onSave: save, onRecord: updateInquiry } : undefined} onClose={() => setModal(null)}
      sites={site && result ? [...saved.filter(s => s.site.id !== site.id), { site, assumptions, evaluation: result, layout, inquiries: inquiryRecords, savedAt: savedEntry?.savedAt ?? new Date().toISOString() }] : saved}
      onOpen={(candidate, inquiryId) => {
        if (candidate.site.id !== site?.id) openSaved(candidate)
        if (inquiryId) setReportInquiry({ id: inquiryId })
        setModal(null)
      }} /></RecoveryBoundary>}
    </Suspense>
    {modal === 'sources' && <Modal title={tr('dataSources', lang)} lang={lang} onClose={() => setModal(null)} className="sources-dialog"><div className="dialog-content"><p>{tr('evidenceLed', lang)}</p><LotSource lang={lang} /><p>{landBasis[lang]} · CC BY 4.0 · {okayamaNote[lang]}<br/>{landSources.map((url,i)=><a key={url} href={url}>{[landNames[5],landNames[11],landNames[14]][i][lang]} </a>)}</p><p><a href={planningSource}>{planningBasis[lang]}</a> · CC BY 4.0</p><p><a href={fillSource} target="_blank" rel="noreferrer">{text('国土数値情報 盛土規制区域データ（A56）','MLIT embankment regulation zones (A56)')[lang]}</a> · CC BY 4.0<br/>{fillBasis[lang]}</p><div className="source-links">{dataLinks.map(link => <a key={link.href} href={link.href} target="_blank" rel="noreferrer"><Icon name="report" />{tr(link.label, lang)}<Icon name="arrow" size={15} /></a>)}</div>
      {evidence && <div className="evidence-ledger">{Object.entries(evidence.hazards).map(([key, stats]) => <details key={key}><summary>{tr(key as 'flood' | 'surge' | 'tsunami' | 'debris' | 'steep' | 'landslip', lang)} · <span className="mono">{stats.known}/{stats.total}</span> · {tr(stats.state === 'ok' ? 'available' : stats.state === 'partial' ? 'partialData' : stats.state === 'outside' ? 'unpublished' : 'dataFailed', lang)}</summary>{stats.urls.map(url => <a key={url} href={url} target="_blank" rel="noreferrer">{url}</a>)}<p className="mono small">{stats.retrievedAt ? jstDate(stats.retrievedAt, lang) + ' JST' : text('未取得', 'Not retrieved')[lang]}</p></details>)}</div>}
      <p className="small muted">{tr('disclaimer', lang)}</p><details className="local-data-controls"><summary>{account?.workspace ? tr('workspaceSavedData', lang) : cloudAccount() ? text('アカウントの保存データ','Saved account data')[lang] : tr('localData', lang)}</summary><p>{account?.workspace ? tr('workspaceClear', lang) : cloudAccount() ? text('候補地、要件プロファイル、調査票、会話をこのアカウントのすべての端末から削除します。','This deletes saved sites, requirement profiles, sheets and conversations across devices for this account.')[lang] : tr('clearDataWarning', lang)}</p>{confirmClear ? <button className="button secondary" onClick={() => {
        try { clearLocalSiteData(); setSaved([]); setConfirmClear(false); setNotice('dataCleared') }
        catch { setNotice('saveFailed') }
      }}>{cloudAccount() ? text('すべての端末から削除する','Confirm deletion across devices')[lang] : tr('confirmClearData', lang)}</button> : <button className="button secondary" onClick={() => setConfirmClear(true)}>{cloudAccount() ? text('保存データを削除','Delete saved data')[lang] : tr('clearData', lang)}</button>}</details></div></Modal>}
  </main></FeedbackView.Provider>
}
