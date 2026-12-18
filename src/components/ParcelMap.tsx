import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ZONING_CATALOG } from '../config'
import { text, type Evaluation, type HazardKey, type Lang, type Site } from '../types'
import { landSources, landValue } from '../engine/landUseData'
import { eadas, forestSource, forestValue } from '../engine/forest'
import { fieldCredit, fieldSource, fieldValue } from '../engine/fieldMap'
import { planningSource } from '../engine/planningData'
import { FLOOD_LEGEND } from '../engine/raster'
import { drawBoundary, hazardNames, height, rasterSurface, sheetLayers, surveyFrame, vectorSurface, width, type Frame, type Surface } from '../engine/surveyMap'
import type { SurveyState } from './SurveyDeliverable'
import { useSurface } from './SurveyMaps'
import type { Row } from './useMapPicker'

type Props={site:Site;lang:Lang;state:SurveyState;result:Evaluation;hazard:HazardKey}
type LayerProps=Props & {row:Row;frame:Frame;stack:HTMLElement;level:number;retry:()=>void;revision:number}
const gsi='https://maps.gsi.go.jp/development/ichiran.html'
const risks='https://disaportal.gsi.go.jp/hazardmap/copyright/opendata.html'

function Pixels({layer,opacity=100,level=0}:{layer:Surface;opacity?:number;level?:number}) {
  const ref=useRef<HTMLDivElement>(null)
  useLayoutEffect(()=>{
    ref.current?.append(layer.canvas)
    return ()=>layer.canvas.remove()
  },[layer])
  return <div ref={ref} style={{opacity:opacity/100,zIndex:level}} aria-hidden="true"/>
}

function Layer({row,site,lang,state,result,frame,hazard,stack,level,revision,retry}:LayerProps) {
  const t=(ja:string,en:string)=>text(ja,en)[lang]
  const [opacity,setOpacity]=useState(row===11?48:54)
  const {prefecture}=state
  const forest=row===4?state.forest:undefined
  const metrics=result.categories.flatMap(c=>c.metrics)
  const zone=metrics.find(m=>m.id==='zoning')
  const regional=row===1 && !!zone?.knownFraction && zone.sourceUrl===ZONING_CATALOG
  const kind=row===11?hazard:undefined
  const waiting=forest?.state==='loading'||row===3 && result.landUse?.state==='loading'||row===1 && (result.planning?.state==='loading'||state.pending.includes('regulation'))
  const data=useSurface(useMemo(()=>async (signal:AbortSignal)=>{
    if(waiting) return null
    return kind?rasterSurface(frame,kind,signal):vectorSurface(frame,row,lang,prefecture,site.municipalityCode,forest,regional,site.polygon,signal)
  },[waiting,frame,kind,row,lang,prefecture,site.municipalityCode,site.polygon,forest,regional,revision]))
  const overlay=data?.surface
  const busy=waiting || !data
  const issue=!overlay || !!overlay.missing || overlay.fields==='failed' || overlay.regionMissing
  const title=kind?hazardNames[kind][lang]:sheetLayers[row][lang]
  const metric=kind?metrics.find(m=>m.id===kind):zone
  const value=row===4 && forest?forestValue(forest,lang):row===3 && result.landUse?landValue(result.landUse,true,lang)
    :metric?.knownFraction && (!kind || !issue && !overlay.empty || ['caution','fail'].includes(metric.knownVerdict??''))?(metric.surveyValue??metric.value)[lang]:''
  const depth=kind && ['flood','surge','tsunami'].includes(kind)
  const legend=depth && !overlay?.empty ? FLOOD_LEGEND.map(b=>({color:'rgb('+b.rgb.join(',')+')',label:(b.upper===null?'≥20':b.lower+'–'+b.upper)+' m'})):overlay?.legend
  const source=row===3?landSources[0]:row===4?forestSource:kind?risks:regional?ZONING_CATALOG:planningSource
  return <div className="comparison-key" data-layer={row} aria-busy={busy}>
    {overlay && !waiting && createPortal(<Pixels layer={overlay} opacity={opacity} level={level}/>,stack)}
    <div>
      <b>{title}</b>
      <label><input aria-label={title+t('の濃さ',' opacity')} type="range" min="0" max="100" value={opacity} onChange={e=>setOpacity(+e.target.value)}/>{opacity}%</label>
      {busy?<span role="status">{t('読込中…','Loading…')}</span>:<>
        {issue && <strong>{!overlay?t('重ね図未取得','Unavailable'):overlay.missing?t('斜線は未取得','Missing in hatched areas'):overlay.regionMissing?t('農業地域未取得','Regions missing'):t('区画未取得','Fields missing')} <button onClick={retry}>{t('再試行','Retry')}</button></strong>}
        {overlay?.empty && <strong>{t('範囲内に着色なし・収録状況要確認','No shading · verify coverage')}</strong>}
        {overlay && legend?.map(({label,color})=><span key={label}><i style={{background:color}}/>{label}</span>)}
      </>}
    </div>
    {!busy && <p>
      {overlay?.fields && <><b>{fieldValue(overlay.fields,lang)}</b> <a href={fieldSource} target="_blank" rel="noreferrer">{fieldCredit[lang]} ↗</a> · </>}
      {value} <a href={source} target="_blank" rel="noreferrer">{kind?t('ハザードマップポータルサイトを加工','MLIT hazard maps'):t('国土数値情報','MLIT')+(row===1?(regional?' 2019':' 2024'):' 2015')} ↗</a>
      {row===3 && <> · {t('地番別の農振法区分は要確認（農地ピンAPIは会員認証が必要）','Check lot designations separately. Farm pins require WAGRI credentials.')} <a href="https://map.maff.go.jp/" target="_blank" rel="noreferrer">eMAFF農地ナビ ↗</a></>}
      {row===4 && <> · <a href={eadas} target="_blank" rel="noreferrer">EADAS ↗</a> {t('はGISデータの配布なし','does not distribute GIS data')}</>}
      {kind && <> · {t('無着色でも安全とは限りません。','No shading does not establish safety.')}</>}
    </p>}
  </div>
}

