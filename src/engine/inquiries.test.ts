import { deliverableRows } from './deliverable'
import { surveyForm } from './surveyForm'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { LoadedFormDraft } from '../components/UtilityFormDraft'
import { Report } from '../components/Report'
import { boundaryRecords, openQuestions, remaining } from './inquiryAnswers'
import { capacityNote, demand, projectDecision, shortSupply, targetMiss, lateSupply } from './project'
import { fiveQuestions } from './diligence'
import { exportRows, fallbackNotice, formDraft, type Forms } from './utilitySheet'
import { consultationDraft } from './draft'
import { inquiryIds, utilityRegion } from './inquiryState'
import { regionalSources, utilitySources } from '../data/utilitySources'
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { area, booleanWithin, polygon } from '@turf/turf'
import { DEFAULTS as BASE_DEFAULTS } from '../config'
// These tests cover a user-stated target; the unstated default is tested separately below.
const DEFAULTS = { ...BASE_DEFAULTS, targetStated: true }
import type { Assumptions, Evaluation, MunicipalData, Site } from '../types'
import { text } from '../types'
import { createTestFit, editLayout, separationBands, validateLayout } from './layout'
import { rectangle, revisedSite } from './geometry'
import { nextActions } from './nextActions'
import { emptyRecord, generateInquiries, inquiryCallRequest, inquiryDraft, inquiryProgress } from './inquiries'
import { hasRecordedAnswer, updateReply } from './inquiryAnswers'
import { stakeholderPacket, stakeholderPacketText } from './stakeholderPacket'

