import { evaluateOcean } from './ocean'
import { evaluate, type PreliminaryScreen } from './evaluate'
import { VERDICTS } from '../i18n'
import { receivingVoltageMin, receivingVoltages } from './layout'
import { hasRecordedUtilityValues, overallOutcome } from './inquiryAnswers'
import { answerAge, answerOnFile, powerAnswerLabel, powerAnswerValues, separationTitle } from './powerAnswer'
import { residenceSeparation } from './residenceSeparation'
import { text, type Assumptions, type Evaluation, type InquiryRecord, type InquiryRecords, type Lang, type Site, type Evidence, type LayoutInput, type Assets, type UtilityArea } from '../types'

export function evaluateSite(site: Pick<Site, 'id' | 'ocean' | 'polygon' | 'powerAnswer'>, a: Assumptions, evidence: Evidence, layout?: LayoutInput, roads?: Assets, screen?: PreliminaryScreen): Evaluation {
  // Old saved custom parcels could carry an ocean flag inferred from elevation.
  if (site.ocean && !site.id.startsWith('parcel-')) return evaluateOcean(site.polygon, a, evidence)
  const result = evaluate(site.polygon, a, evidence, layout, roads, screen)
  const answer = site.powerAnswer
  if (answer) {
    result.powerAnswer = answer
    const metric = result.categories.find(c => c.id === 'power')?.metrics.find(m => m.id === 'gridCapacity')
    if (metric) Object.assign(metric, {
      value: text(powerAnswerValues(answer, 'ja'), powerAnswerValues(answer, 'en')),
      detail: answerOnFile, source: text(powerAnswerLabel(answer, 'ja'), powerAnswerLabel(answer, 'en')), sourceUrl: '', retrievedAt: '',
    })
  }
  if (a.residenceSeparationM) result.separation = residenceSeparation(site.polygon, a.residenceSeparationM, evidence)
  return result
}

export function demand(fit: Evaluation['fit'], a: Assumptions, area?: UtilityArea) {
  const itMw = a.targetStated && a.targetMw > 0 ? a.targetMw : Number.isFinite(fit.itMw) ? Math.max(0,fit.itMw) : 0
  const kw = itMw * a.pue * 1000
  const minimum = receivingVoltageMin(kw)
  const regional = receivingVoltages(kw, area)
  // Quote the indicative demand class when the regional guide lists alternatives.
  const guide = area && regional.length === 1 ? regional[0] : minimum
  let voltage = guide > 0 ? guide/1000+' kV' : '—'
  if (!area && minimum === receivingVoltageMin(fit.supplyKw) && !fit.voltage.includes('/')) voltage = fit.voltage
  return { itMw, kw, kva: Math.ceil(kw / a.powerFactor), voltage, stated: !!a.targetStated && a.targetMw > 0 }
}

export function offeredKva(record?: InquiryRecord) {
  if (!record || record.beforeBoundary || !hasRecordedUtilityValues(record)) return null
  const raw = record.capacityKva.trim()
  const value = Number(raw)
  return raw !== '' && Number.isFinite(value) && value >= 0 ? value : null
}

export function shortSupply(record: InquiryRecord | undefined, required: number) {
  const offered = offeredKva(record)
  if (offered === null || offered >= required) return null
  const gap = Number((required - offered).toPrecision(12))
  return text(`${gap} kVA不足 · 回答 ${offered} / 必要 ${required} kVA`, `Power short by ${gap} kVA · offered ${offered} / required ${required} kVA`)
}

/** The utility's date is later than the one the project asked for. Both come from date fields (YYYY-MM-DD). */
export function lateSupply(record: InquiryRecord | undefined, wanted: string) {
  const replied = record && !record.beforeBoundary && hasRecordedUtilityValues(record) ? record.energizationDate : ''
  if (!wanted || !replied || replied <= wanted) return null
  const months = Math.max(1, (Number(replied.slice(0, 4)) - Number(wanted.slice(0, 4))) * 12 + Number(replied.slice(5, 7)) - Number(wanted.slice(5, 7)))
  return text(`受電が希望より約${months}か月遅い · 回答 ${replied} / 希望 ${wanted}`, `Power about ${months} months later than requested · replied ${replied} / requested ${wanted}`)
}

