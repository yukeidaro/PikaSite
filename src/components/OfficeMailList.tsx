import { addEvent } from '../engine/officeProgress'
import { useMemo, useRef, useState } from 'react'
import { deviceKey, projectRead, projectWrite } from '../backend/cloudStore'
import type { SurveyRow } from '../engine/deliverable'
import { emptyRecord, type Inquiry } from '../engine/inquiries'
import { mailto } from '../engine/inquiryEmail'
import { officeMails, validRecipients, type OfficeMail, type Sender } from '../engine/officeMail'
import { saveDraft, draftLink, googleClientId, GoogleMailError, sendDraft, sentLink, signIn } from '../engine/googleMail'
import { googleMailErrorText } from '../engine/googleMailErrorText'
import { setGoogleSession, useGoogleSession } from '../engine/googleSession'
import { jstDate } from '../format'
import { text, type Evaluation, type InquiryRecord, type InquiryRecords, type Lang, type Site } from '../types'
import { Modal } from './ui'

type Edit = { to?: string; subject?: string; body?: string; include?: boolean }
type Result = { draftId?: string; messageId?: string; sent?: boolean; error?: string }
/** What survives a reload: the Gmail draft and whether it was sent. Errors stay in this view. */
const stored = (all: Record<string, Result>) => {
  const kept = Object.entries(all).flatMap(([id, r]) => r.draftId || r.sent ? [[id, { draftId: r.draftId, messageId: r.messageId, sent: r.sent }] as const] : [])
  return kept.length ? JSON.stringify(Object.fromEntries(kept)) : null
}
// Keep line breaks; drop other control characters (they could break mail headers).
const clean = (value: string) => [...value].filter(c => c === '\n' || !/\p{Cc}/u.test(c)).join('')
function readJson<T>(read: () => string | null, fallback: T): T {
  try { return { ...fallback, ...JSON.parse(read() || '{}') } } catch { return fallback }
}