export default function ParcelMap(props:Props & {active:Row[];preview?:Row;close:()=>void;setHazard:(v:HazardKey)=>void;buttons:ReactNode}) {
  const {site,lang,state,active,preview,hazard,setHazard,close,buttons}=props
  const t=(ja:string,en:string)=>text(ja,en)[lang]
  const [stack,setStack]=useState<HTMLDivElement|null>(null)
  const [wide,setWide]=useState(false)
  const [photo,setPhoto]=useState(true)
  const [revision,reload]=useState(0)
  const list=useRef<HTMLDivElement>(null)
  const top=active.at(-1)
  useLayoutEffect(()=>{if(list.current) list.current.scrollTop=0},[top])
  const outline=useRef<HTMLCanvasElement>(null)
  const frame=useMemo(()=>surveyFrame(site.polygon,wide),[site.polygon,wide])
  const base=useSurface(useMemo(()=>(signal:AbortSignal)=>rasterSurface(frame,photo?'seamlessphoto':'pale',signal),[frame,photo,revision,state.offline]))
  useLayoutEffect(()=>{
    const ctx=outline.current!.getContext('2d')!
    ctx.clearRect(0,0,width,height)
    drawBoundary(ctx,frame,site)
  },[site,frame])
  function retry() {reload(n=>n+1);if(state.failed)state.retry()}
  return <>
    <header>
      <b>{preview?t('プレビュー','Preview'):t('重ね合わせ','Overlay')} · {active.length}</b>
      <button aria-pressed={wide} onClick={()=>setWide(!wide)}>{wide?t('対象地に戻る','Fit site'):t('周辺も見る','Wider view')}</button>
      <button onClick={()=>setPhoto(!photo)}>{photo?t('淡色地図に切替','Use light map'):t('航空写真に切替','Use photo')}</button>
      {active.includes(11) && <select aria-label={t('災害の種類','Hazard type')} value={hazard} onChange={e=>setHazard(e.target.value as HazardKey)}>
        {Object.entries(hazardNames).map(([id,label])=><option key={id} value={id}>{label[lang]}</option>)}
      </select>}
      <button onClick={close}>{t('元の地図へ','Back to map')} ×</button>
    </header>
    {buttons}
    <div className="comparison-canvas">
      <div className="comparison-stack" ref={setStack} role="img" aria-label={site.name[lang]+' · '+active.map(n=>sheetLayers[n][lang]).join(' / ')}>
        {base?.surface && <Pixels layer={base.surface}/>}
        <canvas width={width} height={height} ref={outline}/>
        <b>↑ N</b>
        <span style={{width:frame.bar/width*100+'%'}}>{frame.metres} m</span>
      </div>
    </div>
    <div className="comparison-caption">
      <span><i/>{t('対象地（概略）','Site (approx.)')} · {Math.round(props.result.areaM2).toLocaleString(lang)} m²</span>
      {!base?<span role="status">{t('背景を読込中…','Loading base…')}</span>:(!base.surface || !!base.surface.missing) && <strong>{t('背景の斜線部分は未取得','Hatching marks missing base data')} <button onClick={retry}>{t('再試行','Retry')}</button></strong>}
      <a href={gsi} target="_blank" rel="noreferrer">{t('地理院タイル','GSI tiles')} · {photo?t('航空写真','Photo'):t('淡色地図','Light map')} ↗</a>
    </div>
    <div className="comparison-list" ref={list} aria-live="polite">{stack && [...active].reverse().map((row,i)=>
      <Layer key={row} {...props} frame={frame} row={row} level={active.length-i} stack={stack} revision={revision} retry={retry}/>
    )}</div>
  </>
}
