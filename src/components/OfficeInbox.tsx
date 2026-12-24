import { useEffect, useRef, useState } from 'react'
import { answerText, hasRecordedAnswer } from '../engine/inquiryAnswers'
import { inquiryEmail } from '../engine/inquiryEmail'
import { stakeholderPacket } from '../engine/stakeholderPacket'
import { jstDate } from '../format'
import { text, type Lang, type SavedSite } from '../types'
import { printedContact } from '../engine/printedContact'
import type { inboxRows } from './officeLens'
import { OutcomeChip } from './OutcomeChip'
import { CorrespondenceAgent } from './CorrespondenceAgent'
import type { InquiryRecord } from '../types'
import { InquiryTrack } from './InquiryBoard'
import { Icon } from './ui'

type Row = ReturnType<typeof inboxRows>[number]

export function InboxMessage({ row, candidate, lang, onOpen, save }: {
  row: Row; candidate: SavedSite; lang: Lang; onOpen: () => void; save?: (next: InquiryRecord) => boolean
}) {
  const t = (ja: string, en: string) => text(ja, en)[lang]
  const [preview, setPreview] = useState<'draft' | 'sent'>()
  const message = useRef<HTMLElement>(null)
  useEffect(() => {
    const pane = message.current?.closest('.progress-detail')
    if (pane) pane.scrollTop = 0
  }, [row.item.id])
  const { item, record: r, state, label, action } = row
  const reply = r.mailReply
  const draft = r.mailDraft ?? {
    to: printedContact(item.official,'email')?.value ?? '',
    ...inquiryEmail(stakeholderPacket(item, candidate.site, candidate.evaluation, candidate.assumptions, lang), lang),
  }
  const mail = preview === 'sent' ? r.sentMail : preview === 'draft' ? draft : undefined
  const recorded = hasRecordedAnswer(r)
  const facts = [
    r.capacityKva && `${r.capacityKva} kVA`,
    r.energizationDate && t(`供給開始 ${r.energizationDate}`, `Supply from ${r.energizationDate}`),
    r.contributionYen && t(`工事費負担金 ${r.contributionYen}円`, `Contribution ¥${r.contributionYen}`),
  ].filter(Boolean).join(' · ')
  const draftLabel = r.mailDraft ? t('下書きを見る','View saved draft') : row.contacted ? t('新しい文案を見る','View new draft') : t('下書きを見る','View draft')
  return <article ref={message} className="inbox-message" data-testid="inbox-message">
    <header>
      <small>{item.topic[lang]}</small>
      <h3>{item.office[lang]}</h3>
      <div>{[r.who, r.sentRecipient || (!row.contacted && draft.to)].filter(Boolean).join(' · ')}</div>
    </header>
    <InquiryTrack row={row} lang={lang} expanded/>
    <section key={state} data-state={state} role="status">
      <strong className="mail-state" data-state={state}>{label}</strong>
      {state === 'received' && !row.partial && reply && <>
        <small>{t('受信メールの抜粋・未確認','Email excerpt · awaiting review')} · {jstDate(reply.at,lang)} · {reply.from}</small>
        <p>{reply.snippet || t('Gmailで本文をご確認ください。','Open Gmail to read this message.')}</p>
      </>}
      {state === 'waiting' && <p>{r.reAskedAt ? t('再照会日 ','Follow-up sent ') + jstDate(r.reAskedAt,lang) : r.date && t('照会日 ','Asked on ') + r.date}</p>}
      {state === 'draft' && !r.mailAgent && <p>{r.mailDraft ? t('この候補地に保存した未送信の下書きがあります。','An unsent draft is saved to this site.') : t('照会文案を用意しました。宛先と内容をご確認ください。','A draft is ready. Please review the recipient and message.')}</p>}
      {r.beforeBoundary && <p>{t('境界変更前の回答です。適用範囲をご確認ください。','This response predates the boundary change. Check whether it still applies.')}</p>}
      {recorded && <div className="inbox-facts">
        <small>{r.reAskedAt ? t('前回の回答','Previous response') : t('回答で分かったこと','What we learned')}{r.date && ' · ' + r.date}</small>
        <OutcomeChip lang={lang} outcome={row.outcome}/>
        {answerText(r) && <p>{answerText(r)}</p>}
        {facts && <p>{facts}</p>}
        {r.prefecture?.note && <p>{t('都道府県','Prefecture')} · {r.prefecture.note}</p>}
      </div>}
      {r.reason && <p>{r.reason}</p>}
      {r.nextAction && <p>{t('次の対応','Next step')} · {r.nextAction}</p>}
      {r.dueDate && <small>{t('対応期限','Due')} · {r.dueDate}</small>}
    </section>
    {save && r.mailAgent && <CorrespondenceAgent item={item} record={r} lang={lang} save={save}/>}
    <div className="inbox-actions">
      {save && !r.mailAgent && <CorrespondenceAgent item={item} record={r} lang={lang} save={save}/>}
      <button className="button primary small-button" onClick={onOpen}>{action}<Icon name="arrow" size={14}/></button>
      {r.sentMail && <button className="button secondary small-button" aria-expanded={preview === 'sent'} onClick={() => setPreview(preview === 'sent' ? undefined : 'sent')}>{t('送信内容を見る','View sent email')}</button>}
      {(!r.mailAgent || !save) && <button className="button secondary small-button" aria-expanded={preview === 'draft'} onClick={() => setPreview(preview === 'draft' ? undefined : 'draft')}><Icon name="email" size={15}/>{draftLabel}</button>}
      {r.mailFrom && r.mailThreadId && <a href={`https://mail.google.com/mail/?authuser=${encodeURIComponent(r.mailFrom)}#all/${encodeURIComponent(r.mailThreadId)}`} target="_blank" rel="noreferrer">{t('Gmailで開く','Open in Gmail')} ↗</a>}
    </div>
    {mail && (preview !== 'draft' || !r.mailAgent || !save) && <div className="inbox-preview" data-testid="mail-preview">
      <small>{preview === 'sent' ? t('前回の送信内容','Last sent email') : r.mailDraft ? t('保存済みの下書き','Saved draft') : t('現在の計画から作成した文案・未送信','Draft from current plan · unsent')}</small>
      <div>{t('宛先','To')} · {mail.to || t('未設定','Not set')}</div>
      <strong>{mail.subject}</strong>
      <p>{mail.body}</p>
    </div>}
  </article>
}
