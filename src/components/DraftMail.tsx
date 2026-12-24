import { useState } from 'react'
import { text, type Site, type Lang } from '../types'
import { consultationMail } from '../engine/inquiryEmail'
import type { Inquiry } from '../engine/inquiries'
import { printedContact } from '../engine/printedContact'
import { utilityRegion } from '../engine/inquiryState'
import { regionalSources } from '../data/utilitySources'
import { tr } from '../i18n'

export function DraftMail({site,lang,item,draft,record}: {site:Site; lang:Lang; item?:Inquiry; draft:string; record:(recipient:string)=>boolean}) {
  const sourced = printedContact(item?.official,'email')
  const region = utilityRegion(site)
  const page = item?.official?.url || (region && regionalSources[region].guide)
  const [address,setAddress] = useState<string | null>(null)
  const recipient = address ?? sourced?.value ?? ''
  const [subject,setSubject] = useState(text(`電力供給の事前相談（${site.name.ja}）`,`Electricity supply pre-consultation (${site.name.en})`)[lang])
  const [opened,setOpened] = useState<string | null>(null)
  const [sentAddress,setSentAddress] = useState('')
  const [message,setMessage] = useState('')
  return <form className="draft-mail" onSubmit={async event => {
    event.preventDefault()
    const mail = consultationMail(recipient,subject,draft)
    setMessage(''); setOpened(null)
    if (mail.copyBody) {
      try { await navigator.clipboard.writeText(draft) } catch { setMessage(tr('copyFailed',lang)); return }
      setMessage(text('本文が長いのでコピーしました。メールに貼り付けてください。','The long body was copied. Paste it into your email.')[lang])
    }
    window.location.href = mail.href
    setSentAddress(recipient); setOpened(recipient)
  }}>
    <label>{text('宛先','Recipient')[lang]}<input type="email" value={recipient} onChange={e => setAddress(e.target.value)} /></label>
    {sourced && recipient === sourced.value && <a href={sourced.source.url} target="_blank" rel="noreferrer">{sourced.source.title}</a>}
    <label>{text('件名','Subject')[lang]}<input value={subject} onChange={e => setSubject(e.target.value)} /></label>
    {page && <a href={page} target="_blank" rel="noreferrer">{text('公式の申込み・問い合わせページ','Official application and contact page')[lang]}</a>}
    <p>{text('このアプリからは送信されません。お使いのメールアプリで内容を確かめてから送信してください。','This app never sends email. Review and send the message in your own mail app.')[lang]}</p>
    <button className="button primary">{text('メールアプリで開く','Open in mail app')[lang]}</button>
    <p role="status">{message}</p>
    {opened !== null && <div>{!opened && <label>{text('送信した宛先','Address used to send')[lang]}<input type="email" value={sentAddress} onChange={e => setSentAddress(e.target.value)} /></label>}
      <button type="button" className="button secondary" disabled={!sentAddress} onClick={event => {
        if ((!opened && !event.currentTarget.form?.reportValidity()) || !record(sentAddress)) return
        setMessage(text('照会中として記録しました。','Recorded as awaiting a reply.')[lang]); setOpened(null)
      }}>{text('送信したことを記録する','Record that I sent it')[lang]}</button></div>}
  </form>
}
