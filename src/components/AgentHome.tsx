import { projectRead, projectWrite } from '../backend/cloudStore'
import { setAgentRunning } from '../engine/agentRun'
import { assetLabel } from '../engine/powerLabels'
import { useMunicipalData } from './useMunicipalData'
import { generateInquiries, municipalOfficeIds, officialOfficeName } from '../engine/inquiries'
import { Feedback } from '../backend/launcher'
import { recordUsage } from '../backend/client'
import { AccountHeader, WorkspaceChip } from '../backend/account'
import { targetMiss, capacityNote } from '../engine/project'
import { UTILITIES } from '../data/utilitySources'
import { useMemo, useEffect, useEffectEvent, useRef, useState } from 'react'
import { area } from '@turf/turf'
import { DEFAULTS, FACILITY_MIN_HA } from '../config'
import { collectEvidence, REGIONS, samplePolygon, SAMPLES } from '../data'
import { bathyStats } from '../bathymetry'
import { evaluate } from '../engine/evaluate'
import { evaluateOcean } from '../engine/ocean'
import { OCEAN_CATEGORY_LABELS } from '../engine/ocean'
import type { OceanInfo } from '../engine/ocean'
import { agentApiStatus, interpretWithAgentApi, researchAnswer, researchItem, researchPlan } from '../engine/agentApi'
import { validateAnswer, validateItem, validatePlan } from '../../shared/agent-research'
import type { Check, Inquiry, ItemFinding, ResearchAnswer, ResearchItem, ResearchPlan } from '../../shared/agent-research'
import examplesUrl from '../data/agent-examples.json?url'
import type { Assumptions, Evaluation, Evidence, Lang, Nearest, Sample, Text, Verdict } from '../types'
import { text } from '../types'
import { PikaAvatar } from './PikaAvatar'
import { SiteBackdrop } from './SiteBackdrop'
import '../agent.css'

const officeRoles: [string,RegExp][] = [
  ['fire',/消防|fire department/i], ['planning',/都市計画|city planning|zoning/i],
  ['hazards',/防災|disaster/i], ['farmland',/農業|farmland/i],
  ['building',/建築|building control/i], ['water',/水道|water utility/i],
  ['utility',/電力|power grid|electric utility/i],
]

type Phase = 'idle' | 'running' | 'done' | 'error'
type SiteKind = 'land' | 'ocean'
type Request = { prompt: string; mw: number; mwStated: boolean; /** The energization date the request names, as YYYY-MM-DD, else empty. */ supplyDate: string; region: string; matched: boolean; facilityType: Assumptions['facilityType']; siteKind: SiteKind; note: string | null }
type AgentKey = 'grid' | 'hazard' | 'land' | 'outreach'
/** One line of the run card. `item` points into the research items. */
type Step = { id: string; agent: AgentKey | null; running: string; done: string; item?: number }
type StepState = 'todo' | 'active' | 'done'
type Outcome = { evaluation: Evaluation & { ocean?: OceanInfo }; evidence: {power:Pick<Evidence["power"],"region">}; sample: Sample; assumptions: Assumptions }

