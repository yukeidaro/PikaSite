import { afterEach, describe, expect, it, vi } from 'vitest'
import { chooseModule } from './engine/catalog'
import { DEFAULTS } from './config'
import { clearLocalSiteData, isSaved, readExternalServices, readLanguage, readSaved, writeExternalServices, writeLanguage, writeSaved } from './storage'
import { rectangle } from './engine/geometry'
import { evaluate } from './engine/evaluate'
import { summarizeRaster, summarizeTerrain } from './engine/raster'
import type { SavedSite } from './types'
import { text } from './types'
import { answerLog, emptyRecord } from './engine/inquiries'

function valid(): SavedSite {
  const polygon = rectangle([140.138, 35.801], 280, 220)
  const unknown = summarizeRaster([{ status: 'outside' }])
  return {
    site: { id: 'test', name: text('試験', 'Test'), location: text('未確認', 'Unverified'), polygon },
    assumptions: { ...DEFAULTS }, savedAt: '2026-12-04T18:00:00Z',
    evaluation: evaluate(polygon, DEFAULTS, {
      sampledAt: '2026-12-04T18:00:00Z',
      power: { assets: { type: 'FeatureCollection', features: [] }, state: 'unavailable', retrievedAt: '' },
      hazards: { flood: unknown, surge: unknown, tsunami: unknown, debris: unknown, steep: unknown, landslip: unknown },
      terrain: summarizeTerrain([], 10), zoning: { features: { type: 'FeatureCollection', features: [] }, retrievedAt: '', vintage: '2019', source: '' },
    }),
  }
}
afterEach(() => vi.unstubAllGlobals())
it('keeps manual evidence with a saved candidate and rejects malformed water fields',()=>{
  const water={supplier:'町営',main:'yes' as const,position:'南側',diameter:'100',connection:'yes' as const}
  const services={...emptyRecord(),mapCheck:{source:'公開台帳',date:'2026-12-19',memo:'',water}}
  const saved={...valid(),inquiries:{services}}
  expect(isSaved(JSON.parse(JSON.stringify(saved)))).toBe(true)
  water.diameter='-15'
  expect(isSaved(saved)).toBe(false)
})
describe('external service preference', () => {
  it('defaults to Japanese and persists the chosen interface language separately', () => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value) })
    vi.stubGlobal('navigator', { languages: ['ja-JP'], language: 'ja-JP' })
    expect(readLanguage()).toEqual({ lang: 'ja', error: false })
    vi.stubGlobal('navigator', { languages: ['fr-FR'], language: 'fr-FR' })
    expect(readLanguage()).toEqual({ lang: 'en', error: false })
    vi.stubGlobal('navigator', { languages: ['ja-JP'], language: 'ja-JP' })
    writeLanguage('en')
    expect(readLanguage()).toEqual({ lang: 'en', error: false })
    store.set('sitecheck:language:v1', 'invalid')
    expect(readLanguage()).toEqual({ lang: 'ja', error: true })
  })
  it('defaults to live public data and round-trips both explicit choices', () => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value) })
    expect(readExternalServices()).toEqual({ enabled: true, error: false })
    for (const enabled of [false, true]) {
      writeExternalServices(enabled)
      expect(readExternalServices()).toEqual({ enabled, error: false })
    }
  })
  it('surfaces unreadable preferences without silently enabling coordinate disclosure', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('Storage blocked') }, setItem: () => { throw new Error('Storage blocked') } })
    expect(readExternalServices()).toEqual({ enabled: false, error: true })
    expect(() => writeExternalServices(false)).toThrow('Storage blocked')
  })
})
describe('persisted shortlist boundary', () => {
  it('preserves draft and sent text independently, rejecting malformed messages', () => {
    const saved = valid()
    const mailDraft = { to: 'test@example.invalid', subject: 'Follow-up', body: 'Second question' }
    const sentMail = { ...mailDraft, subject: 'Inquiry', body: 'First question' }
    saved.inquiries = { water: { ...emptyRecord(), mailDraft, sentMail } }
    expect(isSaved(JSON.parse(JSON.stringify(saved)))).toBe(true)
    saved.inquiries.water.sentMail = { ...sentMail, body: 42 as never }
    expect(isSaved(saved)).toBe(false)
  })
  it('validates tracked Gmail fields and received history', () => {
    const saved = valid()
    const record = { ...emptyRecord(), mailThreadId: 'thread', mailMessageId: 'message', mailFrom: 'me@example.com', mailCheckedAt: '2026-12-12T00:00:00Z', mailBounced: false, mailReply: { at: '2026-12-11T00:00:00Z', from: 'office', snippet: 'hello' }, history: [{ at: '2026-12-11T00:00:00Z', kind: 'received' as const, text: 'office' }] }
    saved.inquiries = { planning: record }
    expect(isSaved(JSON.parse(JSON.stringify(saved)))).toBe(true)
    saved.inquiries = { planning: { ...record, mailReply: { ...record.mailReply, snippet: 'x'.repeat(301) } } }
    expect(isSaved(saved)).toBe(false)
    saved.inquiries = { planning: { ...record, mailThreadId: 123 as never } }
    expect(isSaved(saved)).toBe(false)
    saved.inquiries = { planning: { ...record, mailBounced: 'yes' as never } }
    expect(isSaved(saved)).toBe(false)
  })
  it('keeps an office result, next action, due date, prefecture reply and history, and rejects an unknown result', () => {
    const saved = valid()
    const record = { ...emptyRecord(), status: 'answered' as const, date: '2026-12-10', answer: 'Synthetic test reply', outcome: 'conditional' as const, nextAction: 'Submit drawings', dueDate: '2026-12-20',
      prefecture: { outcome: 'ng' as const, date: '2026-12-11', who: 'Prefecture desk', note: '' }, history: [{ at: '2026-12-12T01:00:00.000Z', kind: 'email' as const, text: 'office@example.invalid' }] }
    saved.inquiries = { planning: record }
    expect(isSaved(JSON.parse(JSON.stringify(saved)))).toBe(true)
    saved.inquiries = { planning: { ...record, outcome: 'maybe' as never } }
    expect(isSaved(JSON.parse(JSON.stringify(saved)))).toBe(false)
    saved.inquiries = { planning: { ...record, history: [{ at: '2026-12-12', kind: 'fax' as never, text: '' }] } }
    expect(isSaved(JSON.parse(JSON.stringify(saved)))).toBe(false)
  })
  it('persists inquiry roles, gaps and utility replies for the municipality knowledge log', () => {
    const saved = valid()
    saved.site.municipality = text('テスト自治体', 'Test municipality')
    saved.site.utilityArea = 'shikoku'
    saved.assumptions.scoringPriority = 'power'
    saved.inquiries = { lots: { ...emptyRecord(), lots: '3', owners: '2' }, utility: { ...emptyRecord(), beforeBoundary: true, reason: 'Test office rationale', status: 'answered', date: '2026-12-05', who: 'power application', answer: 'Synthetic test reply; not utility evidence', gap: 'Published generation map is not the receiving reply', capacityKva: '2500', energizationDate: '2028-04-01', contributionYen: '1000000' } }
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value) })
    writeSaved([saved])
    const restored = readSaved()
    expect(restored.error).toBe(false)
    expect(restored.sites[0].assumptions.scoringPriority).toBe('power')
    expect(restored.sites[0].inquiries).toEqual(saved.inquiries)
    expect(answerLog(restored.sites)[0]).toMatchObject({ officeKey: 'Shikoku Electric Power Transmission & Distribution', record: saved.inquiries.utility })
    restored.sites[0].inquiries!.utility.answer = ''
    expect(answerLog(restored.sites)[0].record.capacityKva).toBe('2500')
  })
  it('explicitly clears the shortlist and all precise-coordinate recovery copies, not unrelated data', () => {
    const store = new Map([['sitecheck:shortlist:v1', 'coordinates'], ['sitecheck:shortlist:v1:recovery', 'backup'], ['sitecheck:shortlist:v1:recovery:123', 'backup2'], ['pika:requirement-profile:test', 'profile'], ['sitecheck:external-services:v1', 'false'], ['another-app', 'keep']])
    vi.stubGlobal('localStorage', { get length() { return store.size }, key: (index: number) => [...store.keys()][index], removeItem: (key: string) => store.delete(key) })
    clearLocalSiteData()
    expect([...store.keys()]).toEqual(['sitecheck:external-services:v1', 'another-app'])
  })
  it('round-trips candidate matching evidence without losing the candidate if optional evidence is damaged', () => {
    const saved = valid()
    saved.matchFacts = { fiberGbps: 100, fiberRoutes: 2, residenceM: 0 }
    saved.evaluation.floodDepth = { lower: 3, upper: 5, complete: false }
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value) })
    writeSaved([saved])
    expect(readSaved()).toMatchObject({ error: false, sites: [{ matchFacts: saved.matchFacts, evaluation: { floodDepth: saved.evaluation.floodDepth } }] })
    store.set('sitecheck:shortlist:v1', JSON.stringify({ version: 1, sites: [{ ...saved, matchFacts: { fiberRoutes: -1 } }] }))
    expect(readSaved()).toMatchObject({ error: true, sites: [{ site: { id: saved.site.id }, matchFacts: undefined }] })
  })
  it('accepts and round-trips the complete current schema', () => {
    const saved = valid()
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (key: string) => store.get(key), setItem: (key: string, value: string) => store.set(key, value) })
    expect(isSaved(saved)).toBe(true)
    writeSaved([saved])
    expect(readSaved()).toEqual({ sites: JSON.parse(JSON.stringify([saved])), error: false })
  })
  it.each(['pass', 'fail'] as const)('caps legacy saved means on every reload without promoting a %s verdict', verdict => {
    const saved = valid()
    for (const category of saved.evaluation.categories) {
      category.score = category.weight
      category.verdict = 'pass'
      for (const metric of category.metrics) metric.verdict = 'pass'
    }
    const hazards = saved.evaluation.categories.find(category => category.id === 'hazards')!
    hazards.metrics[0].verdict = 'fail'
    hazards.verdict = 'fail'
    hazards.score = 20.8
    const power = saved.evaluation.categories.find(category => category.id === 'power')!
    power.metrics[0].verdict = 'caution'
    power.verdict = 'caution'
    power.score = 30.5
    saved.evaluation.score = 91
    saved.evaluation.verdict = verdict
    const store = new Map([['sitecheck:shortlist:v1', JSON.stringify({ version: 1, sites: [saved] })]])
    vi.stubGlobal('localStorage', { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value) })
    const restored = readSaved()
    expect(restored.error).toBe(false)
    const result = restored.sites[0].evaluation
    expect(result.categories.find(category => category.id === 'hazards')?.score).toBe(5)
    expect(result.categories.find(category => category.id === 'power')?.score).toBe(30.5)
    expect(result.score).toBe(76)
    expect(result.verdict).toBe(verdict === 'pass' ? 'caution' : 'fail')
    writeSaved(restored.sites)
    expect(readSaved()).toEqual(restored)
  })
  it.each([
    (s: SavedSite) => Reflect.deleteProperty(s.evaluation.fit, 'itMw'),
    (s: SavedSite) => Reflect.set(s.evaluation.fit, 'itMw', Infinity),
    (s: SavedSite) => Reflect.set(s.evaluation.fit, 'supplyKw', 'bad'),
    (s: SavedSite) => Reflect.set(s.evaluation, 'categories', [{}]),
    (s: SavedSite) => Reflect.set(s.evaluation.categories[0], 'metrics', [{ verdict: 'unknown' }]),
    (s: SavedSite) => Reflect.set(s.evaluation, 'knockouts', [null]),
    (s: SavedSite) => Reflect.set(s.site.polygon.geometry, 'coordinates', [[[140, 'bad']]]),
    (s: SavedSite) => Reflect.set(s.evaluation, 'nearestSupply', {}),
    (s: SavedSite) => Reflect.set(s.evaluation.fit, 'platformWarning', { ja: {}, en: {} }),
    (s: SavedSite) => Reflect.set(s.evaluation.evidenceWarnings[0], 'summary', { ja: {}, en: {} }),
    (s: SavedSite) => Reflect.set(s.evaluation.categories[0].metrics[0], 'reportValue', { ja: {}, en: {} }),
  ])('rejects malformed or old nested fields without narrowing to SavedSite', mutate => {
    const saved = valid()
    mutate(saved)
    expect(isSaved(saved)).toBe(false)
    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify({ version: 1, sites: [saved] }) })
    expect(readSaved()).toEqual({ sites: [], error: true })
  })
  it('salvages valid entries, preserves the original corruption before saving and fills missing assumption defaults', () => {
    const good = valid()
    Reflect.deleteProperty(good.assumptions, 'generatorAreaM2')
    const bad = valid()
    bad.site.id = 'bad'
    Reflect.set(bad.evaluation.fit, 'platformWarning', { ja: {}, en: {} })
    const raw = JSON.stringify({ version: 1, sites: [bad, good] })
    const store = new Map([['sitecheck:shortlist:v1', raw]])
    vi.stubGlobal('localStorage', { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value) })
    const recovered = readSaved()
    expect(recovered.error).toBe(true)
    expect(recovered.sites).toHaveLength(1)
    expect(recovered.sites[0].assumptions.generatorAreaM2).toBe(DEFAULTS.generatorAreaM2)
    writeSaved([...recovered.sites, { ...valid(), site: { ...valid().site, id: 'new' } }])
    expect(readSaved().sites.map(s => s.site.id)).toEqual(['test', 'new'])
    expect(store.get('sitecheck:shortlist:v1:recovery')).toBe(raw)
  })
})

