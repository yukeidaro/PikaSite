import { parcelPercent, depthRange } from '../format'
import { assetLabel, hasAssetName } from './powerLabels'
import { lotNote } from './lots'
import { lotsLabel, registryCheck } from './checklist'
import { gridEstimate, routeNote, routeSummary, straightLabel } from './roadRoute'
import { area, bbox, booleanIntersects, centroid, distance, featureCollection, intersect, lineString, point, pointToLineDistance, nearestPointOnLine, pointOnFeature, union } from '@turf/turf'
import type { Feature, Geometry, MultiPolygon, Polygon, Position } from 'geojson'
import { GSI_DEM_DOC, HAZARD_CATALOG, SCORE_CAP_EXPLANATION, SCREENING, scoringWeights, WEIGHTS, WORST_METRIC_CAP, ZONING_CATALOG, ZONING_POLICY } from '../config'
import type { Assets, Assumptions, Category, CategoryKey, Evaluation, Evidence, Finding, LayoutInput, Metric, Nearest, RasterStats, Text, Verdict, ZoningData } from '../types'
import { text } from '../types'
import { createTestFit, emptyTestFit, receivingVoltages } from './layout'
import { orientedBounds } from './geometry'
import { zoneNames,planningBasis,planningSource,planningValue } from './planningData'
import { zoningProperties } from '../validation'
import { checkExistingFeatures, FEATURE_LIMITATION } from './features'
import { earthworkLevelText, earthworkSummary, estimateEarthwork, estimateGradingCost, gradingCostText, roughM3 } from './earthwork'

export const routeScoring = text('接続距離は道路沿いの最短候補を使用。未算定なら敷地境界から最寄り変電所までの直線距離を使用。5 km以内で受電電圧の目安に合えば良好。', 'Score the shortest available road route. If none is available, use the straight distance from the parcel boundary to the nearest substation. Pass within 5 km when the voltage matches the receiving guide.')
export function parseVoltages(value: unknown): number[] {
  if (typeof value !== 'string' && typeof value !== 'number') return []
  const parsed = String(value).split(';').map(part => {
    const match = part.trim().match(/^(\d+(?:\.\d+)?)\s*(kv|v)?$/i)
    if (!match) return NaN
    const n = Number(match[1]) * (match[2]?.toLowerCase() === 'kv' ? 1000 : 1)
    return n >= 1000 ? n : NaN
  }).filter(Number.isFinite)
  return [...new Set(parsed)].sort((a, b) => a - b)
}

export function parseVoltage(value: unknown): number | null {
  const parsed = parseVoltages(value)
  return parsed.length ? Math.max(...parsed) : null
}

export function isExistingDc(asset: Assets['features'][number], asOf: string): boolean {
  const p = asset.properties
  return ['telecom', 'building', 'man_made', 'industrial'].some(key => p[key] === 'data_center')
    && !Object.entries(p).some(([key, value]) => /^(construction|proposed|disused|abandoned)(:|$)/.test(key) && value && value !== 'no')
    && !['start_date', 'opening_date'].some(key => typeof p[key] === 'string' && Date.parse(p[key]) > Date.parse(asOf))
}

export function nearestAsset(origin: Feature, assets: Assets['features'], receiving?: number[]): Nearest | null {
  let best: Nearest | null = null
  for (const asset of assets) {
    const geometry = asset.geometry
    const anchor = geometry.type === 'LineString' || geometry.type === 'MultiLineString'
      ? nearestPointOnLine(geometry, pointOnFeature(origin))
      : pointOnFeature(asset)
    const km = origin.geometry.type === 'Polygon' ? Math.min(...origin.geometry.coordinates.map(ring => pointToLineDistance(anchor,lineString(ring)))) : distance(pointOnFeature(origin), anchor, { units: 'kilometers' })
    if (!best || km < best.km) {
      const voltages = parseVoltages(asset.properties.voltage)
      const matched = receiving?.find(voltage => voltages.includes(voltage))
      best = {
        power: asset.properties.power,
        registeredName: typeof asset.properties.name === 'string' ? asset.properties.name : null,
        id: String(asset.id ?? asset.properties.id ?? ''), name: String(asset.properties.name ?? asset.properties.ref ?? asset.id ?? asset.properties.id ?? ''),
        km, voltage: matched ?? parseVoltage(asset.properties.voltage), voltages, maxVoltage: parseVoltage(asset.properties.voltage), coordinates: anchor.geometry.coordinates,
        operator: typeof asset.properties.operator === 'string' ? asset.properties.operator : undefined,
        ...(receiving ? { outsideGuide: matched === undefined } : {}),
      }
    }
  }
  return best
}

export function intersectZoning(site: Feature<Polygon>, data: ZoningData) {
  const siteBox = bbox(site), siteArea = area(site)
  const overlaps = data.features.features.flatMap(feature => {
    if (feature.geometry.type !== 'Polygon' && feature.geometry.type !== 'MultiPolygon') return []
    const box = bbox(feature)
    if (!(box[0] <= siteBox[2] && box[2] >= siteBox[0] && box[1] <= siteBox[3] && box[3] >= siteBox[1] && booleanIntersects(site, feature as Feature<Geometry>))) return []
    const clip = intersect(featureCollection([site, feature as Feature<Polygon | MultiPolygon>]))
    return clip && area(clip) > SCREENING.zoningMinClipM2 ? [{ feature, clip, properties: zoningProperties(feature.properties) }] : []
  })
  const unionArea = (clips: (typeof overlaps)[number]['clip'][]) => {
    const covered = clips.length > 1 ? union(featureCollection(clips)) : clips[0]
    return covered ? area(covered) : 0
  }
  const fraction = (items: typeof overlaps) => Math.min(1, unionArea(items.map(item => item.clip)) / siteArea)
  const recognized = overlaps.filter(item => item.properties.code !== undefined)
  const knownFraction = fraction(recognized)
  const limitsFraction = fraction(recognized.filter(item => item.properties.coverage !== undefined && item.properties.far !== undefined))
  const coverages = recognized.flatMap(item => item.properties.coverage === undefined ? [] : [item.properties.coverage])
  const fars = recognized.flatMap(item => item.properties.far === undefined ? [] : [item.properties.far])
  // Group duplicate zones by ratio; do not estimate a parcel-wide limit across gaps or conflicting overlays.
  const envelopeLimit = (key: 'coverage' | 'far') => {
    const groups = new Map<number, (typeof overlaps)[number]['clip'][]>()
    const clips = recognized.flatMap(({properties, clip}) => {
      const ratio = properties[key]
      if (ratio === undefined) return []
      const group = groups.get(ratio)
      if (group) group.push(clip)
      else groups.set(ratio, [clip])
      return [clip]
    })
    const knownArea = unionArea(clips)
    if (!knownArea || knownArea / siteArea < 1 - 1e-6) return
    let total = 0, weighted = 0
    for (const [ratio, pieces] of groups) {
      const m2 = groups.size === 1 ? knownArea : unionArea(pieces)
      total += m2
      weighted += m2 * ratio
    }
    if (total - knownArea <= siteArea * 1e-6) return weighted / total
  }
  const codes = [...new Set(recognized.map(item => item.properties.code!))]
  const residentialFraction = fraction(recognized.filter(item => [1, 2, 3, 4, 13].includes(item.properties.code!)))
  const residentialKnownFraction = knownFraction ? residentialFraction / knownFraction : 0
  return {
    shares: codes.map(code=>fraction(recognized.filter(item=>item.properties.code===code))),
    matches: overlaps.map(item => item.feature), codes, knownFraction, limitsFraction, residentialFraction,
    coverage: coverages.length ? Math.min(...coverages) : undefined,
    far: fars.length ? Math.min(...fars) : undefined,
    envelopeLimits: { coverage: envelopeLimit('coverage'), far: envelopeLimit('far') },
    residentialKnownFraction,
    residential: knownFraction >= SCREENING.zoningSufficientKnownFraction - 1e-9
      && residentialKnownFraction > SCREENING.residentialKnownMajority + 1e-9,
    names: text(codes.map(code => zoneNames[code]?.ja ?? '分類不明').join(' / '), codes.map(code => zoneNames[code]?.en ?? 'Unclassified').join(' / ')),
  }
}

const fmt = (n: number, digits = 1) => n.toFixed(digits)
const UNKNOWN = text('不明', 'Unknown')
export const HAZARD_CAVEAT = text(
  '小さな川や内水氾濫は載っていないことがあります。自治体のハザードマップで確認してください。',
  'Small rivers and surface flooding may be missing. Check the municipal hazard map.',
)
const scoreValues: Record<Verdict, number> = { pass: 1, caution: .6, fail: 0, unknown: .5 }

