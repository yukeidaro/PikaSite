import { flushSync } from "react-dom"
import { useEffect, useState } from 'react'
import { projectRead, projectWrite } from '../backend/cloudStore'
import { recordUsage } from '../backend/client'
import { surveyFilename, type SurveyRow } from '../engine/deliverable'
import { screeningReport, type ReportFields } from '../engine/screeningReport'
import { text, type Evaluation, type Lang, type Site } from '../types'

const fieldLabels = {recipient:text('提出先','Recipient'),project:text('案件名','Project'),number:text('報告書番号','Report number')}
const keys = Object.keys(fieldLabels) as (keyof ReportFields)[]
function read(key:string) {
  const fields:Partial<ReportFields> = {}
  try {
    const stored = JSON.parse(projectRead(key,localStorage) || '{}')
    for (const field of keys) if (typeof stored?.[field]==='string') fields[field]=stored[field]
  } catch { /* Use the site defaults when storage is unavailable. */ }
  return fields
}
export default function ScreeningReport({site,result,rows,lang,busy}:{site:Site; result:Evaluation; rows:SurveyRow[]; lang:Lang; busy:boolean}) {
  const key = 'pika:survey:screening:'+site.id
  const [saved,setSaved] = useState(()=>read(key))
  const [message,setMessage] = useState('')
  const [date,setDate] = useState(()=>new Date())
  const t = (ja:string,en:string)=>text(ja,en)[lang]
  useEffect(()=>{
    const refresh = (event:Event)=>{if ((event as CustomEvent<string>).detail===key) setSaved(read(key))}
    window.addEventListener('pika:projects',refresh)
    return ()=>window.removeEventListener('pika:projects',refresh)
  },[key])
  const fields = {recipient:'',project:site.name[lang],number:'',...saved}
  const report = (now:Date)=>screeningReport(site,result,rows,fields,lang,now)
  async function download() {
    try {
      const { screeningDocx } = await import('../engine/screeningDocx')
      const now = new Date()
      setDate(now)
      const bytes = screeningDocx(report(now))
      const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}))
      const link = document.createElement('a')
      link.href=url
      link.download=surveyFilename(site.name[lang],now,'docx',lang,fields.number)
      link.click()
      setTimeout(()=>URL.revokeObjectURL(url),1000)
      void recordUsage('export',site.id)
      setMessage(t('Wordファイルを書き出しました。','Word file exported.'))
    } catch {setMessage(t('Wordファイルを書き出せませんでした。もう一度お試しください。','Word export failed. Please retry.'))}
  }
  return <article className="report-page survey-sheet screening-report">
    <div className="survey-actions no-print">{keys.map(k=><label key={k}>{fieldLabels[k][lang]}<input value={fields[k]} onChange={event=>{
      const next = {...saved,[k]:event.target.value.replace(/\p{Cc}/gu,'')}
      setSaved(next)
      try {projectWrite(key,JSON.stringify(next),localStorage)} catch {setMessage(t('入力はこの画面だけに保持します。','Changes are available in this view only.'))}
    }}/></label>)}
    <button className="button secondary" disabled={busy} onClick={download}>{t('Wordで書き出す','Export Word')}</button>
    <button className="button secondary" disabled={busy} onClick={()=>{flushSync(()=>setDate(new Date()));window.print();void recordUsage('export',site.id)}}>{t('印刷','Print')}</button><small role="status">{message}</small></div>
    {report(date).map((b,i)=>{
      if (b.kind==='table') {
        const row = (cells:string[],n:number)=><tr key={n}>{cells.map((v,j)=>b.header && n===0 || !b.header && j%2===0 ? <th key={j}>{v}</th> : <td key={j}>{v}</td>)}</tr>
        return <table key={i}><colgroup>{b.widths.map((w,j)=><col key={j} style={{width:w+'%'}}/>)}</colgroup>{b.header && <thead>{row(b.rows[0],0)}</thead>}<tbody>{b.rows.map((cells,n)=>b.header && n===0 ? null : row(cells,n))}</tbody></table>
      }
      return b.kind==='title'?<h1 key={i}>{b.value}</h1>:b.kind==='heading'?<h2 key={i}>{b.value}</h2>:<p key={i}>{b.value}</p>
    })}
  </article>
}
