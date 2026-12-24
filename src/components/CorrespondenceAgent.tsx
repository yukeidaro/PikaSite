import { useEffect, useRef, useState } from 'react'
import { canDelegate, ChangedThread, composeInquiry, preparing, sendCorrespondence } from '../engine/correspondence'
import { GMAIL_READ_SCOPE, GMAIL_SCOPE, googleClientId, GoogleMailError, signIn } from '../engine/googleMail'
import { useGoogleSession, setGoogleSession } from '../engine/googleSession'
import { googleMailErrorText } from '../engine/googleMailErrorText'
import { validRecipients } from '../engine/mailFormat'
import { mailto } from '../engine/inquiryEmail'
import { type InquiryMail, type InquiryRecord, type Lang, type SavedSite, text } from '../types'
import type { Inquiry } from '../engine/inquiries'
import { printedContact } from '../engine/printedContact'
import './CorrespondenceAgent.css'

type Props = {
  item: Inquiry; record: InquiryRecord; lang: Lang; save: (next: InquiryRecord) => boolean
}

export function AgentMark({ spinning = false }: { spinning?: boolean }) {
  return <span className="agent-mark" aria-hidden="true" data-spinning={spinning}><img alt="" src={import.meta.env.BASE_URL+'pika.svg'}/></span>
}

// Keep work scoped to the active candidate, including while viewing a different inquiry.
export function DraftJob(props: Props & { candidate: SavedSite }) {
  const latest = useRef(props)
  latest.current = props
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const { record, candidate, item, lang, save } = latest.current
      if (!preparing(record)) return
      const address = printedContact(item.official, 'email')?.value ?? ''
      const draft = composeInquiry(candidate, item, record, address, lang)
      save({ ...record, mailDraft: draft })
    }, 1250)
    return () => window.clearTimeout(timer)
  }, [props.item.id, props.candidate.site.id, props.record.mailReply?.at])
  return null
}

export function CorrespondenceAgent({ item, record, lang, save }: Props) {
  const t = (ja: string, en: string) => text(ja,en)[lang]
  const [editing, setEditing] = useState(false)
  if (!record.mailAgent) {
    if (!canDelegate(record)) return null
    return <button className="delegate-button" data-testid="delegate-mail" onClick={() => save({ ...record, mailAgent: true })}>
      <AgentMark/>{record.mailReply ? t('返信をエージェントに任せる','Delegate reply') : t('照会をエージェントに任せる','Delegate inquiry')}
    </button>
  }
  const working = preparing(record)
  const draft = record.mailDraft
  const ready = !!draft && canDelegate(record)
  const stale = !!record.mailReply && !!draft && draft.replyAt !== record.mailReply.at
  const waiting = record.mailThreadId && (record.status === 'asked' || record.reAskedAt)
  const label = working ? record.mailReply ? t('受信内容から返信案を作成中…','Preparing a reply from the email…') : t('照会先と計画条件を確認中…','Checking office and site details…')
    : ready ? stale ? t('新しい返信があります','New reply received') : !validRecipients(draft.to) ? t('下書きができました。宛先をご確認ください','Draft ready · add the recipient') : t('下書きができました。送信待ちです','Draft ready for approval')
    : record.mailBounced || record.beforeBoundary || record.status === 'blocked' ? t('確認が必要なため停止中','Paused for review')
    : waiting ? t('先方からの返信を待っています','Waiting for the office to reply')
    : t('照会状況を確認してください','Review inquiry status')
  return <div className="agent-panel" data-testid="agent-panel">
    <div className="agent-heading">
      <AgentMark spinning={working}/>
      <div role="status" aria-live="polite"><strong>{label}</strong>
        <small>{stale ? t('保存した文案を残しています。最新の返信と照らし合わせてください。','Your text was preserved. Check it against the latest reply.')
          : ready || working ? t('送信には内容の確認と承認が必要です。','Review and approval are required before sending.')
          : waiting && !record.mailBounced && !record.beforeBoundary ? t('Gmailで新しい返信を確認すると、次の文案を作ります。','When a new Gmail reply is detected, a draft will be prepared.')
          : t('記録内容をご確認ください。自動送信は行いません。','Review the record. No message will be sent automatically.')}</small>
      </div>
      {!editing && <button className="agent-stop" onClick={() => save({ ...record, mailAgent: false })}>{t('停止','Stop')}</button>}
    </div>
    {ready && (!editing ? <button className="button primary small-button" onClick={() => setEditing(true)}>{t('下書きを確認・編集','Review and edit draft')}</button>
      : <ReviewMail mail={draft} item={item} record={record} lang={lang} save={save} close={() => setEditing(false)} />)}
  </div>
}

