import { preparing } from '../engine/correspondence'
import { hasRecordedAnswer, openQuestions } from '../engine/inquiryAnswers'
import { itemProgress, OUTCOME_LABELS, type ProgressItem } from '../engine/officeProgress'
import type { Inquiry } from '../engine/inquiries'
import { text, type InquiryRecords, type Lang, type LayoutProperties } from '../types'

export function relatedTopic(role: LayoutProperties['role'], items: Inquiry[]) {
  const id = { hall:'building', admin:'building', cooling:'water', battery:'fire', generator:'fire', fuel:'fuel', substation:'utility', road:'development' }[role]
  return items.find(i => i.id === id)
}

export function officeStep({ item, record: r, overdue, outcome }: ProgressItem, lang: Lang) {
  const t = (ja: string, en: string) => text(ja, en)[lang]
  const waiting = r.status === 'asked' || !!r.reAskedAt
  const partial = openQuestions(item.questions, r).length
  const step = (priority: number, label: string, action: string, flow: 'sent' | 'received' | 'none' = 'none') =>
    ({ priority, label, action, flow })
  if (r.beforeBoundary) return step(0, t('境界変更前','Old boundary'), t('回答の適用範囲を確認','Check applicability'))
  if (outcome === 'ng') return step(0, OUTCOME_LABELS.ng[lang], t('不可の理由を確認','Review refusal'))
  if (waiting && r.mailBounced) return step(1, t('不達の可能性','Delivery issue'), t('宛先を確認','Check recipient'))
  if (waiting && r.mailReply) return step(2, t('返信あり','Reply received'), t('返信を確認・記録','Review and record reply'), 'received')
  if (overdue) return step(3, t('期限超過','Overdue'), t('再照会を確認','Review follow-up'))
  if (r.status === 'blocked') return step(4, t('保留','On hold'), t('保留理由を確認','Review hold'))
  if (waiting) return step(6, r.reAskedAt ? t('再照会中','Follow-up pending') : t('回答待ち','Awaiting reply'), t('照会内容を確認','Review inquiry'), r.mailMessageId && r.sentRecipient ? 'sent' : 'none')
  if (partial) return step(4, t('一部回答','Partial reply'), t(`残り${partial}問を確認`,`Review ${partial} open questions`))
  if (r.nextAction?.trim()) return step(5, t('要対応','Action needed'), t('次の作業を確認','Review next step'))
  if (hasRecordedAnswer(r)) return step(10, outcome ? OUTCOME_LABELS[outcome][lang] : t('回答記録済み','Reply recorded'), t('回答を見る','View reply'))
  if (item.id === 'lots') return step(r.registryChecked ? 10 : 9, r.registryChecked ? t('登記確認済み','Registry checked') : t('未確認','Unchecked'), t('登記情報を確認','Review registry'))
  return step(item.id === 'utility' ? 7 : 8, t('未照会','Not asked'), t('宛先・内容を確認','Review contact and questions'))
}

export function officeRows(items: Inquiry[], records: InquiryRecords, today: string, lang: Lang) {
  return itemProgress(items, records, today).map(entry => ({ ...entry, ...officeStep(entry, lang) }))
    .sort((a,b) => a.priority - b.priority)
}

export function inboxRows(progress: ProgressItem[], lang: Lang) {
  const t = (ja: string, en: string) => text(ja, en)[lang]
  return progress.filter(({ item }) => item.id !== 'lots').map(entry => {
    const { record: r } = entry
    const step = officeStep(entry, lang)
    const contacted = !!(r.mailMessageId || r.reAskedAt || r.mailReply || r.status === 'asked' || r.status === 'answered')
    const pending = r.status === 'asked' || !!r.reAskedAt
    // A refusal can be a recorded answer. Keep the milestone independent of warnings.
    const recorded = hasRecordedAnswer(r) && !r.beforeBoundary && !pending
    const partial = recorded && openQuestions(entry.item.questions, r).length > 0
    const stage = recorded && !partial ? 3 : partial || (pending && r.mailReply && !r.mailBounced) ? 2 : contacted ? 1 : 0
    const state = pending && r.mailBounced ? 'alert' : pending && r.mailReply ? 'received'
      : entry.stuck || r.status === 'blocked' ? 'alert' : pending ? 'waiting'
      : partial ? 'received' : hasRecordedAnswer(r) ? 'answered' : contacted ? 'alert' : 'draft'
    const label = preparing(r) ? t('文案作成中','Drafting')
      : r.mailAgent && r.mailDraft && (state === 'draft' || state === 'received') ? t('文案を確認','Review draft')
      : partial && state !== 'alert' ? t('一部回答','Partial reply') : state === 'received' ? t('返信あり','Reply received')
      : state === 'waiting' && step.flow === 'sent' ? t('メール返信待ち','Awaiting email')
      : state === 'answered' ? t('回答済み','Answered')
      : state === 'draft' ? r.mailDraft ? t('下書き保存済み','Draft saved') : entry.item.answerOnFile?.[lang] ?? t('未照会','Not asked')
      : step.label
    const rank = state === 'received' ? 0 : state === 'alert' ? 1 : state === 'waiting' ? 2
      : state === 'answered' ? 3 : r.mailDraft ? 4 : 5
    return { ...entry, ...step, state, label, contacted, rank, stage, partial }
  }).sort((a,b) => a.rank - b.rank || a.priority - b.priority)
}
