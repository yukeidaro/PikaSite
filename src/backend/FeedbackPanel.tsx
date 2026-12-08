import { useEffect, useRef, useState } from 'react'
import { text } from '../types'
import { backendConfigured, sendFeedback } from './client'
import { buildFeedback, feedbackSiteName, categories, type FeedbackContext } from './model'

const drafts = new Map<string, string>()
const pages = {login: text('ログイン', 'Login'), map: text('地図','Map'), deliverable: text('調査成果表','Deliverable'), report: text('レポート','Report'), inquiries: text('問い合わせ','Inquiries')}
export default function FeedbackPanel({context, table, close}: {context: FeedbackContext; table?: boolean; close: () => void}) {
  const {lang} = context
  const t = (ja: string, en: string) => text(ja, en)[lang]
  const [category, setCategory] = useState(table ? 'missing' : 'other')
  const [rating, setRating] = useState<number | null>(null)
  const draftKey = JSON.stringify([context.page, context.siteName])
  const [message, setMessage] = useState(() => drafts.get(draftKey) ?? '')
  const [position, setPosition] = useState(false)
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'error' | 'copied' | 'manual'>('idle')
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const node = dialog.current
    node?.showModal()
    return () => node?.close()
  }, [])
  const payload = buildFeedback(context, category, rating, message, position, __APP_VERSION__)
  const summary = [pages[context.page][lang], feedbackSiteName(context.siteName, position), lang, __APP_VERSION__].filter(Boolean).join(' · ')
  const composed = payload && [summary, categories[category as keyof typeof categories][lang], rating && String(rating) + '/5', payload.message].filter(Boolean).join('\n')
  const send = async () => {
    if (!payload || status === 'sending') return
    setStatus('sending')
    const result = await sendFeedback(payload)
    if (result.ok && drafts.get(draftKey) === message) drafts.delete(draftKey)
    setStatus(result.ok ? 'sent' : 'error')
  }
  return <dialog className="feedback-panel no-print" ref={dialog} onCancel={e => {e.preventDefault(); e.stopPropagation(); close()}} aria-labelledby="feedback-title">
    <header><h2 id="feedback-title">{t('フィードバック','Feedback')}</h2><button onClick={close}>{t('閉じる','Close')}</button></header>
    {status === 'sent' ? <p role="status">{t('フィードバックありがとうございます。','Thank you for your feedback.')}</p> : <>
      <fieldset disabled={status === 'sending'}><legend>{t('種類','Category')}</legend>
        {Object.entries(categories).map(([key,label]) => <button key={key} aria-pressed={category === key} onClick={() => setCategory(key)}>{label[lang]}</button>)}</fieldset>
      <fieldset disabled={status === 'sending'}><legend>{t('評価（任意）','Rating (optional)')}</legend>
        {[1,2,3,4,5].map(n => <button key={n} aria-pressed={rating === n} onClick={() => setRating(rating === n ? null : n)}>{n}</button>)}</fieldset>
      <label>{t('気づいたことを一言でもどうぞ','What did you notice?')}<textarea aria-label={t("フィードバック","Feedback")} rows={4} maxLength={4000} disabled={status === 'sending'} value={message} onChange={e => {drafts.set(draftKey, e.target.value); setMessage(e.target.value); setStatus('idle')}} /></label>
      <small>{t('送る内容','Included')} · {summary}</small>
      {context.position && <label><input type="checkbox" checked={position} disabled={status === 'sending'} onChange={e => setPosition(e.target.checked)} />{t('候補地の位置も送る','Include site location')}{position && <small>{context.position.slice(0,2).join(', ')}</small>}</label>}
      {message.trim() && !payload && <p role="alert">{t('位置を含めて4000文字以内にしてください。','Use up to 4,000 characters including the location.')}</p>}
      {!backendConfigured() && <p>{t('このデモでは送信先が未設定です。文面をコピーしてメールでお送りください。','This demo has no feedback destination. Copy your feedback and send it by email.')}</p>}
      {status === 'error' && <p role="alert">{t('送信できませんでした。再試行するか、コピーしてください。','Could not send. Retry or copy your feedback.')}</p>}
      {backendConfigured() && <button className="button primary" onClick={send} disabled={!payload || status === 'sending'}>{status === 'error' ? t('再試行','Retry') : t('送信','Send')}</button>}
      <button disabled={!composed || status === 'sending'} onClick={async () => {
        try { await navigator.clipboard.writeText(composed!); setStatus('copied') } catch {setStatus('manual')}
      }}>{t('コピー','Copy')}</button>
      {status === 'copied' && <span role="status">{t('コピーしました','Copied')}</span>}
      {status === 'manual' && <label>{t('選択してコピーしてください。','Select the text and copy it.')}<textarea readOnly value={composed || ''} onFocus={e => e.target.select()} /></label>}
    </>}
  </dialog>
}