export function capCategoryScore(id: CategoryKey, score: number, metrics: Metric[], weight = WEIGHTS[id]): number {
  const cap = WORST_METRIC_CAP.categories.some(category => category === id)
    && metrics.some(metric => metric.decisive && metric.verdict === 'fail')
    ? WORST_METRIC_CAP.failedFraction : 1
  return Math.round(Math.min(score, weight * cap) * 10) / 10
}

export type PreliminaryScreen = { receivingKw: number; reference: Position; existing?: Evaluation['existing'] }
export function evaluate(site: Feature<Polygon>, assumptions: Assumptions, evidence: Evidence, layout?: LayoutInput, routeAssets?: Assets, screen?: PreliminaryScreen): Evaluation {
  const a = assumptions
  const areaM2 = area(site)
  const origin = centroid(site)
  const power = evidence.power
  const all = power.assets.features
  const substations = all.filter(f => f.properties.power === 'substation')
  const lines = all.filter(f => ['line', 'minor_line'].includes(f.properties.power ?? ''))
  const substations66 = substations.filter(f => (parseVoltage(f.properties.voltage) ?? 0) >= 66000)
  const substations154 = substations.filter(f => (parseVoltage(f.properties.voltage) ?? 0) >= 154000)
  const nearest66 = nearestAsset(site, substations66)
  const nearest154 = nearestAsset(site, substations154)
  const nearestDc = nearestAsset(origin, all.filter(f => isExistingDc(f, evidence.sampledAt)))
  const nearestRoad = nearestAsset(origin, all.filter(f => ['motorway', 'motorway_link', 'trunk', 'trunk_link', 'primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'service', 'track'].includes(String(f.properties.highway)) && f.properties.access !== 'private'))
  const count5km = substations.filter(f => distance(origin, pointOnFeature(f)) <= 5).length
  const regional = intersectZoning(site, evidence.zoning)
  const national = !regional.knownFraction && evidence.planning?.state==='ready' ? evidence.planning : undefined
  const zoning = national ? intersectZoning(site,{...evidence.zoning,features:national.zones}) : regional
  const vintage = national ? '2024' : evidence.zoning.vintage
  const nationalValue = national && text(planningValue(national,'zone','ja'),planningValue(national,'zone','en'))
  const existing = screen?.existing ?? checkExistingFeatures(site, power)
  const fit = screen ? emptyTestFit() : createTestFit(site, a,
    zoning.knownFraction >= .999 ? zoning.coverage : zoning.coverage ? Math.min(a.coverage, zoning.coverage) : undefined, zoning.far,
    { available: existing.available, gridSide: nearestAsset(origin, substations)?.coordinates }, layout)
  const receivingKw = screen?.receivingKw ?? fit.supplyKw
  const landUnverified = evidence.terrain.count === 0 || evidence.terrain.meanSlope === null || evidence.terrain.count < evidence.terrain.requested / 2
  const platformAdverse = (evidence.terrain.maxSlope ?? 0) > SCREENING.terrainCautionSlope || (evidence.terrain.relief ?? 0) > SCREENING.terrainCautionReliefM
  const earthwork = estimateEarthwork(evidence.terrain, areaM2)
  const ring = site.geometry.coordinates[0]
  const gradingCost = earthwork && estimateGradingCost(earthwork, areaM2, ring.slice(1).reduce((sum, c, i) => sum + distance(ring[i], c, { units: 'meters' }), 0), evidence.terrain.meanSlope)
  if (landUnverified || platformAdverse) fit.platformWarning = text(
    '平坦で整備済みの開発基盤を仮定した平面試算です。造成・擁壁・切盛土・進入勾配の成立性は未検証で、必要面積も平面上のみです。',
    'Flat, serviced development platform assumed. Grading, retaining structures, cut/fill and access gradients are unverified; required area is plan-area only.',
  )
  const receiving = receivingVoltages(receivingKw, power.region?.utilityArea)
  const nearestLine = nearestAsset(origin, lines, receiving)
  const matching = screen ? substations.filter(f => parseVoltages(f.properties.voltage).some(v => receiving.includes(v))) : []
  const nearestSupply = nearestAsset(site, matching.length ? matching : substations, receiving)
  const yard = fit.features.features.find(f => f.properties.role === 'substation')
  const yardPoint = screen ? point(screen.reference) : yard && centroid(yard)
  const tapLines = lines.filter(f => f.geometry.type === 'LineString' || f.geometry.type === 'MultiLineString')
  const knownLines = tapLines.filter(f => (parseVoltage(f.properties.voltage) ?? 0) >= 66000)
  const endpoints = yardPoint ? [
    { kind: 'substation' as const, asset: screen ? nearestSupply : nearestAsset(site, substations66, receiving) },
    ...(!screen ? [{ kind: 'tap' as const, asset: nearestAsset(yardPoint, knownLines.length ? knownLines : tapLines.filter(f => parseVoltage(f.properties.voltage) === null), receiving) }] : []),
  ] : []
  const candidates = endpoints.flatMap(({ kind, asset }) => {
    if (!asset || !yardPoint) return []
    const voltage = asset.maxVoltage ? `${asset.maxVoltage / 1000} kV` : null
    const label = kind === 'tap' ? text(`送電線への引き込み候補（${voltage ?? '電圧不明'}）`, `Line tap (${voltage ?? 'voltage unknown'})`)
      : assetLabel(asset, 'substation')
    return [{ ...gridEstimate(yardPoint.geometry.coordinates, asset.coordinates, routeAssets ?? power.assets), ...(kind === 'substation' ? {km:asset.km} : {}), kind, label, candidateId: asset.id, voltage:asset.maxVoltage ?? asset.voltage, candidateName: hasAssetName(asset) ? asset.name : undefined, outsideGuide: asset.outsideGuide }]
  })
  const connection = candidates.slice().sort((a,b) => (a.roadKm ?? Infinity) - (b.roadKm ?? Infinity) || a.km - b.km)[0]
  const roadDistance = connection?.roadKm
  const routeDistance = roadDistance ?? nearestSupply?.km
  fit.voltage = nearestSupply?.voltage && !nearestSupply.outsideGuide ? `${nearestSupply.voltage / 1000} kV` : receiving.length ? `${receiving.map(v => v / 1000).join(' / ')} kV` : '—'
  const nearestSpecialHv = nearestAsset(origin, [...substations, ...lines].filter(f => (parseVoltage(f.properties.voltage) ?? 0) > 7000))
  const knockouts: Finding[] = []
  const evidenceWarnings: Finding[] = []
  if (!screen && fit.itMw <= 0) evidenceWarnings.push({ ...(fit.reason ?? text('配置探索で設備一式を確認できません。物理的・法的な開発不可の証明ではありません。', 'The concept search found no full-plant layout, not proof of physical or legal impossibility.')), summary: text('概念配置が成立せず、開発可否は未確認。配置探索は物理的・法的な不可の証明ではありません。', 'Concept packing found no viable campus; feasibility remains unresolved, not proven impossible.'), code: 'no-fit', category: 'site' })
  if (platformAdverse) evidenceWarnings.push({ ...text(
    `敷地に${SCREENING.terrainCautionSlope}°を超える傾斜、または${SCREENING.terrainCautionReliefM} mを超える高低差があります。造成の計画が未確認のため「条件つき」です。${earthwork ? earthworkSummary(earthwork).ja : ''}`,
    `Max slope >${SCREENING.terrainCautionSlope}° or relief >${SCREENING.terrainCautionReliefM} m: The grading plan is unconfirmed, so the assessment is conditional. ${earthwork ? earthworkSummary(earthwork).en : ''}`,
  ), summary: text(`造成計画未確認：傾斜>${SCREENING.terrainCautionSlope}°または高低差>${SCREENING.terrainCautionReliefM} m。`, `Grading unresolved: slope >${SCREENING.terrainCautionSlope}° or relief >${SCREENING.terrainCautionReliefM} m.`), code: 'grading-unverified', category: 'site', metricId: 'terrain' })
  if (landUnverified) evidenceWarnings.push({ ...text(
    (evidence.terrain.noData ?? 0) > 0 ? '公式DEMにno-dataがあります（水域または未収録）。陸地・海岸線は未確認。平坦地を仮定して試算し、造成可能性は不明です。' : 'DEM取得失敗・標高根拠不足。地形は不明です。平坦地を仮定して試算します（物理的な開発不可の判定ではありません）。',
    (evidence.terrain.noData ?? 0) > 0 ? 'Official DEM no-data (water or unmapped land). Land / coastline unverified; fit assumes a flat site, platform feasibility unknown.' : 'DEM request failed / insufficient elevation evidence. Terrain unknown; test-fit assumes a flat site, not a physical no-development conclusion.',
  ), summary: text(`地形・陸地未確認（有効DEM ${evidence.terrain.count}/${evidence.terrain.requested}点、公式no-data ${evidence.terrain.noData ?? 0}点）。平坦基盤を仮定。`, `Terrain / land unverified (DEM ${evidence.terrain.count}/${evidence.terrain.requested}, official no-data ${evidence.terrain.noData ?? 0}). Flat platform assumed.`), code: 'land-unverified', category: 'site', metricId: 'terrain' })
  if (evidence.pending?.length) evidenceWarnings.push({ ...text(`一部取得待ち：${evidence.pending.map(key => ({ power: '電力', regulation: '用途地域', site: '標高', hazards: '災害', roads: '道路' })[key] ?? key).join('・')}。未取得は不明、到着後に自動更新します。`, `Pending: ${evidence.pending.join(', ')}. Missing evidence is unknown; results update automatically on arrival.`), code: 'pending' })
  const categories: Category[] = []
  const osmSource = text('© OpenStreetMap contributors（網羅性・電圧タグ未保証）', '© OpenStreetMap contributors (coverage and voltage tags not guaranteed)')
  const metric = (id: string, label: Text, value: Text, verdict: Verdict, detail: Text, formula: Text, overrides: Partial<Metric> = {}): Metric => ({
    id, label, value, verdict, detail, formula, source: osmSource, sourceUrl: 'https://www.openstreetmap.org/copyright',
    retrievedAt: power.retrievedAt, confidence: verdict === 'unknown' ? 'unknown' : 'estimated', ...overrides,
  })
  const add = (id: CategoryKey, metrics: Metric[]) => {
    const weight = scoringWeights(a.scoringPriority)[id]
    const scored = metrics.filter(item => item.scored !== false)
    const meanScore = scored.reduce((sum, item) => sum + (item.knownVerdict !== undefined
      ? (item.knownFraction ?? 0) * scoreValues[item.knownVerdict] + (1 - (item.knownFraction ?? 0)) * scoreValues.unknown
      : scoreValues[item.verdict]), 0) / scored.length * weight
    const score = capCategoryScore(id, meanScore, metrics, weight)
    const verdict: Verdict = metrics.some(m => m.verdict === 'fail') ? 'fail' : metrics.every(m => m.verdict === 'unknown') ? 'unknown' : metrics.some(m => m.verdict === 'caution' || m.verdict === 'unknown') ? 'caution' : 'pass'
    categories.push({ id, metrics, weight, score, verdict })
  }
  const assetMetric = (id: string, label: Text, asset: Nearest | null, threshold: number) => metric(
    id, label, id === "substation154" && asset ? text(assetLabel(asset,'substation').ja+" · "+fmt(asset.km,2)+" km",assetLabel(asset,'substation').en+" · "+fmt(asset.km,2)+" km") : asset ? text(`${fmt(asset.km, 2)} km`, `${fmt(asset.km, 2)} km`) : UNKNOWN,
    !asset ? 'unknown' : asset.km <= threshold && !asset.outsideGuide ? 'pass' : 'caution',
    asset
      ? text(`${assetLabel(asset, id === 'line' ? 'line' : id === 'dc' ? 'dc' : id === 'road' ? 'road' : 'substation').ja}${['line', 'substation66', 'substation154'].includes(id) ? ` · ${asset.voltage ? `${asset.voltage / 1000} kV` : '電圧不明'}` : ''}${asset.operator ? ` · ${asset.operator}` : ''}。利用・接続可能性は未確認。${asset.outsideGuide ? '需要電圧目安外の候補ですが除外しません。電圧・容量・接続条件は電力会社に確認。' : ''}`, `${assetLabel(asset, id === 'line' ? 'line' : id === 'dc' ? 'dc' : id === 'road' ? 'road' : 'substation').en}${['line', 'substation66', 'substation154'].includes(id) ? ` · ${asset.voltage ? `${asset.voltage / 1000} kV` : 'voltage unknown'}` : ''}${asset.operator ? ` · ${asset.operator}` : ''}. Usability / connectability unverified.${asset.outsideGuide ? ' Candidate outside the indicative demand-voltage guide, not excluded. Confirm voltage, capacity and connection conditions with the utility.' : ''}`)
      : power.reason ?? text('条件に合うOSM設備が収録範囲にありません。実際の不存在を示しません。', 'No matching OSM asset in the available extract; this does not prove absence.'),
    id.startsWith("substation") ? text("敷地境界から変電所代表点までの直線距離。","Straight-line distance from the parcel boundary to the substation representative point.") : text(`敷地重心→設備代表点の測地線距離（線は最近接点）。目安${threshold} km以下。`, `Geodesic from site centroid to asset representative point (nearest point on lines). Screening threshold ≤${threshold} km.`),
    { sourceUrl: asset?.id ? `https://www.openstreetmap.org/${asset.id}` : 'https://www.openstreetmap.org/copyright' },
  )
  const withinCoverage = power.region ? (() => {
    const [w, s, e, n] = power.region.bbox
    const [lon, lat] = origin.geometry.coordinates
    return Math.min((lon - w) * 111.32 * Math.cos(lat * Math.PI / 180), (e - lon) * 111.32 * Math.cos(lat * Math.PI / 180), (lat - s) * 110.574, (n - lat) * 110.574) >= a.maxPowerKm
  })() : false
  const supplyDistance = receivingKw < 2000
    ? Math.min(nearestSupply?.km ?? Infinity, nearestLine?.km ?? Infinity)
    : nearestSpecialHv?.km ?? Infinity
  const gridUnconfirmed = supplyDistance > a.maxPowerKm
  if (gridUnconfirmed && !landUnverified) evidenceWarnings.push({ ...(power.state === 'unavailable' ? power.reason ?? text('電力設備のデータを取得できませんでした。','Power data could not be retrieved.') : text(
    `近傍の${receivingKw < 2000 ? '電力' : '特別高圧'}設備が${a.maxPowerKm} km以内に確認できません。電圧目安は候補の除外条件ではありません。OSMは不完全なため不存在の足切りには使わず、電力会社確認を要します。`,
    `No nearby ${receivingKw < 2000 ? 'power' : 'special-HV'} asset confirmed within ${a.maxPowerKm} km. The indicative voltage guide does not exclude candidates. Incomplete OSM is not proof of absence: utility confirmation required.`,
  )), code: 'grid-unconfirmed', category: 'power', metricId: 'route' })
  add('power', [
    assetMetric('substation66', text('最寄り変電所 ≥66 kV', 'Nearest substation ≥66 kV'), nearest66, 5),
    assetMetric('substation154', text('最寄り変電所 ≥154 kV', 'Nearest substation ≥154 kV'), nearest154, 10),
    assetMetric('line', text('近傍線路の候補（全電圧）', 'Nearby line candidate (all voltages)'), nearestLine, 3),
    metric('specialHv', text('特別高圧設備（交流7 kV超）', 'Special-HV assets (AC >7 kV)'),
      nearestSpecialHv ? text(`${fmt(nearestSpecialHv.km, 2)} km`, `${fmt(nearestSpecialHv.km, 2)} km`) : UNKNOWN,
      !nearestSpecialHv ? 'unknown' : nearestSpecialHv.km <= a.maxPowerKm ? 'pass' : 'caution',
      text(`特別高圧の法的区分と受電に適した電圧帯は別です。${withinCoverage ? '距離圏は収録範囲内ですが、' : '収録範囲も限定的で、'}OSMは完全な設備台帳ではありません。未確認は不存在ではなく事前相談事項です。`,
        `Statutory special HV and a suitable receiving band are different. ${withinCoverage ? 'The search radius is inside the extract, but ' : 'Extract coverage is limited and '}OSM is not a complete utility inventory. Missing evidence is not authoritative absence.`),
      text('電気設備技術基準：交流7,000V超。契約需要2,000 kW以上の特高受電を一次目安とし、地域・契約条件は電力会社確認。', 'Japanese electrical technical standard: AC >7,000V. Indicative special-HV receiving from 2,000 kW contract demand; utility area and contract conditions require confirmation.'),
      { source: text('電気設備に関する技術基準を定める省令 第2条 / OSM', 'Japanese electrical technical standard, Article 2 / OSM'), sourceUrl: 'https://laws.e-gov.go.jp/law/409M50000400052' }),
    metric('substationCount', text('半径5 km内の変電所', 'Substations within 5 km'), power.state === 'unavailable' ? UNKNOWN : text(`${count5km} 件`, `${count5km} mapped`), power.state === 'unavailable' ? 'unknown' : count5km > 0 ? 'pass' : 'caution',
      text('電圧タグ不明の設備も含みます。収録範囲内のみの件数。', 'Includes unknown-voltage assets; counts only the available extract.'),
      text('重心から設備代表点までの距離≤5 kmを集計。', 'Count representative points within 5 km of site centroid.'), { confidence: power.state === 'unavailable' ? 'unknown' : 'measured' }),
    metric('route', roadDistance != null ? text('道路沿いの接続距離', 'Along-road connection distance') : text('最寄り変電所までの下限（直線）', 'Nearest substation lower bound (straight line)'),
      routeDistance == null ? UNKNOWN : text(`${fmt(routeDistance, 2)} km`, `${fmt(routeDistance, 2)} km`),
      routeDistance == null ? 'unknown' : routeDistance <= 5 && !(roadDistance != null ? connection.outsideGuide : nearestSupply?.outsideGuide) ? 'pass' : 'caution',
      (roadDistance != null ? connection.outsideGuide : nearestSupply?.outsideGuide)
        ? text('受電電圧の目安外です。接続条件を電力会社に確認。', 'Candidate outside the indicative receiving voltage. Check connection terms with the utility.')
        : routeScoring, routeScoring),
    metric('yardConnection', text('候補設備→受電設備：' + straightLabel.ja, 'Candidate to receiving yard: ' + straightLabel.en),
      text(routeSummary(connection, 'ja'), routeSummary(connection, 'en')), 'unknown', routeNote,
      text('OSM道路グラフの最短距離。両端の道路までの直線接続（各250 m以内）を含む。正式経路は電力会社に確認。', 'Shortest path on the mapped OSM road graph, including endpoint links of up to 250 m each. Confirm the route with the utility.'),
      { scored: false }),
    metric('gridCapacity', text('需要側の空き容量・受電時期', 'Available grid capacity / timing'), UNKNOWN, 'unknown',
      text('公開されていません。電力会社への事前相談が必要です。近い設備があっても受電を保証しません。', 'Not publicly available. Utility pre-consultation is required; proximity does not guarantee supply.'),
      text('採点対象外。公開値なし。距離から容量・時期を推定しません。', 'Outside the points. No public value. Never infer capacity or timing from distance.'), { scored: false }),
  ])
  const hazardSource = text('ハザードマップポータル（国・都道府県の想定）', 'GSI Hazard Map Portal (national / prefectural scenarios)')
  const hazardMetric = (id: string, label: Text, stats: RasterStats, isFlood = false): Metric => {
    const fraction = stats.total ? stats.affected / stats.total : 0
    const severeFraction = stats.total ? stats.severe / stats.total : 0
    const hasUnknown = stats.known !== stats.total || stats.known === 0
    const subset = hasUnknown && stats.known ? text(`一部不明 · 根拠あり${fmt(stats.known / stats.total * 100)}%：`, `Partial / unknown · evidence ${fmt(stats.known / stats.total * 100)}%: `) : text('', '')
    const value = stats.known && stats.classified === 0
      ? text(`公表想定区域外${hasUnknown ? '（取得済み部分）' : ''}`, `Outside published assumed area${hasUnknown ? ' (obtained portion)' : ''}`)
      : isFlood && stats.known
      ? text(`最大 ${depthRange(stats.maxLower, stats.maxUpper, 'ja')} · 平均 ${depthRange(stats.meanLower, stats.meanUpper, 'ja')} · 区域内の面積 ${hasUnknown ? '≥' : ''}${Number((fraction * 100).toFixed(2))}%`, `Max ${depthRange(stats.maxLower, stats.maxUpper, 'en')} · mean ${depthRange(stats.meanLower, stats.meanUpper, 'en')} · mapped ${hasUnknown ? '≥' : ''}${Number((fraction * 100).toFixed(2))}%`)
      : stats.known ? text(`区域内の面積 ${hasUnknown ? '≥' : ''}${Number((fraction * 100).toFixed(2))}%`, `Mapped overlap ${hasUnknown ? '≥' : ''}${Number((fraction * 100).toFixed(2))}%`) : UNKNOWN
    const knownVerdict: Verdict = (isFlood && severeFraction > SCREENING.severeFraction) || (!isFlood && fraction > .2) ? 'fail' : fraction > 0 ? 'caution' : 'pass'
    const verdict: Verdict = knownVerdict === 'fail' ? 'fail' : !stats.known || (hasUnknown && fraction === 0) ? 'unknown' : knownVerdict
    const checked = stats.total ? Math.floor(stats.known / stats.total * 1000) / 10 : 0
    const overlap = Number((fraction * 100).toFixed(2))
    const share = fraction > 0 && overlap === 0 ? text('0.01%未満', 'less than 0.01%') : text(overlap+'%', overlap+'%')
    const summary = !hasUnknown && stats.outside === stats.total
      ? text('国が公表している想定区域に、この敷地はかかっていません（敷地の100%を確認）。', 'The site is outside the published hazard zone (100% of the site checked).')
      : text(`敷地の${checked}%を確認しました。${stats.known ? '確認した範囲で、区域にかかる面積は敷地全体の'+share.ja+'です。' : '区域にかかる面積は不明です。'}${hasUnknown && stats.known ? '残りは未確認です。' : ''}`, `We checked ${checked}% of the site. ${stats.known ? 'Mapped overlap accounts for '+share.en+' of the whole site.' : 'Overlap is unknown.'}${hasUnknown && stats.known ? ' The remainder is unverified.' : ''}`)
    const counts = text(
      `敷地内${stats.total}画素：分類済み${stats.classified}、区域外${stats.outside}、不明${stats.unknown}（凡例未一致${stats.unclassified ?? 0}）。区域内${stats.affected}、深刻な区分${stats.severe}。`,
      `Site pixels: ${stats.total} total, ${stats.classified} classified, ${stats.outside} outside, ${stats.unknown} unknown (including ${stats.unclassified ?? 0} unrecognized). Affected: ${stats.affected}. Severe: ${stats.severe}.`)
    const method = isFlood ? text('敷地内の地点ごとに、公表図の凡例から浸水の深さを読み取りました。平均は判定できた地点、面積割合は全地点を基にしています。','Depths follow the published legend at sampled locations. Mean depths use known locations and area shares use all locations.')
        : text('敷地内の地点ごとに公表区域との重なりを確認しました。取得に失敗した地点は不明とし、土砂災害は種類ごとに判定しました。','Sampled locations were checked against published zones. Failed requests remain unknown. Landslide categories were checked separately.')
    const bands = stats.depthBands ?? (stats.maxLower!==null?[{lower:stats.maxLower,upper:stats.maxUpper}]:[])
    const sorted = [...new Map(bands.map(b=>[b.lower+'/'+b.upper,b])).values()].sort((a,b)=>a.lower-b.lower)
    const mixed = sorted.some((b,i)=>i>0 && b.lower<(sorted[i-1].upper ?? Infinity))
    function surveyText(lang:'ja'|'en') {
      if (!stats.known) return UNKNOWN[lang]
      const pct = fraction < .01 ? text('1%未満','less than 1%')[lang] : parcelPercent(fraction,lang,true)
      const extent = hasUnknown ? text('（敷地の'+checked+'%で判定、残りは未確認）',' ('+checked+'% assessed. The remainder is unverified.)') : text('（敷地全体で判定）',' (whole parcel assessed)')
      const area = fraction ? text('想定区域が敷地の'+pct,'Mapped zone covers '+pct+' of the parcel') : hasUnknown ? text('判定範囲では想定区域外','Outside mapped zones in the assessed area') : text('想定区域外','Outside mapped zones')
      let depth = ''
      if (isFlood && stats.affected && sorted.length) {
        const highest = sorted.reduce((a,b)=>(a.upper ?? Infinity)>(b.upper ?? Infinity)?a:b)
        depth = mixed && highest.upper!==null ? text('最大 '+highest.upper.toFixed(1)+' m未満','Maximum under '+highest.upper.toFixed(1)+' m')[lang]
          : (mixed ? [highest] : sorted).map(b=>depthRange(b.lower,b.upper,lang)).join(' / ')
      }
      return [depth,area[lang]+(fraction || hasUnknown ? extent[lang] : '')].filter(Boolean).join(' · ')
    }
    const surveyValue=text(surveyText('ja'),surveyText('en'))
    return metric(id, label, text(subset.ja + value.ja, subset.en + value.en), verdict,
      text(summary.ja + HAZARD_CAVEAT.ja,
        summary.en + ' ' + HAZARD_CAVEAT.en),
      text((stats.reason?.ja ?? '') + counts.ja + method.ja, [stats.reason?.en, counts.en, method.en].filter(Boolean).join(' ')),
      { surveyValue, source: hazardSource, sourceUrl: HAZARD_CATALOG, retrievedAt: stats.retrievedAt, confidence: stats.known ? 'estimated' : 'unknown', partial: hasUnknown,
        affectedFraction: fraction, knownFraction: stats.total ? stats.known / stats.total : 0, knownVerdict, decisive: true })
  }
  const flood = evidence.hazards.flood
  if (flood.total > 0 && flood.severe / flood.total > SCREENING.severeFraction) knockouts.push({ ...text(`敷地の過半が洪水${SCREENING.severeDepthM} m以上の想定区域に重なります。`, `More than half of the site overlaps mapped flood depths ≥${SCREENING.severeDepthM} m.`), code: 'flood', category: 'hazards', metricId: 'flood' })
  const landslides = ['debris', 'steep', 'landslip'] as const
  if (landslides.some(key => {
    const stats = evidence.hazards[key]
    return stats.total > 0 && stats.affected / stats.total > .2
  })) knockouts.push({ ...text('土砂災害警戒区域が敷地の20%超に重なります（一次基準）。', 'A mapped landslide warning layer overlaps >20% of the site (screening threshold).'), code: 'landslide', category: 'hazards' })
  add('hazards', [
    hazardMetric('flood', text('洪水 · 想定最大規模', 'Flood · maximum scenario'), flood, true),
    hazardMetric('surge', text('高潮', 'Storm surge'), evidence.hazards.surge, true),
    hazardMetric('tsunami', text('津波', 'Tsunami'), evidence.hazards.tsunami, true),
    ...landslides.map((key, index) => hazardMetric(key, [text('土砂 · 土石流', 'Landslide · debris flow'), text('土砂 · 急傾斜', 'Landslide · steep slope'), text('土砂 · 地すべり', 'Landslide · land slip')][index], evidence.hazards[key])),
  ])
  let inundationConstraint = false
  for (const key of ['flood', 'surge', 'tsunami'] as const) {
    const stats = evidence.hazards[key]
    if (!stats.total || stats.affected / stats.total < SCREENING.materialHazardFraction) continue
    inundationConstraint = true
    const label = key === 'flood' ? text('洪水', 'Flood') : key === 'surge' ? text('高潮', 'Storm surge') : text('津波', 'Tsunami')
    if (key === 'flood' && stats.severe / stats.total > SCREENING.severeFraction) continue
    if (stats.severe / stats.total > SCREENING.severeFraction) knockouts.push({ ...text(
      `${label.ja}の深さ${SCREENING.severeDepthM} m以上が敷地の過半を占めます（洪水と同じ一次基準）。`,
      `${label.en} depths ≥${SCREENING.severeDepthM} m cover more than half the site (same screening rule as flood).`,
    ), code: key, category: 'hazards', metricId: key })
    else evidenceWarnings.push({ ...text(
      `${label.ja}想定が敷地の${SCREENING.materialHazardFraction * 100}%以上。重要設備の防護・基盤高・浸水回避配置が未確認のため条件つき。深さ${SCREENING.severeDepthM} m以上が過半なら足切り。`,
      `${label.en} maps ≥${SCREENING.materialHazardFraction * 100}% of the parcel: Conditional pending critical-plant protection / platform or hazard-avoiding layout. Majority depths ≥${SCREENING.severeDepthM} m trigger rejection.`,
    ), summary: text(`${label.ja}重複≥${SCREENING.materialHazardFraction * 100}%：重要設備の防護・基盤高・回避配置は未確認。`, `${label.en} overlap ≥${SCREENING.materialHazardFraction * 100}%: critical-plant protection / platform / avoidance unresolved.`), code: key, category: 'hazards', metricId: key })
  }
  const { boxArea } = orientedBounds(site)
  const shapeRatio = Math.min(1, areaM2 / boxArea)
  if (areaM2 < a.minAreaHa * 10000) knockouts.push({ ...text(`敷地面積が最小${a.minAreaHa} ha未満です。`, `Site area is below the ${a.minAreaHa} ha minimum.`), code: 'area', category: 'site', metricId: 'area' })
  const terrain = evidence.terrain
  const noneMapped = power.state === 'live' && !existing.crossings.length && !existing.buildings.features.length
  const noneMappedLabel = text('見つからず（要現地確認）', 'None found (verify on site)')
  const lowLand = !terrain.count || (!!terrain.requested && ((terrain.noData ?? 0) + (terrain.points ?? []).filter(p => p.elevation !== null && p.elevation <= 1).length) / terrain.requested >= .9)
  if (lowLand) evidenceWarnings.push({ ...text('標高データなし/低地 — 現況確認', 'Missing elevation or low land — check on site'), code: 'low-land', category: 'site' })
  add('site', [
    metric('existingFeatures', text('敷地内の既存道路・建物等', 'Existing features inside parcel'),
      existing.state === 'unknown' ? text('不明 — 航空写真・現地で確認', 'Unknown — check aerial photo / on site')
        : !existing.crossings.length && !existing.buildings.features.length && !existing.buildingAreaM2 ? text('敷地内に道路・建物なし', 'No roads or buildings on site') : text(`道路など ${existing.crossings.reduce((s, f) => s + f.lengthM, 0).toFixed(0)} m ・ 建物 ${existing.buildings.features.length}棟（${existing.buildingAreaM2.toFixed(0)} m²）`,
          `Crossings ${existing.crossings.reduce((s, f) => s + f.lengthM, 0).toFixed(0)} m · ${existing.buildings.features.length} buildings / ${existing.buildingAreaM2.toFixed(0)} m²`),
      existing.state === 'unknown' || noneMapped ? 'unknown' : existing.crossings.length || existing.buildings.features.length ? 'caution' : 'pass',
      existing.state === 'unknown' ? text('敷地内の道路・建物は未確認。仮の容量です。', 'Roads and buildings on site were not checked. Capacity is provisional.') : text(`${existing.reason?.ja ?? ''}${existing.crossings.length ? '既存道路・鉄道・水路が敷地を横断 — 廃止・移設には管理者との協議が必要、現地確認。' : ''}${existing.buildings.features.length ? '既存建物 — 取得・解体が必要。' : ''}コリドー控除${existing.corridorAreaM2.toFixed(0)} m²。${existing.crossings.map(f => `${f.class}: ${f.lengthM.toFixed(0)} m / 仮定幅${f.widthM} m`).join('、')}。${FEATURE_LIMITATION.ja}`,
        `${existing.reason?.en ?? ''}${existing.crossings.length ? 'Existing road / railway / waterway crosses the site — closure or relocation needs the administrator; confirm on site. ' : ''}${existing.buildings.features.length ? 'Existing buildings — acquisition / demolition required. ' : ''}Corridor subtraction ${existing.corridorAreaM2.toFixed(0)} m². ${existing.crossings.map(f => `${f.class}: ${f.lengthM.toFixed(0)} m / assumed width ${f.widthM} m`).join('; ')}. ${FEATURE_LIMITATION.en}`),
      text('OSM線を敷地でクリップして測地線長を集計。クラス別仮定幅をバッファして差集合（分断はMultiPolygonとして維持）。建物の交差面積も配置から除外。未取得はゼロとしません。', 'Clip OSM lines to parcel and sum geodesic length. Buffer stated class widths and subtract, retaining split MultiPolygon components. Intersecting building footprints excluded from fit too. Unavailable is never zero.'),
      { source: text('OpenStreetMap / Overpass 現況抽出', 'OpenStreetMap / Overpass existing-feature extract'), sourceUrl: 'https://www.openstreetmap.org/copyright', retrievedAt: existing.state === 'unknown' ? '' : power.retrievedAt,
        confidence: existing.state === 'known' ? 'estimated' : 'unknown', reportValue: noneMapped ? noneMappedLabel : existing.state === 'unknown' ? text('現況不明 — 航空写真・現地確認', 'Existing features unknown — aerial / site check') : text(`横断${existing.crossings.reduce((s, f) => s + f.lengthM, 0).toFixed(0)} m、建物${existing.buildings.features.length}件 / ${existing.buildingAreaM2.toFixed(0)} m²。管理者・取得/解体確認、OSM網羅性未保証。`, `${existing.crossings.reduce((s, f) => s + f.lengthM, 0).toFixed(0)} m crossings, ${existing.buildings.features.length} buildings / ${existing.buildingAreaM2.toFixed(0)} m². Administrator / acquisition / demolition checks; incomplete OSM.`) }),
    metric('landValidity', text('陸地・水域の確認', 'Land / water validity'),
      landUnverified ? (terrain.noData ?? 0) > 0 ? text('公式DEM no-data · 陸地未確認', 'Official DEM no-data · land unverified') : text('取得失敗・地形不明', 'Request failed / terrain unknown') : terrain.count ? text('標高データあり（現況確認要）', 'Elevation sampled (verify site conditions)') : UNKNOWN,
      landUnverified || !terrain.count ? 'unknown' : 'pass',
      text(`標高取得${terrain.count}/${terrain.requested}点、DEM海域等のno-data ${terrain.noData ?? 0}点。no-dataは海と断定できず、ハザード区域外も陸地の証明ではありません。地形・海岸線・現況は別途確認。`, `${terrain.count}/${terrain.requested} elevation samples; ${terrain.noData ?? 0} decoded DEM no-data samples. No-data can indicate sea or unmapped land, not a confirmed coastline. Outside hazard coverage is not proof of usable land; verify terrain, coastline and site conditions.`),
      text('GSI DEMのno-dataと取得失敗を区別。不明時は平坦で整備済みの基盤を仮定した試算のみで、造成可能性を確認した値ではありません。', 'Distinguish decoded GSI DEM no-data from request failure. Unknown terrain uses a stated flat, serviced platform assumption, not verified development feasibility.'),
      { source: text('国土地理院 DEM / 陸地成立性の一次チェック', 'GSI DEM / preliminary land-validity check'), sourceUrl: GSI_DEM_DOC, retrievedAt: terrain.retrievedAt, confidence: landUnverified ? 'unknown' : 'estimated' }),
    metric('area', text('敷地面積', 'Site area'), text(`${fmt(areaM2 / 10000, 2)} ha · ${fmt(areaM2, 0)} m²`, `${fmt(areaM2 / 10000, 2)} ha · ${fmt(areaM2, 0)} m²`), areaM2 < a.minAreaHa * 10000 ? 'fail' : 'pass',
      text('入力境界から算出。サンプルは地番・所有境界ではありません。', 'Calculated from the input boundary; samples are not cadastral or ownership boundaries.'),
      text(`Turfの球面ポリゴン面積。最小面積${a.minAreaHa} ha。`, `Turf spherical polygon area. Minimum ${a.minAreaHa} ha.`), { source: text('ユーザー入力境界 / Turf', 'User-defined boundary / Turf'), sourceUrl: 'https://turfjs.org/docs/api/area', retrievedAt: evidence.sampledAt, confidence: 'estimated', decisive: true }),
    metric('shape', text('主軸外接矩形の充足率', 'Oriented bounding-box efficiency'), text(`${fmt(shapeRatio * 100)}%`, `${fmt(shapeRatio * 100)}%`), shapeRatio >= .6 ? 'pass' : 'caution',
      text('形状の一次指標。主軸配置の計算とは別です。', 'A first-pass shape indicator, separate from principal-axis layout.'),
      text('敷地面積÷局所メートル座標の最小面積外接矩形。目安60%以上。方位による減点なし。', 'Site area ÷ minimum-area oriented rectangle in a local metric projection. Threshold ≥60%; no compass-orientation penalty.'), { source: text('入力境界 / Turf', 'Input boundary / Turf'), sourceUrl: 'https://turfjs.org', confidence: 'estimated' }),
    metric('terrain', text('標高・傾斜・高低差', 'Elevation / slope / relief'),
      terrain.mean === null ? UNKNOWN : text(`標高 ${fmt(terrain.mean)} m · 最大傾斜 ${terrain.maxSlope === null ? '不明' : `${fmt(terrain.maxSlope)}°`}`, `Elevation ${fmt(terrain.mean)} m · max slope ${terrain.maxSlope === null ? 'unknown' : `${fmt(terrain.maxSlope)}°`}`),
      terrain.maxSlope === null || terrain.relief === null ? 'unknown' : terrain.maxSlope > SCREENING.terrainFailSlope || terrain.relief > SCREENING.terrainFailReliefM ? 'fail' : platformAdverse ? 'caution' : 'pass',
      text(`${terrain.mean === null ? '標高タイル未取得・欠測により有効な標高サンプルがありません。' : ''}平均傾斜 ${terrain.meanSlope === null ? '不明' : `${fmt(terrain.meanSlope)}°`}、高低差 ${terrain.relief === null ? '不明' : `${fmt(terrain.relief)} m`}。有効${terrain.count}/${terrain.requested}点。測量ではありません。`,
        `${terrain.mean === null ? 'No valid elevation samples: DEM tiles unavailable or contain no-data. ' : ''}Mean slope ${terrain.meanSlope === null ? 'unknown' : `${fmt(terrain.meanSlope)}°`}; relief ${terrain.relief === null ? 'unknown' : `${fmt(terrain.relief)} m`}. ${terrain.count}/${terrain.requested} valid points. Not a survey.`),
      text(`GSI dem_png z14。格子のRGB符号付24bit×0.01 m。傾斜=atan(hypot(dz/dx,dz/dy))、高低差=max−min。傾斜>${SCREENING.terrainCautionSlope}°または高低差>${SCREENING.terrainCautionReliefM} mは要確認・条件つき、>${SCREENING.terrainFailSlope}°または>${SCREENING.terrainFailReliefM} mは懸念として得点制限。`, `GSI dem_png z14, grid RGB signed 24-bit × 0.01 m. Slope = atan(hypot(dz/dx,dz/dy)); relief = max−min. Slope >${SCREENING.terrainCautionSlope}° or relief >${SCREENING.terrainCautionReliefM} m: Review / Conditional; >${SCREENING.terrainFailSlope}° or >${SCREENING.terrainFailReliefM} m: Concern / score cap.`),
      { source: text('国土地理院 標高タイル', 'GSI elevation tiles'), sourceUrl: GSI_DEM_DOC, retrievedAt: terrain.retrievedAt, confidence: terrain.count ? 'estimated' : 'unknown', decisive: true }),
  ])
  if (zoning.residential) knockouts.push({ ...text(`公的${vintage}年データ：住居専用系が既知区域の${fmt(zoning.residentialKnownFraction * 100, 2)}%、既知区域は敷地の${fmt(zoning.knownFraction * 100, 2)}%。${ZONING_POLICY.ja}`, `Official ${vintage} zoning: exclusive residential ${fmt(zoning.residentialKnownFraction * 100, 2)}% of known zoning; known coverage ${fmt(zoning.knownFraction * 100, 2)}%. ${ZONING_POLICY.en}`),
    summary: text(`住居専用系が既知区域の過半（${fmt(zoning.residentialKnownFraction * 100, 2)}%）、既知敷地${fmt(zoning.knownFraction * 100, 2)}% ≥ ${SCREENING.zoningSufficientKnownFraction * 100}%。現行指定・過半ルールを自治体確認。`, `Exclusive residential majority of known zoning (${fmt(zoning.residentialKnownFraction * 100, 2)}%); coverage ${fmt(zoning.knownFraction * 100, 2)}% ≥ ${SCREENING.zoningSufficientKnownFraction * 100}%. Confirm current designation / majority-zone rule.`),
    code: 'residential', category: 'regulation', metricId: 'zoning' })
  const shareLabel = (fraction:number) => fraction>0 && fraction<.001 ? '<0.1' : String(Number((fraction*100).toFixed(1)))
  const uncovered = (fraction:number) => fraction<1-1e-8 ? text('敷地の'+shareLabel(1-fraction)+'%は公開データなし','No public data for '+shareLabel(1-fraction)+'% of the site') : text('','')
  const zoneSummary = (lang:'ja'|'en') => [...zoning.codes.map((code,i)=>zoneNames[code][lang]+text('（敷地の',' (')[lang]+shareLabel(zoning.shares[i])+text('%）','% of site)')[lang]),uncovered(zoning.knownFraction)[lang]].filter(Boolean).join(' / ')
  const zoningCoverage=text(zoneSummary('ja'),zoneSummary('en'))
  const limitSummary = (lang:'ja'|'en') => {
    const values = new Set<string>()
    const percent = (n:number|undefined) => n === undefined ? UNKNOWN[lang] : n+'%'
    for (const feature of zoning.matches) {
      const {code,coverage,far} = zoningProperties(feature.properties)
      if (!code || (coverage === undefined && far === undefined)) continue
      const name = zoning.matches.length > 1 ? zoneNames[code][lang]+' ' : ''
      values.add(name+text('建蔽率 ','BCR ')[lang]+percent(coverage)+' / '+text('容積率 ','FAR ')[lang]+percent(far))
    }
    return [...values,uncovered(zoning.limitsFraction)[lang]].filter(Boolean).join(' · ')
  }
  const zoningStatus = zoning.knownFraction < .5 ? text('大半が不明', 'Mostly unknown') : zoning.knownFraction < .999 ? text('一部不明', 'Partly unknown') : text('', '')
  const residentialReview = zoning.residentialFraction > 0 && !zoning.residential
  const zoningVerdict: Verdict = zoning.residential ? 'fail' : residentialReview ? 'caution' : zoning.knownFraction < .5 ? 'unknown' : zoning.knownFraction < .999 ? 'caution' : 'pass'
  if (residentialReview) evidenceWarnings.push({ ...text(
    `住居専用系の重複${fmt(zoning.residentialFraction * 100, 2)}%（既知区域内${fmt(zoning.residentialKnownFraction * 100, 2)}%、既知敷地${fmt(zoning.knownFraction * 100, 2)}%）。${ZONING_POLICY.ja}`,
    `Exclusive-residential overlap ${fmt(zoning.residentialFraction * 100, 2)}% (${fmt(zoning.residentialKnownFraction * 100, 2)}% of known zoning; coverage ${fmt(zoning.knownFraction * 100, 2)}%). ${ZONING_POLICY.en}`,
  ), summary: text('住居専用系の部分重複：足切りせず条件つき。自治体に過半用途地域ルールの適用を確認。', 'Partial residential overlap: Conditional, not rejected. Confirm majority-zone rule with the municipality.'), code: 'residential', category: 'regulation', metricId: 'zoning' })
  if (!national && zoning.knownFraction < .999) evidenceWarnings.push({ ...(zoning.knownFraction === 0 ? text('用途地域は不明です（収録データなし）。','Zoning is unknown (no mapped coverage).') : text(`用途地域は${zoningStatus.ja}（不明${fmt((1 - zoning.knownFraction) * 100, 2)}%）。自治体で用途・建蔽率・容積率を確認。`, `Zoning ${zoningStatus.en.toLowerCase()} (${fmt((1 - zoning.knownFraction) * 100, 2)}% unknown). Confirm designation, coverage and FAR with municipality.`)), code: 'zoning-unknown', category: 'regulation', metricId: 'zoning' })
  add('regulation', [
    metric('zoning', text('用途地域', 'Zoning'), nationalValue ?? zoningCoverage,
      zoningVerdict,
      national ? planningBasis : zoning.matches.length
        ? text(`${zoningCoverage.ja}。公的データの基準年${vintage}。未収録部分を未指定とは断定しません。現行の用途・条例・許認可は自治体に確認。`, `${zoningCoverage.en}. Official data vintage ${vintage}. Uncovered land is not assumed unzoned. Confirm current designation, ordinances and permissions with the municipality.`)
        : evidence.zoning.reason ?? text('同梱データに交差する区域がありません。未指定・収録外を区別できません。自治体で確認。', 'No intersecting zone in the bundled data; unzoned and out-of-coverage cannot be distinguished. Confirm with municipality.'),
      text(`正の交差面積>${SCREENING.zoningMinClipM2} m²のみ。既知面積割合×既知評価＋不明割合×中立0.5。${ZONING_POLICY.ja}`, `Only positive clips >${SCREENING.zoningMinClipM2} m². Known share × known score + unknown share × neutral .5. ${ZONING_POLICY.en}`),
      { source: national ? planningBasis : text(`国土数値情報 用途地域（${vintage}年度）`, `MLIT use zones (FY ${vintage})`), sourceUrl: national ? planningSource : ZONING_CATALOG, retrievedAt: national ? national.retrievedAt ?? '' : evidence.zoning.retrievedAt, partial: zoning.knownFraction < .999, knownFraction: zoning.knownFraction, knownVerdict: zoning.residential ? 'fail' : zoning.residentialFraction > 0 ? 'caution' : 'pass', confidence: zoning.knownFraction < .999 ? 'unknown' : 'estimated',
        reportValue: nationalValue ?? text(`${zoningStatus.ja} · ${zoningCoverage.ja} · A29分類 ${zoning.codes.join('/') || '不明'}（現行指定は要確認）`, `${zoningStatus.en} · ${zoningCoverage.en} · A29 codes ${zoning.codes.join('/') || 'unknown'} (verify current designation)`) }),
    metric('coverageFar', text('建蔽率 / 容積率', 'Coverage / FAR'),
      text(limitSummary('ja'),limitSummary('en')),
      zoning.limitsFraction < .5 ? 'unknown' : zoning.limitsFraction < .999 ? 'caution' : 'pass',
      text(`未収録部分の公的値は不明。配置は仮定建蔽率${a.coverage}%と収録部分の最小値の厳しい側、容積率は収録最小値を敷地全体の保守的設計制限として仮定（法的適用値ではありません）。`, `Official limits on uncovered land are unknown. Layout conservatively assumes the lower of fallback coverage ${a.coverage}% and mapped limits, and uses the lowest mapped FAR as a whole-parcel design constraint, not a legal designation.`),
      national ? planningBasis : text('A29_006（建蔽率）、A29_007（容積率）。法的な適用範囲は未確認。', 'A29_006 (coverage), A29_007 (FAR). Legal applicability unverified.'),
      { source: national ? planningBasis : text(`国土数値情報 用途地域（${vintage}年度）`, `MLIT use zones (FY ${vintage})`), sourceUrl: national ? planningSource : ZONING_CATALOG, retrievedAt: national ? national.retrievedAt ?? '' : evidence.zoning.retrievedAt, partial: zoning.limitsFraction < .999, knownFraction: zoning.limitsFraction, knownVerdict: 'pass', confidence: zoning.limitsFraction < .999 ? 'unknown' : 'estimated' }),
  ])
  add('surroundings', [
    assetMetric('dc', text('最寄り既存DC', 'Nearest mapped data center'), nearestDc, 10),
    { ...assetMetric('road', text('近傍の車道候補（OSM・接道未確認）', 'Nearby drivable road candidate (OSM; access unverified)'), power.roadsUnknown ? null : nearestRoad, 1),
      detail: power.roadReason ?? text('道路への直線距離のみ。敷地の接道・出入口・旋回・消防動線は未確認。構内道路は概念上の接続スパインで、公道への接続は仮定です。', 'Straight-line road proximity only. Frontage, entrance, turning and fire access remain unverified. Internal roads form a concept spine; public-road connection is assumed, not established.') },
  ])
  add('connectivity', [
    metric('fiber', text('光回線・冗長ルート', 'Fiber / diverse routes'), UNKNOWN, 'unknown',
      nearestDc
        ? text(`既存DCが${fmt(nearestDc.km, 2)} kmに存在することは集積の手がかりのみ。回線の利用可否・冗長性は推定しません。`, `A mapped DC ${fmt(nearestDc.km, 2)} km away is only a clustering proxy. Fiber availability and route diversity cannot be inferred.`)
        : text('公開された利用可能回線データがありません。通信事業者への照会が必要。', 'No public usable-fiber data. Carrier consultation is required.'),
      text('通信は未確認のため、配点5の中立値2.5点として扱います。', 'Connectivity always unknown; neutral 2.5 of 5 points.')),
  ])
  let farmlandM2 = 0
  for (const asset of power.assets.features) {
    if (!['farmland', 'farm', 'orchard'].includes(String(asset.properties.landuse)) || !['Polygon', 'MultiPolygon'].includes(asset.geometry.type)) continue
    const clip = intersect(featureCollection([site, asset as Feature<Polygon | MultiPolygon>]))
    if (clip) farmlandM2 += area(clip)
  }
  const farmland: NonNullable<Evaluation['farmland']> = { state: farmlandM2 > 0 ? 'detected' : 'unknown', areaM2: Math.min(areaM2, farmlandM2) }
  const mountainous = (terrain.maxSlope ?? 0) > SCREENING.terrainFailSlope
  categories.find(c => c.id === 'regulation')!.metrics.push(metric('farmland', text('農地転用の確認', 'Farmland conversion check'),
    farmlandM2 > 0 ? text(`OSM農地重複 ${fmt(farmlandM2, 0)} m²`, `OSM farmland overlap ${fmt(farmlandM2, 0)} m²`) : UNKNOWN,
    farmlandM2 > 0 ? 'caution' : 'unknown',
    text('農業委員会で現況・登記・農地法の許可/届出を確認。OSMの未収録は農地なしの証明ではありません。', 'Confirm current / registered status and Agricultural Land Act permit / notification with the agricultural committee. Missing OSM tags do not prove absence.'),
    text('OSM landuse=farmland/farm/orchardと敷地の正の交差。法的農地台帳ではない。採点対象外。', 'Positive parcel overlap with OSM landuse=farmland/farm/orchard. Not a legal farmland register; unscored.'), { scored: false }))
  categories.find(c => c.id === 'site')!.metrics.push(metric('earthwork', text('造成の規模・許可', 'Grading scale / permit'),
    landUnverified ? text('標高データ不足', 'No usable terrain data') : earthwork ? text(`${earthworkLevelText[earthwork.level].ja} · 切土・盛土 各約${roughM3(earthwork.cutM3)} m³`, `${earthworkLevelText[earthwork.level].en} · ~${roughM3(earthwork.cutM3).replace('100未満', '<100')} m³ each cut / fill`) : platformAdverse ? text(mountainous ? '山地・急傾斜：造成許可の可能性あり' : '造成許可の可能性あり：窓口確認', mountainous ? 'Mountainous / steep terrain: earthwork permit may apply' : 'Earthwork permit may apply: confirm with office') : text('地形の閾値未満。許可要否は未確認', 'Below terrain screening threshold; permit applicability unconfirmed'),
    platformAdverse || earthwork && earthwork.level !== 'minor' ? 'caution' : earthwork ? 'pass' : 'unknown',
    text(`${earthwork && !landUnverified ? earthworkSummary(earthwork).ja + gradingCostText(gradingCost!).ja : ''}盛土規制法の適用は造成計画・区域で確認。測量ではなく、造成済みの平地・擁壁・建物は反映されないことがあります。`, `${earthwork && !landUnverified ? earthworkSummary(earthwork).en + ' ' + gradingCostText(gradingCost!).en + ' ' : ''}Confirm embankment-law applicability from works plan and regulated area. Not a survey; existing platforms, retaining walls and buildings may not show.`),
    text(`平均標高で平らにした概算。単価：国交省R8標準単価・国税庁R8宅地造成費。仮しきい値：切盛${SCREENING.earthworkMinorM} m以下=軽微、${SCREENING.earthworkLargeM} m超か傾斜${SCREENING.terrainFailSlope}°以上${SCREENING.earthworkSteepShare * 100}%以上=大規模。法定値ではない。採点対象外。`, `Levelled at mean DEM height. Prices: MLIT FY2026, NTA 2026. Provisional: ≤${SCREENING.earthworkMinorM} m minor; >${SCREENING.earthworkLargeM} m or ≥${SCREENING.earthworkSteepShare * 100}% slopes ≥${SCREENING.terrainFailSlope}° large. Not statutory; unscored.`),
    { source: text('GSI地形 / スクリーニング仮定', 'GSI terrain / screening assumptions'), sourceUrl: GSI_DEM_DOC, retrievedAt: terrain.retrievedAt, scored: false }))
  categories.find(c => c.id === 'regulation')!.metrics.push(metric('lots', lotsLabel, UNKNOWN, 'unknown',
    lotNote, registryCheck,
    { source: text('登記未確認', 'Registry unverified'), sourceUrl: '', retrievedAt: '', scored: false }))
  const score = Math.round(categories.reduce((sum, c) => sum + c.score, 0))
  const metrics = categories.flatMap(c => c.metrics)
  const completeness = Math.round(metrics.reduce((sum, m) => sum + (m.knownFraction ?? (m.verdict !== 'unknown' ? 1 : 0)), 0) / metrics.length * 100)
  const adverseCount = categories.filter(c => c.metrics.some(m => m.verdict === 'caution' || m.verdict === 'fail')).length
  const hazardStats = Object.values(evidence.hazards)
  const hazardCompleteness = Math.round(hazardStats.reduce((sum, h) => sum + (h.total ? h.known / h.total : 0), 0) / hazardStats.length * 100)
  const insufficientHazards = hazardStats.some(stats => stats.total === 0 || 1 - stats.known / stats.total >= SCREENING.criticalHazardUnknownFraction - 1e-9)
  if (insufficientHazards) evidenceWarnings.push({ ...text(
    `災害の根拠不足：災害6層のいずれかが未評価、または不明面積${SCREENING.criticalHazardUnknownFraction * 100}%以上です。重要な重複を隠し得るため、他層との平均で相殺せず条件つきとします。`,
    `Insufficient hazard evidence: any of the six layers is unassessed or ≥${SCREENING.criticalHazardUnknownFraction * 100}% unknown. This could hide material overlap; Conditional, never offset by averaging other layers.`,
  ), summary: text(`災害の根拠不足：各層の未評価・不明≥${SCREENING.criticalHazardUnknownFraction * 100}%は条件つき。他層の平均で相殺しません。`, `Insufficient hazard evidence: any layer unassessed / ≥${SCREENING.criticalHazardUnknownFraction * 100}% unknown is Conditional; no cross-layer offset.`), code: 'hazards-insufficient', category: 'hazards', metricId: 'flood' })
  const verdict: Verdict = knockouts.length || score < 50 ? 'fail' : score >= 70 && adverseCount < 3 && !categories.some(c => c.verdict === 'fail') && completeness >= 50 && !insufficientHazards && !gridUnconfirmed && !landUnverified && !platformAdverse && !inundationConstraint && !residentialReview && fit.itMw > 0 && !evidence.pending?.length ? 'pass' : 'caution'
  const nearestTower = nearestAsset(site, all.filter(f => f.properties.power === 'tower' && f.geometry.type === 'Point'))
  return { planning:evidence.planning,zoningNames:zoning.codes.length?zoning.names:undefined, powerFailed: !!power.failure, gsiRetrievedAt:power.gsiRetrievedAt, gsiLineKm: power.gsiLineKm, gsiFailed: power.gsiFailed, towerFromBoundary:true, nearestTower, zoningLimits: { coverage: zoning.coverage, far: zoning.far }, envelopeLimits:zoning.envelopeLimits, farmlandChecked: power.state !== 'unavailable' && !power.featuresUnknown,
    candidates, gridEstimate: connection, residentialOverlap: zoning.codes.some(code => code <= 7 || code === 13), score, verdict, completeness, hazardCompleteness, evidenceWarnings, knockouts, categories, fit, nearest66, nearest154, nearestLine, nearestSupply, nearestDc, nearestRoad: power.roadsUnknown ? null : nearestRoad, existing, areaM2, evaluatedAt: evidence.sampledAt, farmland, earthworkLikely: platformAdverse || !!earthwork && earthwork.level !== 'minor', earthwork, mountainous,
    ...(flood.maxLower !== null && { floodDepth: { lower: flood.maxLower, upper: flood.maxUpper, complete: flood.known === flood.total } }) }
}

export const SCORING_EXPLANATION = text(
  `${routeScoring.ja} 良好=1／要確認=0.6／懸念=0／不明=0.5、分野内平均×重み。${SCORE_CAP_EXPLANATION.ja} 部分取得は根拠割合×観測評価＋不明割合×0.5。${ZONING_POLICY.ja} 洪水・高潮・津波の深さ${SCREENING.severeDepthM} m以上が過半で足切り、重複${SCREENING.materialHazardFraction * 100}%以上は重要設備の防護・回避配置確認まで条件つき。災害各層の不明${SCREENING.criticalHazardUnknownFraction * 100}%以上も条件つき（他層平均で相殺しない）。傾斜>${SCREENING.terrainCautionSlope}°または高低差>${SCREENING.terrainCautionReliefM} mは造成計画確認まで条件つき、>${SCREENING.terrainFailSlope}°または>${SCREENING.terrainFailReliefM} mは懸念。70点以上、懸念なし、注意分野3未満、充足度50%以上、近傍設備・地形根拠・概念配置あり、取得待ちなしで「建つ見込み」。電圧帯は候補除外条件ではありません。土砂は各層20%超で足切り。配置探索の失敗自体は物理的な足切りではありません。`,
  `${routeScoring.en} Mean metric score (pass 1 / review .6 / concern 0 / unknown .5) × weight. ${SCORE_CAP_EXPLANATION.en} Partial evidence = known share × observed score + unknown share × .5. ${ZONING_POLICY.en} Majority flood / surge / tsunami depths ≥${SCREENING.severeDepthM} m reject; overlap ≥${SCREENING.materialHazardFraction * 100}% is Conditional pending protection / avoidance. Any hazard layer ≥${SCREENING.criticalHazardUnknownFraction * 100}% unknown is Conditional. Slope >${SCREENING.terrainCautionSlope}° or relief >${SCREENING.terrainCautionReliefM} m needs a grading plan; >${SCREENING.terrainFailSlope}° or >${SCREENING.terrainFailReliefM} m is Concern. Promising requires ≥70, no failed category, <3 adverse categories, ≥50% completeness, nearby asset / terrain evidence, a concept fit and no pending requests. Voltage bands never exclude candidates. Each landslide layer >20% rejects. Packer failure alone is not a physical knockout.`,
)

export function reportMetrics(category: Category): Metric[] {
  return category.metrics
}
