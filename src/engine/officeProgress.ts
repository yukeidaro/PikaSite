import type { InquiryEvent, InquiryOutcome, InquiryRecord, InquiryRecords, Lang, LevelReply, MunicipalData, SavedSite, Text } from '../types'
import { text } from '../types'
import { emptyRecord, generateInquiries, STATUS_LABELS, type Inquiry } from './inquiries'
import { hasPrefectureRow, hasRecordedAnswer, officeOutcome, openQuestions, overallOutcome, prefectureOutcome } from './inquiryAnswers'
import { spreadsheet } from './deliverable'
import { sitePlace } from './addressLots'
import type { ThreadStatus } from './googleMail'

// Progress of office checks across candidate sites. An office's conclusion (allowed / conditional / not allowed) is
// recorded apart from the contact status, and the prefecture gets its own line because it can differ from the city.

export const OUTCOME_LABELS: Record<InquiryOutcome, Text> = {
  ok: text('可', 'Allowed'), conditional: text('条件つき', 'Conditional'), ng: text('不可', 'Not allowed'),
}
export const PROGRESS_TITLE = text('窓口確認の進捗', 'Office check progress')
const OUTCOMES: InquiryOutcome[] = ['ok', 'conditional', 'ng']
export const isOutcome = (value: unknown): value is InquiryOutcome => OUTCOMES.includes(value as InquiryOutcome)

/** Topics where a prefectural office can rule separately from the municipality. */
export { hasPrefectureRow, officeOutcome, prefectureOutcome, overallOutcome }
export const emptyLevel = (): LevelReply => ({ date: '', who: '', note: '' })
const answered = (record?: InquiryRecord) => !!record && hasRecordedAnswer(record) && !record.beforeBoundary
/** A passed date matters while something is still to be done: no reply yet, or a next step written down. */
/** The prefecture and the municipality both answered and did not reach the same result. */
export function isSplit(id: string, record?: InquiryRecord) {
  const city = officeOutcome(record), prefecture = prefectureOutcome(id, record)
  return !!city && !!prefecture && city !== prefecture
}
/** One line for the top of a site: how many checks are done and where the offices disagree. */
export function checkLine(counts: ProgressCounts, lang: Lang) {
  const t = (ja: string, en: string) => text(ja, en)[lang]
  return [
    t(`窓口確認 ${counts.answered}/${counts.total} 完了`, `Office checks ${counts.answered}/${counts.total} done`),
    counts.split > 0 && t(`県と市町村で食い違い ${counts.split}件`, `Prefecture and municipality disagree on ${counts.split}`),
    counts.ng > 0 && t(`不可 ${counts.ng}件`, `Not allowed ${counts.ng}`),
    counts.overdue > 0 && t(`期日超過 ${counts.overdue}件`, `Overdue ${counts.overdue}`),
  ].filter(Boolean).join(t('・', ' · '))
}
/** Where the reply can be checked again: what the user wrote down, plus the email and call records PikaSite kept. */
export function evidenceText(record: InquiryRecord, lang: Lang) {
  const t = (ja: string, en: string) => text(ja, en)[lang]
  return [
    record.evidence?.trim(),
    record.mailThreadId && t(`Gmailスレッド ${record.mailThreadId}`, `Gmail thread ${record.mailThreadId}`),
    record.mailReply && t(`返信メール ${record.mailReply.from} ${record.mailReply.at.slice(0, 10)}`, `Reply email ${record.mailReply.from} ${record.mailReply.at.slice(0, 10)}`),
    record.agentCalls?.length && t(`通話記録 ${record.agentCalls.length}件`, `${record.agentCalls.length} call record(s)`),
  ].filter(Boolean).join(' / ')
}
export function isOverdue(record: InquiryRecord | undefined, today: string) {
  return !!record?.dueDate && record.dueDate < today && (!answered(record) || !!record.nextAction?.trim())
}