const site: Site = { id: 'inzai-upland', name: text('印西高台サンプル', 'Inzai upland sample'), location: text('印西市 鹿黒南付近', 'Near Kaguro-minami, Inzai'), polygon: rectangle([140.12, 35.8], 600, 400) }
const formsSource = readFileSync(new URL('../../public/data/utility-forms.json', import.meta.url), 'utf8')
const forms: Forms = JSON.parse(formsSource)
const municipal: MunicipalData = JSON.parse(readFileSync(new URL('../../public/data/municipal/inzai.json', import.meta.url), 'utf8'))
function result(a: Assumptions = DEFAULTS): Evaluation {
  return {
    fit: createTestFit(site.polygon, a), score: 80, verdict: 'pass', completeness: 80, hazardCompleteness: 100,
    areaM2: area(site.polygon), evaluatedAt: '2026-12-05', knockouts: [], evidenceWarnings: [],
    nearest66: null, nearest154: null, nearestSupply: null, nearestLine: null, nearestDc: null,
    farmland: { state: 'unknown', areaM2: 0 }, earthworkLikely: false,
    categories: [{ id: 'regulation', weight: 10, score: 5, verdict: 'unknown', metrics: [{
      id: 'zoning', label: text('用途地域', 'Zoning'), value: text('不明', 'Unknown'), verdict: 'unknown', confidence: 'unknown',
      source: text('MLIT', 'MLIT'), sourceUrl: 'https://nlftp.mlit.go.jp/', retrievedAt: '2026-12-05', formula: text('', ''), detail: text('', ''),
    }] }],
  }
}
describe('site-specific inquiry work list', () => {
  it('opens the report with the project decision, five questions and a list of unknowns', () => {
    const evaluation = result()
    const html = renderToStaticMarkup(createElement(Report, {
      surveyState:{allLoading:false,roadLoading:false,failed:false,pending:[],retry() {}}, site, result: evaluation, assumptions: DEFAULTS, evidence: null, municipal: null,
      inquiries: {}, updateInquiry: () => true, onInquiry() {}, external: false, snapshot: null, lang: 'en', initialTab: 'report', onClose() {}, onChange() {},
    }))
    const [first, second] = html.split('<article class="report-page">').slice(1)
    expect(first.indexOf('report-summary')).toBeLessThan(first.indexOf('five-questions'))
    expect(first).toContain('<ul><li>Zoning</li></ul>')
    expect(first).not.toContain('data-metric-id')
    expect(second).toContain('data-metric-id="zoning"')
    expect(second).toContain('Retrieval date unavailable')
    expect(html.indexOf('report-summary')).toBeLessThan(html.indexOf('report-page survey-sheet'))
  })
  it('uses the requested IT load for the filing, including a target above the layout limit', () => {
    const evaluation = result()
    for (const targetMw of [5, evaluation.fit.itMw + 5]) {
      const a = { ...DEFAULTS, targetMw }
      const kw = targetMw * a.pue * 1000
      expect(demand(evaluation.fit, a).kw).toBe(kw)
      expect(formDraft(forms, { site, result: evaluation, assumptions: a, lang: 'en' }).rows.find(row => row.label === '契約電力')).toMatchObject({ status: 'filled', value: Math.round(kw) + ' kW' })
      const requested = demand(evaluation.fit, a).kva
      const record = { ...emptyRecord(), status: 'answered' as const, capacityKva: String(requested) }
      expect(shortSupply(record, requested)).toBeNull()
      expect(shortSupply({ ...record, capacityKva: '0' }, requested)?.en).toContain('Power short by ' + requested + ' kVA')
    }
  })
  it('keeps replies with a revised boundary and marks only earlier answers', () => {
    const record = { ...emptyRecord(), status: 'answered' as const, capacityKva: '100' }
    const saved = { site, inquiries: { utility: record } }
    expect(boundaryRecords(saved, site).utility.beforeBoundary).toBeUndefined()
    const revised = { ...site, polygon: rectangle([140.12, 35.8], 600, 410) }
    const newGeometry = { ...revised, id: 'parcel-new' }
    expect(revisedSite(site, newGeometry).parentSiteId).toBe(site.id)
    expect(revisedSite({ ...site, id: 'parcel-original' }, newGeometry).id).toBe('parcel-original')
    const reply = boundaryRecords(saved, revised).utility
    expect(reply).toMatchObject({ capacityKva: '100', beforeBoundary: true })
    expect(shortSupply(reply, 200)).toBeNull()
    expect(record).not.toHaveProperty('beforeBoundary')
  })
  it('qualifies unchecked capacity and headlines a smaller fit', () => {
    const evaluation = result()
    evaluation.existing = { state: 'unknown' } as Evaluation['existing']
    expect(capacityNote(evaluation, 'ja')).toContain('敷地内の道路・建物は未確認')
    evaluation.fit.targetFits = false
    expect(targetMiss(evaluation,DEFAULTS.targetMw,'en')).toContain('30 MW IT target exceeds')
    evaluation.fit.targetFits = true
    expect(targetMiss(evaluation,DEFAULTS.targetMw,'en')).toBe('')
    const answer = { ...emptyRecord(), status: 'answered' as const, capacityKva: '100' }
    const decision = projectDecision(evaluation, DEFAULTS, { utility: answer }, 'en')
    expect(decision.verdict).toBe('fail')
    expect(decision.label).toContain('Power short')
    expect(evaluation.verdict).toBe('pass')
  })
  it('derives the five statuses from screening and site replies', () => {
    const evaluation = result()
    const items = generateInquiries(site, evaluation, DEFAULTS)
    const questions = (records = {}) => fiveQuestions(evaluation, items, records, 'en', demand(evaluation.fit, DEFAULTS).kva)
    expect(questions().map(q => q.status)).toEqual(['unknown', 'unknown', 'partial', 'unknown', 'unknown'])
    const reply = { ...emptyRecord(), status: 'answered', answer: 'Site reply' }
    expect(questions({ development: reply })[3].detail).toContain(reply.answer)
    const rows = questions({ utility: { ...reply, capacityKva: '0' }, planning: reply, fiber: reply })
    expect(rows.map(q => q.status)).toEqual(['short', 'partial', 'partial', 'partial', 'known'])
    expect(rows[0].detail).toContain('offered 0 / required')
    expect(rows[3].open.map(i => i.id)).not.toContain('planning')
    expect(rows[3].open.map(i => i.id)).toContain('building')
    expect(rows[4].detail).toContain(reply.answer)
    expect(questions({ fiber: { ...emptyRecord(), status: 'answered' } })[4].status).toBe('unknown')
    expect(questions({ utility: { ...reply, contributionYen: '0' } })[0].status).toBe('partial')
  })
  it('does not call a site promising when power comes late or an office has refused', () => {
    const evaluation = result()
    const wanted = { ...DEFAULTS, supplyDate: '2029-04-01' }
    const kva = String(demand(evaluation.fit, wanted).kva + 1000)
    const utility = { ...emptyRecord(), status: 'answered' as const, capacityKva: kva, energizationDate: '2031-04-01' }
    const late = projectDecision(evaluation, wanted, { utility }, 'ja')
    expect(late.verdict).toBe('caution')
    expect(late.label).toBe('受電が希望より約24か月遅い · 回答 2031-04-01 / 希望 2029-04-01')
    expect(projectDecision(evaluation, wanted, { utility: { ...utility, energizationDate: '2029-03-31' } }, 'ja').verdict).toBe('pass')
    // No date asked for, or a reply from before the boundary changed: nothing to compare.
    expect(projectDecision(evaluation, DEFAULTS, { utility }, 'ja').verdict).toBe('pass')
    expect(lateSupply({ ...utility, beforeBoundary: true }, '2029-04-01')).toBeNull()
    const refused = projectDecision(evaluation, wanted, { utility, planning: { ...emptyRecord(), status: 'answered', answer: '建築できません', outcome: 'ng' } }, 'ja')
    expect(refused.verdict).toBe('fail')
    expect(refused.label).toContain('窓口が不可と回答（1件）')
    // The prefecture's refusal counts even while the municipality has not answered.
    expect(projectDecision(evaluation, wanted, { development: { ...emptyRecord(), prefecture: { outcome: 'ng', date: '', who: '', note: '' } } }, 'en').label).toBe('Refused by an office (1)')

    const items = generateInquiries(site, evaluation, wanted)
    const questions = (records = {}) => fiveQuestions(evaluation, items, records, 'ja', demand(evaluation.fit, wanted).kva, wanted.supplyDate)
    expect(questions({ utility })[0]).toMatchObject({ status: 'late', detail: late.label })
    const reply = { ...emptyRecord(), status: 'answered' as const, answer: '回答' }
    const fiber = items.find(i => i.id === 'fiber')!
    expect(questions({ fiber: { ...reply, outcome: 'conditional' } })[4].status).toBe('conditional')
    expect(questions({ fiber: { ...reply, outcome: 'ng' } })[4].status).toBe('refused')
    // One of several questions answered: the topic is only partly known and the rest stay open.
    expect(fiber.questions.length).toBeGreaterThan(1)
    const partly = { ...emptyRecord(), status: 'answered' as const, replies: [{ q: fiber.questions[0].ja, a: '引き込み可能' }] }
    expect(questions({ fiber: partly })[4]).toMatchObject({ status: 'partial', open: [fiber] })
    expect(questions({ fiber: partly })[4].detail).toContain('引き込み可能')
    expect(openQuestions(fiber.questions, partly)).toEqual(fiber.questions.slice(1))
    expect(remaining(fiber, partly).questions).toEqual(fiber.questions.slice(1))
    expect(remaining(fiber, reply)).toBe(fiber)
    expect(remaining(fiber, { ...partly, status: 'asked' })).toBe(fiber)
  })
  it('keeps each form in printed order and only fills supported fields', () => {
    const evaluation = result()
    for (const [area, form] of Object.entries(forms.utilities)) {
      const selectedSite = { ...site, id: 'parcel-test', utilityArea: area === 'occto' ? undefined : area as Site['utilityArea'] }
      const draft = formDraft(forms, { site: selectedSite, result: evaluation, assumptions: BASE_DEFAULTS, lang: 'ja' })
      expect(draft.rows.map(r => [r.section, r.label])).toEqual(form.fields.map(f => [f.section, f.label]))
      expect(draft.fallback).toBe(area === 'occto')
      if (draft.fallback || area === 'okinawa') {
        const lang = draft.fallback ? 'en' : 'ja'
        const html = renderToStaticMarkup(createElement(LoadedFormDraft, { data: forms, site: selectedSite, result: evaluation, assumptions: BASE_DEFAULTS, lang }))
        expect(html).toContain(draft.fallback ? fallbackNotice.en : '提出方法の記載なし')
      }
      if (area === 'okinawa') expect(draft.form.summary.method.ja).toBe('提出方法の記載なし')
      const contract = draft.rows.find(r => ['契約電力','高圧供給／契約電力'].includes(r.label))
      expect(contract?.status).toBe('indicative')
      expect(contract?.value).toContain(Math.round(evaluation.fit.itMw * BASE_DEFAULTS.pue * 1000) + ' kW · 仮')
      expect(draft.rows.filter(r => ['applicant','consent'].includes(r.category)).every(r => r.status === 'missing')).toBe(true)
      expect(draft.rows.find(r => r.label === '接続供給開始希望日')?.status).toBe('missing')
      expect(draft.rows.some(r => r.value.includes('35.80000, 140.12000 · 住所は要記入'))).toBe(true)
    }
    const { rows } = formDraft(forms, { site: { ...site, addressText: 'Site address' }, result: evaluation, assumptions: { ...DEFAULTS, supplyDate: '2028-04-01' }, lang: 'en' })
    for (const value of ['Site address', '2028-04-01', '66 kV · Indicative']) expect(rows.map(r => r.value)).toContain(value)
    expect(exportRows(rows, 'tsv')).toContain('接続供給開始希望日\t2028-04-01')
    expect(exportRows([{ label: '名称', value: 'A, "B"' }], 'csv')).toBe('"名称","A, ""B"""')
  })
  it('bundles public data free of contact details and machine paths', () => {
    const normalized = formsSource.normalize('NFKC')
    expect(normalized).not.toMatch(/@|(?:\+81[- ]?|\b0)\(?\d{1,4}\)?[- ]?\d{1,4}[- ]\d{4}\b|\b0\d{9,10}\b/)
    // Kyushu's official HTTPS URLs contain /var/. Check filesystem paths separately.
    expect(normalized.replace(/https?:\/\/[^\s"]+/g, '')).not.toMatch(/localPath|file:\/\/|\/(?:private|tmp|Users|home|var)\/|[A-Z]:\\/i)
    expect(Object.values(forms.utilities).every(f => f.files.every(file => 'readStatus' in file))).toBe(true)
  })
  it('includes pole tags by line and asks for the missing tag without changing official fields', () => {
    const candidate = { ...site, powerAnswer: { lines: 2 as const, capacityKw: 2400 }, poleNumbers: { line1: 'A-1' } }
    const props = { site: candidate, result: result(), assumptions: BASE_DEFAULTS, lang: 'en' as const }
    const { rows, supplement } = formDraft(forms, props)
    expect([...rows, ...supplement]).toEqual(expect.arrayContaining([
      expect.objectContaining({ value: 'A-1', status: 'filled' }),
      { label: 'Pole number (line 2)', value: 'Check the pole tag on site or in street imagery.', status: 'missing' },
    ]))
    expect(supplement.find(row => row.label === 'Utility answer on file (reference)')?.value).toContain('2,400 kW')
    expect(consultationDraft(candidate, props.result, BASE_DEFAULTS, 'en', null, false)).toContain('Please reconfirm whether the previously offered capacity')
    expect(generateInquiries(candidate, props.result, BASE_DEFAULTS).find(item => item.id === 'utility')?.answerOnFile?.en).toBe('Answer on file — reconfirm')
  })
  it('produces a carrier inquiry', () => {
    const evaluation = result()
    const fiber = generateInquiries(site, evaluation, DEFAULTS, municipal).find(i => i.id === 'fiber')
    expect(fiber?.office).toEqual(text('通信事業者', 'Carrier'))
    expect(fiber?.official).toBeUndefined()
    expect(fiber?.questions).toHaveLength(3)
    expect(utilitySources('kansai').regional?.guide).toBe('https://www.kansai-td.co.jp/application/consignment/low-pressure-supply-side.html')
  })
  it('orders next actions by knockout, utility need, zoning coverage and remaining inquiries', () => {
    const evaluation = result()
    expect(nextActions(evaluation, [], false, true)).toEqual(['short', 'parcel', 'report'])
    const pending = ['fire', 'planning', 'utility']
    expect(nextActions(evaluation, pending)).toEqual(['parcel', 'draft', 'planning', 'contact', 'report'])
    evaluation.categories[0].metrics[0].knownFraction = 0.7
    expect(nextActions(evaluation, pending)).toEqual(['parcel', 'draft', 'contact', 'report'])
    evaluation.knockouts = [{ ...text('住居専用', 'Residential'), code: 'residential' }]
    expect(nextActions(evaluation, pending)).toEqual(['parcel', 'planning', 'draft', 'contact', 'report'])
    evaluation.knockouts[0].code = 'flood'
    expect(nextActions(evaluation, pending)).toEqual(['parcel', 'blocker', 'draft', 'contact'])
    evaluation.categories[0].metrics[0].knownFraction = 0.2
    expect(nextActions(evaluation, pending)).toEqual(['parcel', 'blocker', 'draft', 'planning', 'contact'])
    evaluation.knockouts = []
    evaluation.categories[0].metrics[0].knownFraction = 0.7
    evaluation.fit.itMw = 0
    expect(nextActions(evaluation, pending)).toEqual(['parcel', 'contact', 'report'])
    expect(nextActions(evaluation, [])).toEqual(['parcel', 'report', 'done'])
  })
  it('uses exact researched Inzai offices, articles and genuine site values without invented contacts', () => {
    const evaluation = result(), items = generateInquiries(site, evaluation, DEFAULTS, municipal)
    const fire = items.find(i => i.id === 'fire')!
    expect(fire.official?.division).toBe('予防課 建築設備係')
    expect(fire.official?.phone).toBe('0476-46-9974')
    expect(fire.rules.some(r => r.sources.some(s => s.section.includes('第13条')))).toBe(true)
    for (const unsupported of ['fire-21', 'development-R28', 'utilities-M03']) {
      expect(municipal.rules.map(rule => rule.id)).not.toContain(unsupported)
    }
    expect(municipal.rules.every(rule => rule.excerpt.en && rule.sources.every(s => s.retrievedAt === '2026-12-05'))).toBe(true)
    for (const lang of ['ja', 'en'] as const) {
      const draft = inquiryDraft(fire, site, evaluation, DEFAULTS, lang)
      expect(draft).toContain(evaluation.areaM2.toFixed(0))
      expect(draft).toContain(String(DEFAULTS.targetMw))
      expect(draft).not.toContain(String(Math.ceil(DEFAULTS.targetMw * DEFAULTS.pue * 1000 / DEFAULTS.powerFactor)))
      expect(draft).toContain(site.location[lang])
      expect(inquiryDraft(fire, site, evaluation, DEFAULTS, lang, true)).not.toEqual(draft)
    }
    const generic = generateInquiries({ ...site, id: 'parcel-test', location: text('所在地未確認', 'Location unknown') }, evaluation, DEFAULTS, municipal)
    expect(generic.every(i => !i.official && i.rules.length === 0)).toBe(true)
    expect(inquiryProgress(items, { fire: { ...emptyRecord(), status: 'answered', answer: 'Demo answer.', comparison: 'new_info' }, fuel: { ...emptyRecord(), status: 'asked' } }, 'en')).toBe(`1 of ${items.length} answered`)
  })
  it('addresses both local offices and checks land designations for every site', () => {
    const evaluation = result()
    evaluation.farmland = { state: 'detected', areaM2: 0 }
    for (const data of [municipal, null]) {
      const items = generateInquiries(site, evaluation, DEFAULTS, data)
      expect(items.map(item => item.id)).toEqual(inquiryIds(evaluation, DEFAULTS))
      for (const [id, roles] of [
        ['ordinance', ['city planning', 'natural environment']],
        ['farmland', ['agricultural committee', 'agricultural promotion']],
        ['forest', ['forestry']],
      ] as const) {
        const item = items.find(item => item.id === id)!
        for (const role of roles) expect(item.office.en.toLowerCase()).toContain(role)
        for (const value of [item.topic, item.office, item.why, ...item.questions]) {
          expect(value.ja).toMatch(/[ぁ-龯]/)
          expect(value.en).toMatch(/[a-z]/i)
        }
      }
      if (data) {
        expect(items.find(i => i.id === 'ordinance')?.relatedOffices?.[0].id).toBe('development-O15')
        expect(items.find(i => i.id === 'farmland')?.relatedOffices?.[0].id).toBe('development-O12')
      }
    }
  })
  it('offers regional sources for all ten utilities and national lists for unknown sites', () => {
    const regions = Object.keys(regionalSources) as (keyof typeof regionalSources)[]
    expect(regions).toHaveLength(10)
    for (const utilityArea of regions) {
      const sources = utilitySources(utilityRegion({ ...site, utilityArea }))
      expect(sources.regional).toEqual(regionalSources[utilityArea])
      expect(sources.regional?.guide).toMatch(/^https:/)
      expect(sources.regional?.demand).toMatch(/^https:/)
      expect(sources.regional?.generation).toMatch(/^https:/)
    }
    expect(utilityRegion(site)).toBe('kanto')
    const unknown = utilitySources(utilityRegion({ ...site, id: 'parcel-new' }))
    expect(unknown.regional).toBeUndefined()
    expect(Object.values(unknown.nationwide)).toHaveLength(2)
  })
  it('keeps each office call short and uses the same spoken questions for the agent', () => {
    const evaluation = { ...result(), earthworkLikely: true }
    const located = { ...site, reverseLocality: '鹿黒南 (12231)' }
    const items = generateInquiries(located, evaluation, DEFAULTS, municipal)
    expect(items).toHaveLength(18)
    for (const item of items) {
      for (const lang of ['ja', 'en'] as const) {
        const phone = inquiryDraft(item, located, evaluation, DEFAULTS, lang, true)
        const request = inquiryCallRequest(item, located, evaluation, lang)
        const questions = request.questions.map(q => q.text)
        const [greeting, ...rest] = phone.split('\n')
        expect(greeting).not.toContain('AI')
        expect(request.site.greeting).toContain('AI')
        expect(rest).toEqual([request.site.purpose, ...questions, request.site.closing])
        expect(request.site.purpose).toContain(lang === 'ja' ? '鹿黒南' : 'Kaguro-minami')
        expect(questions.length).toBeLessThanOrEqual(3)
        for (const question of questions) {
          expect(lang === 'ja' ? question.length : question.split(/\s+/).length).toBeLessThanOrEqual(lang === 'ja' ? 35 : 12)
        }
        expect(phone).not.toMatch(/12231|kVA|kWh|[()/（）／]/i)
        const agentScript = [request.site.greeting, ...rest].join('\n')
        expect(lang === 'ja' ? agentScript.length : agentScript.split(/\s+/).length).toBeLessThanOrEqual(lang === 'ja' ? 220 : 90)
      }
    }
  })
  it('generates water, grading and agricultural inquiries from actual flags / cooling rather than site ID', () => {
    const evaluation = result()
    expect(generateInquiries(site, evaluation, DEFAULTS).some(i => i.id === 'water')).toBe(true)
    expect(generateInquiries(site, evaluation, { ...DEFAULTS, coolingType: 'air' }).some(i => i.id === 'water')).toBe(false)
    expect(generateInquiries(site, evaluation, DEFAULTS).some(i => i.id === 'earthwork')).toBe(false)
    const changed = { ...evaluation, earthworkLikely: true, farmland: { state: 'detected' as const, areaM2: 2000 } }
    const items = generateInquiries(site, changed, DEFAULTS)
    expect(items.find(i => i.id === 'earthwork')).toBeDefined()
    expect(items.find(i => i.id === 'farmland')?.why.en).toContain('2000')
    const utility = items.find(i => i.id === 'utility')!
    expect(utility.why.en).toContain('generation-side')
    expect(utility.questions[0].en).toContain('contribution charge')
  })

  it('keeps an untagged answer as a draft and confirms it only once classified', () => {
    const date = '2026-12-05'
    const draft = updateReply({ ...emptyRecord(), status: 'asked' }, { answer: 'Demo reply' }, date)
    expect(draft.status).toBe('asked')
    expect(hasRecordedAnswer(draft)).toBe(false)
    const classified = updateReply(draft, { comparison: 'differs' }, date)
    expect(classified.status).toBe('asked')
    const recorded = updateReply(classified,{status:'answered'},date)
    // Asked on the 1st, answered on the 14th: both days are kept unless the user sets the answer date.
    const sent = { ...emptyRecord(), status: 'asked' as const, date: '2026-12-01' }
    expect(updateReply(sent, { status: 'answered', date: sent.date }, '2026-12-14')).toMatchObject({ askedDate: '2026-12-01', date: '2026-12-14' })
    expect(updateReply(sent, { status: 'answered', date: '2026-12-10' }, '2026-12-14')).toMatchObject({ askedDate: '2026-12-01', date: '2026-12-10' })
    const partly = updateReply(sent, { status: 'answered', replies: [{ q: 'A', a: 'yes' }] }, '2026-12-14')
    expect(updateReply(partly, { reason: 'x' }, '2026-12-20').date).toBe('2026-12-14')
    // More of the reply after a follow-up closes the follow-up and dates the reply.
    expect(updateReply({ ...partly, reAskedAt: '2026-12-15T00:00:00Z' }, { replies: [{ q: 'A', a: 'yes' }, { q: 'B', a: 'no' }] }, '2026-12-20')).toMatchObject({ reAskedAt: undefined, date: '2026-12-20', askedDate: '2026-12-01' })
    expect(updateReply(recorded,{status:'asked'},date).status).toBe('asked')
    expect(recorded).toMatchObject({ status: 'answered', comparison: 'differs', date })
    expect(hasRecordedAnswer(recorded)).toBe(true)
  })

  it('keeps packet facts scoped to the office and distinguishes unknown quantities from measured zero', () => {
    const evaluation = result()
    const items = generateInquiries(site, evaluation, DEFAULTS, municipal)
    const fire = stakeholderPacketText(stakeholderPacket(items.find(item => item.id === 'fire')!, site, evaluation, DEFAULTS, 'en'))
    expect(fire).toContain('Battery: Not entered — confirm')
    expect(fire).toContain('Concept layout')
    expect(fire).not.toContain('Requested receiving capacity')
    const utility = stakeholderPacketText(stakeholderPacket(items.find(item => item.id === 'utility')!, site, evaluation, { ...DEFAULTS, supplyDate: '2028-04-01' }, 'en'))
    expect(utility).toContain('Requested energization date: 2028-04-01')
    expect(utility).toContain('No candidate in the available map data')
    expect(utility).toContain('OpenStreetMap candidates only')
    expect(utility).not.toContain('Assumed battery separation')
  })
})
describe('generic modular fit and fire separation', () => {
  const modular: Assumptions = { ...DEFAULTS, facilityType: 'container', minAreaHa: .05, targetMw: 1 }
  it('fits real Inzai narrow hall allocations instead of losing all modules to doubled perimeter aisles', () => {
    const samples: { id: string; rings: number[][][] }[] = JSON.parse(readFileSync(new URL('../../public/data/samples.json', import.meta.url), 'utf8'))
    const parcel = polygon(samples.find(sample => sample.id === 'inzai-upland')!.rings)
    const fit = createTestFit(parcel, modular)
    expect(fit.moduleCount).toBeGreaterThan(0)
    expect(fit.itMw).toBeCloseTo(fit.moduleCount! * .25)
    expect(validateLayout(parcel, modular, fit.features)).toBeUndefined()
    const edited = { ...fit.features, features: fit.features.features.filter(feature => feature.properties.role !== 'hall' || feature !== fit.features.features.find(f => f.properties.role === 'hall')) }
    const restored = createTestFit(parcel, modular, undefined, undefined, {}, { option: 'A', rotation: 0, edited: true, features: edited })
    expect(restored.edited).toBe(true)
    expect(restored.moduleCount).toBe(fit.moduleCount! - 1)
  })
  it('fits whole vendor-replaceable modules into a concave parcel with roads, plant and clearances', () => {
    const p = site.polygon.geometry.coordinates[0], x = (p[0][0] + p[1][0]) / 2, y = (p[0][1] + p[3][1]) / 2
    const irregular = polygon([[p[0], p[1], [p[1][0], y], [x, y], [x, p[2][1]], p[3], p[0]]])
    const fit = createTestFit(irregular, modular)
    expect(fit.moduleCount).toBeGreaterThan(0)
    expect(fit.itMw).toBeCloseTo(fit.moduleCount! * modular.modules[0].itKw / 1000)
    expect(fit.features.features.every(f => booleanWithin(f, irregular))).toBe(true)
    expect(validateLayout(irregular, modular, fit.features)).toBeUndefined()
    const halls = fit.features.features.filter(f => f.properties.role === 'hall')
    expect(halls.every(f => Math.abs(area(f) - modular.modules[0].lengthM * modular.modules[0].widthM) < .1)).toBe(true)
    expect(fit.floorAreaM2).toBeCloseTo(fit.hallFootprintM2)
    const largeClearance = { ...modular, modules: modular.modules.map(m => ({ ...m, clearanceM: 50 })) }
    expect(createTestFit(irregular, largeClearance).moduleCount ?? 0).toBeLessThan(fit.moduleCount!)
  })
  it('shows independent battery / fuel geometry and rejects separation violations during edits and regeneration', () => {
    const fit = createTestFit(site.polygon, DEFAULTS)
    expect(fit.features.features.some(f => f.properties.role === 'battery')).toBe(true)
    expect(fit.features.features.some(f => f.properties.role === 'fuel')).toBe(true)
    expect(separationBands(fit.features, DEFAULTS).features).toHaveLength(2)
    const impossible = { ...DEFAULTS, batteryBuildingM: 50 }
    const tight = rectangle([140.12, 35.8], 280, 220)
    const tightFit = createTestFit(tight, DEFAULTS)
    expect(validateLayout(tight, impossible, tightFit.features)?.en).toContain('separation')
    expect(createTestFit(tight, impossible).itMw).toBe(0)
    const hall = fit.features.features.find(f => f.properties.role === 'hall')!
    expect(editLayout(site.polygon, DEFAULTS, fit, { type: 'move', id: 'battery-0', to: hall.geometry.coordinates[0][0] }).reason).toBeDefined()
    expect(createTestFit(site.polygon, { ...DEFAULTS, facilityType: 'small', targetMw: 3 }).itMw).toBeLessThanOrEqual(5)
  })
})

describe('unstated target', () => {
  it('does not treat the default target as the user\'s target', () => {
    const evaluation = result(BASE_DEFAULTS)
    expect(demand(evaluation.fit, BASE_DEFAULTS).stated).toBe(false)
    expect(demand(evaluation.fit, BASE_DEFAULTS).itMw).toBe(evaluation.fit.itMw)
    expect(projectDecision({ ...evaluation, fit: { ...evaluation.fit, targetFits: false } }, BASE_DEFAULTS, undefined, 'en').label).not.toContain('30 MW IT target exceeds')
    expect(projectDecision({ ...evaluation, fit: { ...evaluation.fit, targetFits: false } }, { ...BASE_DEFAULTS, targetStated: true }, undefined, 'en').label).toContain('MW IT target exceeds')
  })
})

it('keeps partial localities and zero layout demand provisional in the form and identifies the site in the draft', () => {
  const parcel = {...site, reverseLocality:'草深 (12231)', lotText:'1-2'}
  const evaluation = result()
  const noFit = {...evaluation, fit:{...evaluation.fit, itMw:0, moduleCount:0}}
  const fields = formDraft(forms, {site:parcel, result:noFit, assumptions:BASE_DEFAULTS, lang:'ja'}).rows
  expect(fields.find(row => row.label.includes('需要場所'))).toMatchObject({status:'indicative',value:'千葉県印西市草深 · 住所は要記入'})
  expect(fields.find(row => row.label === '契約電力')).toMatchObject({status:'missing'})
  const item = generateInquiries(parcel, noFit, BASE_DEFAULTS).find(item => item.id === 'utility')!
  const message = inquiryDraft(item, {...parcel, addressText:'入力した住所'}, noFit, BASE_DEFAULTS, 'ja')
  expect(message).toContain('供給側接続事前検討（需要設備の受電）についてのご相談')
  expect(message).toContain(parcel.name.ja)
  expect(message).toContain('入力した住所 1-2')
  expect(message).not.toMatch(/12231|0コンテナ|未入力(?:kWh|L)|^ 敷地：/m)
})

it('uses a typed municipality in municipal mail and omits zero or mismatched equipment scenarios', () => {
  const parcel = {...site,id:'parcel-test',addressText:'山川県北郡東町大字中田切',location:text('所在地未確認','Location unverified')}
  const base = result()
  const zero = {...base,fit:{...base.fit,itMw:0,floorAreaM2:0,features:{...base.fit.features,features:[]}}}
  const items = generateInquiries(parcel,zero,BASE_DEFAULTS)
  expect(items.find(i => i.id === 'planning')?.office.ja).toBe('東町 都市計画担当')
  expect(items.find(i => i.id === 'forest')?.office.ja).toBe('森林担当（県または市町村）')
  for (const item of items) {
    const message = inquiryDraft(item,parcel,zero,BASE_DEFAULTS,'ja')
    expect(message).toContain('規模は未定')
    expect(message).not.toMatch(/IT 0\.00 MW|希望受電：0kVA|0\.00MWの水冷計画|概念延床.*0m²|候補は難しい判定/)
  }
  const utility = items.find(i => i.id === 'utility')!
  expect(inquiryDraft(utility,parcel,zero,BASE_DEFAULTS,'en')).not.toContain('Municipal')
  expect(inquiryDraft(utility,parcel,zero,BASE_DEFAULTS,'ja')).toContain('受電できる容量の目安と時期')
  const target = {...BASE_DEFAULTS,targetStated:true,targetMw:30}
  const smaller = {...base,fit:{...base.fit,itMw:5}}
  const draft = inquiryDraft(generateInquiries(parcel,smaller,target).find(i => i.id === 'utility')!,parcel,smaller,target,'ja')
  expect(draft).toContain('希望IT 30 MW')
  expect(draft).not.toContain('配置上の上限')
  expect(draft).not.toContain('台（変圧器）')
})

it('keeps filename-only addresses provisional and limits receiving details to the utility', () => {
  const imported = {...site,addressText:'東町中原字南',addressFromFile:true,lotText:'4筆',reverseLocality:'山川県東町中原'}
  const evaluation = result()
  const row = formDraft(forms,{site:imported,result:evaluation,assumptions:DEFAULTS,lang:'ja'}).rows.find(r=>r.label.includes('需要場所'))
  expect(row).toMatchObject({status:'indicative',value:'山川県東町中原字南 4筆 · 住所は要記入'})
  const scenario = {...DEFAULTS,facilityType:'campus' as const,coolingType:'water' as const}
  const items = generateInquiries(imported,evaluation,scenario)
  for (const id of ['planning','utility','water']) {
    const draft = inquiryDraft(items.find(i=>i.id === id)!,imported,evaluation,scenario,'ja')
    expect(draft.includes('希望受電時期')).toBe(id === 'utility')
    expect(draft).not.toMatch(/該当理由|配置上の上限|用途地域不明100/)
  }
})

it('asks the farmland offices about the mapped designation without a percentage in the draft',()=>{
  const evaluation=result()
  evaluation.landUse={state:'ready',layers:{6:{share:.8,years:['2002'],names:[]}}}
  const item=generateInquiries(site,evaluation,DEFAULTS).find(row=>row.id==='farmland')!
  for (const phone of [false,true]) {
    const draft=inquiryDraft(item,site,evaluation,DEFAULTS,'ja',phone)
    expect(draft).toContain('公開されている概略図（2002年度時点）では農用地区域に入っているように見えます')
    for (const question of ['除外','受付時期','許可区分']) expect(draft).toContain(question)
    expect(draft).not.toContain('%')
  }
})

it('carries the resolved offices through all 15 rows and the survey form', () => {
  const evaluation = {...result(), landUse:{state:'ready' as const,layers:{}}}
  const town = {...site,id:'parcel-test',addressText:'山川県北郡東町大字中田切'}
  for (const [parcel, farm, landscape] of [
    [site,'印西市役所 農業委員会事務局農地係・印西市役所 環境経済部農政課農政係','印西市役所 都市建設部都市計画課計画係・印西市役所 環境経済部環境保全課指導係'],
    [town,'東町 農業委員会・東町 農業振興担当','東町 都市計画担当・東町 自然環境担当'],
  ] as const) {
    const items = generateInquiries(parcel,evaluation,DEFAULTS,municipal)
    const rows = deliverableRows(parcel,evaluation,{},{items},'ja')
    expect(rows).toHaveLength(15)
    expect(rows[2].askWho).toBe(farm)
    expect(rows[7].askWho).toBe(landscape)
    for (const row of rows) expect(row.askWho).toBe(items.find(i=>i.id===row.inquiryId)?.office.ja)
    expect(surveyForm(rows,'ja').rows[2][5]).toBe('公開データ（窓口未確認）')
  }
})
