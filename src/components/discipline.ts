import { text } from '../types'
import { assetLabel } from '../engine/powerLabels'
import { routeSummary, straightLabel } from '../engine/roadRoute'
import { area, buffer, centroid, difference, featureCollection, lineString, point, polygon } from '@turf/turf'
import type { Feature, FeatureCollection, LineString, MultiPolygon, Polygon } from 'geojson'
import type { Assumptions, Assets, Discipline, Evaluation, Lang, PowerData, Site, TerrainStats } from '../types'
import { SCREENING } from '../config'
import { tr } from '../i18n'
import { mergeAreas, stableArea } from '../engine/features'
import { parseVoltage } from '../engine/evaluate'

type ObjectProperties = { color: string; base: number; height: number; kind: string }
export function disciplineGeometry(d: Discipline, site: Site, result: Evaluation, a: Assumptions, terrain?: TerrainStats, power?: PowerData | null) {
  const objects: FeatureCollection<Polygon | MultiPolygon, ObjectProperties> = featureCollection([])
  const lines: FeatureCollection<LineString, { color: string; kind: string; width: number }> = featureCollection([])
  const context: Assets = featureCollection([])
  const add = (f: Feature<Polygon | MultiPolygon>, color: string, base: number, height: number, kind: string) => objects.features.push({ ...f, properties: { color, base, height, kind } })
  const halls = result.fit.features.features.filter(f => f.properties.role === 'hall')
  const yards = result.fit.features.features.filter(f => f.properties.role === 'substation')
  const receiving = yards[0] && centroid(yards[0]).geometry.coordinates
  if (d === 'power') {
    const voltage = result.nearestSupply?.voltage ?? 0
    const color = voltage >= 154000 ? '#9b5b98' : voltage >= 66000 ? '#ac7121' : '#718a8d'
    if (result.nearestSupply) {
      const source = power?.assets.features.find(f => String(f.id ?? f.properties.id) === result.nearestSupply!.id)
      const footprint = source && (source.geometry.type === 'Polygon' || source.geometry.type === 'MultiPolygon')
        ? source as Feature<Polygon | MultiPolygon> : buffer(point(result.nearestSupply.coordinates), 15, { units: 'meters', steps: 4 })
      if (footprint) add(footprint, color, 0, a.substationHeightM, 'candidate-substation-height-assumption')
    }
    const nearestLine = power?.assets.features.find(f => String(f.id ?? f.properties.id) === result.nearestLine?.id)
    if (nearestLine) {
      const voltage = parseVoltage(nearestLine.properties.voltage) ?? 0
      const color = voltage >= 154000 ? '#9b5b98' : voltage >= 66000 ? '#ac7121' : '#718a8d'
      const g = nearestLine.geometry
      for (const coordinates of g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [])
        lines.features.push(lineString(coordinates, { color, width: 6, kind: 'nearest-real-transmission-line' }))
    }
    if (receiving) for (const hall of halls) {
      const route = lineString([receiving, centroid(hall).geometry.coordinates])
      lines.features.push({ ...route, properties: { color: '#dbb345', width: 3, kind: 'feeder-assumption' } })
      const band = buffer(route, .65, { units: 'meters', steps: 2 })
      if (band) add(band, '#dbb345', .2, .8, 'feeder-assumption')
    }
  }
  if (d === 'building') for (const hall of halls) for (let floor = 1; floor < a.floors; floor++) {
    const inset = buffer(hall, -.4, { units: 'meters', steps: 2 })
    const edge = inset ? difference(featureCollection([hall, inset])) : hall
    if (edge) add(edge, '#f9ffff', floor * a.floorHeightM - .15, floor * a.floorHeightM + .15, 'floor-line')
  }
  if (d === 'cooling') for (const hall of halls) {
    // Four symbols per hall is a visual assumption, not a rated or redundant cooling system.
    const [p, q, , r] = hall.geometry.coordinates[0]
    const at = (x: number, y: number) => [p[0] + (q[0] - p[0]) * x + (r[0] - p[0]) * y, p[1] + (q[1] - p[1]) * x + (r[1] - p[1]) * y]
    for (let i = 0; i < 4; i++) {
      const x = .12 + (i % 2) * .48, y = .15 + Math.floor(i / 2) * .45
      add(polygon([[at(x, y), at(x + .23, y), at(x + .23, y + .22), at(x, y + .22), at(x, y)]]),
        '#397cb6', hall.properties.height, hall.properties.height + a.coolingHeightM, 'rooftop-cooling-visual-assumption')
    }
  }
  if (d === 'civil') {
    const elevations = terrain?.points?.flatMap(p => p.elevation === null ? [] : [p.elevation]) ?? []
    const min = Math.min(...elevations), max = Math.max(...elevations)
    for (const sample of terrain?.points ?? []) if (sample.elevation !== null) {
      const ratio = (sample.elevation - min) / Math.max(.01, max - min)
      const cell = buffer(point(sample.location), 6, { units: 'meters', steps: 1 })
      if (cell) add(cell, `hsl(${Math.round(190 - ratio * 150)},55%,48%)`, 0, Math.max(.2, sample.elevation - min), 'gsi-elevation-sample')
    }
    const inset = buffer(site.polygon, -a.setbackM, { units: 'meters', steps: 4 })
    const band = inset ? difference(featureCollection([site.polygon, inset])) : site.polygon
    if (band) add(band, '#d8b755', 0, .25, 'setback-assumption')
    if (result.existing?.corridors) add(result.existing.corridors, '#c56b45', 0, .4, 'existing-corridor-assumption')
  }
  if (d === 'civil' || d === 'access' || d === 'all') {
    for (const building of result.existing?.buildings.features ?? []) {
      if (building.geometry.type !== 'Polygon' && building.geometry.type !== 'MultiPolygon') continue
      const measured = Number(String(building.properties.height ?? '').replace(/\s*m$/, ''))
      const levels = Number(building.properties['building:levels'])
      const hasMeasuredHeight = measured > 0 && measured < 300
      const height = hasMeasuredHeight ? measured : levels > 0 && levels < 80 ? levels * 3 : a.adminHeightM
      add(building as Feature<Polygon | MultiPolygon>, '#917e73', 0, height, hasMeasuredHeight ? 'existing-building-osm-height' : 'existing-building-height-assumption')
    }
  }
  if (d === 'access') for (const hall of halls) {
    const outer = buffer(hall, 4, { units: 'meters', steps: 3 })
    const band = outer && difference(featureCollection([outer, hall]))
    if (band) add(band, '#b38b50', 0, .2, '4m-fire-turning-band-visual-assumption')
  }
  if (d === 'civil' || d === 'access') context.features = (power?.assets.features ?? []).filter(f =>
    ['LineString', 'MultiLineString'].includes(f.geometry.type) && (f.properties.highway || f.properties.railway || f.properties.waterway))
  const occupied = result.fit.features.features
  const all = mergeAreas(occupied)
  const unused = result.fit.buildable && all ? stableArea(difference(featureCollection([result.fit.buildable, all]))) : result.fit.buildable
  return { objects, lines, context, unused: d === 'civil' || d === 'all' ? unused ?? featureCollection([]) : featureCollection([]) }
}

