import { useEffect, useState } from 'react'
import { bbox, distance, featureCollection } from '@turf/turf'
import type { Map as GLMap } from 'maplibre-gl'
import { FACILITY_LABELS } from '../config'
import { ROLE_LABELS } from '../i18n'
import { Orbit } from './Orbit'
import { PlantEditor } from './PlantEditor'
import { plantLayout } from './plant'
import { Catalog } from './Catalog'
import { designs, productFor, switchFacility } from '../engine/catalog'
import { text, type Assumptions, type Evaluation, type Lang, type LayoutProperties, type Site } from '../types'
import type { Inquiry } from '../engine/inquiries'
import { coolingFor } from './campusModel'
import { relatedTopic } from './officeLens'
import { Icon } from './ui'
import './siteLens.css'

type Props = {
  map: GLMap; site: Site; result: Evaluation; assumptions: Assumptions; lang: Lang
  items: Inquiry[]; selected?: string
  change: (a: Assumptions) => void; onPlant: (a: Assumptions) => void; onSelect: (p: LayoutProperties | null) => void; onClose: () => void; onOffice: (id: string) => void; onEdit: () => void; onCloseUp?: () => void
}

export function SiteLens({map,site,result,assumptions:a,lang,items,selected,onSelect,onOffice,onClose,onEdit,change,onPlant,onCloseUp}:Props) {
  const t = (ja: string, en: string) => text(ja,en)[lang]
  const [zoomUnit,setZoomUnit]=useState(false)
  const modules = result.fit.features.features.filter(f => f.properties.role !== 'road')
  const halls = modules.filter(f => f.properties.role === 'hall')
  const picked = modules.find(f => f.properties.id === selected)
  const related = picked && relatedTopic(picked.properties.role, items)
  const target=picked
  const unit=target?.properties.role==='cooling' && zoomUnit ? plantLayout(result,a.coolingPlant?.model??coolingFor(a)??'air',a.coolingPlant?.count).units.find(f=>f.properties.id.startsWith(target.properties.id+'-unit-')) : undefined
  const spec = a.facilityType === 'container' ? a.modules.find(m => m.id === a.moduleId) : undefined
  const groups = new Map<string, LayoutProperties[]>()
  for (const {properties: p} of modules) {
    if (!groups.has(p.role)) groups.set(p.role, [])
    groups.get(p.role)!.push(p)
  }
  const name = (p: LayoutProperties) => {
    const group = groups.get(p.role)!
    const role = p.moduleId==='smartmod-dx' ? t('プレハブ棟','Prefab unit') : p.moduleId ? t('コンテナ','Container') : ROLE_LABELS[p.role][lang]
    return role + (group.length > 1 ? ' ' + (group.indexOf(p) + 1) : '')
  }
  const [x,y,,z] = target?.geometry.coordinates[0] ?? []
  const size = target && [y,z].map(point => distance(x, point, { units: 'meters' }).toFixed(1)).join(' × ')
  const focus = target ? unit ?? target : modules.length ? featureCollection(modules) : site.polygon
  const [w,s,e,n] = bbox(focus)
  const lng=(w+e)/2, lat=(s+n)/2
  const narrow=!!target
  const height=unit?.properties.height??target?.properties.height??0
  const product=productFor(spec)
  const design=designs.find(d=>d.id===a.designId&&d.type===a.facilityType&&a.targetStated&&a.targetMw===d.mw&&a.coolingType==='water')
  const it=+result.fit.itMw.toFixed(3)
  const racks=product ? product.racks*halls.length : Math.floor((it*1000+.00001)/a.rackKw)
  // Fit the design geometry, not the often much larger parcel. Only the
  // photographed base is overzoomed. Model coordinates remain in metres.
  useEffect(() => {
    const frame = () => {
      const rect = map.getContainer()
      const mobile = rect.clientWidth < 640
      const bearing = narrow ? -32 : -24
      const padding = Math.min(rect.clientWidth, rect.clientHeight) * (mobile ? .23 : narrow ? .19 : .075)
      const camera = map.cameraForBounds([[w,s],[e,n]], { bearing, padding, maxZoom: narrow ? 22 : 19.5 })
      if (!camera || !rect.clientWidth || !rect.clientHeight) return
      const heightLimit = Math.log2(40075017 * Math.cos(n * Math.PI / 180) * rect.clientHeight * .36 / (512 * Math.max(height, 1)))
      map.stop().easeTo({ ...camera, zoom: Math.min(camera.zoom ?? 18, heightLimit), pitch: narrow ? 58 : 48,
        offset: [mobile ? 0 : Math.min(142, rect.clientWidth * .16), rect.clientHeight * (mobile ? .17 : narrow ? .13 : .01)],
        duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 680 })
    }
    const id = requestAnimationFrame(frame)
    map.on('resize', frame)
    return () => { cancelAnimationFrame(id); map.off('resize', frame) }
  }, [map,w,s,e,n,narrow,height])

  return <div className="site-lens model" data-testid="site-lens">
    <Orbit map={map} lng={lng} lat={lat} lang={lang}/>
    <section className="lens-card module-inspection">
      <header><strong>{t('3D設備・概念配置','3D equipment · Concept')}</strong>
        <button aria-label={t('敷地全体に戻る','Back to parcel')} onClick={onClose}><Icon name="close" size={16}/></button>
      </header>
      <div className="facility-switch" aria-label={t('施設タイプ','Facility type')}>
        {(['campus','small','container'] as const).map((type,i)=><button key={type} aria-pressed={a.facilityType===type} onClick={()=>{
          if(a.facilityType===type) return
          setZoomUnit(false)
          onSelect(null)
          change(switchFacility(a,type))
        }}>{[t('大型施設','Campus'),t('小規模建屋','Small building'),t('コンテナ','Modular')][i]}</button>)}
      </div>
        <select aria-label={t('拡大する設備','Equipment to inspect')} value={target?.properties.id ?? ''} onChange={e => {setZoomUnit(false);onSelect(modules.find(f => f.properties.id === e.target.value)?.properties ?? null)}}>
          <option value="">{t('設備全体','All equipment')}</option>
          {modules.map(f => <option value={f.properties.id} key={f.properties.id}>{name(f.properties)}</option>)}
        </select>
      {onCloseUp && <button className="lens-closeup" data-testid="open-facility-view" onClick={onCloseUp}><Icon name="arrow" size={14}/>{t('近くで見る（3D）','Close-up 3D')}</button>}
      <div className="lens-body" aria-live="polite">
        <div className="scale-hero"><b>IT {it} MW</b><span>{halls.length}{spec?t(' 式',' modules'):t(' 棟',' halls')}</span></div>
        <span>{FACILITY_LABELS[a.facilityType][lang]} · {coolingFor(a)==='water'?t('水冷','Water cooled'):t('空冷','Air cooled')}</span>
        <span>{product?t('最大','Up to '):t('約','≈ ')}{racks.toLocaleString()} {t('ラック','racks')}{!product && ' · '+a.rackKw+' kW/rack'}</span>
        <span>{t('想定受電','Peak input')} {+(result.fit.supplyKw/1000).toFixed(3)} MW · PUE {a.pue}</span>
        {a.targetStated && <><progress value={Math.min(it,a.targetMw)} max={a.targetMw}/><small>{t('目標','Target')} {a.targetMw} MW · {it>=a.targetMw?t('配置可能','Fits'):t('不足','Short by')+' '+ +(a.targetMw-it).toFixed(3)+' MW'}</small></>}
        {design && <small>{design.label} · {t('目標容量の参考','Target reference')}</small>}
        <small>{t('参考配置です。建蔽率・容積率への適合と受電可否は別途確認してください。','Concept only. Verify building coverage, floor area limits and grid supply.')}</small>
        {target && <strong>{name(target.properties)} · {target.properties.role==='cooling' ? t('区画','Yard')+' '+size+' m' : target.properties.moduleId && spec ? spec.lengthM+' × '+spec.widthM+' × '+target.properties.height+' m' : size+' × '+target.properties.height+' m'}</strong>}
        {!target && <small>{t('設備を選ぶと拡大します','Select equipment to zoom in')}</small>}
        {spec && <span>{spec.manufacturer || t('メーカー未選定','Unspecified')} · {spec.model || spec.name[lang]} · {spec.itKw} kW{t('/式',' per unit')}</span>}
      </div>
      {target?.properties.role==='cooling' && <>
        <PlantEditor a={a} result={result} lang={lang} change={onPlant}/>
        <button className="lens-related" onClick={()=>setZoomUnit(!zoomUnit)}>{unit?t('冷却区画に戻る','View cooling yard'):t('1台を拡大','Inspect one unit')}</button>
      </>}
      {(target?.properties.role==='hall' || !target && spec) && <Catalog a={a} lang={lang} change={change}/>}
      {related && <button className="lens-related" onClick={()=>onOffice(related.id)}><Icon name="email" size={15}/>{related.office[lang]} · {t('進捗','Progress')}<Icon name="arrow" size={14}/></button>}
      <button className="lens-action" onClick={onEdit}>{t('配置案・仕様を編集','Edit layout and specs')}<Icon name="arrow" size={14}/></button>
    </section>
  </div>
}
