import { area, bbox, buffer, centroid } from '@turf/turf'
import type { Polygon, MultiPolygon, Position } from 'geojson'
import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { localProjection, orientedBounds } from '../engine/geometry'
import { jstDate } from '../format'
import { tr } from '../i18n'
import { text, type Assumptions, type Evaluation, type Lang, type LayoutProperties, type Site } from '../types'
import { Modal } from './ui'
import './sitePlan.css'

const keys = {
  hall: ['H', '#bae6fd', text('データホール / モジュール', 'Data halls / modules')],
  admin: ['A', '#c4b5fd', text('管理棟', 'Administration')],
  substation: ['S', '#fde68a', text('受変電ヤード', 'Substation yard')],
  generator: ['G', '#fed7aa', text('発電機ヤード', 'Generator yard')],
  cooling: ['C', '#a7f3d0', text('冷却ヤード', 'Cooling yard')],
  road: ['R', '#cbd5e1', text('構内道路', 'Site roads')],
  battery: ['B', '#fef3c7', text('蓄電池', 'Battery')],
  fuel: ['F', '#fecdd3', text('燃料タンク', 'Fuel')],
} as const satisfies Record<LayoutProperties['role'], readonly [string, string, { ja: string; en: string }]>

// Keep arbitrary input text within the drawing sheet (SVG text does not wrap automatically).
function short(value: string, limit: number) {
  const chars = Array.from(value)
  return chars.length <= limit ? value : chars.slice(0, limit - 1).join('') + '…'
}

