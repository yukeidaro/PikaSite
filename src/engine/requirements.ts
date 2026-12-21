import { fillPrefecture, prefectureNames } from '../data'
import { depthRange } from '../format'
import { text, type SavedSite, type Text } from '../types'
import { isRecord } from '../validation'
import { hasRecordedUtilityValues, overallOutcome } from './inquiryAnswers'
import { inquiryTopics } from './phoneInquiry'
import { FLOOD_LEGEND } from './raster'

export type Profile = {
  id: string
  name: string
  locations: string[]
  checks: string[]
  minMw?: number
  maxMw?: number
  powerMonths?: number
  fiberGbps?: number
  powerLines?: number
  fiberRoutes?: number
  residenceM?: number
  floodLimit?: number | null
}

export const labels = {
  powerMw: text('受電可能容量 (MW)', 'Available receiving power (MW)'),
  powerMonths: text('受電期限（今日からの月数）', 'Energization deadline (months from today)'),
  locations: text('希望エリア', 'Preferred areas'),
  fiberGbps: text('光回線の帯域 (Gbps)', 'Fiber bandwidth (Gbps)'),
  powerLines: text('独立した受電回線数', 'Independent power lines'),
  fiberRoutes: text('独立した光回線経路数', 'Independent fiber routes'),
  residenceM: text('敷地境界から最寄り住宅まで (m)', 'Parcel boundary to nearest home (m)'),
  floodLimit: text('許容する洪水浸水深の区分', 'Maximum flood depth class'),
  checks: text('確認必須の照会項目', 'Inquiries requiring confirmation'),
}
export const matchStatus = {
  pass: text('適合', 'Pass'),
  fail: text('不適合', 'Fail'),
  unknown: text('要確認', 'Confirm'),
}
type Status = keyof typeof matchStatus
type Criterion = { label: Text; target: Text; status: Status; reason: Text }

const englishPrefectures = 'Hokkaido Aomori Iwate Miyagi Akita Yamagata Fukushima Ibaraki Tochigi Gunma Saitama Chiba Tokyo Kanagawa Niigata Toyama Ishikawa Fukui Yamanashi Nagano Gifu Shizuoka Aichi Mie Shiga Kyoto Osaka Hyogo Nara Wakayama Tottori Shimane Okayama Hiroshima Yamaguchi Tokushima Kagawa Ehime Kochi Fukuoka Saga Nagasaki Kumamoto Oita Miyazaki Kagoshima Okinawa'.split(' ')
export const prefectures = prefectureNames.map((name, i) => ({
  id: String(i + 1).padStart(2, '0'), label: text(name, englishPrefectures[i]),
}))
export const areas = [
  { id: 'tohoku', label: text('東北', 'Tohoku'), from: 2, to: 7 },
  { id: 'kanto', label: text('関東', 'Kanto'), from: 8, to: 14 },
  { id: 'chubu', label: text('中部（東海・甲信越・北陸）', 'Chubu (Tokai, Koshinetsu, Hokuriku)'), from: 15, to: 24 },
  { id: 'kinki', label: text('近畿（三重県を除く）', 'Kinki (excl. Mie)'), from: 25, to: 30 },
  { id: 'chugoku', label: text('中国', 'Chugoku'), from: 31, to: 35 },
  { id: 'shikoku', label: text('四国', 'Shikoku'), from: 36, to: 39 },
  { id: 'kyushu', label: text('九州・沖縄', 'Kyushu and Okinawa'), from: 40, to: 47 },
]
export const locations = new Map([...areas, ...prefectures].map(({ id, label }) => [id, label]))
export const checks = new Map(inquiryTopics())
const outsideFlood = text('公表の想定区域外', 'Outside the published flood zone')
export const floodOptions = [
  { value: 0, label: outsideFlood },
  ...FLOOD_LEGEND.map(({ lower, upper }) => ({ value: upper, label: text(depthRange(lower, upper, 'ja'), depthRange(lower, upper, 'en')) })),
]
export const maxPowerMonths = 1200
export const factFields = ['powerMw', 'fiberGbps', 'powerLines', 'fiberRoutes', 'residenceM'] as const
export const countField = (field: string) => field === 'powerLines' || field === 'fiberRoutes'
const nonnegative = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0

