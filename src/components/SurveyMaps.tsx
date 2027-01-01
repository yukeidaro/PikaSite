import { lazyRetry } from '../lazyRetry'
import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { centroid } from '@turf/turf'
import { text, type Evaluation, type InquiryRecord, type InquiryRecords, type HazardKey, type Lang, type Site } from '../types'
import { coordinates, jstDate } from '../format'
import { sitePlace } from '../engine/addressLots'
import { ZONING_CATALOG } from '../config'
import { waterDesk } from '../engine/waterDesk'
import { fieldCredit, fieldSource, fieldValue } from '../engine/fieldMap'
import { landSources, okayamaNote } from '../engine/landUseData'
import { planningSource } from '../engine/planningData'
import { eadas, forestCredit, forestSource } from '../engine/forest'
import { FLOOD_LEGEND } from '../engine/raster'
import { composeSheetImage, drawSheet, height, hazardNames, rasterSurface, sheetLayers, surveyFrame, vectorSurface, width, type Background, type Surface } from '../engine/surveyMap'
import type { SurveyRow } from '../engine/deliverable'
import type { SurveyState } from './SurveyDeliverable'
import './surveyMaps.css'

const PublicCheck = lazyRetry(()=>import('./PublicCheck'))
type Props = {records?:InquiryRecords;onInquiry?:(id:string,record:InquiryRecord)=>void;site:Site; result:Evaluation; state:SurveyState; rows:SurveyRow[]; lang:Lang} &
  ({row:number;select:(row:number)=>void;onReady?:never;compact?:never} | {row:0;select?:never;onReady:(ready:boolean)=>void;compact?:never}
  | {row:number;compact:true;select?:never;onReady?:never})
const gsi='https://maps.gsi.go.jp/development/ichiran.html'
const portal='https://disaportal.gsi.go.jp/hazardmap/copyright/opendata.html'

function dateRange(dates:string[],lang:Lang) {
  const values=dates.filter(Boolean).sort()
  return [...new Set([values[0],values.at(-1)].filter(Boolean).map(date=>jstDate(date,lang)))].join(' – ')
}

/** Switch the caption and pixels together. A late response must never illustrate another parcel or layer. */
export function useSurface(request:(signal:AbortSignal)=>Promise<Surface|null>) {
  const [ready,setReady]=useState<{request:typeof request;surface:Surface|null;error?:boolean}>()
  useEffect(()=>{
    const abort=new AbortController()
    void request(abort.signal).then(surface=>{
      if (!abort.signal.aborted) setReady({request,surface})
    }).catch(()=>{ if (!abort.signal.aborted) setReady({request,surface:null,error:true}) })
    return ()=>abort.abort()
  },[request])
  return ready?.request===request ? ready : undefined
}