const HISTORY_LIMIT = 50
export function addEvent(record: InquiryRecord, kind: InquiryEvent['kind'], detail: string, at: string): InquiryRecord {
  return { ...record, history: [...(record.history ?? []), { at, kind, text: detail }].slice(-HISTORY_LIMIT) }
}
export function applyThreadStatus(record: InquiryRecord, status: ThreadStatus, at: string): InquiryRecord {
  let next: InquiryRecord = { ...record, mailCheckedAt: at, mailBounced: status.bounced }
  if (status.reply && status.reply.at !== record.mailReply?.at) {
    next = addEvent({ ...next, mailReply: { ...status.reply, snippet: status.reply.snippet.slice(0, 300) } }, 'received', status.reply.from, status.reply.at)
  }
  return next
}
/** Log what changed between two saves, unless the caller already logged the action itself (an email, for example). */
export function withHistory(previous: InquiryRecord | undefined, next: InquiryRecord, at: string): InquiryRecord {
  const before = previous?.history ?? []
  if ((next.history?.length ?? 0) > before.length) return next
  let logged: InquiryRecord = { ...next, history: next.history ?? before }
  const calls = next.agentCalls ?? []
  if (calls.length > (previous?.agentCalls?.length ?? 0)) logged = addEvent(logged, 'call', calls[calls.length - 1].summary, at)
  if (next.status !== (previous?.status ?? 'not-asked')) logged = addEvent(logged, 'status', next.status, at)
  if (next.outcome && next.outcome !== previous?.outcome) logged = addEvent(logged, 'reply', 'office:' + next.outcome, at)
  if (next.prefecture?.outcome && next.prefecture.outcome !== previous?.prefecture?.outcome) logged = addEvent(logged, 'reply', 'prefecture:' + next.prefecture.outcome, at)
  return (logged.history?.length ?? 0) > before.length ? logged : next
}
export function eventLabel(event: InquiryEvent, lang: Lang): string {
  const t = (ja: string, en: string) => text(ja, en)[lang]
  if (event.kind === 'email') return t('メールを送信', 'Email sent') + (event.text ? ` · ${event.text}` : '')
  if (event.kind === 'received') return t('返信メールを受信', 'Reply email received') + (event.text ? ` · ${event.text}` : '')
  if (event.kind === 'call') return t('AI通話（デモ）を記録', 'AI call (demo) recorded') + (event.text ? ` · ${event.text}` : '')
  if (event.kind === 'status') return t('状況：', 'Status: ') + (STATUS_LABELS[event.text as InquiryRecord['status']]?.[lang] ?? event.text)
  const [level, outcome] = event.text.split(':')
  return (level === 'prefecture' ? t('県の結果：', 'Prefecture result: ') : t('結果：', 'Result: ')) + (isOutcome(outcome) ? OUTCOME_LABELS[outcome][lang] : outcome)
}

export type ProgressItem = { item: Inquiry; record: InquiryRecord; outcome?: InquiryOutcome; overdue: boolean; stuck: boolean; split?: boolean }
export type ProgressCounts = { total: number; answered: number; asked: number; notAsked: number; blocked: number; ng: number; conditional: number; ok: number; overdue: number; split: number }
export type SiteProgress = { candidate: SavedSite; items: ProgressItem[]; counts: ProgressCounts; stuck: ProgressItem[] }