it('restores a working parcel with its geometry and edited address by id', async () => {
  const { saveWorkingSite, readWorkingSite } = await import('./storage')
  const values = new Map<string,string>()
  vi.stubGlobal('sessionStorage', {getItem:(key: string) => values.get(key) ?? null, setItem:(key: string, value: string) => values.set(key,value)})
  const parcel = {...valid().site, id:'parcel-fixture', name:text('作業中','Working site'), addressText:'入力住所',lotText:'1-2'}
  saveWorkingSite(parcel)
  expect(readWorkingSite(parcel.id)).toEqual(parcel)
  expect(readWorkingSite('other-parcel')).toBeNull()
})

it('restores the same target and reply scope from a working site and a shortlist snapshot', async () => {
  const {saveWorkingSite,readWorkingSite} = await import('./storage')
  const data = new Map<string,string>()
  const storage = {getItem:(key:string) => data.get(key) ?? null, setItem:(key:string,value:string) => data.set(key,value)}
  vi.stubGlobal('sessionStorage',storage)
  vi.stubGlobal('localStorage',storage)
  const entry = valid()
  entry.assumptions = {...entry.assumptions,targetMw:30,targetStated:true}
  entry.inquiries = {planning:{...emptyRecord(),appliesTo:[2,9],answer:'確認済み',status:'answered'}}
  saveWorkingSite(entry.site,entry.assumptions,entry.inquiries)
  writeSaved([entry])
  for (const snapshot of [readWorkingSite(entry.site.id),readSaved().sites[0]]) {
    expect(snapshot?.assumptions).toMatchObject({targetMw:30,targetStated:true})
    expect(snapshot?.inquiries?.planning.appliesTo).toEqual([2,9])
  }
  writeSaved([])
  saveWorkingSite(entry.site,{...entry.assumptions,targetMw:5},entry.inquiries)
  expect(readSaved().sites).toEqual([])
})

