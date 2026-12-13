import { evaluateOcean } from './ocean'
import { evaluate } from './evaluate'
import { VERDICTS } from '../i18n'
import { receivingVoltageMin, receivingVoltages } from './layout'
import { hasRecordedUtilityValues, overallOutcome } from './inquiryAnswers'
import { text, type Assumptions, type Evaluation, type InquiryRecord, type InquiryRecords, type Lang, type Site, type Evidence, type LayoutInput, type Assets, type UtilityArea } from '../types'

export function evaluateSite(site: Pick<Site, 'id' | 'ocean' | 'polygon'>, a: Assumptions, evidence: Evidence, layout?: LayoutInput, roads?: Assets) {
  // Old saved custom parcels could carry an ocean flag inferred from elevation.
  return site.ocean && !site.id.startsWith('parcel-') ? evaluateOcean(site.polygon, a, evidence) : evaluate(site.polygon, a, evidence, layout, roads)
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
  const required = demand(r.fit, a).kva
  const short = shortSupply(record, required)?.[lang]
  const late = lateSupply(record, a.supplyDate)?.[lang]
  const refused = refusedTopics(records ?? {}).length
  const miss = targetMiss(r,a.targetStated ? a.targetMw : undefined,lang)
  const verdict = short || miss || refused ? 'fail' : late && r.verdict === 'pass' ? 'caution' : r.verdict
  const label = [miss, short, late, refused && text(`窓口が不可と回答（${refused}件）`, `Refused by an office (${refused})`)[lang]].filter(Boolean).join(' · ') || VERDICTS[r.verdict][lang]
  return { required, short, late, refused, verdict, label }
}