export function countProgress(items: Pick<ProgressItem, 'record' | 'outcome' | 'overdue' | 'split'>[]): ProgressCounts {
  const counts: ProgressCounts = { total: items.length, answered: 0, asked: 0, notAsked: 0, blocked: 0, ng: 0, conditional: 0, ok: 0, overdue: 0, split: 0 }
  for (const { record, outcome, overdue, split } of items) {
    if (split) counts.split++
    if (answered(record)) counts.answered++
    else if (record.status === 'asked') counts.asked++
    else if (record.status === 'blocked') counts.blocked++
    else counts.notAsked++
    if (outcome) counts[outcome]++
    if (overdue) counts.overdue++
  }
  return counts
}
export function itemProgress(items: Inquiry[], records: InquiryRecords = {}, today: string): ProgressItem[] {
  return items.map(item => {
    const record = records[item.id] ?? emptyRecord()
    const outcome = overallOutcome(item.id, record)
    const overdue = isOverdue(record, today)
    const split = isSplit(item.id, record)
    return { item, record, outcome, overdue, split, stuck: outcome === 'ng' || overdue || split || record.status === 'blocked' || !!record.beforeBoundary || mailNeedsAttention(record) }
  })
}
/** Sites with a refusal or a missed date come first, so the list opens on what needs attention. */
export function siteProgress(saved: SavedSite[], today: string, data?: MunicipalData | null): SiteProgress[] {
  return saved.map(candidate => {
    const items = itemProgress(generateInquiries(candidate.site, candidate.evaluation, candidate.assumptions, data), candidate.inquiries, today)
    return { candidate, items, counts: countProgress(items), stuck: items.filter(entry => entry.stuck) }
  }).sort((a, b) => b.counts.ng - a.counts.ng || b.counts.overdue - a.counts.overdue || b.stuck.length - a.stuck.length || a.counts.answered / (a.counts.total || 1) - b.counts.answered / (b.counts.total || 1))
}
export function stuckReason(entry: ProgressItem, lang: Lang): string {
  const t = (ja: string, en: string) => text(ja, en)[lang]
  return [
    entry.outcome === 'ng' && OUTCOME_LABELS.ng[lang],
    entry.overdue && t(`期日超過（${entry.record.dueDate}）`, `Overdue (${entry.record.dueDate})`),
    entry.record.status === 'blocked' && STATUS_LABELS.blocked[lang],
    entry.split && t('県と市町村で結果が違う', 'Prefecture and municipality disagree'),
    entry.record.beforeBoundary && t('境界変更前の回答', 'Answered before the boundary change'),
    mailNeedsAttention(entry.record) && mailReason(entry.record, lang),
  ].filter(Boolean).join(' · ')
}
export function progressSummary(counts: ProgressCounts, lang: Lang) {
  const t = (ja: string, en: string) => text(ja, en)[lang]
  return [
    t(`回答 ${counts.answered}/${counts.total}`, `Answered ${counts.answered}/${counts.total}`),
    counts.ng > 0 && t(`不可 ${counts.ng}`, `Not allowed ${counts.ng}`),
    counts.conditional > 0 && t(`条件つき ${counts.conditional}`, `Conditional ${counts.conditional}`),
    counts.overdue > 0 && t(`期日超過 ${counts.overdue}`, `Overdue ${counts.overdue}`),
  ].filter(Boolean).join(t('・', ' · '))
}
export function contactState(entry: Pick<ProgressItem, 'record'>, lang: Lang) {
  return answered(entry.record) ? STATUS_LABELS.answered[lang] : STATUS_LABELS[entry.record.status === 'answered' ? 'asked' : entry.record.status][lang]
}
export function progressCsv(rows: SiteProgress[], lang: Lang) {
  const t = (ja: string, en: string) => text(ja, en)[lang]
  const label = (outcome?: InquiryOutcome) => outcome ? OUTCOME_LABELS[outcome][lang] : ''
  return spreadsheet([
    [t('候補地', 'Site'), t('所在地', 'Location'), t('確認事項', 'Topic'), t('窓口', 'Office'), t('状況', 'Status'), t('結果', 'Result'), t('県の結果', 'Prefecture result'),
      t('照会・回答日', 'Inquiry / answer date'), t('確認先', 'Contact'), t('県の回答日', 'Prefecture answer date'), t('県の確認先', 'Prefecture contact'),
      t('理由・根拠', 'Reason'), t('証跡', 'Evidence'), t('次にやること', 'Next action'), t('期日', 'Due'), t('要対応', 'Needs attention')],
    ...rows.flatMap(row => row.items.map(entry => [
      row.candidate.site.name[lang], sitePlace(row.candidate.site, lang), entry.item.topic[lang], entry.item.office[lang], contactState(entry, lang),
      label(officeOutcome(entry.record)), label(prefectureOutcome(entry.item.id, entry.record)), entry.record.date, entry.record.who,
      hasPrefectureRow(entry.item.id) ? entry.record.prefecture?.date ?? '' : '', hasPrefectureRow(entry.item.id) ? entry.record.prefecture?.who ?? '' : '',
      entry.record.reason ?? '', evidenceText(entry.record, lang),
      entry.record.nextAction ?? '', entry.record.dueDate ?? '', stuckReason(entry, lang),
    ])),
  ])
}