it('round-trips a stated agent target in a site URL, including the default MW value', async () => {
  const {readUrlTarget,writeUrlTarget} = await import('./storage')
  const params = new URLSearchParams('workspace=map&site=sample')
  for (const target of [{targetStated:true,targetMw:30},{targetStated:false,targetMw:30},{targetStated:true,targetMw:.5}]) {
    writeUrlTarget(params,target)
    expect(readUrlTarget(new URLSearchParams(params.toString()))).toEqual(target)
  }
  params.set('targetMw','Infinity')
  expect(readUrlTarget(params)).toBeUndefined()
  writeUrlTarget(params)
  expect(params.toString()).toBe('workspace=map&site=sample')
})

it('compares and exports the explicitly saved scenario after working assumptions change', async () => {
  const {snapshotDiffers} = await import('./storage')
  const {comparisonCells,comparisonCsv} = await import('./engine/comparison')
  const saved = valid()
  saved.assumptions.targetMw = 30
  saved.assumptions.targetStated = true
  saved.evaluation.fit.targetFits = false
  saved.evaluation.fit.itMw = 4.6
  const working = structuredClone(saved)
  expect(snapshotDiffers(saved,working)).toBe(false)
  working.assumptions.targetMw = 10
  expect(snapshotDiffers(saved,working)).toBe(true)
  const cells = comparisonCells(saved,'ja',false)
  const csv = comparisonCsv([saved],[cells],'ja')
  expect(cells.find(cell=>cell.label === '希望の規模が入るか')?.value).toBe('希望の IT 30 MW は入りません（配置の上限 4.6 MW）')
  expect(csv).toContain('"希望IT(MW)","配置の上限(MW)"')
  expect(csv).toContain('"30","4.6"')
  for (const cell of cells) expect(csv).toContain('"'+cell.label+'"')
  expect(csv).toContain(' JST"')
})