function ReviewMail({ mail, record, lang, save, close }: Props & { mail: InquiryMail; close: () => void }) {
  const t = (ja: string, en: string) => text(ja,en)[lang]
  const [draft, setDraft] = useState(mail)
  const [reviewedVersion, setReviewedVersion] = useState<string>()
  const version = record.mailReply?.at ?? 'first'
  const confirm = reviewedVersion === version
  const setConfirm = (yes: boolean) => setReviewedVersion(yes ? version : undefined)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const session = useGoogleSession()
  const active = useRef(false)
  const lock = useRef(false)
  const latest = useRef(record)
  latest.current = record
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    active.current = true
    panel.current?.scrollIntoView({ block:'nearest' })
    return () => { active.current = false }
  }, [])
  useEffect(() => {
    if (confirm) panel.current?.scrollIntoView({ block:'nearest' })
  }, [confirm])
  const valid = validRecipients(draft.to) && !!draft.subject.trim() && !!draft.body.trim()
  const reply = record.mailReply
  const connected = session && session.expiresAt > Date.now() && session.scopes.includes(GMAIL_SCOPE) && session.scopes.includes(GMAIL_READ_SCOPE)
    && (!reply || session.email.toLowerCase() === record.mailFrom?.toLowerCase())
  const direct = googleClientId() && (!reply || !!(record.mailFrom && record.mailThreadId && record.mailMessageId))
  const patch = (part: Partial<InquiryMail>) => { setConfirm(false); setDraft({ ...draft, ...part }); setError('') }
  const reviewed = { ...draft, replyAt: reply?.at }
  const keep = () => {
    if (save({ ...latest.current, mailDraft: reviewed })) close()
    else setError(t('保存できませんでした。','Could not save.'))
  }
  async function proceed() {
    if (lock.current || !valid) return
    lock.current = true; setBusy(true); setError('')
    try {
      if (!connected) {
        const account = await signIn(record.mailFrom, undefined, [GMAIL_SCOPE,GMAIL_READ_SCOPE])
        if (reply && account.email.toLowerCase() !== record.mailFrom?.toLowerCase()) throw new GoogleMailError('denied')
        if (!account.scopes.includes(GMAIL_READ_SCOPE) || !account.scopes.includes(GMAIL_SCOPE)) throw new GoogleMailError('denied')
        setGoogleSession(account)
      } else if (!confirm) {
        setConfirm(true)
      } else {
        const next = await sendCorrespondence(session, record, reviewed, () => active.current && latest.current.mailAgent === true
          && latest.current.mailMessageId === record.mailMessageId && latest.current.mailReply?.at === reply?.at && canDelegate(latest.current))
        if (save(next)) close()
        else setError(t('送信しましたが、記録できませんでした。Gmailをご確認ください。','Sent but not recorded. Check Gmail.'))
      }
    } catch (e) {
      if (e instanceof GoogleMailError && e.kind === 'expired') setGoogleSession(null)
      setConfirm(false)
      setError(e instanceof ChangedThread ? t('元のメールを確認できません。送信を止めました。Gmailで最新の内容をご確認ください。','Could not verify the original message. Sending stopped. Check the thread in Gmail.') : googleMailErrorText(e,lang))
    } finally { lock.current = false; setBusy(false) }
  }
  return <div ref={panel} className="agent-review" data-testid="agent-review">
    <label>{t('宛先','To')}<input type="email" multiple disabled={busy || confirm} value={draft.to} placeholder={t('公式窓口のアドレスを入力','Enter the official address')} onChange={e => patch({to:e.target.value})}/></label>
    <label>{t('件名','Subject')}<input disabled={busy || confirm || !!reply} value={draft.subject} onChange={e => patch({subject:e.target.value})}/></label>
    <label>{t('本文','Message')}<textarea disabled={busy || confirm} rows={8} value={draft.body} onChange={e => patch({body:e.target.value})}/></label>
    {draft.to && !validRecipients(draft.to) && <small role="alert">{t('宛先のメールアドレスをご確認ください。','Check the email address.')}</small>}
    {!direct && <small>{t('メールアプリから送信した場合は、照会状況を手動で更新してください。','Update the status manually after sending in your mail app.')}</small>}
    {reply && <small>{t('受信メールの抜粋をもとに作成しています。原文と返信先をご確認ください。','Based on an email excerpt. Review the original and the recipient.')}</small>}
    {!connected && direct && <small>{t('Gmailの作成・閲覧を許可すると、この画面で返信を確認できます。','Allow Gmail compose and read access to check replies here.')}</small>}
    {connected && <small>{session.email} → {draft.to}</small>}
    {confirm && <strong>{t('この内容で1通送信します。次回も承認が必要です。','Send one message. Future replies will also require approval.')}</strong>}
    {error && <p role="alert">{error}</p>}
    <div className="inbox-actions">
      {direct ? <button className="button primary small-button" disabled={busy || !valid} onClick={() => void proceed()}>
        {busy ? <><AgentMark spinning/>{t('処理中…','Working…')}</> : !connected ? t('Gmailを連携','Connect Gmail') : confirm ? t('承認して送信','Approve and send') : t('送信内容を確認','Review before sending')}</button>
        : valid && <a href={mailto(draft.to,draft.subject,draft.body)} onClick={keep}>{t('メールアプリで開く','Open mail app')}</a>}
      {!confirm && <button className="button secondary small-button" disabled={busy} onClick={keep}>{t('下書きを保存','Save draft')}</button>}
      <button className="button secondary small-button" disabled={busy} onClick={() => confirm ? setConfirm(false) : close()}>{t('戻る','Back')}</button>
    </div>
  </div>
}
