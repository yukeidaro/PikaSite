import { text, type InquiryRecords, type Lang } from '../types'
import type { Inquiry } from '../engine/inquiries'
import { itemProgress } from '../engine/officeProgress'
import { inboxRows } from './officeLens'
import { Icon } from './ui'

type Props = {
  items: Inquiry[]; records: InquiryRecords; today: string; lang: Lang
  busy: boolean; checking: boolean; onInbox: () => void
}

export function AgentActivity({ items, records, today, lang, busy, checking, onInbox }: Props) {
  const t = (ja: string, en: string) => text(ja, en)[lang]
  const rows = inboxRows(itemProgress(items, records, today), lang)
  const replies = rows.filter(r => r.state === 'received').length
  const waiting = rows.filter(r => r.state === 'waiting').length
  const recorded = rows.filter(r => r.state === 'answered').length
  const current = checking ? t('Gmailの返信を確認中','Checking Gmail for replies')
    : busy ? t('公開データを評価中','Evaluating public data')
    : replies ? t(`返信が${replies}件届いています`, `${replies} ${replies === 1 ? 'reply' : 'replies'} to review`)
    : rows.some(r => r.state === 'alert') ? t('要確認の照会があります','Inquiries need review')
    : waiting ? t(`${waiting}件の回答を待っています`, `Awaiting replies (${waiting})`)
    : recorded ? t(`${recorded}件の回答を記録しました`, `Replies recorded (${recorded})`)
    : t('照会文案を準備しました','Drafts ready for review')
  return <section className="agent-activity" data-testid="agent-activity">
    <div><small>{t('エージェントの状況','Agent activity')}</small>
      <strong role="status" data-busy={busy || checking}>{current}</strong></div>
    <button onClick={onInbox}><Icon name="email" size={16}/>{t('受信トレイを開く','Open inbox')}</button>
  </section>
}