export default function SurveyMaps({site,lang,row,select,state,result,rows,onReady,records,onInquiry,compact}:Props) {
  const t=(ja:string,en:string)=>text(ja,en)[lang]
  const [hazard,setHazard]=useState<HazardKey>('flood')
  const [background,setBackground]=useState<Background>('seamlessphoto')
  const [opacity,setOpacity]=useState(64)
  const [wide,setWide]=useState(false)
  const checkId=row===4?'forest':row===15?'services':''
  const water=row===15?waterDesk(site,lang):null
  const hasOverlay=!!row && !water
  const [revision,retry]=useState(0)
  const target=useRef<HTMLCanvasElement>(null)
  const article=useRef<HTMLElement>(null)
  const frame=useMemo(()=>surveyFrame(site.polygon,wide),[site.polygon,wide])
  const metrics=result.categories.flatMap(c=>c.metrics)
  const zoning=metrics.find(m=>m.id==='zoning')
  const regional=!!zoning?.knownFraction && zoning.sourceUrl===ZONING_CATALOG
  const forest=row===4 ? state.forest : undefined
  const {prefecture}=state
  const city=site.municipalityCode
  const pending=row===4 ? forest?.state==='loading' : row===3 ? result.landUse?.state==='loading'
    : row===1 ? result.planning?.state==='loading' || state.pending.includes('regulation')
    : row===11 && state.pending.includes('hazards')
  const base=useSurface(useMemo(()=> (signal:AbortSignal)=>rasterSurface(frame,background,signal),[background,frame,revision]))
  const layer=useSurface(useMemo(()=>async (signal:AbortSignal)=>{
    if (!row || row===15 || pending) return null
    if (row===11) return rasterSurface(frame,hazard,signal)
    return vectorSurface(frame,row,lang,prefecture,city,forest,regional,site.polygon,signal)
  },[frame,row,lang,prefecture,city,forest,regional,hazard,revision,pending,site.polygon]))
  const loading=pending || !base || !layer
  const photo=background==='seamlessphoto'
  const backgroundName=photo?t('航空写真','Aerial photo'):t('淡色地図','Light map')
  const item=rows[row-1]
  const overlay=layer?.surface
  const baseMissing=!base?.surface || !!base.surface.missing
  const hazardMetric=metrics.find(m=>m.id===hazard)
  const hazardTitle=hazardNames[hazard][lang]
  const title=sheetLayers[row as keyof typeof sheetLayers][lang]+(row===11?' · '+hazardTitle:'')
  const missing=hasOverlay && (!overlay || overlay.missing>0)
  const noMap=(row===4 || row===3) && prefecture==='33'
  const source=row===4 ? [forestCredit[lang],forestSource]
    : row===3 ? [t('国土数値情報 農業地域（国土交通省・2015年度版）を加工 · CC BY 4.0','Adapted from MLIT agricultural regions, FY2015 · CC BY 4.0'),landSources[0]]
    : row===1 ? [regional ? t('国土数値情報 用途地域（国土交通省・2019年度）を加工','Adapted from MLIT use zones, FY2019') : t('国土数値情報 都市計画決定情報（国土交通省・2024年度）を加工','Adapted from MLIT city planning decisions, FY2024'),regional?ZONING_CATALOG:planningSource]
    : row===11 ? [t('ハザードマップポータルサイト（国土交通省・都道府県等）を加工','Hazard Map Portal (MLIT and prefectures)')+' · '+hazardTitle,portal] : null
  const legend=row===11 && ['flood','surge','tsunami'].includes(hazard) ? FLOOD_LEGEND.map(bin=>({
    color:'rgb('+bin.rgb.join(',')+')',label:(bin.upper===null?'≥20':bin.lower+'–'+bin.upper)+' m'
  })) : overlay?.legend
  useLayoutEffect(()=>{
    const dialog=article.current?.closest('dialog')
    if (dialog && !onReady) dialog.scrollTop=0
  },[onReady])
  useLayoutEffect(()=>{
    const canvas=target.current
    if (canvas && base?.surface && layer && !loading) drawSheet(canvas,frame,site,base.surface,layer.surface,opacity/100)
  },[base,layer,site,frame,opacity,loading])
  const ready=!loading && base?.surface && base.surface.count>base.surface.missing
  useLayoutEffect(()=>{onReady?.(!!ready && !baseMissing)},[onReady,ready,baseMissing])
  const warning=hazardMetric?.knownVerdict==='caution' || hazardMetric?.knownVerdict==='fail'
  const boundaryNote=site.boundaryBasis?.[lang] || t('対象地は地図上の概略範囲です。測量した境界ではありません。','Approximate map boundary, not a survey.')
  const credits=[
    t('国土地理院 地理院タイル','GSI tiles')+' · '+backgroundName+(base?.surface?.dates.length ? ' · '+t('取得日 ','Retrieved ')+dateRange(base.surface.dates,lang) : ''),
    ...source ? [source[0]+(overlay?.dates.length ? ' · '+t('取得日 ','Retrieved ')+dateRange(overlay.dates,lang) : '')] : [],
  ]
  const saveImage=()=>{
    const canvas=target.current
    if (!canvas) return
    const place=sitePlace(site,lang) || site.name[lang]
    const image=composeSheetImage(canvas,{
      title:(row>0?'№'+row+' ':'')+title, place:place+' · '+Math.round(result.areaM2).toLocaleString(lang)+' m²',
      legend:legend??[], credits:[
        ...item && detail ? [t('調査成果表 №','Survey results №')+row+' · '+detail] : [],
        ...overlay?.empty ? [t('表示範囲に着色された図形はありません。未収録の可能性もあります。','No mapped shapes in this view. Coverage may be incomplete.')] : [],
        ...credits.map(c=>c+' ('+(source && c.startsWith(source[0])?source[1]:gsi)+')'),boundaryNote,t('作成日 ','Made ')+jstDate(new Date().toISOString(),lang)+' · PikaSite'],
    },t('対象地','Site boundary'))
    image.toBlob(blob=>{
      if (!blob) return
      const link=document.createElement('a')
      link.href=URL.createObjectURL(blob)
      link.download=[t('根拠図','evidence-map'),'No'+row,sheetLayers[row as keyof typeof sheetLayers][lang]+(row===11?'_'+hazardTitle:''),place].join('_').replace(/[\\/:*?"<>|\s]+/g,'_')+'.png'
      document.body.append(link)
      link.click()
      link.remove()
      setTimeout(()=>URL.revokeObjectURL(link.href),60_000)
    },'image/png')
  }
  const detail = row!==11 ? item?.value
    : hazardMetric?.knownFraction && (warning || !missing && !overlay?.empty)
      ? (hazardMetric.surveyValue ?? hazardMetric.value)[lang] : t('この図では敷地内の指定を確認できません','Parcel designation unverified on this map')
  if (compact) return <figure className="evidence-thumb">
    <div className="evidence-frame" aria-busy={!!loading}>
      <canvas width={width} height={height} ref={target} role="img" aria-label={title+' · '+site.name[lang]} hidden={!!loading || !base?.surface}/>
      {loading ? <span role="status">{t('図面を読み込み中…','Loading map…')}</span> : base?.surface && <span className="evidence-scale" style={{width:frame.bar/width*100+'%'}}>{frame.metres} m</span>}
    </div>
    {!loading && <figcaption>
      <span className="evidence-legend"><span><i className="evidence-outline"/>{t('対象地','Site boundary')}</span>{legend?.map(({color,label})=><span key={label}><i style={{background:color}}/>{label}</span>)}</span>
      {(baseMissing || missing) && <span role="status">{t('一部の図を取得できていません。根拠図で確認してください。','Part of the map is missing. Open the evidence map.')}</span>}
      {credits.map(c=><small key={c}>{c}</small>)}
    </figcaption>}
  </figure>
  return <article className="evidence-map" ref={article}>
    {select && <div className="evidence-tools no-print">
      <div role="group" aria-label={t('根拠図の種類','Map type')}>
        {Object.entries(sheetLayers).map(([id,name])=><button key={id} aria-pressed={row===+id} onClick={()=>select(+id)}>{name[lang]}</button>)}
      </div>
      <span>
        <button className="button secondary" disabled={!ready || hasOverlay && (!overlay || overlay.missing===overlay.count)} onClick={saveImage}>{t('画像で保存','Save as image')}</button>
        <button className="button secondary" disabled={!ready || hasOverlay && (!overlay || overlay.missing===overlay.count)} onClick={()=>window.print()}>{t('この図を印刷','Print this map')}</button>
      </span>
    </div>}
    <header><div>
      <h1>{row>0 && <small>№{row} </small>}{title}</h1>
      <p>{sitePlace(site,lang) || site.name[lang]}</p>
    </div><span>{Math.round(result.areaM2).toLocaleString(lang)} m²<br/>{coordinates(centroid(site.polygon).geometry.coordinates,lang)}</span></header>
    <div className="evidence-controls no-print">
      {row===11 && <select aria-label={t('災害の種類','Hazard type')} value={hazard} onChange={e=>setHazard(e.target.value as HazardKey)}>
        {Object.entries(hazardNames).map(([id,label])=><option key={id} value={id}>{label[lang]}</option>)}
      </select>}
      <select aria-label={t('背景図','Basemap')} value={background} onChange={e=>setBackground(e.target.value as Background)}>
        <option value="seamlessphoto">{t('航空写真','Aerial photo')}</option><option value="pale">{t('淡色地図','Light map')}</option>
      </select>
      <button aria-pressed={wide} onClick={()=>setWide(!wide)}>{wide?t('対象地に戻る','Fit site'):t('周辺も見る','Wider view')}</button>
      {hasOverlay && <label>{t('重ねる濃さ','Opacity')}<input type="range" min="10" max="100" value={opacity} onChange={e=>setOpacity(+e.target.value)}/><output>{opacity}%</output></label>}
    </div>
    <div className="evidence-body">
    <div className="evidence-frame" aria-busy={!!loading}>
      <canvas width={width} height={height} ref={target} role="img" aria-label={title+' · '+site.name[lang]} hidden={!!loading || !base?.surface}/>
      {loading ? <span role="status">{t('図面を読み込み中…','Loading map…')}</span> : base?.surface && <>
        <span className="evidence-north">↑ N</span>
        <span className="evidence-scale" style={{width:frame.bar/width*100+'%'}}>{frame.metres} m</span>
      </>}
    </div>
    <aside>
    <div className="evidence-legend">
      <span><i className="evidence-outline"/>{t('対象地','Site boundary')}</span>
      {!loading && legend?.map(({color,label})=><span key={label}><i style={{background:color}}/>{label}</span>)}
    </div>
    {!loading && (baseMissing || missing || overlay?.empty || overlay?.fields==='failed' || overlay?.regionMissing) && <div role="status" className="evidence-notice">
      {overlay?.regionMissing && <p>{t('農業地域は未取得です。筆ポリゴンのみを表示します。','Only field polygons are shown. Agricultural regions unavailable.')}</p>}
      {baseMissing && <p>{backgroundName}{t('の斜線部分は未取得です。',' is unavailable in hatched areas.')} {photo && <button className="no-print" onClick={()=>setBackground('pale')}>{t('淡色地図に切替','Use light map')}</button>}</p>}
      {missing ? <p>{noMap?okayamaNote[lang]:overlay?.missing?t('重ね図の斜線部分は未取得です。','Hatching marks missing overlay tiles.'):t('この区域の重ね図は未取得です。対象地の位置だけを示します。','Overlay unavailable. Only the parcel is shown.')}</p>
        : overlay?.empty && <p>{t('表示範囲に着色された図形はありません。未収録の可能性もあります。','No mapped shapes in this view. Coverage may be incomplete.')}</p>}
      {(baseMissing || missing && !noMap || overlay?.fields==='failed' || overlay?.regionMissing) && <button className="no-print" onClick={()=>{retry(n=>n+1);if(state.failed) state.retry()}}>{t('再試行','Retry')}</button>}
    </div>}
    {item && (!loading || water) && <div className="evidence-finding">
      <strong>{row!==11 && item.status==='answered'?t('窓口回答','Office reply'):t('調査成果表','Survey results')} · №{row}</strong>
      <p>{detail}</p>
      {water && <>
        <p>{t('この図は照会用です。台帳は事業者ごとに閲覧手続きが異なるため、管路・口径は自動表示していません。','This location map is for inquiries. Access varies by provider. Mains and diameters are not shown.')}</p>
        <p>{water.note}</p>
        {water.links.map(([label,url])=><p key={url}><a href={url} target="_blank" rel="noreferrer">{label} ↗</a></p>)}
      </>}
      {overlay?.fields && <p>{fieldValue(overlay.fields,lang)} · <a href={fieldSource} target="_blank" rel="noreferrer">{fieldCredit[lang]}</a></p>}
      {row===11 && item.status==='answered' && <p>{t('窓口回答','Office reply')} · {item.value}</p>}
      {row===4 && <p>{t('EADASではGISデータを配布していないため、国交省の概略図（約5万分の1）を使用しています。境界付近は県・市町村に確認してください。','Approximate 1:50,000 map. Confirm boundaries with the forestry office.')} <a href={eadas} target="_blank" rel="noreferrer">EADAS ↗</a></p>}
      {row===3 && <p>{t('農業地域は約5万分の1の概略図です。田畑の形状から農振法区分は判定できません。地番ごとの農振法区分は農地ナビと農業委員会で確認してください。農地ピンAPIには会員認証が必要です。','Approximate 1:50,000 map. Check each lot in eMAFF and with the agricultural committee.')} <a href="https://map.maff.go.jp/" target="_blank" rel="noreferrer">eMAFF農地ナビ ↗</a></p>}
      {row===1 && <p>{t('現在の指定と建蔽率・容積率は都市計画担当に確認してください。','Check current zoning, building coverage and floor area limits with the planning office.')}</p>}
      {row===11 && <p>{t('無着色でも安全とは限りません。市町村の最新のハザードマップも確認してください。','Uncoloured areas may still be at risk. Check the current municipal hazard map.')}</p>}
    </div>}
    </aside>
    </div>
    {checkId && <>
      {records?.[checkId]?.mapCheck && <p className="check-note">{item.note}</p>}
      <Suspense fallback={null}><PublicCheck key={checkId} site={site} lang={lang} water={water}
        record={records?.[checkId]} onRecord={onInquiry && (record=>onInquiry(checkId,record))}/></Suspense>
    </>}
    <footer>
      <p>{boundaryNote}</p>
      <p><a href={gsi} target="_blank" rel="noreferrer">{t('国土地理院 地理院タイル','GSI tiles')} · {backgroundName}</a>{!!base?.surface?.dates.length && ' · '+t('取得日 ','Retrieved ')+dateRange(base.surface.dates,lang)}</p>
      {source && <p><a href={source[1]} target="_blank" rel="noreferrer">{source[0]}</a>{!!overlay?.dates.length && ' · '+t('取得日 ','Retrieved ')+dateRange(overlay.dates,lang)}</p>}
    </footer>
  </article>
}
