import { offeredKva, shortSupply } from './project'
import { text, type Evaluation, type InquiryRecords, type Lang, type Text } from '../types'
import type { Inquiry } from './inquiries'
import { BEFORE_BOUNDARY, hasAgentAnswers, hasRecordedAnswer } from './inquiryAnswers'

export const levels = { short: text('不足', 'Short'), known: text('分かった', 'Known'), partial: text('一部', 'Partial'), unknown: text('未確認', 'Not yet') }
export function fiveQuestions(result: Evaluation, items: Inquiry[], records: InquiryRecords, lang: Lang, required: number) {
  const metrics = result.categories.flatMap(c => c.metrics)
  const metric = (id: string) => metrics.find(m => m.id === id)
  const complete = (id: string) => {
    const r = records[id]
    if (!r || r.beforeBoundary || r.status !== 'answered' || !hasRecordedAnswer(r) || hasAgentAnswers(r)) return false
    return id === 'utility' ? offeredKva(r) !== null : !!r.answer.trim()
  }
  const row = (title: Text, group: Inquiry[], screened: boolean, detail: string) => {
    const open = group.filter(i => !complete(i.id))
    const status: keyof typeof levels = group.length && !open.length ? 'known'
      : screened || group.some(i => hasRecordedAnswer(records[i.id])) ? 'partial' : 'unknown'
    return { title, status: status as keyof typeof levels, next: (open[0] ?? group[0])?.office[lang], detail, open }
  }
  const group = (...ids: string[]) => items.filter(i => ids.includes(i.id))
  const zoning = metric('zoning')
  const fiberMetric = metric('fiber')
  const reply = (id: string) => {
    const record = records[id]
    if (!record || !hasRecordedAnswer(record) || !record.answer.trim()) return ''
    const label = record.beforeBoundary ? BEFORE_BOUNDARY : hasAgentAnswers(record) ? text('デモを含む回答', 'Reply includes demo') : text('記録した回答', 'Recorded reply')
    return label[lang] + ' · ' + record.answer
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
  if (hazard.status === 'known' && result.hazardCompleteness < 100) hazard.status = 'partial'
  const permitting = row(text('許認可の道筋と期間', 'Permit steps and timing'), permits, false, '')
  const openInquiries = items.filter(item => !complete(item.id))
  permitting.detail = openInquiries.length ? text('未確認の照会', 'Open inquiries')[lang] + ' · ' + openInquiries.map(i => i.topic[lang]).join(' / ')
    : text('各窓口の回答で手順と時期を確認してください。', 'Check the recorded replies for steps and timing.')[lang]
  const pathReply = reply('development')
  if (pathReply) permitting.detail += ' · ' + pathReply
  const powerRow = row(text('電力は取れるか', 'Can the site get power?'), group('utility'), !!result.nearestSupply || !!result.candidates?.length,
      [complete('utility') && power.capacityKva + ' kVA', reply('utility'), text('公開容量は主に発電側の情報で、古い場合があります。', 'Public capacity data mostly covers generators and may be old.')[lang]].filter(Boolean).join(' · '))
  const short = shortSupply(power, required)
  if (short) { powerRow.status = 'short'; powerRow.detail = short[lang] }
  return [
    powerRow,
    row(text('ここにデータセンターを建てられるか', 'Can we build a data center here?'), group('planning', 'building', 'development'),
      !!zoning && (zoning.verdict !== 'unknown' || !!zoning.knownFraction), [zoning?.value[lang], reply('planning'), reply('building')].filter(Boolean).join(' · ')),
    hazard, permitting,
    row(text('通信回線', 'Fiber'), group('fiber'), !!fiberMetric && fiberMetric.verdict !== 'unknown',
      reply('fiber') || fiberMetric?.value[lang] || ''),
  ]
}