const AGENTS: { key: AgentKey; name: Text; x: number; y: number }[] = [
  { key: 'grid', name: text('電力', 'Grid'), x: 46, y: 34 },
  { key: 'hazard', name: text('災害', 'Hazards'), x: 194, y: 34 },
  { key: 'land', name: text('土地・規制', 'Land & zoning'), x: 46, y: 146 },
  { key: 'outreach', name: text('問い合わせ', 'Outreach'), x: 194, y: 146 },
]
const CHECK_AGENT: Record<Check, AgentKey> = { grid: 'grid', hazards: 'hazard', seabed: 'hazard', terrain: 'land', zoning: 'land', layout: 'grid', water: 'land', sea_use: 'land', inquiry: 'outreach' }
/** Which evidence stage of the engine settles a check (land); everything else waits for the full evaluation. */
const CHECK_STAGE: Partial<Record<Check, string>> = { grid: 'power', hazards: 'hazards', terrain: 'site', zoning: 'regulation' }
const REGION_WORDS: [string, RegExp][] = [
  ['ishikari', /\b(?:hokkaido|ishikari|sapporo)\b|北海道|石狩|札幌|홋카이도|이시카리|삿포로/i],
  ['inzai', /\b(?:chiba|inzai|shiroi)\b|千葉|印西|白井|지바|치바|인자이|시로이/i],
  ['tama', /\b(?:tokyo|tama|sagamihara)\b|東京|多摩|相模原|도쿄|타마|사가미하라/i],
  ['osaka', /\b(?:osaka|ibaraki|keihanna|kyoto)\b|大阪|茨木|京阪奈|京都|오사카|이바라키|교토/i],
  ['kitakyushu', /\b(?:kyushu|fukuoka|kitakyushu|hibikinada)\b|九州|福岡|北九州|響灘|규슈|후쿠오카|기타큐슈/i],
]
/** Sea, offshore or underwater, but not 北海道, 海外 (abroad) or a seaside plot on land (海岸, 海沿い, 海辺). */
const OCEAN_WORDS = /(?<!北)海(?!道|外|岸|沿|辺|老)|洋上|offshore|underwater|subsea|seabed|floating|\bocean\b|\bat sea\b|바다|해상|해저/i
const SUGGESTIONS: Text[] = [
  text('北海道に5MWのデータセンターを建てたい', 'I would like to build a 5 MW data center in Hokkaido'),
  text('千葉の印西付近でコンテナ型データセンター', 'A container data center near Inzai, Chiba'),
  text('大阪近郊に30MWのAIデータセンター', 'A 30 MW AI data center near Osaka'),
]
const hazardPass = text('公表想定区域外（自治体で要確認）','Outside published hazard zones (confirm with municipality)')
const VERDICT: Record<Verdict, Text> = { pass: text('問題なし', 'Clear'), caution: text('要確認', 'Check'), fail: text('懸念あり', 'Issue'), unknown: text('不明', 'Unknown') }
function categoryVerdict(id: string, verdict: Verdict = 'unknown') {
  return id === 'hazards' && verdict === 'pass' ? hazardPass : VERDICT[verdict]
}
const STATUS_LABEL: Record<ResearchAnswer['findings'][number]['status'], Text> = { answered: text('分かった', 'Answered'), partial: text('一部', 'Partial'), open: text('要問い合わせ', 'Ask an office') }
const OCEAN_SAMPLE = SAMPLES.find(sample => sample.kind === 'ocean')
/** Real research-agent runs recorded by scripts/record-agent-examples.mjs, replayed at once for the example questions. */
type Replay = { plan: ResearchPlan; findings: (ItemFinding | null)[]; answer: ResearchAnswer; recordedAt: string }
const normalize = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[\s、。,.!?！？「」"'()（）]/g, '')
function parseExamples(value: unknown): (Replay & {key:string})[] {
  if (!Array.isArray(value)) return []
  return value.flatMap(raw => {
    const entry = raw as { prompt?: unknown; recordedAt?: unknown; plan?: unknown; findings?: unknown; answer?: unknown }
    const plan = validatePlan(entry.plan)
    const answer = plan ? validateAnswer(entry.answer, plan.items.length) : null
    if (!plan || !answer || typeof entry.prompt !== 'string' || typeof entry.recordedAt !== 'string' || !Array.isArray(entry.findings)) return []
    const findings = plan.items.map((_, index) => validateItem((entry.findings as unknown[])[index]))
    return [{ key: normalize(entry.prompt), plan, findings, answer, recordedAt: entry.recordedAt }]
  })
}
let exampleCache: ReturnType<typeof parseExamples> | undefined
/** The recorded run for a question typed exactly like an example (spacing and punctuation ignored); never while recording. */
async function exampleFor(prompt: string,signal:AbortSignal): Promise<Replay | null> {
  if (typeof location !== 'undefined' && new URLSearchParams(location.search).has('record')) return null
  if (!exampleCache) {
    try {
      const response = await fetch(examplesUrl,{signal})
      if (!response.ok) return null
      exampleCache = parseExamples(await response.json())
    } catch { return null }
  }
  return exampleCache.find(example => example.key === normalize(prompt)) ?? null
}
type Theme = 'light' | 'dark'
const darkQuery = () => typeof matchMedia === 'undefined' ? null : matchMedia('(prefers-color-scheme: dark)')
const readTheme = (): Theme => darkQuery()?.matches ? 'dark' : 'light'
const CATEGORY_NAMES: Record<string, Text> = { power: text('電力', 'grid'), hazards: text('災害リスク', 'hazards'), site: text('地形・敷地', 'terrain'), regulation: text('用途地域', 'zoning'), surroundings: text('周辺環境', 'surroundings'), connectivity: text('通信', 'connectivity') }

export function requestedPlace(prompt: string) {
  return prompt.match(/^(.+?)(?:で(?=\s*[0-9０-９])|で探|を探|で検索|の(?:海底|候補地|土地|データセンター))/)?.[1]
    || prompt.match(/\b(?:near|in)\s+(.+?)[.!?]*$/i)?.[1]
    || prompt
}

/**
 * A street address written out from the prefecture, such as 「静岡県浜松市中央区南伊場町1-1」, so a request outside
 * the sample areas can still go to the address search instead of a dead end. Place names alone (「広島」) do not count.
 */
export function addressIn(prompt: string) {
  const found = prompt.normalize('NFKC').match(/(?:東京都|北海道|(?:京都|大阪)府|[^\s\u3000、。,.]{2,3}県)[^\s\u3000、。,.]+?[市郡区町村][^\s\u3000、。,.]*/)?.[0]
  // Cut the request off the address (「…1-1で5MW」「…を評価して」) without cutting town names such as にかほ市.
  return found?.replace(/(?:で|に|を|へ)(?=[0-9]|探|検索|建|作|評価|調|見|置|欲|ほし).*$|の(?:土地|候補地|データセンター|敷地|用地).*$/, '')
}

const cityOf = (sample: Sample) => sample.locationJa.replace(/^(?:東京都|北海道|(?:京都|大阪)府|.{2,3}県)/, '').split(/[\s\u3000]/)[0].replace('付近', '')
/** The names a request can use for a sample: its municipality, its town or landmark, and its English place name. */
const placeWords = (sample: Sample) => [cityOf(sample), sample.locationJa.split(/[\s\u3000]+/).slice(1).join('').replace(/付近|沖合.*$/, ''), sample.locationEn.split(',')[0]].filter(word => word.length > 1)

/**
 * The bundled sample a land request means, or the address it names when no sample covers that address.
 * A town or lot the user names is never answered with a different parcel: 「印西市鹿黒南」 gets the Kaguro Minami
 * sample, 「印西市大森2364-2」 gets no sample and goes to the address search.
 */
export function sampleFor(prompt: string, region: string): { sample?: Sample; address?: string } {
  const pool = SAMPLES.filter(sample => sample.region === region && sample.kind !== 'ocean')
  const lower = prompt.toLowerCase()
  // The more of its names a request uses, by length, the better the match: 鹿黒南 beats the municipality alone.
  const score = (sample: Sample) => placeWords(sample).filter(word => lower.includes(word.toLowerCase())).join('').length
  const city = pool.map(cityOf).find(name => prompt.includes(name))
  if (city) {
    const from = prompt.match(new RegExp(`(?:東京都|北海道|(?:京都|大阪)府|[^\\s\u3000、。]{2,3}県)?${city}`))![0]
    // What follows the municipality up to a particle, unless it is a general word such as 周辺 or の候補地.
    const named = (prompt.split(city)[1].match(/^[^\s\u3000、。,.でにをへとやかもはがの0-9０-９A-Za-z][^\s\u3000、。,.でにをへ]+/)?.[0] ?? '')
      .replace(/の(?:土地|候補地|データセンター|敷地|用地).*$/, '').replace(/^(?:周辺|付近|近辺|近く|郊外|近郊|辺り|市内|町内|エリア).*$/, '')
    if (named && !pool.some(sample => placeWords(sample).some(word => named.includes(word) || word.includes(named)))) return { address: from + named }
  } else {
    const address = addressIn(prompt)
    if (address) return { address }
  }
  return { sample: [...pool].sort((a, b) => score(b) - score(a))[0] }
}

export function parseRequest(prompt: string): Request {
  const number = (pattern: RegExp) => { const m = prompt.replace(/,/g, '').match(pattern); return m ? Number(m[1]) : null }
  const mw = number(/(\d+(?:\.\d+)?)\s*(?:mw|メガ|メガワット)/i)
    ?? (number(/(\d+(?:\.\d+)?)\s*million\s*(?:w|watts?)\b/i))
    ?? ((v => v === null ? null : v * 10)(number(/(\d+(?:\.\d+)?)\s*万\s*kw/i)))
    ?? ((v => v === null ? null : v / 100)(number(/(\d+(?:\.\d+)?)\s*万\s*w/i)))
    ?? ((v => v === null ? null : v / 1000)(number(/(\d+(?:\.\d+)?)\s*kw/i)))
  const date = prompt.match(/(20\d\d)\s*年\s*(1[0-2]|0?[1-9])\s*月(?:\s*(3[01]|[12]\d|0?[1-9])\s*日)?/)
  const ocean = OCEAN_WORDS.test(prompt) && !!OCEAN_SAMPLE
  const hit = REGION_WORDS.find(([, pattern]) => pattern.test(prompt))
  // A named coast must match the bundled sea area. Only a place-free sea request can use the generic demo.
  const seaOnly = /^(?:(?:an?\s+)?(?:underwater|offshore|subsea|floating|seabed)\s+(?:data\s*cent(?:er|re)|site)|(?:海|海上|海底|洋上)(?:に|で|の)?(?:[0-9.]+\s*MWの?)?(?:データセンター)?(?:を?建てたい(?:です)?)?)[。.!！?？\s]*$/i.test(prompt.trim())
  const region = ocean ? hit?.[0] === 'kitakyushu' || seaOnly ? 'kitakyushu' : '' : hit?.[0] ?? ''
  return {
    prompt, mw: mw && mw > 0 ? Math.min(500, Math.round(mw * 10) / 10) : DEFAULTS.targetMw, mwStated: !!mw && mw > 0,
    supplyDate: date ? `${date[1]}-${date[2].padStart(2, '0')}-${(date[3] ?? '1').padStart(2, '0')}` : '',
    region, matched: !!region,
    facilityType: /container|modular|コンテナ|モジュール/i.test(prompt) ? 'container' : /small|小規模/i.test(prompt) ? 'small' : 'campus',
    siteKind: ocean ? 'ocean' : 'land', note: null,
  }
}

/** Research items when no AI plan is available: what PikaSite's engine checks for this kind of site. */
function defaultItems(kind: SiteKind, lang: Lang): ResearchItem[] {
  const list: [Check, Text, Text][] = kind === 'ocean' ? [
    ['seabed', text('水深・海底', 'Depth and seabed'), text('海底に沈めるポッドが置ける水深と傾斜かを確かめます。', 'Whether the depth and slope suit seabed pods.')],
    ['hazards', text('海象・災害', 'Sea state and hazards'), text('波・津波・地震で設備が損なわれないかを見ます。', 'Whether waves, tsunami or earthquakes threaten the pods.')],
    ['sea_use', text('漁業権・海域利用', 'Fisheries and sea use'), text('漁業権や航路と重ならないか、海域の占用許可が要るかを見ます。', 'Whether fisheries rights or shipping lanes overlap and a sea-area permit is needed.')],
    ['grid', text('陸揚げと送電網', 'Cable landing and grid'), text('海底ケーブルを陸揚げして変電所につなげるかを見ます。', 'Whether a subsea cable can land and reach a substation.')],
  ] : [
    ['grid', text('送電線・変電所', 'Power lines and substations'), text('受電の候補になる設備までの距離と電圧を見ます。', 'Distance and voltage of the nearest supply candidates.')],
    ['hazards', text('浸水・津波・土砂災害', 'Flood, tsunami and landslide'), text('ハザードマップで区画が危険区域にかかるかを見ます。', 'Whether hazard maps cover the parcel.')],
    ['terrain', text('地形・敷地', 'Terrain and parcel'), text('傾斜や造成の必要性を見ます。', 'Slope and the need for earthworks.')],
    ['zoning', text('用途地域', 'Zoning'), text('データセンターを建てられる用途地域かを見ます。', 'Whether zoning allows a data center.')],
    ['layout', text('施設の配置', 'Facility test-fit'), text('目標の容量が区画に収まるかを試算します。', 'Whether the target capacity fits on the parcel.')],
  ]
  return list.map(([check, title, why]) => ({ check, title: title[lang], why: why[lang], query: title.ja }))
}

const km = (n: Nearest | null | undefined) => n ? `${n.km.toFixed(1)} km` : null
const kv = (n: Nearest | null | undefined) => { const v = n?.maxVoltage ?? n?.voltage; return v ? `${v >= 1000 ? Math.round(v / 1000) : v} kV` : '' }
const elapsed = (ms: number) => `${(ms / 1000).toFixed(1)}s`
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const supplyOf = (evaluation: Evaluation) => evaluation.nearestSupply ?? evaluation.nearest66 ?? evaluation.nearest154 ?? evaluation.nearestLine
const oceanMw = (ocean: OceanInfo) => ocean.pods * ocean.podKw / 1000

/** What PikaSite's own engine found for one check, as a short line. */
function engineLine(check: Check, outcome: Outcome, lang: Lang): string {
  const { evaluation } = outcome
  const verdict = (id: string) => categoryVerdict(id, evaluation.categories.find(c => c.id === id)?.verdict)[lang]
  const ocean = evaluation.ocean
  switch (check) {
    case 'grid': {
      if (ocean) return ocean.landing ? `${lang === 'ja' ? '陸揚げ候補まで' : 'landing'} ${km(ocean.landing)}${kv(ocean.landing) ? ` · ${kv(ocean.landing)}` : ''}` : verdict('power')
      const supply = supplyOf(evaluation)
      return supply ? `${km(supply)}${kv(supply) ? ` · ${kv(supply)}` : ''}` : verdict('power')
    }
    case 'hazards': return verdict('hazards')
    case 'terrain': return verdict('site')
    case 'zoning': case 'sea_use': return verdict('regulation')
    case 'seabed': return ocean ? `${lang === 'ja' ? '水深' : 'depth'} ${ocean.assumedDepthM} m${ocean.depthMeasured ? '' : lang === 'ja' ? '（仮定）' : ' (assumed)'} · ${verdict('site')}` : verdict('site')
    case 'layout': return ocean ? `${ocean.pods} ${lang === 'ja' ? '基' : 'pods'} · ${oceanMw(ocean).toFixed(1)} MW` : `${lang === 'ja' ? '最大' : 'up to'} ${evaluation.fit.itMw.toFixed(1)} MW`
    case 'water': case 'inquiry': return lang === 'ja' ? '要問い合わせ' : 'needs an office'
  }
}

/** A compact, language-specific copy of the evaluation for the answering model (no geometry). */
function siteSummary(outcome: Outcome, request: Request, lang: Lang) {
  const { evaluation, sample, assumptions } = outcome
  const l = lang === 'ja' ? 'ja' : 'en'
  const supply = supplyOf(evaluation)
  const pick = (t: Text | undefined) => t ? t[l] : undefined
  return {
    site: lang === 'ja' ? sample.ja : sample.en, location: lang === 'ja' ? sample.locationJa : sample.locationEn,
    kind: request.siteKind, illustrative: true, areaHa: Math.round(evaluation.areaM2 / 1000) / 10, targetMw: request.mwStated ? assumptions.targetMw : null, targetNote: request.mwStated ? undefined : 'The user stated no capacity: report what fits, do not judge against a target.', facility: assumptions.facilityType,
    substitute: request.note, score: Math.round(evaluation.score), verdict: evaluation.verdict,
    categories: evaluation.categories.map(c => ({ id: c.id, verdict: c.verdict, metrics: c.metrics.slice(0, 6).map(m => ({ label: pick(m.label), value: pick(m.value), verdict: m.verdict })) })),
    knockouts: evaluation.knockouts.slice(0, 5).map(f => f[l]),
    warnings: evaluation.evidenceWarnings.slice(0, 5).map(f => f[l]),
    nearestSupply: supply ? { name: assetLabel(supply)[l], km: Math.round(supply.km * 10) / 10, kv: kv(supply) || null } : null,
    fit: evaluation.ocean ? undefined : { itMw: Math.round(evaluation.fit.itMw * 10) / 10, targetFits: request.mwStated ? evaluation.fit.targetFits : undefined },
    ocean: evaluation.ocean ? { pods: evaluation.ocean.pods, itMw: Math.round(oceanMw(evaluation.ocean) * 10) / 10, depthM: evaluation.ocean.assumedDepthM, depthMeasured: evaluation.ocean.depthMeasured, landingKm: evaluation.ocean.landing ? Math.round(evaluation.ocean.landing.km * 10) / 10 : null, cableKm: evaluation.ocean.cableKm } : undefined,
  }
}

async function runEngine(sample: Sample, assumptions: Assumptions, kind: SiteKind, onStage: (stage: string) => void, signal: AbortSignal) {
  const polygon = samplePolygon(sample)
  const evidence = await collectEvidence(polygon, onStage, signal, false)
  if (kind === 'ocean') {
    evidence.bathy = await Promise.race([bathyStats(polygon), wait(6000).then(() => undefined)])
    return { evidence, evaluation: evaluateOcean(polygon, assumptions, evidence) }
  }
  return { evidence, evaluation: evaluate(polygon, assumptions, evidence) as Evaluation & { ocean?: OceanInfo } }
}

type ConversationSnapshot = {
  phase: Phase
  request: Request | null
  steps: Step[]
  states: Record<string, StepState>
  metas: Record<string, string>
  items: ResearchItem[]
  plan: ResearchPlan | null
  findings: Record<number, ItemFinding | null>
  answer: ResearchAnswer | null
  aiNote: string | null
  unlisted: string[]
  result: Outcome | null
  error: boolean
  clock: number
}

export function AgentHome({ lang, onOpenSite, onSkip, onAddress }: { lang: Lang; onOpenSite: (sample: Sample, assumptions: Assumptions) => void; onSkip: () => void; onAddress: (address: string, target: Pick<Assumptions, 'targetMw' | 'targetStated' | 'supplyDate'>) => void }) {
  const [restored] = useState<Partial<ConversationSnapshot> | null>(() => {
    try { return JSON.parse(projectRead('pika:agent-conversation',sessionStorage) || 'null') }
    catch { return null }
  })
  const interrupted = restored?.phase === 'running'
  const [phase, setPhase] = useState<Phase>(interrupted ? restored.result ? 'done' : 'error' : restored?.phase ?? 'idle')
  const [input, setInput] = useState('')
  const [request, setRequest] = useState<Request | null>(restored?.request ?? null)
  const [steps, setSteps] = useState<Step[]>(restored?.steps ?? [])
  const [states, setStates] = useState<Record<string, StepState>>(restored?.states ?? {})
  const [metas, setMetas] = useState<Record<string, string>>(restored?.metas ?? {})
  const [items, setItems] = useState<ResearchItem[]>(restored?.items ?? [])
  const [plan, setPlan] = useState<ResearchPlan | null>(restored?.plan ?? null)
  const [findings, setFindings] = useState<Record<number, ItemFinding | null>>(restored?.findings ?? {})
  const [answer, setAnswer] = useState<ResearchAnswer | null>(restored?.answer ?? null)
  const [aiNote, setAiNote] = useState<string | null>(restored?.aiNote ?? null)
  const [theme, setTheme] = useState<Theme>(readTheme)
  const [unlisted, setUnlisted] = useState<string[]>(restored?.unlisted ?? [])
  const [result, setResult] = useState<Outcome | null>(restored?.result ?? null)
  const [error, setError] = useState(interrupted && !restored.result || (restored?.error ?? false))
  const [clock, setClock] = useState(restored?.clock ?? 0)
  const snapshotClock = useEffectEvent(() => clock)
  // Only a tab the user has acted in saves the conversation. A tab that merely shows a restored one would
  // otherwise save another tab's running request back as "interrupted" and stop it there.
  const own = useRef(false)
  useEffect(() => { setAgentRunning(phase === 'running'); return () => setAgentRunning(false) }, [phase])
  useEffect(() => {
    if (!own.current) return
    try { projectWrite('pika:agent-conversation', phase === 'idle' ? null : JSON.stringify({phase, request, steps, states, metas, items, plan, findings, answer, aiNote, unlisted, result, error, clock:snapshotClock()}),sessionStorage) }
    catch { /* Storage may be unavailable. The conversation remains on screen. */ }
  }, [phase, request, steps, states, metas, items, plan, findings, answer, aiNote, unlisted, result, error])
  const run = useRef(0)
  const activeRun = useRef<AbortController | null>(null)
  const started = useRef(0)
  const thread = useRef<HTMLDivElement>(null)
  const t = (value: Text) => value[lang]
  const ja = lang === 'ja'

  useEffect(() => () => { run.current++; activeRun.current?.abort() }, [])
  useEffect(() => {
    if (phase !== 'running') return
    const timer = setInterval(() => setClock(performance.now() - started.current), 100)
    return () => clearInterval(timer)
  }, [phase])
  useEffect(() => { thread.current?.lastElementChild?.scrollIntoView({ behavior: 'smooth', block: 'end' }) }, [states, phase, result, answer, unlisted])

  const start = async (prompt: string) => {
    const trimmed = prompt.trim()
    if (!trimmed) return
    own.current = true
    setInput('')
    let parsed = parseRequest(trimmed)
    // An unlisted region, or a named address that no sample covers: say so instead of evaluating another parcel.
    if (!parsed.matched || parsed.siteKind === 'land' && sampleFor(trimmed, parsed.region).address) { setUnlisted(previous => [...previous, trimmed]); return }
    setUnlisted([])
    activeRun.current?.abort()
    const id = ++run.current
    const live = () => id === run.current
    const abort = new AbortController()
    activeRun.current = abort
    const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(240_000)])
    const read: Step = { id: 'read', agent: null, running: ja ? '質問を読んでいます…' : 'Reading your question…', done: ja ? '依頼を読み取りました' : 'Read your request' }
    setRequest(parsed); setInput(''); setPhase('running'); setSteps([read]); setStates({ read: 'active' }); setMetas({}); setItems([]); setPlan(null); setFindings({}); setAnswer(null); setAiNote(null); setResult(null); setError(false)
    started.current = performance.now()
    const mark = (stepId: string, state: StepState) => { if (live()) setStates(previous => ({ ...previous, [stepId]: state })) }
    const meta = (stepId: string, value: string) => { if (live()) setMetas(previous => ({ ...previous, [stepId]: value })) }

    // 1. Understand the question: the research agent's plan, else the team's interpreter, else the rules.
    const replay = await exampleFor(trimmed,signal)
    if (!live()) return
    const status = replay ? null : await agentApiStatus(signal)
    if (status && !status.enabled && status.reason === 'missing_key' && live()) setAiNote(ja ? 'AIによる質問ごとの調査は、いま使えません。収録済みの公開データと決まった手順で回答します。' : 'Per-question AI research is unavailable right now. Answers use the bundled public data and fixed steps.')
    const begin = performance.now()
    let planned: ResearchPlan | null = replay?.plan ?? null
    if (replay && live()) setAiNote(ja ? `保存済みのAI調査結果（${replay.recordedAt.slice(0, 10)} 取得）を表示しています。最新の情報で調べ直すには、質問を少し変えて送ってください。` : `Showing a saved AI research run (recorded ${replay.recordedAt.slice(0, 10)}). To research again with the latest information, change the question a little.`)
    if (!replay && status?.enabled) {
      planned = await researchPlan(trimmed, signal)
      if (!planned) {
        const interpretation = await interpretWithAgentApi(trimmed, signal)
        const screen = interpretation?.commands.find(command => command.type === 'screen')
        const region = interpretation?.commands.find(command => command.type === 'region')
        const selected = interpretation?.commands.find(command => command.type === 'sample')
        const requestedSample = selected?.type === 'sample' ? SAMPLES.find(sample => sample.id === selected.id) : undefined
        const interpretedRegion = screen?.type === 'screen' ? screen.region : region?.type === 'region' ? region.id : requestedSample?.region
        if (interpretedRegion) parsed = { ...parsed, region: interpretedRegion, matched: true, siteKind: requestedSample?.kind === 'ocean' ? 'ocean' : parsed.siteKind }
        if (!parsed.mwStated && screen?.type === 'screen' && screen.mw) parsed = { ...parsed, mw: screen.mw, mwStated: true }
        if (live()) setAiNote(ja ? 'すみません、AIで質問を読み取れなかったため、決まった項目で調べました。' : 'Sorry, the AI couldn\'t read the question, so PikaSite checked its standard items.')
      }
    }
    if (!live()) return
    if (planned) {
      parsed = { ...parsed, siteKind: planned.siteKind, region: planned.region ?? parsed.region, matched: !!planned.region || parsed.matched, mw: parsed.mwStated ? parsed.mw : planned.mw ?? parsed.mw, mwStated: planned.mw !== null || parsed.mwStated, facilityType: planned.facility ?? parsed.facilityType, note: planned.regionNote }
      setPlan(planned)
    }
    if (parsed.siteKind === 'ocean' && !OCEAN_SAMPLE) parsed = { ...parsed, siteKind: 'land' }
    setRequest(parsed)
    const list = planned?.items ?? defaultItems(parsed.siteKind, lang)
    setItems(list)
    // Steps stay on screen just long enough to read; none holds the result back for effect.
    while (performance.now() - begin < 250) await wait(50)
    if (!live()) return
    const region = REGIONS.find(r => r.id === parsed.region)
    meta('read', `${parsed.mwStated ? `${parsed.mw} MW · ` : ''}${parsed.siteKind === 'ocean' ? (ja ? '海上・海底' : 'offshore') : region ? t(region.name) : ''}`)
    mark('read', 'done')

    // 2. Pick the site and lay out the run card.
    const sample = parsed.siteKind === 'ocean' ? OCEAN_SAMPLE! : sampleFor(trimmed, parsed.region).sample
    if (!sample) { setUnlisted(previous => [...previous, trimmed]); setInput(''); setPhase('idle'); return }
    const assumptions = { ...DEFAULTS, targetMw: parsed.mw, targetStated: parsed.mwStated, supplyDate: parsed.supplyDate, facilityType: parsed.facilityType, minAreaHa: FACILITY_MIN_HA[parsed.facilityType] }
    const ai = !!planned
    const all: Step[] = [
      read,
      { id: 'plan', agent: null, running: ja ? '調べる項目を決めています…' : 'Choosing what to research…', done: ja ? `調べる項目を${list.length}つ決めました` : `Chose ${list.length} research items` },
      { id: 'site', agent: 'land', running: ja ? '候補地を選んでいます…' : 'Choosing a candidate site…', done: ja ? '候補地を選びました' : 'Chose a candidate site' },
      ...list.map((item, index): Step => ({ id: `item-${index}`, item: index, agent: CHECK_AGENT[item.check], running: ja ? `${item.title}を調べています…` : `Researching ${item.title}…`, done: item.title })),
      { id: 'answer', agent: null, running: ja ? '回答をまとめています…' : 'Writing the answer…', done: ja ? '回答をまとめました' : 'Wrote the answer' },
      { id: 'outreach', agent: 'outreach', running: ja ? '問い合わせを作成しています…' : 'Drafting inquiries…', done: ja ? '問い合わせを作成しました' : 'Drafted inquiries' },
    ]
    setSteps(all)
    mark('plan', 'active')
    await wait(200)
    meta('plan', ai ? `AI · ${planned!.model}${replay ? (ja ? ' · 保存済み' : ' · saved') : ''}` : (ja ? 'AI未接続・標準の項目' : 'no AI · standard items'))
    mark('plan', 'done'); mark('site', 'active')
    const siteName = parsed.siteKind === 'ocean' ? (ja ? '響灘 沖合（海域サンプル）' : 'Hibikinada offshore (sea-area sample)') : region ? t(region.name) : ''
    meta('site', `${siteName} · ${(area(samplePolygon(sample)) / 10000).toFixed(1)} ha`)
    await wait(200)
    mark('site', 'done')
    if (!live()) return

    // 3. Research: the engine checks public data while the AI searches the web for each item.
    const stages = new Set<string>()
    let outcome: Outcome | null = null
    let failed = false
    const engine = runEngine(sample, assumptions, parsed.siteKind, stage => stages.add(stage), signal)
      .then(({ evidence, evaluation }) => { outcome = { evaluation, evidence:{power:{region:evidence.power.region}}, sample, assumptions }; stages.add('eval') })
      .catch(error => { failed = true; if (!signal.aborted) console.error('[pikasite] home evaluation failed', error) })
    const found: Record<number, ItemFinding | null> = {}
    const search = (item: ResearchItem, index: number) => replay ? wait(200 + index * 150).then(() => replay.findings[index] ?? null) : researchItem(trimmed, planned!, item, signal)
    const searches = ai ? list.map((item, index) => search(item, index).then(finding => {
      found[index] = finding
      if (live()) setFindings(previous => ({ ...previous, [index]: finding }))
    })) : []
    const ready = (index: number) => {
      const check = list[index].check
      const stage = parsed.siteKind === 'land' ? CHECK_STAGE[check] : undefined
      return (stage ? stages.has(stage) : stages.has('eval')) && (!ai || index in found)
    }
    const finish = (index: number) => {
      const engineText = outcome ? engineLine(list[index].check, outcome, lang) : ''
      const cited = found[index]?.sources.length
      meta(`item-${index}`, [engineText, ai ? (cited ? (ja ? `出典${cited}件` : `${cited} sources`) : (ja ? 'ウェブでは確認できず' : 'not confirmed online')) : ''].filter(Boolean).join(' · '))
      mark(`item-${index}`, 'done')
    }
    if (ai) {
      // Parallel: every item runs at once and finishes when its own evidence and search are in.
      list.forEach((_, index) => mark(`item-${index}`, 'active'))
      const open = new Set(list.map((_, index) => index))
      const opened = performance.now()
      while (open.size) {
        if (!live()) { abort.abort(); return }
        if (failed || signal.aborted) break
        await wait(120)
        if (stages.has('eval')) for (const index of [...open]) {
          if (ready(index) && performance.now() - opened > 300 + index * 120) { finish(index); open.delete(index) }
        }
        // A search that is still running after 100 s is given up so the answer can still be written.
        if (performance.now() - opened > 100_000) for (const index of [...open]) { found[index] = null; finish(index); open.delete(index) }
      }
      await Promise.race([Promise.all(searches), wait(1000)])
    } else {
      // One at a time, at the engine's own pace.
      for (let index = 0; index < list.length; index++) {
        mark(`item-${index}`, 'active')
        const opened = performance.now()
        while (!ready(index) || !stages.has('eval') || performance.now() - opened < 250) {
          if (!live()) { abort.abort(); return }
          if (failed || signal.aborted) break
          await wait(60)
        }
        if (failed || signal.aborted) break
        finish(index)
      }
    }
    await engine
    if (!live()) return
    if (failed || !outcome) {
      setError(true); setPhase('error'); setClock(performance.now() - started.current)
      return
    }
    const done: Outcome = outcome
    void recordUsage('evaluate', done.sample.id,done)
    setResult(done)

    // 4. Answer the question from the evaluation and the findings.
    mark('answer', 'active')
    const answerStart = performance.now()
    let written: ResearchAnswer | null = null
    if (ai) {
      const cited = list.flatMap((_, index) => found[index] ? [{ index, summary: found[index]!.summary, sources: found[index]!.sources }] : [])
      written = replay ? replay.answer : await researchAnswer(trimmed, planned!, siteSummary(done, parsed, planned!.replyLang === 'ja' ? 'ja' : 'en'), cited, signal)
      if (!written && live()) setAiNote(ja ? 'すみません、AIの回答を確認できなかったため、評価結果から要約しています。' : 'Sorry, I couldn\'t get the AI answer, so this summary comes from the evaluation.')
    }
    while (performance.now() - answerStart < 300) await wait(50)
    if (!live()) return
    setAnswer(written)
    meta('answer', written ? `AI · ${written.model}` : (ja ? '評価結果から要約' : 'from the evaluation'))
    mark('answer', 'done')

    mark('outreach', 'active')
    await wait(300)
    const count = written?.inquiries.length || (parsed.siteKind === 'ocean' ? oceanOutreach().length : outreach(done.evaluation, done.evidence, assumptions).length)
    meta('outreach', ja ? `${count}件` : `${count} offices`)
    mark('outreach', 'done')
    if (!live()) return
    setPhase('done'); setClock(performance.now() - started.current)
  }
  const reset = () => { own.current = true; setUnlisted([]); activeRun.current?.abort(); run.current++; setPhase('idle'); setRequest(null); setResult(null); setSteps([]); setStates({}); setAnswer(null); setPlan(null) }

  const evaluation = result?.evaluation
  const ocean = evaluation?.ocean
  const sample = result?.sample
  const officeSite = useMemo(()=>sample ? {id:sample.id,name:text(sample.ja,sample.en),location:text(sample.locationJa,sample.locationEn),polygon:samplePolygon(sample)} : null,[sample])
  const municipal = useMunicipalData(officeSite)
  const localItems = useMemo(()=>officeSite && result && municipal.data ? generateInquiries(officeSite,result.evaluation,result.assumptions,municipal.data) : [],[officeSite,result,municipal.data])
  const officeName = (key:string,fallback?:Text) => {
    const id = key === 'zoning' ? 'planning' : key === 'power' ? 'utility' : key
    const match = localItems.find(i=>i.id === id)
    if (match) return match.office[lang]
    const officialId = municipalOfficeIds[id as keyof typeof municipalOfficeIds]
    const official = officialId && municipal.data?.offices.find(o=>o.id === officialId)
    return official && fallback ? officialOfficeName(official,fallback)[lang] : undefined
  }
  const aiInquiries = answer?.inquiries.length ? answer.inquiries : null
  const asks = result && !aiInquiries ? (request?.siteKind === 'ocean' ? oceanOutreach() : outreach(result.evaluation, result.evidence, result.assumptions)) : []
  const region = REGIONS.find(r => r.id === request?.region)
  const category = (id: string) => evaluation?.categories.find(c => c.id === id)
  const supply = evaluation ? supplyOf(evaluation) : null
  const activeAgents = new Set(phase === 'running' ? steps.filter(s => states[s.id] === 'active' && s.agent).map(s => s.agent) : [])
  const agentDone = (key: AgentKey) => steps.length > 0 && steps.filter(s => s.agent === key).every(s => states[s.id] === 'done')
  const current = steps.find(s => states[s.id] === 'active')
  const status = phase === 'running' ? current?.running ?? (ja ? '準備しています…' : 'Getting ready…') : phase === 'done' ? (ja ? '完了' : 'Done') : phase === 'error' ? (ja ? 'すみません、調査を完了できませんでした' : 'Sorry, the research could not finish') : ''
  const placeName = request?.siteKind === 'ocean' ? (ja ? '北九州市 響灘の沖合' : 'the Hibikinada sea area off Kitakyushu') : region ? t(region.name) : ''
  const fallbackAnswer = result && evaluation ? ruleAnswer(result, request!, lang) : ''

  useEffect(() => { const query = darkQuery(); if (!query) return; const follow = () => setTheme(query.matches ? 'dark' : 'light'); query.addEventListener('change', follow); return () => query.removeEventListener('change', follow) }, [])
  const replies = unlisted.map((prompt, index) => {
    const asked = parseRequest(prompt)
    const address = asked.matched ? sampleFor(prompt, asked.region).address : asked.siteKind === 'land' ? addressIn(prompt) : undefined
    const place = requestedPlace(prompt)
    return <div key={index}><p className="agent-bubble">{prompt}</p>{address
      ? <><p className="agent-say">{text(`「${address}」は収録済みのサンプル区画にありません。別の区画を代わりに評価することはしません。地図でこの住所を探して区画を指定すると、その土地を評価できます。`, `"${address}" is not one of the sample parcels, and PikaSite will not evaluate a different parcel in its place. Find the address on the map and mark the parcel to evaluate that land.`)[lang]}</p><button className="agent-primary" data-testid="agent-find-address" onClick={() => onAddress(address, { targetMw: asked.mw, targetStated: asked.mwStated, supplyDate: asked.supplyDate })}>{text('地図でこの住所を探す', 'Find this address on the map')[lang]}</button></>
      : <><p className="agent-say">{text(`${place}はまだ収録していません。地図で区画を描くか、ファイルを読み込むと評価できます。`, `${place} is outside the sample areas. Draw or import a parcel on the map to evaluate it.`)[lang]}</p><button className="agent-primary" onClick={onSkip}>{text('地図を開く','Open map')[lang]}</button></>}</div>
  })
  return <div className={`agent-home agent-${phase} theme-${theme}`} data-testid="agent-home">
    <Feedback page="map" lang={lang} siteName={result?.sample[lang]} position={result?.sample.center} />
    <SiteBackdrop quiet={phase !== 'idle'} />
    <header className="agent-top">
      <a className="agent-brand" href={import.meta.env.BASE_URL}><PikaAvatar />PikaSite<WorkspaceChip lang={lang} /></a>
      <div className="agent-top-actions"><AccountHeader lang={lang} />
        {phase !== 'idle' && <button className="agent-ghost" onClick={reset}>{ja ? '＋ 新しい調査' : '+ New search'}</button>}
        <button className="agent-ghost agent-open-map" data-testid="agent-open-map" onClick={onSkip}>{ja ? '地図を開く →' : 'Open map →'}</button>
      </div>
    </header>

    {phase === 'idle' ? <section className="agent-hero">
      <PikaAvatar size="hero" />
      <h1>{ja ? '次のデータセンターを、どこに建てますか？' : 'Where will you build your next data center?'}</h1>
      <p>{text('住所や条件を入力すると、電力・災害・法規制を一次評価します','Enter an address or conditions to get a first-pass check of power, hazards and regulation')[lang]}</p>
      {replies}
      <Composer value={input} onChange={setInput} onSubmit={() => void start(input)} lang={lang} big placeholder={t(SUGGESTIONS[0])} />
    </section> : <>
      <section className="agent-thread" ref={thread} aria-live="polite">
        <p className="agent-bubble">{request?.prompt}</p>
        <p className="agent-say">{plan
          ? (ja ? `${plan.understood} この質問に答えるために、${items.length}つの項目を、公開データとウェブ上の公式情報で同時に調べます。` : `${plan.understood} To answer it, I'll research ${items.length} items at once, using public data and official sources on the web.`)
          : ja
            ? `${placeName}で${request?.mw} MWの${request?.siteKind === 'ocean' ? '海底データセンター' : '用地'}を、電力・災害・土地・規制の4エージェントで調べます。オンラインにない情報は、問い合わせを作成します。`
            : `I'll screen ${request?.siteKind === 'ocean' ? 'an underwater data center site' : 'land'} for ${request?.mw} MW in ${placeName} with four agents: grid, hazards, land and zoning, and outreach. For missing information, I'll prepare questions for the offices. Nothing is sent.`}
          {request?.note && <em> {request.note}</em>}
</p>

        <div className={`agent-run ${phase}`}>
          <div className="agent-run-head"><span className={`agent-spinner ${phase}`} /><strong>{request?.siteKind === 'ocean' ? (ja ? '海底データセンター' : 'Underwater data center') : ja ? 'データセンター用地' : 'Data center sites'}{request?.mwStated ? ` · ${request.mw} MW` : ''}</strong><span className="agent-clock">{elapsed(clock)}</span></div>
          <div className="agent-run-body">
            <ol className="agent-steps">{steps.map(s => {
              const state = states[s.id] ?? 'todo'
              return <li key={s.id} className={state} data-testid={`agent-step-${s.id}`}><span className="agent-check" aria-hidden="true">{state === 'done' ? <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"><path d="m5 12 4 4L19 6" /></svg> : null}</span><span className="agent-step-label">{state === 'done' ? s.done : s.running}</span><span className="agent-step-meta">{state === 'done' ? metas[s.id] ?? '' : ''}</span></li>
            })}</ol>
            <svg className="agent-graph" viewBox="0 0 240 180" role="img" aria-label={ja ? 'エージェントの稼働状況' : 'Agents at work'}>
              {AGENTS.map(a => <line key={a.key} x1="120" y1="90" x2={a.x} y2={a.y} className={activeAgents.has(a.key) ? 'live' : agentDone(a.key) ? 'done' : ''} />)}
              <circle cx="120" cy="90" r="20" className="hub" /><text x="120" y="94" textAnchor="middle" className="hub-label">Pika</text>
              {AGENTS.map(a => <g key={a.key} className={`node ${activeAgents.has(a.key) ? 'live' : agentDone(a.key) ? 'done' : ''}`}><circle cx={a.x} cy={a.y} r="13" /><text x={a.x} y={a.y + (a.y < 90 ? -20 : 30)} textAnchor="middle">{t(a.name)}</text></g>)}
            </svg>
          </div>
        </div>

        {phase === 'error' && error && <div role="alert">
          <p className="agent-say">{ja ? 'すみません、評価を完了できませんでした。地図ツールで再試行してください。' : 'Sorry, I couldn\'t finish the evaluation. Try again in the map tool.'}</p>
          <button className="agent-ghost" data-testid="agent-skip" onClick={onSkip}>{ja ? '地図ツールへ' : 'Map tool'} →</button>
        </div>}
        {phase === 'done' && result && evaluation && request && <>
          <div className="agent-section-head"><h2>{ja ? '回答' : 'Answer'}</h2><span className="agent-count">{answer ? 'AI' : ja ? '要約' : 'Summary'}</span></div>
          <div className="agent-answer" data-testid="agent-answer">
            <strong>{request.mwStated && targetMiss(evaluation,request.mw,lang)}</strong><small>{capacityNote(evaluation, lang)}</small><p>{answer?.answer ?? fallbackAnswer}</p>
            {aiNote && <p className="agent-aside">{aiNote}</p>}
            {!plan && !aiNote && <p className="agent-aside">{ja ? 'AIに接続していないため、PikaSiteの評価結果から要約しています。' : 'Not connected to the AI, so this summary comes from PikaSite\'s evaluation.'}</p>}
          </div>

          <div className="agent-section-head"><h2>{ja ? '調べたこと' : 'What the agents researched'}</h2><span className="agent-count">{items.length}</span></div>
          <ol className="agent-findings">{items.map((item, index) => {
            const written = answer?.findings.find(f => f.index === index)
            const finding = findings[index]
            return <li key={index} data-testid={`agent-finding-${index}`}>
              <div className="agent-finding-head"><strong>{item.title}</strong>{written && <span className={`agent-status-chip ${written.status}`}>{t(STATUS_LABEL[written.status])}</span>}<span className="agent-finding-meta">{metas[`item-${index}`]}</span></div>
              <p>{written?.result ?? finding?.summary ?? (plan && finding === null ? (ja ? `すみません、ウェブ上の公式情報では確認できませんでした。${item.why}` : `Sorry, I couldn't confirm this from official sources online. ${item.why}`) : item.why)}</p>
              {finding && finding.sources.length > 0 && <ul className="agent-sources">{finding.sources.slice(0, 3).map(source => <li key={source.url}><a href={source.url} target="_blank" rel="noopener noreferrer">{source.title}</a></li>)}</ul>}
            </li>
          })}</ol>

          <div className="agent-section-head"><h2>{ja ? '候補地' : 'Candidate sites'}</h2><span className="agent-count">1</span></div>
          <article className="agent-site">
            <div className="agent-site-top">
              <div><h3>{ocean ? (ja ? '響灘 沖合' : 'Hibikinada offshore') : ja ? result.sample.ja.replace(/のサンプル区画$/, '') : result.sample.en}</h3><p>{ja ? result.sample.locationJa : result.sample.locationEn} · {(evaluation.areaM2 / 10000).toFixed(1)} ha · {ocean ? (ja ? '例示海域' : 'illustrative sea area') : ja ? '例示区画' : 'illustrative parcel'}</p></div>
              <div className={`agent-score ${evaluation.verdict}`}><strong>{Math.round(evaluation.score)}</strong><span>/100</span></div>
            </div>
            {ocean ? <dl className="agent-facts">
              <div><dt>{ja ? '水深' : 'Depth'}</dt><dd>{ocean.assumedDepthM} m{ocean.depthMeasured ? '' : ja ? '（仮定）' : ' (assumed)'}</dd></div>
              <div><dt>{ja ? '配置' : 'Fit'}</dt><dd>{ocean.pods} {ja ? '基' : 'pods'} · {oceanMw(ocean).toFixed(1)} MW</dd></div>
              <div><dt>{ja ? '陸揚げ' : 'Landing'}</dt><dd>{ocean.landing ? `${km(ocean.landing)}${kv(ocean.landing) ? ` (${kv(ocean.landing)})` : ''}` : t(VERDICT.unknown)}</dd></div>
              <div><dt>{ja ? '漁業権・海域利用' : 'Fisheries & sea use'}</dt><dd className={category('regulation')?.verdict}>{t(VERDICT[category('regulation')?.verdict ?? 'unknown'])}</dd></div>
            </dl> : <dl className="agent-facts">
              <div><dt>{ja ? '電力' : 'Grid'}</dt><dd>{km(supply) ? `${km(supply)} ${ja ? 'の変電所・送電線' : 'to nearest supply'}${kv(supply) ? ` (${kv(supply)})` : ''}` : t(VERDICT.unknown)}</dd></div>
              <div><dt>{ja ? '災害' : 'Hazards'}</dt><dd className={category('hazards')?.verdict}>{t(categoryVerdict('hazards', category('hazards')?.verdict))}</dd></div>
              <div><dt>{ja ? '用途地域' : 'Zoning'}</dt><dd className={category('regulation')?.verdict}>{t(VERDICT[category('regulation')?.verdict ?? 'unknown'])}</dd></div>
              <div><dt>{ja ? '配置' : 'Fit'}</dt><dd className={evaluation.fit.targetFits ? 'pass' : 'caution'}>{!result?.assumptions.targetStated ? evaluation.fit.itMw.toFixed(1)+' MW' : ja ? `最大 ${evaluation.fit.itMw.toFixed(1)} MW（目標 ${request.mw} MW ${evaluation.fit.targetFits ? '達成' : '未達'}）` : `Up to ${evaluation.fit.itMw.toFixed(1)} MW (${request.mw} MW target ${evaluation.fit.targetFits ? 'fits' : 'does not fit'})`}</dd></div>
            </dl>}
            <button className="agent-primary" data-testid="agent-open-site" onClick={() => onOpenSite(result.sample, result.assumptions)}>{ja ? '地図で詳しく見る' : 'Open on the map'} →</button>
          </article>

          <div className="agent-section-head"><h2>{ja ? '公開情報では分からないことと、問い合わせ先' : 'What public data can\'t tell us, and who to ask'}</h2><span className="agent-count">{aiInquiries?.length ?? asks.length}</span></div>
          {aiInquiries ? <ul className="agent-outreach">{aiInquiries.map((o: Inquiry, index) => <li key={index} data-testid={`agent-ask-ai-${index}`}>
            <div className="agent-ask-head"><span className={`agent-channel ${o.channel === 'phone' ? 'call' : 'email'}`}>{o.channel === 'phone' ? (ja ? '電話' : 'Call') : (ja ? 'メール' : 'Email')}</span><span className="agent-state drafted">{t(STATE.drafted)}</span></div>
            <dl className="agent-ask">
              <dt>{ja ? '誰に' : 'Who'}</dt><dd><strong>{officeName(officeRoles.find(([,pattern])=>pattern.test(o.who))?.[0] ?? '',text(o.who,o.who)) || o.who}</strong></dd>
              <dt>{ja ? '趣旨' : 'Why'}</dt><dd>{o.purpose}</dd>
              <dt>{ja ? '聞くこと' : 'Ask'}</dt><dd><ol>{o.questions.map(q => <li key={q}>{q}</li>)}</ol></dd>
            </dl>
          </li>)}</ul> : <ul className="agent-outreach">{asks.map(o => <li key={o.key} data-testid={`agent-ask-${o.key}`}>
            <div className="agent-ask-head"><span className={`agent-channel ${o.channel}`}>{o.channel === 'call' ? (ja ? '電話' : 'Call') : (ja ? 'メール' : 'Email')}</span><span className={`agent-state ${o.state}`}>{t(STATE[o.state])}</span></div>
            <dl className="agent-ask">
              <dt>{ja ? '誰に' : 'Who'}</dt><dd><strong>{officeName(o.key,o.who) || t(o.who)}</strong></dd>
              <dt>{ja ? '趣旨' : 'Why'}</dt><dd>{t(o.purpose)}</dd>
              <dt>{ja ? '聞くこと' : 'Ask'}</dt><dd><ol>{o.questions.map(q => <li key={q.en}>{t(q)}</li>)}</ol></dd>
            </dl>
          </li>)}</ul>}
          <p className="agent-note">{ja ? 'デモ：問い合わせは作成のみで、送信していません。回答が届くとレポートに追記されます。' : 'Demo: inquiries are drafted, not sent. When answers arrive, the agents add them to the report.'}</p>

          {answer && answer.nextSteps.length > 0 && <ul className="agent-next">{answer.nextSteps.map(step => <li key={step}>{step}</li>)}</ul>}
          <ul className="agent-follow">
            <li><button onClick={() => onOpenSite(result.sample, result.assumptions)}>↳ {ja ? '配置図とレポートを開く' : 'Open the layout and report'}</button></li>
            <li><a href={`${import.meta.env.BASE_URL}?workspace=research`}>{ja ? 'オンライン調査' : 'Web research'}</a></li>
            {request.siteKind === 'land' && <li><button onClick={() => void start(ja ? `${request.mw}MWのコンテナ型データセンターを${result.sample.locationJa}で` : `${request.mw} MW container data center in ${result.sample.locationEn}`)}>↳ {ja ? 'コンテナ型で再試算' : 'Re-run as a container data center'}</button></li>}
            <li><button onClick={reset}>↳ {ja ? '別の地域で探す' : 'Search another region'}</button></li>
          </ul>
        </>}
        {replies}
      </section>
      <div className="agent-dock">
        {status && <p className="agent-status"><span className={`agent-spinner ${phase}`} />{status}</p>}
        <Composer value={input} onChange={setInput} onSubmit={() => void start(input)} lang={lang} placeholder={ja ? 'PikaSiteに質問・指示…' : 'Ask PikaSite…'} />
      </div>
    </>}
  </div>
}

