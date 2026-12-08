import { recordUsage } from '../backend/client'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import type { Position } from 'geojson'
import type { Evaluation, Lang, LayoutProperties, Site } from '../types'
import { text } from '../types'
import { stakeholderPacketText, type StakeholderPacket } from '../engine/stakeholderPacket'
import { Modal } from './ui'

const layoutKey = {
  hall: ['#87a9b4', text('建物', 'Halls')],
  admin: ['#b1c0ca', text('管理棟', 'Admin')],
  battery: ['#db9a39', text('蓄電池', 'Battery')],
  fuel: ['#b05a57', text('燃料', 'Fuel')],
  generator: ['#70438f', text('発電機', 'Generators')],
  substation: ['#83a18c', text('変電設備', 'Substation')],
  cooling: ['#a5cac4', text('冷却', 'Cooling')],
  road: ['#d3d6d6', text('通路', 'Roads')],
} satisfies Record<LayoutProperties['role'], [string, ReturnType<typeof text>]>

function LayoutSnapshot({ site, result, lang }: { site: Site; result: Evaluation; lang: Lang }) {
  const boundary = site.polygon.geometry.coordinates
  const features = result.fit.features.features
  const parcel = boundary[0]
  const minX = Math.min(...parcel.map(point => point[0])), maxX = Math.max(...parcel.map(point => point[0]))
  const minY = Math.min(...parcel.map(point => point[1])), maxY = Math.max(...parcel.map(point => point[1]))
  const longitudeScale = Math.cos((minY + maxY) / 2 * Math.PI / 180)
  const scale = Math.min(312 / Math.max((maxX - minX) * longitudeScale, 1e-8), 142 / Math.max(maxY - minY, 1e-8))
  const point = ([x, y]: Position) => `${(170 + (x - (minX + maxX) / 2) * longitudeScale * scale).toFixed(2)} ${(85 + ((minY + maxY) / 2 - y) * scale).toFixed(2)}`
  const path = (rings: Position[][]) => rings.map(ring => `M ${ring.map(point).join(' L ')} Z`).join(' ')
  const roles = [...new Set(features.map(feature => feature.properties.role))]
  const title = text('敷地・設備の概念配置図', 'Concept layout snapshot')[lang]
  return <figure className="packet-layout">
    <svg role="img" aria-label={title} viewBox="0 0 340 170">
      <path d={path(boundary)} fill="#f2f6f3" fillRule="evenodd" stroke="#324f42" strokeWidth="1.5" />
      {features.map(feature => <path key={feature.properties.id} d={path(feature.geometry.coordinates)} fill={layoutKey[feature.properties.role][0]} fillRule="evenodd" stroke="#fff" strokeWidth=".6" />)}
    </svg>
    <figcaption>{title} {roles.length > 0 ? roles.map(role => <span key={role}><i style={{ backgroundColor: layoutKey[role][0] }} />{layoutKey[role][1][lang]}</span>) : text('（設備配置データなし）', '(no equipment placement data)')[lang]}</figcaption>
  </figure>
}

type PacketProps = { packet: StakeholderPacket; site: Site; result: Evaluation; lang: Lang }
export function PacketContents({ packet, site, result, lang }: PacketProps) {
  return <article className="stakeholder-packet">
    <h2>{packet.title}</h2>
    <p><strong>{packet.office} · {packet.topic}</strong><br />{packet.site}</p>
    <p className="packet-note">{packet.status}</p>
    <dl>{packet.facts.map(fact => <div key={fact.label}><dt>{fact.label}</dt><dd>{fact.value}</dd></div>)}</dl>
    {packet.showLayout && <><LayoutSnapshot site={site} result={result} lang={lang} /><p className="packet-note">{packet.layoutNote}</p></>}
    <h3>{packet.questionsTitle}</h3>
    <ol>{packet.questions.map((question, index) => <li key={index}>{question}</li>)}</ol>
  </article>
}

export function StakeholderPacketButton({ packet, site, result, lang, requestedDate, onRequestedDate }: PacketProps & { requestedDate: string; onRequestedDate?: (value: string) => void }) {
  const [open, setOpen] = useState(false)
  const [feedback, setFeedback] = useState('')
  const close = () => { setOpen(false); setFeedback('') }
  const copy = async () => {
    try { await navigator.clipboard.writeText(stakeholderPacketText(packet)); void recordUsage('export', site.id); setFeedback(text('資料のテキストをコピーしました。', 'Packet text copied.')[lang]) }
    catch { setFeedback(text('コピーに失敗しました。資料の文章を選択してコピーしてください。', 'Copy failed. Select the packet text to copy it manually.')[lang]) }
  }
  return <>
    <button className="button secondary small-button" onClick={() => setOpen(true)}>{text('窓口別資料', 'Packet')[lang]}</button>
    {open && createPortal(<Modal title={text('窓口別資料のプレビュー', 'Stakeholder packet preview')[lang]} lang={lang} onClose={close} className="stakeholder-packet-dialog">
      <div className="dialog-content no-print">
        {onRequestedDate && <label>{text('希望受電開始日', 'Requested energization date')[lang]} <input type="date" value={requestedDate} onChange={event => onRequestedDate(event.target.value)} /></label>}
        <div className="inquiry-action-row">
          <button className="button secondary" onClick={() => void copy()}>{text('資料をコピー', 'Copy packet')[lang]}</button>
          <button className="button primary" onClick={() => { void recordUsage('export', site.id); window.print() }}>{text('印刷 / PDF保存', 'Print / Save PDF')[lang]}</button>
        </div>
        {feedback && <p role="status">{feedback}</p>}
      </div>
      <PacketContents packet={packet} site={site} result={result} lang={lang} />
    </Modal>, document.body)}
  </>
}