it('compares region, the power answer and fiber side by side and flags old answers',async()=>{
  const {comparisonCells,regionOf} = await import('./engine/comparison')
  const saved = valid()
  saved.site.municipalityCode = '12231'
  saved.site.powerAnswer = { capacityKw: 20000, energizationDate: '2028-04', lines: 2, answeredOn: '2020-01-10' }
  saved.matchFacts = { fiberGbps: 400, fiberRoutes: 2 }
  expect(regionOf(saved,'ja')).toBe('関東 · 千葉県')
  const cells = comparisonCells(saved,'ja',false)
  const power = cells.find(cell=>cell.label.startsWith('電力回答'))!
  expect(power.value).toBe('20,000 kW / 2028-04 / 2回線')
  expect(power.notes).toEqual(['回答日 2020-01-10','古い回答・再確認','2回線目の電柱番号が未入力'])
  expect(cells.find(cell=>cell.label.startsWith('通信'))?.value).toBe('400 Gbps · 2経路')
  saved.site.powerAnswer = undefined
  expect(comparisonCells(saved,'ja',false).find(cell=>cell.label.startsWith('電力回答'))?.value).toBe('回答なし')
})

it('round trips selected plant and manufacturer dimensions and rejects invalid quantities',()=>{
  const site=valid()
  site.assumptions=chooseModule({...DEFAULTS,facilityType:'container',coolingPlant:{model:'30RB060',count:5}},'fusion-nx')
  expect(isSaved(JSON.parse(JSON.stringify(site)))).toBe(true)
  site.assumptions.coolingPlant!.count=-1
  expect(isSaved(site)).toBe(false)
  site.assumptions.coolingPlant!.count=5
  site.assumptions.modules.at(-1)!.heightM=NaN
  expect(isSaved(site)).toBe(false)
})
