import { Feedback } from '../backend/launcher'
import { recordUsage } from '../backend/client'
import { centroid } from '@turf/turf'
import { coordinates, jstDate } from '../format'
import { Suspense, useState } from 'react'
import { lazyRetry } from '../lazyRetry'
import { SectionBoundary } from './ui'
import { sitePlace } from '../engine/addressLots'
import { usesPublicData, deliverableRows, downloadCsv, exportSurvey, statuses, surveyFilename, surveyTitle } from '../engine/deliverable'
import type { Inquiry } from '../engine/inquiries'
import { text, type Site, type Evaluation, type Assumptions, type InquiryRecord, type InquiryRecords, type Lang } from '../types'
import './survey.css'

const ScreeningReport = lazyRetry(() => import('./ScreeningReport'))
const OfficeMailList = lazyRetry(() => import('./OfficeMailList'))
const SurveyMaps = lazyRetry(() => import('./SurveyMaps'))
/** Rows whose map is shown inside the row itself: zoning, farmland, forest and hazards. */
const evidenceRows = [1,3,4,11]
export type SurveyTab = 'results' | 'form' | 'screening' | 'mail' | 'maps'
const SurveyForm = lazyRetry(() => import("./SurveyForm"))
export type SurveyState = {forest?:import('../engine/forest').ForestResult;prefecture?:string;offline?:boolean;allLoading:boolean;pending:string[];roadLoading:boolean;failed:boolean;failedParts?:import('../types').Text[];retry:()=>void}
export function SurveyDeliverable({ initialMap, state,onForm,onInquiry,assumptions, standalone, frontage, site, result, records, items, lang, open }: {initialMap?:number;state:SurveyState; onForm?:(active:SurveyTab)=>void; onInquiry?:(id:string,record:InquiryRecord)=>void; assumptions:Assumptions; standalone?: boolean; frontage?: import('../engine/frontage').Frontage; site: Site; result: Evaluation; records: InquiryRecords; items: Inquiry[]; lang: Lang; open: (id: string) => void}) {
  const rows = deliverableRows(site, result, records, {items, frontage, forest:state.forest, powerAnswerMaxMonths: assumptions.powerAnswerMaxMonths}, lang)
  const [feedback, setFeedback] = useState('')
  const t = (ja: string, en: string) => text(ja, en)[lang]
  const [form,setForm] = useState<SurveyTab>(initialMap?'maps':'results')
  const [mapRow,setMapRow] = useState(initialMap??0)
  const [opened,setOpened] = useState<number[]>([])
  const sources:Record<string,number[]> = {forest:[4],landUse:[3,8],planning:[1,9],fill:[6],route:[12],offices:rows.map(r=>r.no),power:[3,12,13],roads:[3,10,12],hazards:[11],activeFault:[11],regulation:[1,9],site:[10]}
  const pendingRows = (state.allLoading ? rows.map(r=>r.no) : [...(state.roadLoading ? [10] : []),...state.pending.flatMap(s=>sources[s] ?? [])]).filter(no=>rows[no-1].status !== 'answered')
  const counts = (Object.keys(statuses) as (keyof typeof statuses)[]).map(status => ({status, count: rows.filter(r => !pendingRows.includes(r.no) && r.status === status).length}))
  const busy = state.allLoading || state.roadLoading || !!state.pending.length
  const status = busy ? <p role="status" className="survey-status no-print">{t('取得中… 完了後に書き出せます。','Loading… Export is available when retrieval finishes.')}</p>
    : state.failed || frontage === undefined && !state.offline ? <p role="status" className="survey-status no-print">{state.failedParts?.length
      ? t('一部を取得できませんでした：','Some data could not be retrieved: ')+state.failedParts.map(part=>part[lang]).join(t('、',', '))+t('。ほかの項目はそのまま使えます。','. The other rows are complete.')
      : frontage === undefined && !state.failed ? t('前面道路のデータを取得できませんでした。ほかの項目はそのまま使えます。','Frontage road data could not be retrieved. The other rows are complete.') : t('取得できませんでした','Could not retrieve data')} <button onClick={state.retry}>{t('再試行','Retry')}</button></p> : state.offline && frontage === undefined ? <p className="no-print">{t('前面道路は外部データをオンにして確認してください。','Enable external data to check frontage roads.')}</p> : null
  const changeForm = (value:SurveyTab) => {setForm(value);onForm?.(value)}
  const maps = (n:number) => {setMapRow(n);changeForm('maps')}
  const tabs = standalone && <nav className="sheet-tabs survey-actions no-print">
    <button aria-pressed={form==='results'} onClick={()=>changeForm('results')}>{t('調査成果表','Survey results')}</button>
    <button aria-pressed={form==='maps'} onClick={()=>changeForm('maps')}>{t('根拠図','Evidence maps')}</button>
    <button aria-pressed={form==='form'} onClick={()=>changeForm('form')}>{t('用地調査票（提出用）','Land survey sheet (submission)')}</button>
    <button aria-pressed={form==='screening'} onClick={()=>changeForm('screening')}>{t('初期スクリーニング報告書','Initial screening report')}</button>
    <button aria-pressed={form==='mail'} onClick={()=>changeForm('mail')}>{t('窓口への問い合わせメール','Office inquiry emails')}</button>
  </nav>
  if (form==='maps') return <>{tabs}<SectionBoundary lang={lang}><Suspense fallback={<p>{t('読み込み中','Loading')}</p>}>
    <SurveyMaps key={site.id} site={site} result={result} rows={rows} lang={lang} state={state} row={mapRow} select={setMapRow} records={records} onInquiry={onInquiry}/>
  </Suspense></SectionBoundary></>
  if (form==='screening') return <>{tabs}{status}<SectionBoundary lang={lang}><Suspense fallback={<p>{t('読み込み中','Loading')}</p>}><ScreeningReport key={site.id} site={site} result={result} rows={rows} lang={lang} busy={busy}/></Suspense></SectionBoundary></>
  if (form==='mail') return <>{tabs}{status}<SectionBoundary lang={lang}><Suspense fallback={<p>{t('読み込み中','Loading')}</p>}><OfficeMailList key={site.id} site={site} result={result} rows={rows} items={items} records={records} lang={lang} onRecord={onInquiry}/></Suspense></SectionBoundary></>
  if (form==='form') return <>{tabs}{status}<SectionBoundary lang={lang}><Suspense fallback={<p>{t('読み込み中','Loading')}</p>}>
    <SurveyForm retry={state.retry} pendingRows={pendingRows} key={site.id} site={site} assumptions={assumptions} result={result} rows={rows} lang={lang}
      locationSheet={onReady=><SectionBoundary lang={lang}><Suspense fallback={null}>
        <SurveyMaps site={site} result={result} rows={rows} lang={lang} state={state} row={0} onReady={onReady}/>
      </Suspense></SectionBoundary>}/>
  </Suspense></SectionBoundary></>
  const metadata = [[t('候補地名','Site name'),site.name[lang]],[t('住所・地番','Address and lot'),sitePlace(site,lang)],[t('座標','Coordinates'), coordinates(centroid(site.polygon).geometry.coordinates,lang)],[t('出力日','Export date'),jstDate(new Date().toISOString())]]
  return <article className="report-page survey-sheet">
    {tabs}{status}<header><small>PikaSite · {site.name[lang]}</small><h1>{surveyTitle[lang]}</h1><Feedback table page="deliverable" lang={lang} />
      <p>{sitePlace(site,lang)} {site.registryParts && site.boundaryBasis?.[lang]}</p>
      <p>{t('公開データでわかる項目と、窓口に確認が必要な項目を分けています。窓口の回答を記録すると、この表に反映されます。', 'This table distinguishes public data from questions for the responsible office. Recorded replies appear here.')}</p>
    </header>
    <div className="survey-bar" aria-hidden="true">{counts.filter(c => c.count).map(c => <i key={c.status} data-status={c.status} style={{ flex: c.count }} />)}</div>
    <div className="survey-counts">{counts.map(c => <span key={c.status} data-status={c.status}>{statuses[c.status][lang]} <b>{c.count}</b></span>)}</div>
    <div className="survey-actions no-print"><button disabled={busy} className="button secondary" onClick={async () => {
      try { await navigator.clipboard.writeText(exportSurvey(rows, lang, false)); void recordUsage('export', site.id); setFeedback(t('コピーしました', 'Copied')) }
      catch { setFeedback(t('コピーできません。CSVで保存してください。', 'Copy failed. Use CSV export.')) }
    }}>{t('コピー','Copy')}</button><button disabled={busy} className="button secondary" onClick={() => { downloadCsv(exportSurvey(rows, lang, true, metadata), surveyFilename(site.name[lang])); setFeedback(t('CSVを書き出しました','CSV exported')); void recordUsage('export', site.id) }}>{t('CSVで書き出す','Export CSV')}</button>{standalone && <button disabled={busy} className="button secondary" onClick={() => { void recordUsage('export', site.id); window.print() }}>{t('印刷','Print')}</button>}<small role="status">{feedback}</small></div>
    {rows.map(r => <details className={'survey-row'+(r.status === 'answered' ? ' answered' : '')} key={r.no}
      onToggle={e => {const open=e.currentTarget.open; setOpened(list => open ? [...new Set([...list,r.no])] : list.filter(n => n !== r.no))}}><summary>
      <b className="survey-no">{r.no}</b><strong>{r.label}</strong><span className="survey-chip" data-status={r.status}>{pendingRows.includes(r.no) ? t('取得中…','Loading…') : statuses[r.status][lang]}</span>
      <span className="survey-value">{r.no!==10 && !pendingRows.includes(r.no) && r.note && r.note+' · '}{!pendingRows.includes(r.no) && r.value.replaceAll('\n', ' / ')}</span>{r.date && (usesPublicData(r) || r.status==='answered') && <small>{r.status==='answered' ? [r.replyOffice,t('回答日','Reply date')].filter(Boolean).join(' · ') : t('公開データ（窓口未確認） · データ取得日','Public data (office unverified) · Retrieved')} · {jstDate(r.date)}</small>}{r.status !== 'answered' && <small>{t('次に聞く相手','Next contact')} · {r.askWho}</small>}
    </summary><div className="survey-detail" hidden={pendingRows.includes(r.no)}>{[...new Set([r.status === 'answered' ? '' : r.value, r.note, r.basis, r.source])].filter(Boolean).map(v => <p key={v}>{v}</p>)}
      {r.status !== 'answered' && ([3,8].includes(r.no) && result.landUse?.state==='failed' || r.no === 6 && result.fill?.state === 'failed' || [1,9].includes(r.no) && result.planning?.state==='failed') && <button onClick={state.retry}>{t('再試行','Retry')}</button>}
      {standalone && evidenceRows.includes(r.no) && opened.includes(r.no) && !pendingRows.includes(r.no) && <SectionBoundary lang={lang}><Suspense fallback={null}>
        <SurveyMaps key={site.id+r.no} site={site} result={result} rows={rows} lang={lang} state={state} row={r.no} compact/>
      </Suspense></SectionBoundary>}
      {standalone && [1,3,4,11,15].includes(r.no) && <button className="button secondary" onClick={()=>maps(r.no)}>{t('根拠図で照合','Check evidence map')}</button>}
      {r.links.map(url => <a key={url} href={url} target="_blank" rel="noreferrer">{new URL(url).hostname} ↗ </a>)}
      {r.inquiryId && <button className="button secondary" onClick={() => open(r.inquiryId!)}>{t('確認項目を見る','View confirmation items')}</button>}
      {r.no === 15 && items.some(i => i.id === 'water') && <button className="button secondary" onClick={() => open('water')}>{t('水道の確認項目を見る','View water confirmation items')}</button>}
    </div></details>)}
  </article>
}
