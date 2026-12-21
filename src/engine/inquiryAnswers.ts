import type { AnswerComparison, CallTranscriptEntry, InquiryCall, InquiryOutcome, InquiryRecord, Site, SavedSite, Text } from '../types'
import { text } from '../types'
import { isRecord } from '../validation'

export const COMPARISONS = {
  matches: text('予測と一致', 'Matches prediction'),
  differs: text('予測と異なる', 'Differs from prediction'),
  new_info: text('新情報（アプリに未収録）', 'New information not in the app'),
}
export const BEFORE_BOUNDARY = text('境界変更前の回答', 'Answered before the boundary change')
export const RECORDED_ANSWER = text('記録した回答で確認', 'Confirmed by recorded answer')
export const AGENT_REVIEW = text('デモ通話の記録です。実際の窓口回答ではなく、照会の状況や判定には使いません。', 'Demo call record: not a real office reply, and not used for inquiry status or the decision.')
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

const hasManualContent = (record: InquiryRecord) => !!(answerText(record) || record.capacityKva || record.energizationDate || record.contributionYen)
export const replyTo = (record: InquiryRecord, question: string) => record.replies?.find(reply => reply.q === question)?.a ?? ''
export const withReply = (record: InquiryRecord, q: string, a: string) => [...(record.replies ?? []).filter(reply => reply.q !== q), ...(a ? [{ q, a }] : [])]
/** The recorded reply as one text: the free text, or else the answers given question by question. */
export function answerText(record: InquiryRecord) {
  return record.answer.trim() || (record.replies ?? []).filter(reply => reply.a.trim()).map(reply => `${reply.q} → ${reply.a.trim()}`).join(' / ')
}
export const hasAgentAnswers = (record: InquiryRecord) => !!record.agentCalls?.some(call => call.answers.length)

/** A reply the user recorded from the office. Demo call answers are kept as call records and never count as one. */
export function hasRecordedAnswer(record?: InquiryRecord) {
  return record?.status === 'answered' && hasManualContent(record)
}

export function hasRecordedUtilityValues(record?: InquiryRecord) {
  return !!record && !!(record.capacityKva || record.energizationDate || record.contributionYen)
    && record.status === 'answered'
}

export function boundaryRecords(saved: Pick<SavedSite, 'site' | 'inquiries'> | undefined, site: Site | null) {
  const records = saved?.inquiries ?? {}
  if (!saved || saved.site.polygon === site?.polygon || JSON.stringify(saved.site.polygon.geometry) === JSON.stringify(site?.polygon.geometry)) return records
  return Object.fromEntries(Object.entries(records).map(([id, record]) => {
    const next = record.mapCheck ? { ...record, mapCheck: undefined } : record
    return [id, hasRecordedAnswer(record) || record.registryChecked || record.prefecture?.outcome ? { ...next, beforeBoundary: true } : next]
  }))
}

const PREFECTURE_TOPICS = ['planning', 'building', 'development', 'earthwork', 'fill', 'forest', 'farmland', 'river', 'heritage', 'ordinance']
export const hasPrefectureRow = (id: string) => PREFECTURE_TOPICS.includes(id)
const answered = (record?: InquiryRecord) => !!record && hasRecordedAnswer(record) && !record.beforeBoundary
/** The office's own conclusion counts only while its reply still applies to the current boundary. */
export const officeOutcome = (record?: InquiryRecord) => answered(record) ? record?.outcome : undefined
export const prefectureOutcome = (id: string, record?: InquiryRecord) => hasPrefectureRow(id) && !record?.beforeBoundary ? record?.prefecture?.outcome : undefined
/** One refusal stops the topic, whichever office gave it. */
export function overallOutcome(id: string, record?: InquiryRecord): InquiryOutcome | undefined {
  const found = [officeOutcome(record), prefectureOutcome(id, record)]
  return (['ng', 'conditional', 'ok'] as const).find(outcome => found.includes(outcome))
}

/**
 * The questions the office has not answered yet. Until the user records a reply question by question,
 * a recorded reply stands for all of them, as it did before replies were kept per question.
 */
export function openQuestions(questions: Text[], record?: InquiryRecord): Text[] {
  const given = record?.replies?.filter(reply => reply.a.trim()) ?? []
  if (!record || record.status !== 'answered' || !given.length) return []
  return questions.filter(question => !given.some(reply => reply.q === question.ja))
}

/** The same inquiry with only the questions still to ask, for a follow-up. Unchanged while nothing or everything is answered. */
export function remaining<T extends { questions: Text[] }>(item: T, record?: InquiryRecord): T {
  const open = openQuestions(item.questions, record)
  return open.length ? { ...item, questions: open } : item
}

/**
 * The first save as answered keeps the day the question went out and dates the reply today, unless the user set a date.
 * More of the reply recorded after a follow-up closes that follow-up and dates the reply today.
 */
export function updateReply(record: InquiryRecord, patch: Partial<InquiryRecord>, today: string): InquiryRecord {
  const next = { ...record, ...patch }
  if (next.status !== 'answered') return next
  if (record.status === 'asked') return { ...next, askedDate: record.askedDate ?? record.date, date: patch.date && patch.date !== record.date ? patch.date : today }
  const more = (['answer', 'replies', 'capacityKva', 'energizationDate', 'contributionYen'] as const).some(key => patch[key] !== undefined)
  return record.reAskedAt && more ? { ...next, reAskedAt: undefined, date: today } : { ...next, date: next.date || today }
}