export function isProfile(value: unknown): value is Profile {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.name !== 'string' || !value.name.trim() || value.name.length > 80) return false
  const { locations: places, checks: required, minMw, maxMw, powerMonths, fiberGbps, powerLines, fiberRoutes, residenceM, floodLimit } = value
  return Array.isArray(places) && places.every(id => locations.has(id))
    && Array.isArray(required) && required.every(id => checks.has(id))
    && [minMw, maxMw, fiberGbps, residenceM].every(n => n === undefined || nonnegative(n))
    && !(nonnegative(minMw) && nonnegative(maxMw) && minMw > maxMw)
    && (powerMonths === undefined || nonnegative(powerMonths) && Number.isInteger(powerMonths) && powerMonths <= maxPowerMonths)
    && [powerLines, fiberRoutes].every(n => n === undefined || n === 1 || n === 2)
    && (floodLimit === undefined || floodOptions.some(option => option.value === floodLimit))
    && ([minMw, maxMw, powerMonths, fiberGbps, powerLines, fiberRoutes, residenceM, floodLimit].some(n => n !== undefined) || places.length + required.length > 0)
}

function isoDate(date?: string) {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return undefined
  const parsed = new Date(`${date}T00:00:00Z`)
  return Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === date ? parsed : undefined
}

export function powerDeadline(today: string, months: number) {
  const date = isoDate(today)
  if (!date) throw new RangeError('Expected an ISO calendar date')
  const day = date.getUTCDate()
  date.setUTCMonth(date.getUTCMonth() + months + 1, 0)
  date.setUTCDate(Math.min(day, date.getUTCDate()))
  return date.toISOString().slice(0, 10)
}

const same = (value: string) => text(value, value)
const manual = text('候補地の入力値', 'Entered for this candidate')
const noFact = text('候補地の確認値が未入力', 'No value entered for this candidate')
const noUtility = text('現区画に有効な電力会社回答が未記録', 'No applicable utility reply recorded for this parcel')
const min = (n: number, unit: string) => same(`≥ ${n}${unit}`)

