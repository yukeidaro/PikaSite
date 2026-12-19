import { Suspense, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { lazyRetry } from '../lazyRetry'
import { text, type Evaluation, type HazardKey, type Lang, type Site } from '../types'
import { SectionBoundary } from './ui'
import type { SurveyState } from './SurveyDeliverable'
import './mapPicker.css'

const ParcelMap=lazyRetry(()=>import('./ParcelMap'))
const options=[
  [3,text('農地','Farm')],[4,text('森林','Forest')],[11,text('ハザード','Hazard')],[1,text('用途地域','Zoning')],
] as const
export type Row=typeof options[number][0]
export type Comparison={host:HTMLElement;state:SurveyState;open:(row:4|15)=>void}
type Selection={parcel?:Site['polygon'];pins:Row[];preview?:Row;hazard:HazardKey;peek?:HazardKey}
const empty:Selection={pins:[],hazard:'flood'}

export function useMapPicker(comparison:Comparison|undefined,site:Site|null,result:Evaluation|null,lang:Lang) {
  const [selection,update]=useState<Selection>(empty)
  const timer=useRef<ReturnType<typeof setTimeout>>(undefined)
  const parcel=comparison && result && !result.ocean ? site?.polygon : undefined
  const {pins,preview,hazard,peek}=selection.parcel===parcel ? selection : empty
  const active=preview?[...pins.filter(v=>v!==preview),preview]:pins
  function clear() {clearTimeout(timer.current);update(empty)}
  useEffect(()=>{
    clear()
    return ()=>clearTimeout(timer.current)
  },[parcel])
  useEffect(()=>{
    if(!active.length) return
    const dismiss=(event:KeyboardEvent)=>{
      if(event.key==='Escape' && !document.querySelector('dialog[open],:popover-open')) clear()
    }
    window.addEventListener('keydown',dismiss)
    return ()=>window.removeEventListener('keydown',dismiss)
  },[active.length])

  function handlers(row?:Row,kind?:HazardKey) {
    if(!row || !parcel || !comparison) return
    const enter=()=>{
      clearTimeout(timer.current)
      timer.current=setTimeout(()=>update({parcel,pins,hazard,preview:row,peek:kind}),100)
    }
    const leave=()=>{
      clearTimeout(timer.current)
      update(prev=>prev.preview===row ? {...prev,preview:undefined,peek:undefined} : prev)
    }
    return {
      onPointerEnter:(e:React.PointerEvent)=>{if(e.pointerType==='mouse') enter()},
      onPointerLeave:leave,
      onFocus:(e:React.FocusEvent)=>{if(e.currentTarget.matches(':focus-visible')) enter()},
      onBlur:leave,
      onClick:()=>{
        clearTimeout(timer.current)
        const remove=pins.includes(row) && (!kind || kind===hazard)
        const others=pins.filter(v=>v!==row)
        update({parcel,pins:remove?others:[...others,row],hazard:kind??hazard})
        if(!remove && matchMedia('(max-width: 1023px)').matches)
          requestAnimationFrame(()=>comparison.host.scrollIntoView({block:'center'}))
      },
    }
  }
  const buttons=<div className="picker-buttons">
    {options.map(([id,label])=><button type="button" key={id} data-row={id} aria-label={lang==='ja'?label.ja+'を重ねる':'Overlay '+label.en} aria-pressed={pins.includes(id)}
      data-preview={preview===id} {...handlers(id)}><i/>{label[lang]}</button>)}
  </div>
  const controls=parcel && comparison && site && result && <section className="map-picker">
    <div><strong>{text('地図に重ねる','Map layers')[lang]}</strong>
      {pins.length ? <button onClick={clear}>{text('すべて解除','Clear all')[lang]} ({pins.length})</button>
      : <span><span className="mouse-hint">{text('ホバーで確認 · ','Hover to preview · ')[lang]}</span>{text('複数選択可','Select multiple')[lang]}</span>}
    </div>
    {buttons}
    <div className="picker-checks">
      <span>{text('原典を照合','Check sources')[lang]}</span>
      <button onClick={()=>comparison.open(4)}>{text('森林（EADAS）','Forest (EADAS)')[lang]}</button>
      <button onClick={()=>comparison.open(15)}>{text('水道台帳','Water ledger')[lang]}</button>
    </div>
    {!!active.length && createPortal(<div className="comparison-view">
      <SectionBoundary lang={lang}><Suspense fallback={<p role="status">…</p>}>
        <ParcelMap site={site} result={result} state={comparison.state} lang={lang} active={active} preview={preview}
          hazard={peek??hazard} setHazard={value=>update({parcel,pins,hazard:value})} close={clear} buttons={buttons}/>
      </Suspense></SectionBoundary>
    </div>,comparison.host)}
  </section>
  return {controls, handlers, metric:(id:string)=>id==='farmland'?handlers(3):id==='zoning'?handlers(1):
    ['flood','surge','tsunami','debris','steep','landslip'].includes(id)?handlers(11,id as HazardKey):undefined}
}
