import { bulkPreferenceKey, clearProjects, cloudAccount, cloudWorkspace, profilePrefix, projectRead, projectWrite, savedProjects } from './backend/cloudStore'
import samples from '../public/data/samples.json'
import { restoreImport } from './engine/addressLots'
import { UTILITIES } from './data/utilitySources'
import type { Lang, SavedSite, Site } from './types'
import { ASSUMPTION_FIELDS, DEFAULTS, WEIGHTS } from './config'
import { polygonFromVertices } from './engine/geometry'
import { capCategoryScore } from './engine/evaluate'
import { isCallRecord, isComparison } from './engine/inquiryAnswers'
import { answerDate, defaultAnswerMonths } from './engine/powerAnswer'
import { maxSeparationM } from './engine/residenceSeparation'

export function snapshotDiffers(saved: SavedSite, working: Omit<SavedSite,'savedAt'>) {
  return (['site','assumptions','evaluation','layout','inquiries'] as const).some(key => {
    if (saved[key] === working[key]) return false
    return JSON.stringify(saved[key]) !== JSON.stringify(working[key])
  })
}

const KEY = 'sitecheck:shortlist:v1'
const EXTERNAL_KEY = 'sitecheck:external-services:v1'
const LANGUAGE_KEY = 'sitecheck:language:v1'
export function readBulkPreferences(): { months: number; minimum?: number; error: boolean } {
  try {
    const raw = cloudWorkspace() ? projectRead(bulkPreferenceKey, localStorage) : localStorage.getItem(bulkPreferenceKey)
    if (raw === null) return { months: defaultAnswerMonths, error: false }
    const value: unknown = JSON.parse(raw)
    if (!isRecord(value) || !answerMonths(value.months) || value.minimum !== undefined && !separationMetres(value.minimum)) throw Error('Invalid bulk preferences')
    return { months: value.months, minimum: value.minimum, error: false }
  } catch { return { months: defaultAnswerMonths, error: true } }
}
export function writeBulkPreferences(months: number, minimum?: number) {
  const value = JSON.stringify({ months, minimum })
  if (cloudWorkspace()) projectWrite(bulkPreferenceKey, value, localStorage)
  else localStorage.setItem(bulkPreferenceKey, value)
}
// Follow the visitor's browser: Japanese browsers get Japanese, everyone else English.
function browserLanguage(): Lang {
  const list = typeof navigator === 'undefined' ? [] : navigator.languages?.length ? navigator.languages : [navigator.language]
  return (list[0] ?? 'ja').toLowerCase().startsWith('ja') ? 'ja' : 'en'
}
export function readLanguage(): { lang: Lang; error: boolean } {
  // A link can ask for a language (?lang=en); it wins over the saved preference for this visit.
  const asked = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('lang')
  if (asked === 'en' || asked === 'ja') return { lang: asked, error: false }
  try {
    const raw = localStorage.getItem(LANGUAGE_KEY)
    if (raw !== null && raw !== 'ja' && raw !== 'en') throw new Error('Invalid language preference')
    if (raw !== null) return { lang: raw, error: false }
    return { lang: browserLanguage(), error: false }
  } catch { return { lang: browserLanguage(), error: true } }
}
export function writeLanguage(lang: Lang) { localStorage.setItem(LANGUAGE_KEY, lang) }
export function readExternalServices(): { enabled: boolean; error: boolean } {
  try {
    const raw = localStorage.getItem(EXTERNAL_KEY)
    if (raw !== null && raw !== 'true' && raw !== 'false') throw new Error('Invalid external services preference')
    return { enabled: raw !== 'false', error: false }
  } catch {
    return { enabled: false, error: true }
  }
}
export function writeExternalServices(enabled: boolean) {
  localStorage.setItem(EXTERNAL_KEY, String(enabled))
}
type Target = Pick<SavedSite['assumptions'], 'targetMw' | 'targetStated'>
export function readUrlTarget(params:URLSearchParams): Target | undefined {
  const stated = params.get('targetStated')
  const mw = Number(params.get('targetMw'))
  const range = ASSUMPTION_FIELDS.find(f => f.key === 'targetMw')!
  if (!['0','1'].includes(stated ?? '') || !Number.isFinite(mw) || mw < range.min || mw > range.max) return
  return {targetMw:mw,targetStated:stated === '1'}
}
export function writeUrlTarget(params:URLSearchParams, scenario?:Target) {
  if (scenario) {
    params.set('targetMw',String(scenario.targetMw))
    params.set('targetStated',scenario.targetStated ? '1' : '0')
  } else {
    params.delete('targetMw')
    params.delete('targetStated')
  }
}
const workingPrefix = 'pika:working:'
function restoreSite(site:Site) {
  if (site.id === 'inzai-river' && site.location.ja === '千葉県印西市 利根川付近') {
    const sample = samples.find(s=>s.id === site.id)!
    return {...site,location:{ja:sample.locationJa,en:sample.locationEn},
      name:site.name.ja === '印西市 利根川沿いのサンプル区画' ? {ja:sample.ja,en:sample.en} : site.name}
  }
  return restoreImport(site)
}
export function saveWorkingSite(site: Site, assumptions?: SavedSite["assumptions"], inquiries?: SavedSite["inquiries"]) {
  projectWrite(workingPrefix + site.id, JSON.stringify({ ...site, assumptions, inquiries }), sessionStorage)
}
export function readWorkingSite(id: string): (Site & Pick<Partial<SavedSite>, "assumptions" | "inquiries">) | null {
  const stored: unknown = JSON.parse(projectRead(workingPrefix + id, sessionStorage) || 'null')
  if (!isRecord(stored)) return null
  const { assumptions, inquiries, ...site } = stored
  if (!isWorkingSite(site) || site.id !== id) return null
  const scenario = isRecord(assumptions) ? { ...DEFAULTS, ...assumptions } : undefined
  return { ...restoreSite(site), ...(isAssumptions(scenario) && {assumptions:scenario}), ...(isInquiries(inquiries) && {inquiries}) }
}
export function clearLocalSiteData() {
  if (cloudAccount()) { clearProjects(); return }
  localStorage.removeItem("pika:survey-author")
  if (typeof sessionStorage !== 'undefined') {
    const keys = Array.from({length:sessionStorage.length}, (_, i) => sessionStorage.key(i))
    for (const key of keys) if (key?.startsWith(workingPrefix) || key === "pika:agent-conversation" || key === "pikasite:conversation:v1") sessionStorage.removeItem(key)
  }
  const keys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index))
  for (const key of keys) if (key === KEY || key?.startsWith(`${KEY}:recovery`) || key?.startsWith('pika:survey:') || key?.startsWith('pika:draft:') || key?.startsWith(profilePrefix)) localStorage.removeItem(key)
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object'
}
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const answerMonths = (value: unknown): value is number => finite(value) && Number.isInteger(value) && value >= 0 && value <= 120
const separationMetres = (value: unknown): value is number => finite(value) && Number.isInteger(value) && value >= 1 && value <= maxSeparationM
function isPowerAnswer(value: unknown) {
  return isRecord(value) && (value.capacityKw === undefined || finite(value.capacityKw) && value.capacityKw >= 0)
    && (value.energizationDate === undefined || typeof value.energizationDate === 'string' && answerDate(value.energizationDate, true) === value.energizationDate)
    && (value.answeredOn === undefined || typeof value.answeredOn === 'string' && answerDate(value.answeredOn) === value.answeredOn)
    && (value.lines === undefined || value.lines === 1 || value.lines === 2)
    && (value.utility === undefined || typeof value.utility === 'string')
    && (value.beforeBoundary === undefined || typeof value.beforeBoundary === 'boolean')
}
const isText = (value: unknown) => isRecord(value) && typeof value.ja === 'string' && typeof value.en === 'string'
const isDate = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value))
const isVerdict = (value: unknown) => ['pass', 'caution', 'fail', 'unknown'].includes(String(value))
function isPolygon(value: unknown): boolean {
  if (!isRecord(value) || value.type !== 'Feature' || !isRecord(value.geometry) || value.geometry.type !== 'Polygon' || !Array.isArray(value.geometry.coordinates)) return false
  const rings: unknown[] = value.geometry.coordinates
  if (rings.length === 0) return false
  return rings.every(ring => {
    if (!Array.isArray(ring) || ring.length < 4 || !ring.every(p => Array.isArray(p) && p.length === 2 && p.every(finite))) return false
    const points = ring as number[][]
    const first = points[0], last = points.at(-1)!
    return first[0] === last[0] && first[1] === last[1] && polygonFromVertices(points.slice(0, -1)) !== null
  })
}
function isMetric(value: unknown): boolean {
  return isRecord(value) && typeof value.id === 'string' && ['label', 'value', 'detail', 'source', 'formula'].every(key => isText(value[key]))
    && isVerdict(value.verdict) && typeof value.sourceUrl === 'string' && typeof value.retrievedAt === 'string'
    && ['measured', 'estimated', 'unknown'].includes(String(value.confidence))
    && (value.partial === undefined || typeof value.partial === 'boolean')
    && (value.knownFraction === undefined || finite(value.knownFraction) && value.knownFraction >= 0 && value.knownFraction <= 1)
    && (value.knownVerdict === undefined || isVerdict(value.knownVerdict))
    && (value.scored === undefined || typeof value.scored === 'boolean')
    && (value.decisive === undefined || typeof value.decisive === 'boolean')
    && (value.reportValue === undefined || isText(value.reportValue))
}
function isNearest(value: unknown): boolean {
  return value === null || isRecord(value) && typeof value.name === 'string' && typeof value.id === 'string'
    && finite(value.km) && value.km >= 0 && (value.voltage === null || finite(value.voltage))
    && Array.isArray(value.coordinates) && value.coordinates.length === 2 && value.coordinates.every(finite)
    && (value.registeredName == null || typeof value.registeredName === 'string')
    && (value.operator === undefined || typeof value.operator === 'string')
    && (value.outsideGuide === undefined || typeof value.outsideGuide === 'boolean')
}
function isLayoutFeatures(value: unknown): boolean {
  return isRecord(value) && value.type === 'FeatureCollection' && Array.isArray(value.features)
    && value.features.every(f => isPolygon(f) && isRecord(f) && isRecord(f.properties)
      && typeof f.properties.id === 'string' && ['hall', 'substation', 'generator', 'cooling', 'admin', 'road', 'battery', 'fuel'].includes(String(f.properties.role))
      && ['all', 'power', 'cooling', 'building', 'civil', 'access'].includes(String(f.properties.discipline))
      && finite(f.properties.height) && f.properties.height >= 0 && typeof f.properties.color === 'string')
}
function isWorkingSite(site: unknown): site is Site {
  return isRecord(site) && (site.addressFromFile === undefined || typeof site.addressFromFile === 'boolean') && (site.addressText === undefined || typeof site.addressText === 'string') && (site.lotText === undefined || typeof site.lotText === 'string') && typeof site.id === 'string' && isText(site.name) && isText(site.location) && isPolygon(site.polygon) && (site.boundaryBasis === undefined || isText(site.boundaryBasis))
    && (site.parentSiteId === undefined || typeof site.parentSiteId === 'string')
    && (site.municipality === undefined || isText(site.municipality)) && (site.municipalityCode === undefined || typeof site.municipalityCode === 'string')
    && (site.localityVerified === undefined || typeof site.localityVerified === 'boolean')
    && (site.reverseLocality === undefined || typeof site.reverseLocality === 'string')
    && (site.utilityArea === undefined || Object.hasOwn(UTILITIES, String(site.utilityArea)))
    && (site.powerAnswer === undefined || isPowerAnswer(site.powerAnswer))
    && (site.poleNumbers === undefined || isRecord(site.poleNumbers) && [site.poleNumbers.line1, site.poleNumbers.line2].every(n => n === undefined || typeof n === 'string'))
    && (site.importNotes === undefined || typeof site.importNotes === 'string')
}
function isAssumptions(assumptions: unknown): assumptions is SavedSite['assumptions'] {
  return isRecord(assumptions) &&
    ASSUMPTION_FIELDS.every(field => { const n = assumptions[field.key]; return finite(n) && n >= field.min && n <= field.max })
    && (assumptions.scoringPriority === undefined || ['standard','power','hazards'].includes(String(assumptions.scoringPriority)))
    && (assumptions.powerAnswerMaxMonths === undefined || answerMonths(assumptions.powerAnswerMaxMonths))
    && (assumptions.residenceSeparationM === undefined || separationMetres(assumptions.residenceSeparationM))
    && (assumptions.targetStated === undefined || typeof assumptions.targetStated === 'boolean')
    && typeof assumptions.supplyDate === 'string' && typeof assumptions.phasing === 'string'
    && ['campus', 'small', 'container'].includes(String(assumptions.facilityType))
    && ['air', 'water'].includes(String(assumptions.coolingType))
    && (assumptions.designId === undefined || assumptions.designId === 'rd100' || assumptions.designId === 'rd113')
    && (assumptions.coolingPlant === undefined || (isRecord(assumptions.coolingPlant)
      && typeof assumptions.coolingPlant.model === 'string' && ['air','water','30RB060','30RB120'].includes(assumptions.coolingPlant.model)
      && finite(assumptions.coolingPlant.count) && Number.isInteger(assumptions.coolingPlant.count) && assumptions.coolingPlant.count >= 1 && assumptions.coolingPlant.count <= 48))
    && typeof assumptions.moduleId === 'string' && Array.isArray(assumptions.modules) && assumptions.modules.length > 0
    && assumptions.modules.every(m => isRecord(m) && typeof m.id === 'string' && isText(m.name)
      && (m.heightM === undefined || finite(m.heightM) && m.heightM > 0 && m.heightM <= 30)
      && (m.weightT === undefined || finite(m.weightT) && m.weightT > 0 && m.weightT <= 1000)
      && ['manufacturer', 'model'].every(key => m[key] === undefined || (typeof m[key] === 'string' && m[key].length <= 100))
      && ['lengthM', 'widthM', 'itKw'].every(key => finite(m[key]) && m[key] > 0) && finite(m.clearanceM) && m.clearanceM >= 0 && ['air', 'water'].includes(String(m.cooling)))
    && assumptions.modules.some(m => isRecord(m) && m.id === assumptions.moduleId)
    && (assumptions.rentYenPerKwMonth === undefined || finite(assumptions.rentYenPerKwMonth) && assumptions.rentYenPerKwMonth >= 0)
    && ['batteryKwh', 'fuelLitres', 'cutHeightM', 'fillHeightM'].every(key => assumptions[key] === undefined || finite(assumptions[key]) && assumptions[key] >= 0)
}
const isOutcome = (value: unknown) => value === 'ok' || value === 'conditional' || value === 'ng'
function isMapCheck(value: unknown) {
  if (!isRecord(value) || !['date','source','memo'].every(k=>typeof value[k] === 'string')) return false
  const w=value.water
  return w===undefined || isRecord(w) && ['supplier','position','diameter','main','connection'].every(k=>typeof w[k] === 'string')
    && ['','yes','no'].includes(String(w.main)) && ['','yes','no','conditional'].includes(String(w.connection))
    && /^(?:[1-9]\d{0,3})?$/.test(String(w.diameter))
}
function isInquiries(records: unknown): records is NonNullable<SavedSite['inquiries']> {
  return isRecord(records) && Object.values(records).every(record =>
      isRecord(record) && ['not-asked', 'asked', 'answered', 'blocked'].includes(String(record.status))
      && (record.appliesTo === undefined || Array.isArray(record.appliesTo) && record.appliesTo.every(n => Number.isInteger(n) && n >= 1 && n <= 15))
      && (record.mapCheck === undefined || isMapCheck(record.mapCheck))
      && (record.beforeBoundary === undefined || typeof record.beforeBoundary === 'boolean')
      && (record.mailAgent === undefined || typeof record.mailAgent === 'boolean')
      && [record.mailDraft, record.sentMail].every(mail => mail === undefined || isRecord(mail)
        && (mail.replyAt === undefined || typeof mail.replyAt === 'string') && typeof mail.to === 'string' && typeof mail.subject === 'string' && typeof mail.body === 'string')
      && (record.sentRecipient === undefined || typeof record.sentRecipient === 'string')
      && ['mailThreadId', 'mailMessageId', 'mailFrom', 'mailCheckedAt', 'reAskedAt'].every(key => record[key] === undefined || typeof record[key] === 'string')
      && (record.mailBounced === undefined || typeof record.mailBounced === 'boolean')
      && (record.mailReply === undefined || isRecord(record.mailReply) && typeof record.mailReply.at === 'string' && typeof record.mailReply.from === 'string' && typeof record.mailReply.snippet === 'string' && record.mailReply.snippet.length <= 300)
      && (record.reason === undefined || typeof record.reason === 'string')
      && (record.askedDate === undefined || typeof record.askedDate === 'string')
      && (record.replies === undefined || Array.isArray(record.replies) && record.replies.every(reply => isRecord(reply) && typeof reply.q === 'string' && typeof reply.a === 'string'))
      && ['lots','owners'].every(key => record[key] === undefined || typeof record[key] === 'string' && /^\d*$/.test(record[key]))
      && ['date', 'who', 'answer', 'gap', 'capacityKva', 'energizationDate', 'contributionYen'].every(key => typeof record[key] === 'string')
      && (record.comparison === undefined || isComparison(record.comparison))
      && (record.outcome === undefined || isOutcome(record.outcome))
      && ['nextAction', 'dueDate'].every(key => record[key] === undefined || typeof record[key] === 'string')
      && (record.prefecture === undefined || isRecord(record.prefecture) && (record.prefecture.outcome === undefined || isOutcome(record.prefecture.outcome))
        && ['date', 'who', 'note'].every(key => typeof (record.prefecture as Record<string, unknown>)[key] === 'string'))
      && (record.history === undefined || Array.isArray(record.history) && record.history.every(event => isRecord(event)
        && typeof event.at === 'string' && typeof event.text === 'string' && ['email', 'call', 'reply', 'received', 'status'].includes(String(event.kind))))
      && (record.agentCalls === undefined || Array.isArray(record.agentCalls) && record.agentCalls.every(isCallRecord)))
}
export function isSaved(value: unknown): value is SavedSite {
  if (!isRecord(value) || !isRecord(value.site) || !isRecord(value.evaluation) || !isRecord(value.assumptions)) return false
  const { site, evaluation, assumptions } = value
  const fit = evaluation.fit
  if (!isRecord(fit) || !isRecord(fit.features) || !Array.isArray(fit.features.features)) return false
  return isWorkingSite(site)
    && ['score', 'completeness', 'hazardCompleteness', 'areaM2'].every(key => finite(evaluation[key]) && evaluation[key] >= 0)
    && isVerdict(evaluation.verdict) && isDate(evaluation.evaluatedAt) && isDate(value.savedAt)
    && (evaluation.powerAnswer === undefined || isPowerAnswer(evaluation.powerAnswer))
    && (evaluation.separation === undefined || isRecord(evaluation.separation) && separationMetres(evaluation.separation.minimumM)
      && (evaluation.separation.nearestM === null || finite(evaluation.separation.nearestM) && evaluation.separation.nearestM >= 0)
      && isVerdict(evaluation.separation.verdict) && (evaluation.separation.source === undefined || evaluation.separation.source === 'zoning' || evaluation.separation.source === 'osm'))
    && Array.isArray(evaluation.knockouts) && evaluation.knockouts.every(value => isText(value) && isRecord(value) && (value.summary === undefined || isText(value.summary)))
    && Array.isArray(evaluation.evidenceWarnings) && evaluation.evidenceWarnings.every(value => isText(value) && isRecord(value) && (value.summary === undefined || isText(value.summary)))
    && Array.isArray(evaluation.categories) && Object.keys(WEIGHTS).every(id => evaluation.categories instanceof Array && evaluation.categories.some(c => isRecord(c) && c.id === id))
    && evaluation.categories.every(c => isRecord(c) && Object.hasOwn(WEIGHTS, String(c.id)) && finite(c.score) && finite(c.weight) && isVerdict(c.verdict) && Array.isArray(c.metrics) && c.metrics.every(isMetric))
    && (evaluation.envelopeLimits === undefined || isRecord(evaluation.envelopeLimits)
      && Object.entries(evaluation.envelopeLimits).every(([key, n]) => ['coverage', 'far'].includes(key) && (n === undefined || finite(n) && n > 0 && n <= (key === 'coverage' ? 100 : 2000))))
    && (evaluation.nearestTower === undefined || isNearest(evaluation.nearestTower))
    && ['nearest66', 'nearest154', 'nearestLine', 'nearestSupply', 'nearestDc'].every(key => isNearest(evaluation[key]))
    && ['hallFootprintM2', 'floorAreaM2', 'footprintM2', 'innerAreaM2', 'itMw', 'mva', 'supplyKw', 'transformers', 'generators', 'rackPotentialMw', 'equipmentLimitMw'].every(key => finite(fit[key]) && fit[key] >= 0)
    && finite(fit.angle) && typeof fit.voltage === 'string' && typeof fit.targetFits === 'boolean'
    && (fit.requiredAreaM2 === null || finite(fit.requiredAreaM2) && fit.requiredAreaM2 > 0)
    && (fit.requiredParcel === null || isPolygon(fit.requiredParcel)) && (fit.reason === undefined || isText(fit.reason))
    && (fit.platformWarning === undefined || isText(fit.platformWarning))
    && (fit.accessWarning === undefined || isText(fit.accessWarning))
    && isLayoutFeatures(fit.features)
    && (fit.edited === undefined || typeof fit.edited === 'boolean')
    && (value.layout === undefined || isRecord(value.layout) && ['A', 'B', 'C'].includes(String(value.layout.option))
      && finite(value.layout.rotation) && typeof value.layout.edited === 'boolean'
      && (value.layout.features === undefined || isLayoutFeatures(value.layout.features)))
    && isAssumptions(assumptions)
    && (value.inquiries === undefined || isInquiries(value.inquiries))
}
function restoreMatchingEvidence(saved: SavedSite) {
  // Invalid optional evidence must not hide an otherwise readable candidate.
  const { matchFacts: facts, evaluation: { floodDepth: depth, ...evaluation } } = saved
  const matchFacts = isRecord(facts) && !Array.isArray(facts) && (['powerMw', 'fiberGbps', 'powerLines', 'fiberRoutes', 'residenceM'] as const).every(key => {
    const value = facts[key]
    return value === undefined || finite(value) && value >= 0 && (!(key === 'powerLines' || key === 'fiberRoutes') || Number.isInteger(value))
  }) ? facts : undefined
  const floodDepth = isRecord(depth) && finite(depth.lower) && depth.lower >= 0
    && (depth.upper === null || finite(depth.upper) && depth.upper >= depth.lower) && typeof depth.complete === 'boolean' ? depth : undefined
  return {
    site: { ...saved, matchFacts, evaluation: { ...evaluation, floodDepth } },
    error: facts !== matchFacts || depth !== floodDepth,
  }
}
export function readSaved(): { sites: SavedSite[]; error: boolean } {
  try {
    const raw = cloudAccount() ? JSON.stringify({version:1,sites:savedProjects()}) : localStorage.getItem(KEY)
    if (!raw) return { sites: [], error: false }
    const parsed: unknown = JSON.parse(raw)
    if (!isRecord(parsed) || parsed.version !== 1 || !Array.isArray(parsed.sites)) throw new Error('Unsupported or malformed shortlist')
    const sites: SavedSite[] = []
    let error = false
    for (const entry of parsed.sites) {
      const migrated = isRecord(entry) && isRecord(entry.assumptions)
        ? { ...entry, assumptions: { ...DEFAULTS, ...entry.assumptions } } : entry
      if (isSaved(migrated)) {
        const evaluation = migrated.evaluation
        const categories = evaluation.categories.map(category => ({
          ...category, score: capCategoryScore(category.id, category.score, category.metrics, category.weight),
        }))
        const score = Math.min(evaluation.score, Math.round(categories.reduce((sum, category) => sum + category.score, 0)))
        const verdict = score < 50 ? 'fail' : evaluation.verdict === 'pass' && (score < 70 || categories.some(c => c.verdict === 'fail')) ? 'caution' : evaluation.verdict
        const restored = restoreMatchingEvidence({ ...migrated, site:restoreSite(migrated.site), evaluation: { ...evaluation, categories, score, verdict } })
        sites.push(restored.site)
        error ||= restored.error
      }
      else error = true
    }
    return { sites, error }
  } catch {
    return { sites: [], error: true }
  }
}
export function writeSaved(sites: SavedSite[], previous?:SavedSite[]) {
  if (cloudAccount()) {
    const before:SavedSite[] = previous ?? savedProjects()
    for (const old of before) if (!sites.some(s=>s.site.id === old.site.id)) projectWrite('site:'+old.site.id,null,localStorage)
    for (const s of sites) if (!before.includes(s)) projectWrite('site:'+s.site.id,JSON.stringify(s),localStorage)
    return
  }
  const raw = localStorage.getItem(KEY)
  if (raw && readSaved().error) {
    const quarantine = `${KEY}:recovery`
    const previous = localStorage.getItem(quarantine)
    if (previous !== raw) localStorage.setItem(previous ? `${quarantine}:${crypto.randomUUID()}` : quarantine, raw)
  }
  localStorage.setItem(KEY, JSON.stringify({ version: 1, sites }))
}
