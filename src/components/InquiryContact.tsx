import { useCallback, useRef, useState } from 'react'
import type { Inquiry } from '../engine/inquiries'
import { utilityRegion } from '../engine/inquiryState'
import { regionalSources } from '../data/utilitySources'
import { inquiryEmail, mailto } from '../engine/inquiryEmail'
import { IncorrectAccessCode, codeStorageKey, type VoiceService, recordVoiceResult, startVoiceCall, type VoiceRequest, type VoiceResult, type VoiceSession } from '../engine/voiceCalls'
import type { StakeholderPacket } from '../engine/stakeholderPacket'
import { jstDate } from '../format'
import type { Evaluation, InquiryRecord, Lang, Site } from '../types'
import { text } from '../types'
import { DEMO_NOTICE, LiveInquiryCall } from './LiveInquiryCall'
import { printedContact } from './InquirySources'
import { PacketContents, StakeholderPacketButton } from './StakeholderPacket'
import { tr } from '../i18n'
import { Icon, Modal } from './ui'
import type { InquiryMapUpdate } from '../engine/inquiryMap'
import { validRecipients } from '../engine/officeMail'
import { createDraft, googleClientId, GoogleMailError, sendDraft, sentLink, signIn } from '../engine/googleMail'
import { googleMailErrorText } from '../engine/googleMailErrorText'
import { setGoogleSession, useGoogleSession } from '../engine/googleSession'
import { addEvent } from '../engine/officeProgress'

const CANCEL = text('キャンセル', 'Cancel')
const START_DEMO = text('デモ通話を開始', 'Start demo call')
type Props = {
  item: Inquiry
  record: InquiryRecord
  voiceService: VoiceService | null | undefined
  request: VoiceRequest
  script: string
  packet: StakeholderPacket
  site: Site
  result: Evaluation
  requestedDate: string
  onRequestedDate?: (date: string) => void
  lang: Lang
  onChange: (record: InquiryRecord) => boolean
  onMapUpdate: (update: InquiryMapUpdate | null) => void
}