/** The answer without AI: what PikaSite's evaluation established for the request, in a few sentences. */
function ruleAnswer(outcome: Outcome, request: Request, lang: Lang): string {
  const unknown = outcome.evaluation.categories.filter(c => c.verdict === 'unknown').map(c => (outcome.evaluation.ocean ? OCEAN_CATEGORY_LABELS[c.id] : CATEGORY_NAMES[c.id] ?? text(c.id, c.id))[lang])
  const sorry = unknown.length ? (lang === 'ja' ? `\nすみません、${unknown.join('・')}は公開データでは確認できませんでした。` : `\nSorry, I couldn't confirm ${unknown.join(', ')} from public data.`) : ''
  return baseAnswer(outcome, request, lang) + sorry
}
function baseAnswer(outcome: Outcome, request: Request, lang: Lang): string {
  const { evaluation, sample } = outcome
  const verdict = (id: string) => categoryVerdict(id, evaluation.categories.find(c => c.id === id)?.verdict)[lang]
  const score = Math.round(evaluation.score)
  const ocean = evaluation.ocean
  if (ocean) return lang === 'ja'
    ? `海に建てる場合、PikaSiteは北九州市 響灘の沖合にある海域サンプルで評価します。水深 ${ocean.assumedDepthM} m${ocean.depthMeasured ? '' : '（仮定）'}の海底にポッドを ${ocean.pods} 基、合計 ${oceanMw(ocean).toFixed(1)} MW 置ける試算で、点数は ${score} 点です。${ocean.landing ? `ケーブルの陸揚げ候補まで ${km(ocean.landing)} です。` : ''}漁業権・海域利用は「${verdict('regulation')}」で、漁協や港湾管理者への確認が必要です。`
    : `For a site at sea, PikaSite evaluates its sea-area sample off Hibikinada, Kitakyushu. About ${ocean.pods} seabed pods (${oceanMw(ocean).toFixed(1)} MW) fit at ${ocean.assumedDepthM} m depth${ocean.depthMeasured ? '' : ' (assumed)'}, scoring ${score}.${ocean.landing ? ` The nearest cable landing candidate is ${km(ocean.landing)} away.` : ''} Fisheries and sea use are "${verdict('regulation')}" and need answers from the fisheries cooperative and port manager.`
  const supply = supplyOf(evaluation)
  return lang === 'ja'
    ? `${sample.locationJa}の例示区画は ${score} 点です。${supply ? `受電の候補まで ${km(supply)}${kv(supply) ? `（${kv(supply)}）` : ''}、` : ''}災害は「${verdict('hazards')}」、用途地域は「${verdict('regulation')}」で、最大 ${evaluation.fit.itMw.toFixed(1)} MW が収まる試算です（目標 ${request.mw} MW ${evaluation.fit.targetFits ? '達成' : '未達'}）。受電容量と用途の扱いは、電力会社と市への確認が必要です。`
    : `The illustrative parcel at ${sample.locationEn} scores ${score}.${supply ? ` The nearest supply candidate is ${km(supply)} away${kv(supply) ? ` (${kv(supply)})` : ''}.` : ''} Hazards are "${verdict('hazards')}", zoning is "${verdict('regulation')}", and up to ${evaluation.fit.itMw.toFixed(1)} MW fits (${request.mw} MW target ${evaluation.fit.targetFits ? 'fits' : 'does not fit'}). Grid capacity and the use classification need answers from the utility and the city.`
}