export default function OfficeMailList({ site, result, rows, items, records, lang, onRecord }: { site: Site; result: Evaluation; rows: SurveyRow[]; items: Inquiry[]; records: InquiryRecords; lang: Lang; onRecord?: (id: string, record: InquiryRecord) => void }) {
  const t = (ja: string, en: string) => text(ja, en)[lang]
  const key = 'pika:mail:' + site.id
  const senderKey = deviceKey('pika:mail:sender')
  const [sender, setSender] = useState<Sender>(() => readJson(() => localStorage.getItem(senderKey), { company: '', name: '', phone: '' }))
  const [edits, setEdits] = useState<Record<string, Edit>>(() => readJson(() => projectRead(key, localStorage), {}))
  const session = useGoogleSession()
  const [signing, setSigning] = useState<AbortController | null>(null)
  const resultsKey = 'pika:mail-sent:' + site.id
  const [results, setResults] = useState<Record<string, Result>>(() => readJson(() => projectRead(resultsKey, localStorage), {}))
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [message, setMessage] = useState('')
  const configured = !!googleClientId()
  const base = useMemo(() => officeMails(site, result, rows, items, records, sender, lang), [site, result, rows, items, records, sender, lang])
  const mails = base.map(m => ({ ...m, to: edits[m.id]?.to ?? m.to, subject: edits[m.id]?.subject ?? m.subject, body: edits[m.id]?.body ?? m.body, include: edits[m.id]?.include ?? m.needed, edited: edits[m.id]?.body !== undefined }))
  // A send recorded on the office (here or from its inquiry card) counts too, so a reload never offers it again.
  const outcome = (m: { id: string; inquiryId: string }): Result | undefined => {
    const sent = m.id === m.inquiryId ? records[m.id]?.mailMessageId : undefined
    return results[m.id]?.sent || !sent ? results[m.id] : { ...results[m.id], sent: true, messageId: sent }
  }
  const chosen = mails.filter(m => m.include && !outcome(m)?.sent)
  const sendable = chosen.filter(m => validRecipients(m.to))
  const latest = useRef(edits)
  latest.current = edits
  const latestResults = useRef(results)
  latestResults.current = results

  function keep(id: string, change: (previous: Result | undefined) => Result) {
    const next = { ...latestResults.current, [id]: change(latestResults.current[id]) }
    latestResults.current = next
    setResults(next)
    try { projectWrite(resultsKey, stored(next), localStorage) } catch { /* kept in this view */ }
  }

  function edit(id: string, change: Edit) {
    const next = { ...latest.current, [id]: { ...latest.current[id], ...change } }
    setEdits(next)
    try { projectWrite(key, JSON.stringify(next), localStorage) } catch { setMessage(t('入力はこの画面だけに保持します。', 'Changes are kept in this view only.')) }
  }
  function changeSender(field: keyof Sender, value: string) {
    const next = { ...sender, [field]: clean(value).replace(/\n/g, ' ') }
    setSender(next)
    try { localStorage.setItem(senderKey, JSON.stringify(next)) } catch { /* kept in this view */ }
  }
  const explain = (error: unknown) => googleMailErrorText(error, lang)

  async function connect() {
    const controller = new AbortController()
    setSigning(controller)
    setMessage(t('別の画面でGoogleにサインインしてください。', 'Sign in to Google in the new window.'))
    try {
      const next = await signIn(session?.email, controller.signal)
      setGoogleSession(next)
      setMessage(t(`${next.email} でサインインしました。`, `Signed in as ${next.email}.`))
    } catch (error) {
      if (error instanceof GoogleMailError && error.kind === 'expired') setGoogleSession(null)
      setMessage(explain(error))
    } finally { setSigning(null) }
  }

  async function drafts(list: typeof mails) {
    if (!session) return
    setBusy(true)
    let made = 0
    for (const mail of list) {
      try {
        // Saving again refreshes the same draft instead of leaving a second copy in Drafts.
        const draft = await saveDraft(session, latestResults.current[mail.id]?.draftId, mail)
        made++
        keep(mail.id, () => draft)
      } catch (error) {
        keep(mail.id, r => ({ ...r, error: explain(error) }))
        if (error instanceof GoogleMailError && error.kind === 'expired') { setGoogleSession(null); break }
      }
    }
    setBusy(false)
    setMessage(t(`Gmailに下書きを${made}件作りました。まだ送信していません。`, `Created ${made} Gmail drafts. Nothing has been sent.`))
  }

  async function send() {
    if (!session) return
    setConfirm(false)
    setBusy(true)
    let sent = 0
    for (const mail of sendable) {
      try {
        // Send exactly what is on screen now: refresh the draft made earlier (no duplicate left in Drafts), or make one.
        const draft = await saveDraft(session, latestResults.current[mail.id]?.draftId, mail)
        const done = await sendDraft(session, draft.draftId)
        sent++
        keep(mail.id, () => ({ ...draft, messageId: done.messageId, sent: true }))
        const record = records[mail.inquiryId] ?? emptyRecord()
        const now = new Date().toISOString()
        const answered = record.status === 'answered'
        // A follow-up leaves the recorded reply and the rows it answered as they are, and notes that the office was asked again.
        onRecord?.(mail.inquiryId, addEvent({ ...record, ...(answered ? { reAskedAt: now } : { status: 'asked', date: jstDate(now), appliesTo: mail.rows.map(r => r.no) }), sentRecipient: mail.to, mailThreadId: done.threadId, mailMessageId: done.messageId, mailFrom: session.email, mailReply: undefined, mailBounced: undefined, mailCheckedAt: undefined }, 'email', mail.to, now))
      } catch (error) {
        keep(mail.id, r => ({ ...r, error: explain(error) }))
        if (error instanceof GoogleMailError && error.kind === 'expired') { setGoogleSession(null); break }
      }
    }
    setBusy(false)
    setMessage(t(`${sent}件を送信しました。窓口の状態を「照会中」にしました。`, `Sent ${sent}. Those offices are now marked as in progress.`))
  }

  const statusLabel = (m: OfficeMail) => m.needed ? t('窓口に要確認', 'Needs the office') : t('公開データで確認済み（念のため確認）', 'Public data checked (optional check)')
  return <article className="report-page survey-sheet office-mail">
    <header>
      <h1>{t('窓口への問い合わせメール', 'Office inquiry emails')}</h1>
      <p>{t('調査成果表で「窓口に要確認」の項目を、窓口ごとに1通のメールにまとめました。中身を確かめてから、Gmailの下書きにするか、送信してください。', 'Items that need an office are grouped into one email per office. Check each one, then save them as Gmail drafts or send them.')}</p>
      <p className="office-mail-safety">{t('このアプリが勝手にメールを送ることはありません。送信は、あなたが「送信」を押して確認したときだけ、あなたのGmailから送られます。宛先は、窓口の公開ページに載っているものだけを自動で入れます。', 'This app never sends on its own. Mail goes from your own Gmail only after you press Send and confirm. Only addresses printed on the office’s published page are filled in for you.')}</p>
    </header>

    <section className="office-mail-setup no-print">
      <fieldset><legend>{t('差出人（本文の名乗りと署名に入ります）', 'Sender (used in the greeting and signature)')}</legend>
        {(['company', 'name', 'phone'] as const).map(field => <label key={field}>{{ company: t('会社名', 'Company'), name: t('氏名', 'Name'), phone: t('電話（任意）', 'Phone (optional)') }[field]}<input value={sender[field]} onChange={e => changeSender(field, e.target.value)} /></label>)}
      </fieldset>
      <div className="office-mail-google">
        {!configured ? <p>{t('Google連携は準備中です（管理者の設定待ち）。今は、1通ずつ「メールアプリで開く」か「コピー」で送れます。', 'Google sign-in is not set up yet. For now, open each email in your mail app or copy it.')}</p>
          : session ? <p>{t('Gmail：', 'Gmail: ')}<b>{session.email}</b> <button className="button secondary" onClick={() => { setGoogleSession(null); setMessage(t('サインアウトしました。', 'Signed out.')) }}>{t('サインアウト', 'Sign out')}</button></p>
          : signing ? <p>{t('Googleの画面でサインインしています…', 'Signing in on Google…')} <button className="button secondary" onClick={() => signing.abort()}>{t('キャンセル', 'Cancel')}</button></p>
          : <p><button className="button primary" onClick={() => void connect()}>{t('Googleでサインイン（最初の1回だけ許可）', 'Sign in with Google')}</button> <small>{t('Gmailの下書き作成と送信にだけ使います。受信メールは読みません。', 'Used only to create and send drafts. Your inbox is not read.')}</small></p>}
      </div>
      <div className="survey-actions">
        <span>{t(`選んだメール ${chosen.length}件（宛先あり ${sendable.length}件）`, `${chosen.length} selected (${sendable.length} with an address)`)}</span>
        <button className="button secondary" disabled={!session || busy || !chosen.length} onClick={() => void drafts(chosen)}>{t('Gmailの下書きにする', 'Save as Gmail drafts')}</button>
        <button className="button primary" disabled={!session || busy || !sendable.length} onClick={() => setConfirm(true)}>{t('送信する…', 'Send…')}</button>
        <small role="status">{message}</small>
      </div>
    </section>

    {!mails.length && <p>{t('窓口に確認するメールはありません（すべて回答済み）。', 'No office emails needed (all answered).')}</p>}
    {mails.map(m => {
      const r = outcome(m)
      const recipientOk = !m.to || validRecipients(m.to)
      return <section key={m.id} className={'office-mail-item' + (m.include ? '' : ' off')}>
        <header>
          <label className="office-mail-include"><input type="checkbox" checked={m.include} disabled={!!r?.sent} onChange={e => edit(m.id, { include: e.target.checked })} /> <b>{m.office}</b></label>
          <span className="survey-chip" data-status={m.needed ? 'ask' : 'estimate'}>{statusLabel(m)}</span>
          {r?.sent ? <span className="office-mail-done">{t('送信済み', 'Sent')}{session && r.messageId && <> · <a href={sentLink(session.email, r.messageId)} target="_blank" rel="noreferrer">{t('Gmailで見る', 'View in Gmail')} ↗</a></>}</span>
            : r?.draftId ? <span className="office-mail-done">{t('下書きあり', 'Draft saved')}{session && r.messageId && <> · <a href={draftLink(session.email, r.messageId)} target="_blank" rel="noreferrer">{t('Gmailで開く', 'Open in Gmail')} ↗</a></>}</span> : null}
          {r?.error && <span role="alert" className="office-mail-error">{r.error}</span>}
        </header>
        <p className="office-mail-rows">{m.rows.map(row => <span key={row.no}>{String(row.no).padStart(2, '0')} {row.label}</span>)}</p>
        <label>{t('宛先', 'To')}<input type="email" multiple value={m.to} aria-invalid={!recipientOk} placeholder={t('窓口のWebページで確かめたメールアドレス', 'Address from the office’s web page')} onChange={e => edit(m.id, { to: clean(e.target.value).replace(/\n/g, '') })} /></label>
        <small className="office-mail-hint">{m.toSource ? <>{t('公開ページに記載のアドレス', 'Address printed on the published page')} · <a href={m.toSource} target="_blank" rel="noreferrer">{t('出典', 'Source')} ↗</a></>
          : <>{t('宛先は自動で入れていません。窓口のWebページか電話で確かめたアドレスを入れてください。メールの窓口がない場合は、電話かフォームで問い合わせてください。', 'No address is filled in. Enter one you confirmed on the office’s web page or by phone. If the office has no email, use its phone or form.')}{m.officePage && <> · <a href={m.officePage} target="_blank" rel="noreferrer">{t('窓口のページ', 'Office page')} ↗</a></>}</>}
          {!recipientOk && <b> {t('メールアドレスの形になっていません。', 'This is not a valid email address.')}</b>}</small>
        <label>{t('件名', 'Subject')}<input value={m.subject} onChange={e => edit(m.id, { subject: clean(e.target.value).replace(/\n/g, ' ') })} /></label>
        <details><summary>{t('本文を見る・直す', 'View or edit the message')}{m.edited && t('（手直しあり）', ' (edited)')}</summary>
          <textarea rows={18} value={m.body} onChange={e => edit(m.id, { body: clean(e.target.value) })} />
          <button className="button secondary" onClick={async ()=>{
            try {
              await navigator.clipboard.writeText(m.body)
              setMessage(t('フォーム用に本文をコピーしました。','Copied the message for the form.'))
            } catch { setMessage(t('本文を選択してコピーしてください。','Select and copy the text manually.')) }
          }}>{t('問い合わせフォーム用に本文をコピー','Copy body for contact form')}</button>
          {m.edited && <button className="button secondary" onClick={() => edit(m.id, { body: undefined })}>{t('自動の文面に戻す', 'Restore generated text')}</button>}
        </details>
        <p className="survey-actions">
          <a className="button secondary" href={mailto(validRecipients(m.to) ? m.to : '', m.subject, m.body)}>{t('メールアプリで開く', 'Open in mail app')}</a>
          <button className="button secondary" onClick={async () => { try { await navigator.clipboard.writeText(`${t('宛先', 'To')}: ${m.to}\n${t('件名', 'Subject')}: ${m.subject}\n\n${m.body}`); setMessage(t('コピーしました。', 'Copied.')) } catch { setMessage(t('コピーできませんでした。', 'Copy failed.')) } }}>{t('コピー', 'Copy')}</button>
        </p>
      </section>
    })}

    {confirm && <Modal title={t('この内容で送信しますか', 'Send these emails?')} lang={lang} onClose={() => setConfirm(false)}>
      <p>{t(`${session?.email} から、次の${sendable.length}件を送ります。送ったメールは取り消せません。`, `These ${sendable.length} emails go from ${session?.email}. Sent mail cannot be recalled.`)}</p>
      <ul className="office-mail-confirm">{sendable.map(m => <li key={m.id}><b>{m.office}</b><br />{t('宛先', 'To')}: {m.to}<br />{t('件名', 'Subject')}: {m.subject}</li>)}</ul>
      {chosen.length > sendable.length && <p>{t(`宛先のない${chosen.length - sendable.length}件は送りません（下書きにはできます）。`, `${chosen.length - sendable.length} without an address will not be sent (you can still save them as drafts).`)}</p>}
      <p className="survey-actions"><button className="button secondary" onClick={() => setConfirm(false)}>{t('やめる', 'Cancel')}</button><button className="button primary" onClick={() => void send()}>{t(`${sendable.length}件を送信する`, `Send ${sendable.length}`)}</button></p>
    </Modal>}
  </article>
}
