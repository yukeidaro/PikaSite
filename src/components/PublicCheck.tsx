import { useEffect, useState } from 'react'
import { centroid } from '@turf/turf'
import { dataUrl } from '../data'
import { coordinates, jstDate } from '../format'
import { text, type InquiryRecord, type Lang, type MapCheck, type Site, type WaterCheck } from '../types'
import { sitePlace } from '../engine/addressLots'
import { downloadFile } from '../engine/deliverable'
import { eadas } from '../engine/forest'
import { emptyRecord } from '../engine/inquiries'
import { boundaryGeoJson, connectionLabels, eadasLink, waterQuestion } from '../engine/mapCheck'
import { waterDirectory, type waterDesk } from '../engine/waterDesk'

type Props = {
  site:Site;lang:Lang;water:ReturnType<typeof waterDesk>|null
  record?:InquiryRecord;onRecord?:(record:InquiryRecord)=>void
}
const blank:WaterCheck={supplier:'',main:'',position:'',diameter:'',connection:''}

export default function PublicCheck({site,lang,water,record,onRecord}:Props) {
  const t=(ja:string,en:string)=>text(ja,en)[lang]
  const today=jstDate(new Date().toISOString())
  const [check,setCheck]=useState<MapCheck>(()=>record?.mapCheck ?? {date:today,source:'',memo:''})
  const [w,setWater]=useState(check.water ?? blank)
  const [message,setMessage]=useState('')
  const [directory,setDirectory]=useState<Parameters<typeof waterDirectory>[1]>()
  const isWater=!!water
  useEffect(()=>{
    if (!isWater) return
    const controller=new AbortController()
    void fetch(dataUrl('water-directory.json'),{signal:controller.signal}).then(async r=>{
      if (r.ok) setDirectory(await r.json())
    }).catch(()=>{ /* The nationwide index stays available. */ })
    return ()=>controller.abort()
  },[isWater])
  const desk=waterDirectory(site,directory)
  const change=(patch:Partial<MapCheck>)=>{setCheck({...check,...patch});setMessage('')}
  const pipe=(patch:Partial<WaterCheck>)=>{setWater({...w,...patch});setMessage('')}
  const location=[sitePlace(site,lang)||site.name[lang],coordinates(centroid(site.polygon).geometry.coordinates,lang)].join(' · ')
  const badDiameter=!!w.diameter && !/^[1-9]\d{0,3}$/.test(w.diameter)
  const question=waterQuestion(badDiameter?{...w,diameter:''}:w,lang)
  const draft=[w.supplier.trim() && w.supplier.trim()+t(' ご担当者様',''),location,question].filter(Boolean).join('\n')
  const link=eadasLink(check.source)
  const badLink=!water && !!check.source.trim() && !link
  const canSave=water ? !badDiameter && w.supplier.trim() && check.source.trim() : check.memo.trim() && !badLink
  return <section className="public-check no-print">
    <div className="check-links">
      <h2>{water?t('給水区域と公開台帳を確認','Check service area and ledger'):t('EADASで敷地境界を照合','Check the boundary in EADAS')}</h2>
      {water ? <>
        {desk.utility && <a href={desk.utility[1]} target="_blank" rel="noreferrer">{desk.utility[0]} ↗</a>}
        <a href={desk.url} target="_blank" rel="noreferrer">{desk.label} {t('自治体の公式サイトを探す','Find the municipal website')} · J-LIS ↗</a>
        <p>{t('公開資料でわかった項目を入力してください。空欄だけが照会文に残ります。','Enter published findings. Only gaps will be included in the inquiry.')}</p>
      </> : <>
        <button className="button secondary" onClick={()=>downloadFile(boundaryGeoJson(site),'boundary.geojson','application/geo+json')}>{t('境界をGeoJSONで保存','Download boundary GeoJSON')}</button>
        <a href={eadas} target="_blank" rel="noreferrer">{t('EADASで地図を見る','Open EADAS')} ↗</a>
        <a href={eadas+'contents/gisbackmanual.pdf#page=39'} target="_blank" rel="noreferrer">{t('読込ガイド','Import guide')} ↗</a>
        <p>{t('「地図を見る」で利用条件を確認し、「作図メモ」→「メモを読み込み」で境界を開きます。「情報選択」で森林地域（土地利用基本計画）を選び、保安林・国有林・地域森林計画対象民有林と照合してください。','Check terms, import the boundary via 作図メモ → メモを読み込み, then choose 森林地域 in 情報選択 to compare the three forest layers.')}</p>
      </>}
    </div>
    <form onSubmit={e=>{
      e.preventDefault()
      if (!onRecord || !canSave) return
      onRecord({...(record??emptyRecord()),mapCheck:{...check,source:check.source.trim(),memo:check.memo.trim(),water:water?{...w,supplier:w.supplier.trim(),position:w.position.trim()}:undefined}})
      setMessage(t('調査成果表に反映しました。比較リストに残すには「候補地を保存」を押してください。','Applied to the survey. Save the candidate to keep it in the shortlist.'))
    }}>
      {water && <>
        <label className="check-double">{t('給水事業者','Water supplier')}
          <input list="water-providers" required maxLength={100} placeholder={water.suppliers?t('区域を確認して選択・入力','Select or type after checking coverage'):t('事業者名を入力','Enter supplier')} value={w.supplier} onChange={e=>pipe({supplier:e.target.value})}/>
          <datalist id="water-providers">{water.suppliers?.map(s=><option key={s} value={s}/>)}</datalist>
        </label>
        <label>{t('前面道路の本管','Frontage main')}<select value={w.main} onChange={e=>pipe({main:e.target.value as WaterCheck['main'],...e.target.value==='no' && {position:'',diameter:''}})}>
          <option value="">{connectionLabels[''][lang]}</option><option value="yes">{t('あり','Present')}</option><option value="no">{t('なし','Absent')}</option>
        </select></label>
        <label>{t('引き込み','Connection')}<select value={w.connection} onChange={e=>pipe({connection:e.target.value as WaterCheck['connection']})}>
          {Object.entries(connectionLabels).map(([v,label])=><option key={v} value={v}>{label[lang]}</option>)}
        </select></label>
        {w.main!=='no' && <>
          <label className="check-double">{t('本管の位置','Main location')}<input maxLength={140} value={w.position} onChange={e=>pipe({position:e.target.value,...e.target.value.trim() && {main:'yes'}})}/></label>
          <label>{t('口径（mm）','Diameter (mm)')}<input inputMode="numeric" aria-invalid={badDiameter} value={w.diameter}
            onChange={e=>{const diameter=e.target.value.normalize('NFKC');pipe({diameter,.../^[1-9]\d{0,3}$/.test(diameter) && {main:'yes'}})}}/>
            {badDiameter && <span role="alert">{t('1〜9999の整数を入力してください。','Use an integer from 1 to 9999.')}</span>}
          </label>
        </>}
      </>}
      <label>{t('確認日','Checked on')}<input type="date" required max={today} value={check.date} onChange={e=>change({date:e.target.value})}/></label>
      <label className="check-double">{water?t('出典（台帳名・URLなど）','Ledger name or source URL'):t('EADAS「URL出力」のリンク（任意）','EADAS map URL (optional)')}
        <input required={!!water} maxLength={4096} value={check.source} onChange={e=>change({source:e.target.value})} aria-invalid={badLink}/>
        {badLink && <span role="alert">{t('EADASの地図URLを入力してください。','Enter an EADAS map URL.')}</span>}
        {!water && link && <a href={link} target="_blank" rel="noreferrer">{t('照合先を開く','Open saved map')} ↗</a>}
      </label>
      <label className="check-double">{t('照合メモ','Check notes')}{water && t('（任意）',' (optional)')}
        <input maxLength={400} required={!water} value={check.memo} onChange={e=>change({memo:e.target.value})} placeholder={water?t('条件・回答部署など','Conditions, office'):t('重なりや不明点を記入','Overlap or uncertainties')}/>
      </label>
      {onRecord && <div className="check-actions">
        <button type="submit" className="button primary" disabled={!canSave}>{t('調査成果表に反映','Apply to survey')}</button>
        {record?.mapCheck && <button type="button" onClick={()=>{
          onRecord({...record,mapCheck:undefined});setWater(blank);setCheck({date:today,source:'',memo:''});setMessage(t('照合メモを解除しました','Check removed'))
        }}>{t('記録を解除','Remove check')}</button>}
      </div>}
    </form>
    {water && <div className="check-draft">{question ? <>
      <div><strong>{w.supplier.trim()?t('未確認項目の照会文','Open questions'):t('管轄を確認する文面','Supplier lookup request')}</strong><p>{draft}</p></div>
      <button className="button secondary" onClick={async()=>{
        try {await navigator.clipboard.writeText(draft);setMessage(t('コピーしました','Copied'))}
        catch {setMessage(t('上の文面を選択してコピーしてください。','Select the text above to copy it.'))}
      }}>{t('所在地と照会文をコピー','Copy site and inquiry')}</button>
    </> : <strong>{t('水道の未確認項目はありません。','No water questions remain.')}</strong>}</div>}
    <p role="status">{message}</p>
  </section>
}