export function disciplineFigures(d: Discipline, r: Evaluation, a: Assumptions, t: TerrainStats | undefined, lang: Lang): [string, string][] {
  const unknown = lang === 'ja' ? '不明' : 'Unknown'
  const halls = r.fit.features.features.filter(f => f.properties.role === 'hall')
  const h = r.fit
  if (d === 'power') return [
    [tr('receiving', lang), `${h.mva.toFixed(1)} MVA · IT×PUE/PF`],
    [tr('transformers', lang), `${h.transformers} × ${a.transformerMva} MVA · N+1`],
    [tr('generators', lang), `${h.generators} × ${a.generatorMw} MW · N+1`],
    ...(r.nearestSupply ? [[text('最寄り変電所（全電圧）','Nearest substation (any voltage)')[lang],assetLabel(r.nearestSupply,'substation')[lang]+' · '+r.nearestSupply.km.toFixed(2)+' km'] as [string,string]] : []),
    [tr('voltage', lang), `${h.voltage} · ${lang === 'ja' ? '目安' : 'indicative'}`],
    [straightLabel[lang], routeSummary(r.gridEstimate, lang)],
    [lang === 'ja' ? '受電余力' : 'Receiving capacity available', lang === 'ja' ? '不明・電力会社に事前相談' : 'Unknown · confirm with the utility'],
  ]
  if (d === 'cooling') return [
    [tr('heatRejection', lang), `${(h.itMw * a.pue).toFixed(1)} MW · IT×PUE`],
    ['PUE', `${a.pue} · ${lang === 'ja' ? 'ピーク仮定' : 'peak assumption'}`],
    [tr('perHall', lang), `${halls.length} · ${lang === 'ja' ? '面積比例で配分' : 'area-weighted allocation'}`],
    [lang === 'ja' ? '冷却機器表示' : 'Cooling unit symbols', lang === 'ja' ? '4台/棟の表示仮定。N+1未検証' : '4 / hall visual assumption; N+1 unverified'],
  ]
  if (d === 'building') return [
    [tr('hallFloorArea', lang), `${h.floorAreaM2.toFixed(0)} m² · ${a.floors}F`],
    [tr('whiteSpaceArea', lang), `${(Math.max(0, h.floorAreaM2 - halls.length * a.floors * SCREENING.hallCoreM2PerFloor) * a.whiteSpace / 100).toFixed(0)} m² · ${a.whiteSpace}%`],
    [tr('racks', lang), `${Math.floor(Math.max(0, h.floorAreaM2 - halls.length * a.floors * SCREENING.hallCoreM2PerFloor) * a.whiteSpace / 100 / a.rackAreaM2)} · ${a.rackAreaM2} m²/rack`],
    [lang === 'ja' ? '建蔽率 / 容積率' : 'Coverage / FAR', `${(h.footprintM2 / r.areaM2 * 100).toFixed(1)}% / ${((h.floorAreaM2 + r.fit.features.features.filter(f => f.properties.role === 'admin').reduce((sum, f) => sum + area(f), 0)) / r.areaM2 * 100).toFixed(1)}% · ${r.categories.find(c => c.id === 'regulation')!.metrics.find(m => m.id === 'coverageFar')!.value[lang]}`],
  ]
  if (d === 'civil') return [
    [tr('siteArea', lang), `${(r.areaM2 / 10000).toFixed(2)} ha`],
    [tr('buildableArea', lang), `${(h.innerAreaM2 / 10000).toFixed(2)} ha · ${tr('setback', lang)} ${a.setbackM} m`],
    [lang === 'ja' ? '高低差 / 最大傾斜' : 'Relief / max slope', `${t?.relief?.toFixed(1) ?? unknown} m / ${t?.maxSlope?.toFixed(1) ?? unknown}° · GSI DEM`],
    [lang === 'ja' ? '洪水の最大深さ' : 'Maximum flood depth', r.categories.find(c => c.id === 'hazards')!.metrics.find(m => m.id === 'flood')!.value[lang].split(' · ')[0]],
    [tr('shapeEfficiency', lang), `${((h.shapeEfficiency ?? 0) * 100).toFixed(1)}% · ${tr('cutFillUnknown', lang)}`],
  ]
  if (d === 'access') return [
    [lang === 'ja' ? '構内道路' : 'Internal road', `${a.roadWidthM} m · ${lang === 'ja' ? '設計仮定' : 'design assumption'}`],
    [lang === 'ja' ? '公道の候補' : 'Public road candidate', r.nearestRoad ? `${assetLabel(r.nearestRoad,'road')[lang]} · ${(r.nearestRoad.km * 1000).toFixed(0)} m · OSM` : unknown],
    [lang === 'ja' ? '消防・旋回' : 'Turning / fire access', lang === 'ja' ? '4 m · 表示仮定、用地未配分' : '4 m · visual assumption; space unreserved'],
    [lang === 'ja' ? '既存DC' : 'Existing data center', r.nearestDc ? `${assetLabel(r.nearestDc,'dc')[lang]} · ${r.nearestDc.km.toFixed(2)} km · OSM` : unknown],
  ]
  return [
    [tr('capacity', lang), `${h.itMw.toFixed(1)} MW · ${tr(h.edited ? 'editedLayout' : 'generatedLayout', lang)}`],
    [tr('receiving', lang), `${h.mva.toFixed(1)} MVA`],
    [tr('siteArea', lang), `${(r.areaM2 / 10000).toFixed(2)} ha`],
  ]
}