export function InquiryContact({ item, record, voiceService, request, script, packet, site, result, requestedDate, onRequestedDate, lang, onChange, onMapUpdate }: Props) {
  const [action, setAction] = useState<'demo' | 'email' | null>(null)
  const [session, setSession] = useState<{ invitation: VoiceSession; request: VoiceRequest; script: string } | null>(null)
  const [copyState, setCopyState] = useState<'ok' | 'error' | null>(null)
  const [starting, setStarting] = useState(false)
  const [failed, setFailed] = useState<'code' | 'service' | null>(null)
  const googleSession = useGoogleSession()
  const [recipient, setRecipient] = useState('')
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [mailConfirm, setMailConfirm] = useState(false)
  const [mailBusy, setMailBusy] = useState(false)
  const [mailError, setMailError] = useState('')
  const [sent, setSent] = useState<{ email: string; messageId: string } | null>(null)
  const mailInFlight = useRef(false)
  const codeField = useRef<HTMLInputElement>(null)
  const inFlight = useRef(false)
  const phone = printedContact(item.official, 'phone')?.value
  const address = printedContact(item.official, 'email')?.value
  const region = utilityRegion(site)
  const officialPage = item.official?.url || (item.id === 'utility' && region ? regionalSources[region].guide : undefined)
  const email = action === 'email' ? inquiryEmail(packet, lang) : null
  const callScript = action === 'demo' ? [request.site.greeting, request.site.purpose, ...request.questions.map(q => q.text), request.site.closing].join('\n') : script
  const close = () => { setAction(null); setSession(null); setFailed(null); setMailConfirm(false); setMailError(''); setSent(null) }
  const openEmail = () => {
    const draft = inquiryEmail(packet, lang)
    setRecipient(address ?? ''); setSubject(draft.subject); setBody(draft.body); setMailConfirm(false); setMailError(''); setSent(null); setAction('email')
  }
  async function connectMail() {
    if (mailInFlight.current) return
    mailInFlight.current = true; setMailBusy(true); setMailError('')
    try { setGoogleSession(await signIn()) }
    catch (error) { setMailError(googleMailErrorText(error, lang)) }
    finally { mailInFlight.current = false; setMailBusy(false) }
  }
  async function sendMail() {
    if (!googleSession || !validRecipients(recipient) || mailInFlight.current) return
    mailInFlight.current = true; setMailBusy(true); setMailError('')
    try {
      const draft = await createDraft(googleSession, { to: recipient, subject, body })
      const result = await sendDraft(googleSession, draft.draftId)
      const now = new Date().toISOString()
      const answered = record.status === 'answered'
      setSent({ email: googleSession.email, messageId: result.messageId })
      setMailConfirm(false)
      if (!onChange(addEvent({ ...record, ...(answered ? { reAskedAt: now } : { status: 'asked' as const, date: jstDate(now) }), sentRecipient: recipient, mailThreadId: result.threadId, mailMessageId: result.messageId, mailFrom: googleSession.email, mailReply: undefined, mailBounced: undefined, mailCheckedAt: undefined }, 'email', recipient, now))) {
        setMailError(text('送信しましたが、記録を保存できませんでした。', 'The email was sent, but its record could not be saved.')[lang])
      }
    } catch (error) {
      if (error instanceof GoogleMailError && error.kind === 'expired') setGoogleSession(null)
      setMailError(googleMailErrorText(error, lang))
      setMailConfirm(false)
    } finally { mailInFlight.current = false; setMailBusy(false) }
  }
  const markAsked = () => onChange({ ...record, status: 'asked', date: jstDate(new Date().toISOString()) })
  const finish = useCallback((result: VoiceResult) => session
    ? onChange(recordVoiceResult(record, session.invitation.callId, session.request.questions, result, new Date().toISOString()))
    : false, [onChange, record, session])
  async function start() {
    if (inFlight.current || !voiceService) return
    inFlight.current = true
    setStarting(true)
    setFailed(null)
    try {
      const code = codeField.current?.value
      if (voiceService.accessCodeRequired && code !== undefined) sessionStorage.setItem(codeStorageKey(voiceService), code)
      const invitation = await startVoiceCall(voiceService, request, code)
      // A demo call reaches no office, so the inquiry's status and date stay as they are.
      setSession({ invitation, request, script: callScript })
    } catch (error) {
      setFailed(error instanceof IncorrectAccessCode ? 'code' : 'service')
    } finally {
      inFlight.current = false
      setStarting(false)
    }
  }
  const office = item.office[lang]
  const title = session ? text('AIエージェント通話（デモ）', 'AI agent call (demo)')[lang]
    : action === 'demo' ? START_DEMO[lang]
      : address ? text(`${address}宛てのメールを作成しますか？`, `Prepare an email to ${address}?`)[lang] : text('メールを作成', 'Prepare email')[lang]
  return <>
    {address && item.id !== 'utility' && item.id !== 'lots' && <p className="small">{text('メール推奨 — 回答が記録に残ります', 'Email recommended — the reply stays on record')[lang]}</p>}
    <div className="inquiry-action-row">
      {phone && <button className="button primary action-pill" onClick={async () => {
        try { await navigator.clipboard.writeText(phone); setCopyState('ok') } catch { setCopyState('error') }
      }}>{text('電話番号をコピー','Copy phone number')[lang]}</button>}
      <button className="button secondary" disabled={!voiceService} onClick={() => setAction('demo')}><Icon name="phone" />{text('AI通話を試す（デモ・発信なし）','Try the AI call (demo, no dialing)')[lang]}</button>
      {copyState && <small role="status">{copyState === 'ok' ? tr('copied', lang) : phone}</small>}
      {(address || googleClientId()) && <button className="button secondary" onClick={openEmail}><Icon name="email" />{tr('emailOffice', lang)}</button>}
      <StakeholderPacketButton packet={packet} site={site} result={result} lang={lang} requestedDate={requestedDate} onRequestedDate={onRequestedDate} />
      {!address && (officialPage ? <a className="small" href={officialPage} target="_blank" rel="noreferrer">{text('メールアドレスは公式ページで確認','Check the official page for an email address')[lang]}</a> : <small>{text('メールアドレスは公式ページで確認（窓口は未確認）','Check the official page for an email address. The office is unconfirmed.')[lang]}</small>)}
    </div>
    {action && <Modal title={title} lang={lang} className={session ? 'inquiry-contact-dialog inquiry-call-dock' : 'inquiry-contact-dialog'} initialFocus="[data-inquiry-cancel]" onClose={session || starting || mailBusy ? undefined : close}>
      {session ? <LiveInquiryCall session={session.invitation} script={session.script} questions={session.request.questions} lang={lang} onFinish={finish} onClose={close} onMapUpdate={onMapUpdate} mapContext={{ siteId: site.id, inquiryId: item.id, topic: item.topic, office: item.office }} />
        : <div className="dialog-content">
          {action === 'demo' ? <>
            <p className="notice info">{DEMO_NOTICE[lang]}</p>
            <p><strong>{office}</strong>{phone && <> · {phone} ({text('参考のみ・デモでは発信しません', 'reference only; not dialled in this demo')[lang]})</>}</p>
            <p>{text('続行すると、この候補地の表示中の事実と質問を音声サービスに渡します。参加リンクは同意したデモ参加者にのみ共有してください。', 'Continuing sends the shown site facts and questions to the voice service. Share the join link only with a consenting demo participant.')[lang]}</p>
            {voiceService?.accessCodeRequired && <label>{text('デモ用アクセスコード', 'Demo access code')[lang]}
              <input key={voiceService.baseUrl} ref={codeField} type="password" autoComplete="off" defaultValue={sessionStorage.getItem(codeStorageKey(voiceService)) ?? ''} />
            </label>}
          </> : <p className="notice info">{googleClientId()
            ? text('宛先と文面を確認してください。資料を添付する場合はメールアプリをお使いください。', 'Check the recipient and message. Use your mail app if you need to attach documents.')[lang]
            : text('メールアプリで下書きを開きます。必要な資料はご自身で添付してください。', 'Open the draft in your mail app and attach any required documents.')[lang]}</p>}
          {action === 'email' && googleClientId() ? sent ? <p role="status">{text('送信しました', 'Sent')[lang]} · <a href={sentLink(sent.email, sent.messageId)} target="_blank" rel="noreferrer">{text('Gmailで見る', 'View in Gmail')[lang]} ↗</a></p> : <>
            <label>{text('宛先', 'To')[lang]}<input type="email" multiple value={recipient} disabled={mailConfirm || mailBusy} aria-invalid={!!recipient && !validRecipients(recipient)} onChange={e => setRecipient(e.target.value)} /></label>
            {recipient && !validRecipients(recipient) && <p role="alert">{text('メールアドレスを確認してください。', 'Check the email address.')[lang]}</p>}
            <label>{text('件名', 'Subject')[lang]}<input value={subject} disabled={mailConfirm || mailBusy} onChange={e => setSubject(e.target.value)} /></label>
            <label>{text('本文', 'Message')[lang]}<textarea rows={14} value={body} disabled={mailConfirm || mailBusy} onChange={e => setBody(e.target.value)} /></label>
            {googleSession && <p>{text(`${googleSession.email} から送信します`, `Sending from ${googleSession.email}`)[lang]}</p>}
            {mailConfirm && <div className="notice info mail-confirm" data-testid="mail-confirm"><p>{text('宛先', 'To')[lang]}: {recipient}<br />{text('件名', 'Subject')[lang]}: {subject}</p>
              <button className="button primary" disabled={mailBusy} onClick={() => void sendMail()}>{text('送信する', 'Send')[lang]}</button>{' '}
              <button className="button secondary" disabled={mailBusy} onClick={() => setMailConfirm(false)}>{text('戻る', 'Back')[lang]}</button>
            </div>}
          </> : <details open={!email}><summary>{email ? text('メール全文', 'Full email')[lang] : text('電話台本', 'Phone script')[lang]}</summary>
          <pre className="inquiry-readable-text">{email ? `${text('件名：', 'Subject: ')[lang]}${email.subject}\n\n${email.body}` : callScript}</pre></details>}
          <details className="inquiry-contact-packet">
            <summary>{text('参考情報', 'Details for reference')[lang]}</summary>
            <PacketContents packet={packet} site={site} result={result} lang={lang} />
          </details>
          {failed === 'code' && <p role="alert">{tr('incorrectAccessCode', lang)}</p>}
          {failed === 'service' && <p role="alert">{text('音声サービスで通話を開始できませんでした。設定とエージェントの稼働を確認してください。', 'Could not start the demo call. Check the voice service and agent worker.')[lang]}</p>}
          {mailError && <p role="alert">{mailError}</p>}
          <div className="inquiry-action-row">
            <button data-inquiry-cancel className="button secondary" disabled={starting || mailBusy} onClick={close}>{sent ? text('閉じる', 'Close')[lang] : CANCEL[lang]}</button>
            {action === 'demo'
              ? <button className="button primary" disabled={starting || !voiceService} onClick={() => void start()}>{starting ? text('開始中…', 'Starting…')[lang] : START_DEMO[lang]}</button>
              : email && !sent
                ? <>{googleClientId() && !mailConfirm && (googleSession ? <button className="button primary" disabled={mailBusy || !validRecipients(recipient)} onClick={() => setMailConfirm(true)}>{text('この内容で送信', 'Send this email')[lang]}</button> : <button className="button primary" disabled={mailBusy} onClick={() => void connectMail()}>{text('Googleでサインイン', 'Sign in with Google')[lang]}</button>)}
                  <a className={googleClientId() ? 'button secondary' : 'button primary'} href={mailto(googleClientId() ? recipient : address ?? '', googleClientId() ? subject : email.subject, googleClientId() ? body : email.body)} onClick={event => { if (mailBusy || mailConfirm) { event.preventDefault(); return } if (markAsked()) close(); else event.preventDefault() }}>{googleClientId() ? text('メールアプリで開く', 'Open mail app')[lang] : text('メールアプリを開く', 'Open mail app')[lang]}</a></>
                : null}
          </div>
        </div>}
    </Modal>}
  </>
}