type Outreach = { key: string; who: Text; purpose: Text; questions: Text[]; channel: 'email' | 'call'; state: 'drafted' | 'scheduled' | 'waiting' }
const STATE: Record<Outreach['state'], Text> = { drafted: text('下書き済み', 'Drafted'), scheduled: text('架電予定', 'Call scheduled'), waiting: text('回答待ち · 3営業日', 'Awaiting reply · 3 business days') }

/** Offices for the sea-area sample when no AI inquiries are available. */
export function oceanOutreach(): Outreach[] {
  return [
    { key: 'fisheries', channel: 'call', state: 'drafted',
      who: text('地元の漁業協同組合', 'Local fisheries cooperative'),
      purpose: text('漁業権の範囲や漁場の使われ方は、公開データでは分かりません。海底に設備を置くには、漁業者の同意が前提になります。', 'Fisheries rights and how the grounds are used are not in public data, and fishers\' consent is a precondition for seabed equipment.'),
      questions: [text('この海域に漁業権は設定されていますか。どの漁法で使われていますか。', 'Are fisheries rights set in this sea area, and which fishing uses it?'), text('海底に設備を置く場合、どのような協議や補償が必要ですか。', 'What consultation or compensation would seabed equipment need?')] },
    { key: 'port', channel: 'email', state: 'drafted',
      who: text('港湾管理者・県の海域を所管する部署', 'Port manager and the prefecture\'s sea-area office'),
      purpose: text('海域の占用許可が要るか、どの手続きになるかは管理者の判断です。', 'Whether a sea-area occupancy permit is needed, and which procedure applies, is the manager\'s decision.'),
      questions: [text('この海域に設備を置くには、どの占用許可・届出が必要ですか。', 'Which occupancy permits or filings does equipment in this area need?'), text('申請から許可までの期間の目安を教えてください。', 'How long does it take from application to permit?')] },
    { key: 'coastguard', channel: 'email', state: 'drafted',
      who: text('管轄の海上保安部', 'Local Japan Coast Guard office'),
      purpose: text('航路や錨泊地との位置関係、工事中の安全対策は、海上保安部への確認が必要です。', 'Shipping lanes, anchorages and safety during works must be confirmed with the coast guard.'),
      questions: [text('この海域で航路や錨泊地と重なる場所はありますか。', 'Does this area overlap shipping lanes or anchorages?'), text('海底工事に必要な届出や安全対策を教えてください。', 'What filings and safety measures do seabed works need?')] },
    { key: 'power', channel: 'email', state: 'drafted',
      who: text(`${UTILITIES.kyushu.ja}（系統連系の事前相談窓口）`, `${UTILITIES.kyushu.en} (grid connection pre-consultation desk)`),
      purpose: text('海底ケーブルを陸揚げしてつなげる変電所の空き容量と時期は、公開の系統図では分かりません。', 'Spare capacity and timing at the substation the subsea cable would reach are not in public grid maps.'),
      questions: [text('陸揚げ候補の近くの変電所で受電できる空き容量はありますか。', 'Is there spare capacity at substations near the landing candidate?'), text('受電できる最短の時期と、接続検討の申込方法を教えてください。', 'What is the earliest energization date, and how do we apply for a connection study?')] },
  ]
}
export function outreach(evaluation: Evaluation, evidence: Outcome["evidence"], assumptions: Assumptions): Outreach[] {
  const supply = supplyOf(evaluation)
  const area = evidence.power.region?.utilityArea
  const utility = area ? UTILITIES[area] : text('一般送配電事業者', 'the transmission and distribution utility')
  const mw = assumptions.targetStated ? assumptions.targetMw : evaluation.fit.itMw
  const mva = (mw * assumptions.pue / assumptions.powerFactor).toFixed(1)
  const supplyJa = supply ? `地図上で最寄りの受電候補「${assetLabel(supply).ja}」（${kv(supply) || '電圧不明'}、約${km(supply)}）またはその周辺の変電所` : '最寄りの変電所'
  const supplyEn = supply ? `the nearest supply candidate on the map, "${assetLabel(supply).en}" (${kv(supply) || 'voltage unknown'}, about ${km(supply)} away), or substations near it` : 'the nearest substation'
  const zoning = VERDICT[evaluation.categories.find(c => c.id === 'regulation')?.verdict ?? 'unknown']
  const water = assumptions.coolingType === 'water'
  const list: Outreach[] = [
    { key: 'power', channel: 'email', state: 'drafted',
      who: text(`${utility.ja}（系統連系の事前相談窓口）`, `${utility.en} (grid connection pre-consultation desk)`),
      purpose: mw <= 0 ? text("受電できる容量と時期を確認します。","Check available supply capacity and timing.") : text(`公開の系統図では、変電所の空き容量と受電できる時期は分かりません。ここが決まらないと、この区画で${mw} MW（受電 約${mva} MVA）を動かせるか判断できません。`,
        `Public grid maps don't show spare substation capacity or when power can be delivered. Until that is known, we can't tell whether ${mw} MW (about ${mva} MVA of supply) can run on this parcel.`),
      questions: [
        text(`${supplyJa}で、約${mva} MVAを受電できる空き容量はありますか。`, `Is there spare capacity for about ${mva} MVA at ${supplyEn}?`),
        text('受電できる最短の時期と、必要になる系統の増強工事を教えてください。', 'What is the earliest energization date, and what grid reinforcement would it need?'),
        text('正式な接続検討の申込方法・費用・回答までの期間を教えてください。', 'How do we apply for a formal connection study, and what are its cost and turnaround?'),
      ] },
    { key: 'zoning', channel: 'call', state: 'drafted',
      who: text('市役所 都市計画課・建築指導課（電話で事前相談を予約）', 'City hall, planning and building divisions (book a pre-consultation by phone)'),
      purpose: text(`公開の用途地域データで分かるのは指定の有無までです（今回の判定：${zoning.ja}）。データセンターを建てられるか、どの建物用途として扱うかは市の判断になります。`,
        `Public zoning data only shows the designation (result here: ${zoning.en}). Whether a data center may be built, and which building use it counts as, is the city's call.`),
      questions: [
        text('この区画の用途地域で、データセンターは建てられますか。建築基準法上どの用途として扱われますか。', 'Can a data center be built under this parcel\'s zoning, and which use class does it fall under?'),
        text('開発許可・農地転用・地区計画など、必要になる手続きはありますか。', 'Which procedures apply: development permit, farmland conversion, district plan?'),
        text('建蔽率・容積率・高さの制限を教えてください。', 'What are the coverage, floor-area and height limits?'),
      ] },
    { key: 'fire', channel: 'email', state: 'drafted',
      who: text('管轄の消防本部 予防課', 'Local fire department, prevention section'),
      purpose: text(`非常用発電機の燃料と蓄電池は危険物として規制される場合があり、必要な離隔や許可は消防との協議で決まります。今の配置図は、燃料 ${assumptions.fuelBoundaryM} m・蓄電池 ${assumptions.batteryBoundaryM} m の離隔を仮定して描いています。`,
        `Generator fuel and batteries can be regulated as hazardous materials, and the required separation and permits are settled with the fire department. The current layout assumes ${assumptions.fuelBoundaryM} m for fuel and ${assumptions.batteryBoundaryM} m for batteries.`),
      questions: [
        text('発電機の燃料タンクと蓄電池に必要な、建物・敷地境界からの離隔距離を教えてください。', 'What separation from buildings and the site boundary do the fuel tanks and batteries need?'),
        text('危険物施設としての許可や届出が必要になる量の目安を教えてください。', 'At what quantities do they need a hazardous-materials permit or filing?'),
        text('消火設備や消防車の進入路について、求められる要件はありますか。', 'What is required for fire suppression and fire-engine access?'),
      ] },
    { key: 'water', channel: 'email', state: 'drafted',
      who: text('市の上下水道の担当部署', 'City water and sewer department'),
      purpose: water
        ? text('水道管の口径や供給の余力は公開されていません。水冷で冷やす想定のため、受けられる水量で冷却方式が決まります。', 'Pipe sizes and spare supply aren\'t published. The design assumes water cooling, so the available supply decides the cooling method.')
        : text('水道管の口径や供給の余力は公開されていません。空冷の想定でも、管理棟の給水と雨水の排水先は確認が必要です。', 'Pipe sizes and spare supply aren\'t published. Even with air cooling, building water supply and stormwater discharge must be confirmed.'),
      questions: [
        text('冷却に必要な水量を、上水または工業用水で受けられますか。', 'Can mains or industrial water supply the cooling demand?'),
        text('引き込める水道管の位置と口径、負担金を教えてください。', 'Where is the nearest main, what is its size, and what connection fee applies?'),
        text('冷却排水や雨水を下水・河川に流せますか。条件はありますか。', 'Can cooling discharge and stormwater go to the sewer or a river, and on what terms?'),
      ] },
  ]
  if (evaluation.farmland?.state === 'detected') list.push({ key: 'farmland', channel: 'call', state: 'drafted',
    who: text('市の農業委員会', 'City agricultural committee'),
    purpose: text('区画に農地が含まれている可能性があります。転用できるかどうかは農業委員会の判断です。', 'The parcel may include farmland, and whether it can be converted is the committee\'s decision.'),
    questions: [
      text('この農地の区分と、転用できるかを教えてください。', 'What is this farmland\'s class, and can it be converted?'),
      text('転用許可の申請の流れと、かかる期間を教えてください。', 'What is the conversion permit process and how long does it take?'),
    ] })
  return list
}

function Composer({ value, onChange, onSubmit, lang, big, placeholder }: { value: string; onChange: (v: string) => void; onSubmit: () => void; lang: Lang; big?: boolean; placeholder: string }) {
  return <form className={`agent-composer ${big ? 'big' : ''}`} onSubmit={event => { event.preventDefault(); onSubmit() }}>
    <textarea data-testid="agent-prompt" aria-label={lang === 'ja' ? '依頼内容' : 'Your request'} value={value} placeholder={placeholder} rows={big ? 3 : 1}
      onChange={event => onChange(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); onSubmit() } }} />
    <button type="submit" className="agent-send" aria-label={lang === 'ja' ? '送信' : 'Send'} disabled={!value.trim()}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="M12 19V5m-6 6 6-6 6 6" /></svg></button>
  </form>
}
