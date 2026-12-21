import { lateSupply, offeredKva, shortSupply } from './project'
import { text, type Evaluation, type InquiryRecords, type Lang, type Text } from '../types'
import type { Inquiry } from './inquiries'
import { answerText, BEFORE_BOUNDARY, hasRecordedAnswer, openQuestions, overallOutcome } from './inquiryAnswers'
import { answerOnFile } from './powerAnswer'

export const levels = { short: text('不足', 'Short'), late: text('希望時期との不一致', 'Too late'), refused: text('不可の回答', 'Refused'), conditional: text('条件付き', 'Conditional'), known: text('確認済み', 'Known'), partial: text('一部確認済み', 'Partial'), unknown: text('未確認', 'Not yet') }
export function fiveQuestions(result: Evaluation, items: Inquiry[], records: InquiryRecords, lang: Lang, required: number, wanted = '') {
  const metrics = result.categories.flatMap(c => c.metrics)
  const metric = (id: string) => metrics.find(m => m.id === id)
  const complete = (id: string) => {
    const r = records[id]
    if (!r || r.beforeBoundary || !hasRecordedAnswer(r)) return false
    if (openQuestions(items.find(i => i.id === id)?.questions ?? [], r).length) return false
    return id === 'utility' ? offeredKva(r) !== null : !!(r.answer.trim() || r.replies?.length)
  }
  const row = (title: Text, group: Inquiry[], screened: boolean, detail: string) => {
    const open = group.filter(i => !complete(i.id))
    const outcomes = group.map(i => overallOutcome(i.id, records[i.id]))
    const status: keyof typeof levels = outcomes.includes('ng') ? 'refused'
      : group.length && !open.length ? outcomes.includes('conditional') ? 'conditional' : 'known'
      : screened || group.some(i => hasRecordedAnswer(records[i.id])) ? 'partial' : 'unknown'
    return { title, status: status as keyof typeof levels, next: (open[0] ?? group[0])?.office[lang], detail, open }
  }
  const group = (...ids: string[]) => items.filter(i => ids.includes(i.id))
  const zoning = metric('zoning')
  const fiberMetric = metric('fiber')
  const reply = (id: string) => {
    const record = records[id]
    if (!record || !hasRecordedAnswer(record) || !answerText(record)) return ''
    const label = record.beforeBoundary ? BEFORE_BOUNDARY : text('記録した回答', 'Recorded reply')
    return label[lang] + ' · ' + answerText(record)
  }
  const environmental = group('forest', 'farmland', 'ordinance', 'earthwork')
  const permits = items.filter(i => !['utility', 'fiber'].includes(i.id))
  const power = records.utility
  const flags = result.categories.find(c => c.id === 'hazards')?.metrics
    .filter(m => m.verdict === 'fail' || m.verdict === 'caution')
    .map(m => m.label[lang] + ' · ' + m.value[lang]) ?? []
  const hazard = row(text('環境・災害の制約', 'Environmental and hazard limits'), environmental,
    result.hazardCompleteness > 0 || result.farmland?.state === 'detected',
    [text('災害データの確認率', 'Hazard data coverage')[lang] + ' ' + result.hazardCompleteness + '%', ...flags].join(' · '))
  if ((hazard.status === 'known' || hazard.status === 'conditional') && result.hazardCompleteness < 100) hazard.status = 'partial'
  const permitting = row(text('許認可手続き・所要期間', 'Permit steps and timing'), permits, false, '')
  const openInquiries = items.filter(item => !complete(item.id))
  permitting.detail = openInquiries.length ? text('未確認の照会', 'Open inquiries')[lang] + ' · ' + openInquiries.map(i => i.topic[lang]).join(' / ')
    : text('各窓口の回答で手順と時期を確認してください。', 'Check the recorded replies for steps and timing.')[lang]
  const pathReply = reply('development')
  if (pathReply) permitting.detail += ' · ' + pathReply
  const powerRow = row(text('電力供給の可否・受電時期', 'Grid availability and energization schedule'), group('utility'), !!result.powerAnswer || !!result.nearestSupply || !!result.candidates?.length,
      [complete('utility') && power.capacityKva + ' kVA', reply('utility'), (result.powerAnswer ? answerOnFile : text('公開容量は主に発電側の情報で、古い場合があります。', 'Public capacity data mostly covers generators and may be old.'))[lang]].filter(Boolean).join(' · '))
  const short = shortSupply(power, required), late = lateSupply(power, wanted)
  if (late) { powerRow.status = 'late'; powerRow.detail = late[lang] }
  else if (!wanted && complete('utility') && power.energizationDate) powerRow.detail += ' · ' + text('希望受電時期が未入力のため、時期は判定していません。', 'No requested energization date, so timing was not judged.')[lang]
  if (short) { powerRow.status = 'short'; powerRow.detail = [short[lang], late?.[lang]].filter(Boolean).join(' · ') }
  return [
    powerRow,
    row(text('用途地域・データセンター建設の可否', 'Zoning and construction feasibility'), group('planning', 'building', 'development'),
      !!zoning && (zoning.verdict !== 'unknown' || !!zoning.knownFraction), [zoning?.value[lang], reply('planning'), reply('building')].filter(Boolean).join(' · ')),
    hazard, permitting,
    row(text('通信回線の引込可否', 'Fiber availability'), group('fiber'), !!fiberMetric && fiberMetric.verdict !== 'unknown',
      reply('fiber') || fiberMetric?.value[lang] || ''),
  ]
}
