import type { AnswerComparison, CallTranscriptEntry, InquiryCall, InquiryRecord, Site, SavedSite } from '../types'
import { text } from '../types'
import { isRecord } from '../validation'

export const COMPARISONS = {
  matches: text('予測と一致', 'Matches prediction'),
  differs: text('予測と異なる', 'Differs from prediction'),
  new_info: text('新情報（アプリに未収録）', 'New information not in the app'),
}
export const BEFORE_BOUNDARY = text('境界変更前の回答', 'Answered before the boundary change')
export const RECORDED_ANSWER = text('記録した回答で確認', 'Confirmed by recorded answer')
export const AGENT_REVIEW = text('AIエージェント通話による記録 — 利用前に内容を確認', 'Recorded by AI agent call — review before relying on it')
export const PUBLIC_PREDICTIONS = text('公開データによる予測・一次検討（窓口の回答ではありません）', 'Public-data predictions and screening context (not an office reply)')

export const isComparison = (value: unknown): value is AnswerComparison => typeof value === 'string' && Object.hasOwn(COMPARISONS, value)
export const isTranscript = (value: unknown): value is CallTranscriptEntry[] => Array.isArray(value) && value.every(entry =>
  isRecord(entry) && (entry.speaker === 'agent' || entry.speaker === 'office') && typeof entry.text === 'string' && typeof entry.t === 'number' && Number.isFinite(entry.t))
export const isStringList = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === 'string')
export const isCallRecord = (value: unknown): value is InquiryCall => isRecord(value)
  && typeof value.id === 'string' && typeof value.date === 'string' && typeof value.summary === 'string'
  && (value.completedAt === undefined || typeof value.completedAt === 'string' && Number.isFinite(Date.parse(value.completedAt)))
  && (value.error === null || typeof value.error === 'string') && isTranscript(value.transcript) && isStringList(value.nextSteps)
  && (value.questions === undefined || Array.isArray(value.questions) && value.questions.every(question => isRecord(question)
    && typeof question.id === 'string' && typeof question.text === 'string' && (question.prediction === null || typeof question.prediction === 'string')))
  && Array.isArray(value.answers) && value.answers.every(answer => isRecord(answer) && isComparison(answer.comparison)
    && ['questionId', 'question', 'answer', 'note'].every(key => typeof answer[key] === 'string'))

const hasManualContent = (record: InquiryRecord) => !!(record.answer.trim() || record.capacityKva || record.energizationDate || record.contributionYen)
export const hasAgentAnswers = (record: InquiryRecord) => !!record.agentCalls?.some(call => call.answers.length)

export function hasRecordedAnswer(record?: InquiryRecord) {
  return record?.status === 'answered' && (hasAgentAnswers(record) || hasManualContent(record))
}

export function hasRecordedUtilityValues(record?: InquiryRecord) {
  return !!record && !!(record.capacityKva || record.energizationDate || record.contributionYen)
    && record.status === 'answered' && (!!record.comparison || !hasAgentAnswers(record))
}

export function boundaryRecords(saved: Pick<SavedSite, 'site' | 'inquiries'> | undefined, site: Site | null) {
  const records = saved?.inquiries ?? {}
  if (!saved || saved.site.polygon === site?.polygon || JSON.stringify(saved.site.polygon.geometry) === JSON.stringify(site?.polygon.geometry)) return records
  return Object.fromEntries(Object.entries(records).map(([id, record]) => [id, hasRecordedAnswer(record) ? { ...record, beforeBoundary: true } : record]))
}

export function updateReply(record: InquiryRecord, patch: Partial<InquiryRecord>, today: string): InquiryRecord {
  const next = { ...record, ...patch }
  if (next.status === 'answered') {
    return { ...next, status: 'answered', date: next.date || today }
  }
  return next
}