export default function SitePlan({ site, result, assumptions, lang, onClose }: {
  site: Site; result: Evaluation; assumptions: Assumptions; lang: Lang; onClose: () => void
}) {
  const svg = useRef<SVGSVGElement>(null)
  const [failed, setFailed] = useState(false)
  const t = (ja: string, en: string) => text(ja, en)[lang]
  const meters = (n: number) => n.toLocaleString(lang, { maximumFractionDigits: 1 })
  const [w, s, e, n] = bbox(site.polygon)
  const { toXY } = localProjection([(w + e) / 2, (s + n) / 2])
  const [width, height] = toXY([e, n]).map(x => x * 2)
  const scale = Math.min(256 / width, 164 / height)
  const page = (p: Position): [number, number] => {
    const [x, y] = toXY(p)
    return [145 + x * scale, 124 - y * scale]
  }
  const path = (geometry: Polygon | MultiPolygon) => (geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates)
    .map(rings => rings.map(ring => 'M' + ring.map(p => page(p).map(v => v.toFixed(3)).join(',')).join('L') + 'Z').join('')).join('')
  const inset = assumptions.setbackM > 0 ? buffer(site.polygon, -assumptions.setbackM, { units: 'meters', steps: 4 }) : undefined
  const roles = new Map<LayoutProperties['role'], number>()
  const buildings: { id: string; dimensions: string }[] = []
  const shapes = result.fit.features.features.map(f => {
    const role = f.properties.role
    const count = (roles.get(role) ?? 0) + 1
    roles.set(role, count)
    const id = role === 'road' ? '' : keys[role][0] + count
    if (role === 'hall' || role === 'admin') {
      const { ring, angle } = orientedBounds(f)
      const xs = ring.map(([x, y]) => x * Math.cos(angle) - y * Math.sin(angle))
      const ys = ring.map(([x, y]) => x * Math.sin(angle) + y * Math.cos(angle))
      buildings.push({ id, dimensions: `${meters(Math.max(...xs) - Math.min(...xs))} × ${meters(Math.max(...ys) - Math.min(...ys))} m · ${meters(area(f))} m²` })
    }
    return { f, role, id, center: page(centroid(f).geometry.coordinates) }
  }).sort((a, b) => Number(b.role === 'road') - Number(a.role === 'road'))
  const edges = site.polygon.geometry.coordinates.flatMap(ring => ring.slice(1).map((b, i) => {
    const a = ring[i]
    const [x, y] = page(a)
    const [u, v] = page(b)
    const angle = Math.atan2(v - y, u - x) * 180 / Math.PI
    return { x: (x + u) / 2, y: (y + v) / 2, size: Math.hypot(u - x, v - y) / scale, angle: angle > 90 || angle < -90 ? angle + 180 : angle }
  }))
  const order = 10 ** Math.floor(Math.log10(42 / scale))
  const bar = ([5, 2, 1].find(m => m * order * scale <= 42) ?? 1) * order
  const legendY = 62
  const schedulesY = legendY + (3 + roles.size) * 5 + 6
  const scheduleStep = Math.min(4.7, 91 / Math.max(1, buildings.length))
  const download = () => {
    if (!svg.current) return
    try {
      const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg.current)], { type: 'image/svg+xml;charset=utf-8' }))
      const a = document.createElement('a')
      a.href = url
      a.download = 'pikasite-site-plan.svg'
      a.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      setFailed(false)
    } catch { setFailed(true) }
  }
  return createPortal(<Modal title={tr('sitePlan', lang)} className="report-dialog site-plan-dialog" lang={lang} onClose={onClose}>
    <style media="print">{'@page { size: A3 landscape; margin: 10mm }'}</style>
    <div className="survey-actions no-print site-plan-actions">
      <button className="button secondary" onClick={download}>{tr('sitePlanSvg', lang)}</button>
      <button className="button primary" onClick={() => window.print()}>{tr('sitePlanPrint', lang)}</button>
      {failed && <p role="alert">{t('SVGを保存できませんでした。', 'Could not save the SVG.')}</p>}
    </div>
    <svg ref={svg} className="site-plan" viewBox="0 0 400 275" xmlns="http://www.w3.org/2000/svg" width="400mm" height="275mm" role="img"
      aria-labelledby="site-plan-title" fontFamily="system-ui, Hiragino Kaku Gothic ProN, Noto Sans JP, sans-serif" fill="#0f172a">
      <title id="site-plan-title">{tr('sitePlan', lang)}</title>
      <rect width="400" height="275" fill="white" />
      <rect x="3" y="3" width="394" height="269" fill="none" stroke="#64748b" strokeWidth=".35" />
      <text x="10" y="15" fontSize="7" fontWeight="600">{tr('sitePlan', lang)}</text>
      <text x="10" y="24" fontSize="4">{short(site.name[lang], 75)}</text>
      <text x="390" y="15" fontSize="3.5" textAnchor="end">PikaSite · {jstDate(result.evaluatedAt, lang)}</text>
      <text x="390" y="24" fontSize="3.5" textAnchor="end">{tr(result.fit.edited ? 'editedLayout' : 'generatedLayout', lang)}{result.fit.option ? ` · ${result.fit.option}` : ''}</text>
      <path d="M10 30H390 M285 36V228 M10 231H390" stroke="#94a3b8" strokeWidth=".35" />
      <path d={path(site.polygon.geometry)} fill="#f1f5f9" fillRule="evenodd" stroke="#0f172a" strokeWidth=".7" />
      {inset && <path d={path(inset.geometry)} fill="none" stroke="#475569" strokeWidth=".65" strokeDasharray="2 1" />}
      {shapes.map(({ f, role, id, center: [x, y] }, i) => <g key={i}>
        <path d={path(f.geometry)} fill={keys[role][1]} stroke="#334155" strokeWidth={role === 'road' ? .18 : .35} />
        {id && <text x={x} y={y} dy=".95" textAnchor="middle" paintOrder="stroke" stroke="white" strokeWidth=".6" fontSize="2.8">{id}</text>}
      </g>)}
      <g data-part="parcel-dimensions" textAnchor="middle" paintOrder="stroke" stroke="white" strokeWidth="1.2">
        {edges.map(({ x, y, angle, size }, i) => <text key={i} x={x} y={y - 1.5} transform={`rotate(${angle} ${x} ${y})`}
          fontSize={Math.min(3.1, size * scale / 3)}>{meters(size)} m</text>)}
      </g>
      <g transform="translate(268 43)" fill="#0f172a" textAnchor="middle">
        <text y="-1.5" fontSize="4">{t('北', 'N')}</text>
        <path d="M0 1L-2.5 9L0 7.4L2.5 9Z" />
      </g>
      <g transform="translate(14 222)" fontSize="3.1">
        <path d={`M0 -1V1H${bar * scale}V-1 M${bar * scale / 2} 0V2`} fill="none" stroke="#0f172a" strokeWidth=".65" />
        <text y="6">0</text><text x={bar * scale} y="6" textAnchor="end">{meters(bar)} m</text>
      </g>
      <g fontSize="3.2">
        <text x="293" y={legendY - 5} fontSize="4.3" fontWeight="600">{t('凡例', 'Legend')}</text>
        <path d={`M293 ${legendY - 1}h8`} stroke="#0f172a" strokeWidth=".65" />
        <text x="304" y={legendY}>{t('敷地境界', 'Parcel boundary')}</text>
        <path d={`M293 ${legendY + 4}h8`} stroke="#475569" strokeWidth=".65" strokeDasharray="2 1" />
        <text x="304" y={legendY + 5}>{t('境界セットバック', 'Boundary setback')} · {assumptions.setbackM} m</text>
        {!inset && assumptions.setbackM > 0 && <text x="304" y={legendY + 10}>{t('内側の領域なし', 'No area remains inside')}</text>}
        {[...roles.keys()].map((role, i) => <g key={role} transform={`translate(293 ${legendY + 15 + i * 5})`}>
          <rect y="-2.7" width="8" height="3.3" fill={keys[role][1]} stroke="#334155" strokeWidth=".2" />
          <text x="11">{keys[role][2][lang]}</text>
        </g>)}
        <text x="293" y={schedulesY} fontSize="4.1" fontWeight="600">{t('建物外形寸法・建築面積', 'Building dimensions and footprints')}</text>
        {buildings.map(({ id, dimensions }, i) => <text x="293" y={schedulesY + 5 + i * scheduleStep} key={id}
          fontSize={Math.min(3.2, scheduleStep - .35)}>{id} · {dimensions}</text>)}
      </g>
      <g fontSize="3.3">
        <text x="10" y="240">{t('出典：選択した区画形状と現在のPikaSite配置案。', 'Source: selected parcel geometry and current PikaSite concept layout.')}</text>
        <text x="10" y="247">{short(site.boundaryBasis?.[lang] ?? t('敷地境界は選択形状による。現地測量は未確認。', 'Boundary follows the selected geometry; no survey verified.'), lang === 'ja' ? 111 : 180)}</text>
        <text x="10" y="254">{t(`設計仮定：境界セットバック ${assumptions.setbackM} m、構内道路幅 ${assumptions.roadWidthM} m。寸法は平面上の概算。`, `Design assumptions: ${assumptions.setbackM} m boundary setback, ${assumptions.roadWidthM} m site road width. Approximate plan dimensions.`)}</text>
        <text x="10" y="261">{t('構想図。測量・法定離隔・許認可・施工の根拠には使用できません。', 'Concept only. Not a survey or evidence of statutory clearances, approvals or construction readiness.')}</text>
      </g>
    </svg>
  </Modal>, document.body)
}