/** Topics an office has refused, for the current boundary. */
export const refusedTopics = (records: InquiryRecords) => Object.keys(records).filter(id => overallOutcome(id, records[id]) === 'ng')

export function capacityNote(r: Evaluation | null | undefined, lang: Lang) {
  return r && !r.ocean && r.existing?.state !== 'known' ? text('仮の容量 · 敷地内の道路・建物は未確認', 'Provisional capacity · roads and buildings on site were not checked')[lang] : ''
}

export function targetMiss(r: Evaluation, target: number | undefined, lang: Lang) {
  if (!target || r.fit.targetFits !== false) return ''
  const limit = r.fit.itMw.toFixed(1)
  return text(`希望の IT ${target} MW は入りません（配置の上限 ${limit} MW）`, `The ${target} MW IT target exceeds the layout limit of ${limit} MW`)[lang]
}

export function fittingTarget(r: Evaluation, a: Assumptions, lang: Lang) {
  return a.targetStated && r.fit.targetFits ? text(`希望の IT ${a.targetMw} MW は入ります（配置の上限 ${r.fit.itMw.toFixed(1)} MW）`, `The ${a.targetMw} MW IT target fits (layout limit ${r.fit.itMw.toFixed(1)} MW)`)[lang] : ''
}

/**
 * The screening verdict corrected by what offices have said: too little power, a refusal or a target that
 * does not fit make the site unsuitable; power that arrives late is never better than conditional.
 */
export function projectDecision(r: Evaluation, a: Assumptions, records: InquiryRecords | undefined, lang: Lang) {
  const record = records?.utility
  const { kva: required, kw } = demand(r.fit, a)
  const answer = r.powerAnswer
  const age = answer && answerAge(answer.answeredOn, a.powerAnswerMaxMonths)
  const importedCurrent = answer && !answer.beforeBoundary && age && age.months !== null && !age.stale
  const recordedCapacity = offeredKva(record)
  const recordedDate = record && hasRecordedUtilityValues(record) && !record.beforeBoundary && record.energizationDate
  const confirmationNeeded = answer && ((recordedCapacity === null && (!importedCurrent || answer.capacityKw == null)) || (!recordedDate && (!importedCurrent || !answer.energizationDate)))
  const short = shortSupply(record, required)?.[lang] || (recordedCapacity === null && importedCurrent && a.targetStated && answer.capacityKw != null && answer.capacityKw < kw
    ? text(`回答容量 ${answer.capacityKw} kW は希望受電 ${Math.round(kw)} kW に不足`, `Offered ${answer.capacityKw} kW is below requested ${Math.round(kw)} kW`)[lang] : undefined)
  const offeredDate = answer?.energizationDate
  // A month-only reply is certainly late only if its whole month is later than the requested date.
  const late = lateSupply(record, a.supplyDate)?.[lang] || (importedCurrent && !recordedDate
    && a.supplyDate && offeredDate && offeredDate > a.supplyDate
    ? text(`回答の受電時期 ${offeredDate} は希望 ${a.supplyDate} より遅い`, `Offered energization ${offeredDate} is later than requested ${a.supplyDate}`)[lang] : undefined)
  const refused = refusedTopics(records ?? {}).length
  const miss = targetMiss(r,a.targetStated ? a.targetMw : undefined,lang)
  const separationFailed = r.separation?.verdict === 'fail'
  const verdict = short || miss || refused || separationFailed ? 'fail' : (late || confirmationNeeded || r.separation?.verdict === 'unknown') && r.verdict === 'pass' ? 'caution' : r.verdict
  const label = [miss, short, late, separationFailed && separationTitle[lang], refused && text(`窓口が不可と回答（${refused}件）`, `Refused by an office (${refused})`)[lang]].filter(Boolean).join(' · ') || VERDICTS[verdict][lang]
  return { required, short, late, refused, verdict, label }
}