// One site at a glance: what the user has to do, what is waiting on an office, and what has happened lately.
export type SiteStatus = { todo: ProgressItem[]; waiting: ProgressItem[]; notAsked: ProgressItem[]; recent: { item: Inquiry; event: InquiryEvent }[]; counts: ProgressCounts; calls: number; emails: number }
/** A question is out with the office: the first one, or a follow-up for what it left unanswered. */
const awaiting = (record: InquiryRecord) => record.status === 'asked' || !!record.reAskedAt
const mailNeedsAttention = (record: InquiryRecord) => awaiting(record) && (!!record.mailReply || !!record.mailBounced)
const mailReason = (record: InquiryRecord, lang: Lang) => record.mailBounced
  ? text('メールが届かなかった可能性があります。宛先を確認する', 'The email may not have been delivered. Check the address')[lang]
  : text('返信メールが届いています。内容を読んで回答を記録する', 'A reply email has arrived. Read it and record the reply')[lang]
/** Questions still to ask again; none while a follow-up is out. */
const unanswered = (entry: ProgressItem) => entry.record.reAskedAt ? 0 : openQuestions(entry.item.questions, entry.record).length
const rank = (entry: ProgressItem) => entry.overdue ? 0 : mailNeedsAttention(entry.record) ? 1 : entry.outcome === 'ng' ? 2 : unanswered(entry) ? 3 : entry.record.beforeBoundary ? 4 : 5
export function siteStatus(progress: ProgressItem[]): SiteStatus {
  const todo = progress.filter(entry => entry.overdue || mailNeedsAttention(entry.record) || entry.outcome === 'ng' || unanswered(entry) > 0 || !!entry.record.beforeBoundary || !!entry.record.nextAction?.trim())
    .sort((a, b) => rank(a) - rank(b) || (a.record.dueDate || '9999').localeCompare(b.record.dueDate || '9999'))
  // A reply or a bounce is the user's move now, so that office is no longer waiting.
  const waiting = progress.filter(entry => awaiting(entry.record) && !mailNeedsAttention(entry.record)).sort((a, b) => (a.record.date || '9999').localeCompare(b.record.date || '9999'))
  const notAsked = progress.filter(entry => entry.record.status === 'not-asked' && !todo.includes(entry))
  const events = progress.flatMap(entry => (entry.record.history ?? []).map(event => ({ item: entry.item, event })))
  return {
    todo, waiting, notAsked, counts: countProgress(progress),
    recent: events.sort((a, b) => b.event.at.localeCompare(a.event.at)).slice(0, 5),
    calls: progress.reduce((sum, entry) => sum + (entry.record.agentCalls?.length ?? 0), 0),
    emails: events.filter(({ event }) => event.kind === 'email').length,
  }
}
/** Whole days since an inquiry went out; null when the date is missing or in the future. */
export function waitingDays(asked: string, today: string): number | null {
  const days = Math.round((Date.parse(today) - Date.parse(asked)) / 86400000)
  return Number.isFinite(days) && days >= 0 ? days : null
}
export function todoReason(entry: ProgressItem, lang: Lang): string {
  const t = (ja: string, en: string) => text(ja, en)[lang]
  if (mailNeedsAttention(entry.record)) return mailReason(entry.record, lang)
  return entry.record.nextAction?.trim() || (entry.outcome === 'ng' ? t('不可の回答。進め方を決める', 'Refused. Decide how to proceed')
    : unanswered(entry) ? t(`未回答の質問が${unanswered(entry)}件。残りを再照会する`, `${unanswered(entry)} question(s) unanswered. Ask again for the rest`)
    : entry.record.beforeBoundary ? t('境界を変えたので、回答がまだ当てはまるか確認する', 'The boundary changed. Confirm the reply still applies') : t('期日を過ぎています', 'Past its due date'))
}
