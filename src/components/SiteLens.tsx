import { useEffect, useRef, useState } from 'react'
import { bbox, centroid, distance, featureCollection, pointOnFeature } from '@turf/turf'
import type { Map as GLMap } from 'maplibre-gl'
import { FACILITY_LABELS } from '../config'
import { ROLE_LABELS } from '../i18n'
import { jstDate } from '../format'
import { text, type Assumptions, type Evaluation, type InquiryRecords, type Lang, type LayoutProperties, type Site } from '../types'
import type { Inquiry } from '../engine/inquiries'
import { countProgress } from '../engine/officeProgress'
import { coolingFor } from './campusModel'
import { officeRows, relatedTopic } from './officeLens'
import { Icon } from './ui'
import './siteLens.css'

type Props = {
  mode: 'model' | 'offices'; map: GLMap; site: Site; result: Evaluation; assumptions: Assumptions; lang: Lang
  records: InquiryRecords; items: Inquiry[]; selected?: string
  onRelated: () => void; onSelect: (p: LayoutProperties | null) => void; onClose: () => void; onOffice: (id: string) => void; onEdit: () => void
}

export function SiteLens({ mode, map, site, result, assumptions: a, lang, records, items, selected, onSelect, onRelated, onClose, onOffice, onEdit }: Props) {
  const t = (ja: string, en: string) => text(ja,en)[lang]
  const [officeId, setOfficeId] = useState('')
  const card = useRef<HTMLElement>(null)
  const line = useRef<SVGPathElement>(null)
  const pin = useRef<SVGCircleElement>(null)
  const offices = mode === 'offices'
  const rows = offices ? officeRows(items, records, jstDate(new Date().toISOString()), lang) : []
  const counts = countProgress(rows)
  const modules = result.fit.features.features.filter(f => f.properties.role !== 'road')
  const halls = modules.filter(f => f.properties.role === 'hall')
  const picked = modules.find(f => f.properties.id === selected)
  const related = picked && relatedTopic(picked.properties.role, items)
  const row = rows.find(r => r.item.id === (officeId || related?.id)) ?? rows[0]
  const target = offices && (!picked || row?.item.id !== related?.id) ? modules.find(f => f.properties.role === row?.role) : picked
  const spec = a.facilityType === 'container' ? a.modules.find(m => m.id === a.moduleId) : undefined
  const groups = new Map<string, LayoutProperties[]>()
  for (const {properties: p} of modules) {
    if (!groups.has(p.role)) groups.set(p.role, [])
    groups.get(p.role)!.push(p)
  }
  const name = (p: LayoutProperties) => {
    const group = groups.get(p.role)!
    const role = p.moduleId ? t('コンテナ','Container') : ROLE_LABELS[p.role][lang]
    return role + (group.length > 1 ? ' ' + (group.indexOf(p) + 1) : '')
  }
  const [x,y,,z] = target?.geometry.coordinates[0] ?? []
  const size = target && [y,z].map(point => distance(x, point, { units: 'meters' }).toFixed(1)).join(' × ')
  const focus = target && !offices ? target : modules.length ? featureCollection(modules) : site.polygon
  const [w,s,e,n] = bbox(focus)
  const [lng,lat] = (target ? centroid(target) : pointOnFeature(site.polygon)).geometry.coordinates
  const waiting = rows.filter(r => r.priority === 6).length
  const needsReview = rows.filter(r => r.priority < 6).length
  const narrow = !offices && !!target
  const height = narrow ? target.properties.height : 0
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
  }, [map,w,s,e,n,narrow,height,offices])

  useEffect(() => {
    const el = card.current
    if (!el || !offices) return
    const project = () => {
      const p = map.project([lng,lat])
      const side = p.x > el.offsetLeft + el.offsetWidth + 24
      const x = el.offsetLeft + el.offsetWidth * (side ? 1 : .72)
      const y = el.offsetTop + el.offsetHeight * (side ? .66 : 1)
      line.current?.setAttribute('d', `M${p.x},${p.y} C${p.x},${p.y-68} ${x+(side ? 90 : 0)},${y+(side ? 0 : 65)} ${x},${y}`)
      pin.current?.setAttribute('cx', String(p.x))
      pin.current?.setAttribute('cy', String(p.y))
    }
    project()
    const observer = new ResizeObserver(project)
    observer.observe(el)
    map.on('move',project)
    return () => { observer.disconnect(); map.off('move',project) }
  }, [map,offices,lng,lat,row?.item.id,row?.flow])

  return <div className={'site-lens ' + mode} data-testid="site-lens">
    {offices && row && <svg key={row.item.id + row.flow} aria-hidden="true" data-flow={row.flow}>
      <path ref={line} id="office-link" />
      <use href="#office-link" />
      <circle ref={pin} r="6" />
      {row.flow !== 'none' && <g className="mail-dot">
        <circle r="11" />
        <path d="M-6 -4H6V4H-6Z M-6 -4L0 1L6 -4" strokeWidth="1.35" />
        <animateMotion dur="2.4s" repeatCount="2" fill="freeze" keyPoints={row.flow === 'received' ? '1;0' : '0;1'} keyTimes="0;1" calcMode="linear"><mpath href="#office-link" /></animateMotion>
      </g>}
    </svg>}
    <section className={offices ? 'lens-card' : 'lens-card module-inspection'} ref={card}>
      <header><strong>{offices ? t('窓口の進捗','Office progress') : t('3D設備・概念配置','3D equipment · Concept')}</strong>
        <button aria-label={t('敷地全体に戻る','Back to parcel')} onClick={onClose}><Icon name="close" size={16}/></button>
      </header>
      {offices && row ? <>
        <div className="lens-counts">{t(`回答記録 ${counts.answered}/${counts.total} · 未照会 ${counts.notAsked}`,`Recorded ${counts.answered}/${counts.total} · Not asked ${counts.notAsked}`)}</div>
        {(waiting > 0 || needsReview > 0) && <div className="lens-counts">{t(`要確認 ${needsReview} · 回答待ち ${waiting}`,`Review ${needsReview} · Waiting ${waiting}`)}</div>}
        <div className="lens-meter" aria-hidden="true">{rows.map(r => <i key={r.item.id} data-level={r.priority < 6 ? 'attention' : r.priority === 6 ? 'waiting' : r.priority === 10 ? 'done' : ''}/>)}</div>
        <select aria-label={t('確認事項と状況','Check and status')} value={row.item.id} onChange={ev => setOfficeId(ev.target.value)}>
          {rows.map(r => <option key={r.item.id} value={r.item.id}>{r.label} · {r.item.topic[lang]}</option>)}
        </select>
        <div aria-live="polite" className="lens-body">
          <span className="lens-state" data-alert={row.priority < 6}>{row.label}</span>
          <strong>{row.item.office[lang]}</strong>
          {row.record.sentRecipient && <span>{t('送信先','Sent to')} · {row.record.sentRecipient}</span>}
          {row.record.date && <span>{row.record.reAskedAt || row.record.status === 'asked' ? t('照会日','Asked') : t('記録日','Recorded')} · {row.record.reAskedAt ? jstDate(row.record.reAskedAt) : row.record.date}</span>}
          {row.record.mailReply && <span>{t('返信元','Reply from')} · {row.record.mailReply.from}</span>}
          {row.record.dueDate && <span>{t('期限','Due')} · {row.record.dueDate}</span>}
          {row.record.nextAction && <span>{row.record.nextAction}</span>}
          <small>{t('関連設備・範囲','Related equipment or area')} · {target ? (picked === target ? name(target.properties) : ROLE_LABELS[target.properties.role][lang]) : t('敷地全体','Whole site')}</small>
        </div>
        <button className="lens-action" onClick={() => onOffice(row.item.id)}>{row.action}<Icon name="arrow" size={14}/></button>
      </> : <>
        <select aria-label={t('拡大する設備','Equipment to inspect')} value={target?.properties.id ?? ''} onChange={e => onSelect(modules.find(f => f.properties.id === e.target.value)?.properties ?? null)}>
          <option value="">{t('設備全体','All equipment')}</option>
          {modules.map(f => <option value={f.properties.id} key={f.properties.id}>{name(f.properties)}</option>)}
        </select>
        <div className="lens-body" aria-live="polite">
          <strong>{FACILITY_LABELS[a.facilityType][lang]}</strong>
          <span>{coolingFor(a) === 'water' ? t('水冷','Water cooled') : t('空冷','Air cooled')} · {halls.length}{spec ? t('台',' modules') : t('棟',' halls')} · IT {+result.fit.itMw.toFixed(3)} MW</span>
          {!target && <small>{t('設備を選ぶと拡大します','Select equipment to zoom in')}</small>}
          {target && <span>{name(target.properties)} · {size} × {target.properties.height} m</span>}
          {spec && <>
            <span>{spec.name[lang].replace(/（メーカー仕様に置換）| — replace with manufacturer specifications/g,'')} · {spec.itKw} kW{t('/台',' per unit')}</span>
            <span>{t('メーカー','Manufacturer')} · {spec.manufacturer?.trim() || t('未選定','Unspecified')}</span>
            {spec.model?.trim() && <span>{t('型番','Model')} · {spec.model}</span>}
            <small>{t('形状は模式図です。','Illustrative geometry.')}</small>
          </>}
        </div>
        {related && <button className="lens-related" onClick={onRelated}><Icon name="email" size={15}/>{related.office[lang]}<Icon name="arrow" size={14}/></button>}
        <button className="lens-action" onClick={onEdit}>{t('配置案・仕様を編集','Edit layout and specs')}<Icon name="arrow" size={14}/></button>
      </>}
    </section>
  </div>
}