export function matchRequirements(candidate: SavedSite, profile: Profile, today: string) {
  const criteria: Criterion[] = []
  const add = (label: Text, target: Text, status: Status, reason: Text) => criteria.push({ label, target, status, reason })
  const facts = candidate.matchFacts
  const utility = candidate.inquiries?.utility
  const reply = utility && !utility.beforeBoundary && hasRecordedUtilityValues(utility) ? utility : undefined
  if (profile.minMw !== undefined || profile.maxMw !== undefined) {
    const kva = reply?.capacityKva.trim() ? Number(reply.capacityKva) : undefined
    const pf = candidate.assumptions.powerFactor
    const converted = nonnegative(kva) ? kva * pf / 1000 : undefined
    const mw = facts?.powerMw ?? converted
    const target = same(profile.minMw !== undefined && profile.maxMw !== undefined ? `${profile.minMw}–${profile.maxMw} MW`
      : profile.minMw !== undefined ? `≥ ${profile.minMw} MW` : `≤ ${profile.maxMw} MW`)
    const status = mw === undefined ? 'unknown' : (mw < (profile.minMw ?? -Infinity) || mw > (profile.maxMw ?? Infinity)) ? 'fail' : 'pass'
    const reason = mw === undefined ? text('受電可能容量の確認値・電力会社回答なし', 'No receiving capacity entered or supplied by the utility')
      : facts?.powerMw !== undefined ? text(`${mw} MW（${manual.ja}）`, `${mw} MW (${manual.en})`)
      : text(`約 ${Number(mw.toPrecision(8))} MW（回答 ${kva} kVA × 想定力率 ${pf} ÷ 1,000）`, `About ${Number(mw.toPrecision(8))} MW (replied ${kva} kVA × assumed power factor ${pf} ÷ 1,000)`)
    add(labels.powerMw, target, status, reason)
  }
  if (profile.powerMonths !== undefined) {
    const deadline = powerDeadline(today, profile.powerMonths)
    const date = reply?.energizationDate
    const recorded = isoDate(date)
    add(labels.powerMonths, text(`${deadline} まで（${profile.powerMonths}か月）`, `By ${deadline} (${profile.powerMonths} months)`),
      !recorded ? 'unknown' : date! <= deadline ? 'pass' : 'fail',
      recorded ? text(`回答の受電開始日：${date}`, `Utility's energization date: ${date}`) : noUtility)
  }
  if (profile.locations.length) {
    const code = fillPrefecture(candidate.site.municipalityCode, candidate.site.location.ja)
    const place = code && locations.get(code)
    const allowed = code && profile.locations.some(id => id === code || areas.some(area => area.id === id && Number(code) >= area.from && Number(code) <= area.to))
    const target = (lang: keyof Text) => profile.locations.map(id => locations.get(id)?.[lang]).join(' / ')
    add(labels.locations, text(target('ja'), target('en')), !place ? 'unknown' : allowed ? 'pass' : 'fail',
      place || text('所在地の都道府県が不明', 'Candidate prefecture is unknown'))
  }
  for (const [field, unit] of [['fiberGbps', ' Gbps'], ['powerLines', ''], ['fiberRoutes', ''], ['residenceM', ' m']] as const) {
    const threshold = profile[field]
    if (threshold === undefined) continue
    const value = facts?.[field]
    add(labels[field], min(threshold, unit), value === undefined ? 'unknown' : value < threshold ? 'fail' : 'pass',
      value === undefined ? noFact : text(`${value}${unit}（${manual.ja}）`, `${value}${unit} (${manual.en})`))
  }
  const limit = profile.floodLimit
  if (limit !== undefined) {
    const metric = candidate.evaluation.categories.find(c => c.id === 'hazards')?.metrics.find(m => m.id === 'flood')
    const depth = candidate.evaluation.floodDepth ?? (metric?.knownFraction === 1 && metric.affectedFraction === 0 ? { lower: 0, upper: 0, complete: true } : undefined)
    const target = floodOptions.find(option => option.value === limit)!.label
    const status = !depth ? 'unknown'
      : limit !== null && (limit === 0 ? depth.upper !== 0 : depth.lower >= limit) ? 'fail'
      : depth.complete && (limit === null || depth.upper !== null && depth.upper <= limit) ? 'pass' : 'unknown'
    const reason = !depth ? text('公表データの浸水深が不明。候補地を再評価し、保存してください。', 'Published flood depth is unknown. Re-evaluate and save the candidate.')
      : text(`公表図：${metric?.value.ja ?? depthRange(depth.lower, depth.upper, 'ja')}。自治体のハザードマップも要確認。`,
        `Published map: ${metric?.value.en ?? depthRange(depth.lower, depth.upper, 'en')}. Also check the municipal hazard map.`)
    add(labels.floodLimit, target, status, reason)
  }
  for (const id of profile.checks) {
    const record = candidate.inquiries?.[id]
    const outcome = overallOutcome(id, record)
    const registry = id === 'lots' && record?.registryChecked && !record.beforeBoundary
    const status = outcome === 'ng' ? 'fail' : outcome === 'conditional' ? 'unknown' : outcome === 'ok' || registry ? 'pass' : 'unknown'
    const reason = outcome === 'ng' ? text('窓口回答：不可', 'Office outcome: not permitted')
      : outcome === 'conditional' ? text('窓口回答：条件付き', 'Office outcome: conditional')
      : outcome === 'ok' ? text('窓口回答：可', 'Office outcome: permitted')
      : registry ? text('登記で確認済み', 'Checked in the registry')
      : text('現区画に有効な結論が未記録', 'No applicable conclusion recorded for this parcel')
    add(checks.get(id)!, text('確認済み', 'Confirmed'), status, reason)
  }

  const fails = criteria.filter(c => c.status === 'fail').length
  const unknowns = criteria.filter(c => c.status === 'unknown').length
  const status: Status = fails ? 'fail' : unknowns || !criteria.length ? 'unknown' : 'pass'
  return { criteria, fails, unknowns, status }
}

export function matchMatrix(sites: SavedSite[], profiles: Profile[], today: string) {
  return sites.map(candidate => ({ candidate, pairs: profiles.map(profile => ({ profile, ...matchRequirements(candidate, profile, today) })) }))
}

export function topPairs(matrix: ReturnType<typeof matchMatrix>) {
  return matrix.flatMap(({ candidate, pairs }) => pairs.map(pair => ({ candidate, ...pair })))
    .sort((a, b) => a.fails - b.fails || a.unknowns - b.unknowns).slice(0, 3)
}
