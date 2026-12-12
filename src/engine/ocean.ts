import { area, booleanContains, buffer, centroid, distance, polygon } from '@turf/turf'
import { assetLabel } from './powerLabels'
import type { Feature, Polygon } from 'geojson'
import { GSI_DEM_DOC, scoringWeights, ZONING_CATALOG } from '../config'
import type { Assumptions, Category, CategoryKey, Evaluation, Evidence, Finding, LayoutProperties, Metric, Nearest, Text, Verdict } from '../types'
import { text } from '../types'
import { orientedBounds } from './geometry'
import { intersectZoning, isExistingDc, nearestAsset, parseVoltage } from './evaluate'
import { checkExistingFeatures } from './features'
import { BATHY_CATALOG, BATHY_SOURCE_RES_M, seawaterPressure } from '../bathymetry'

/** Underwater data center screening (concept). Same Evaluation shape as the land engine. */
export const OCEAN = {
  podLengthM: 12, podWidthM: 3, podHeightM: 3, podRacks: 12, spacingM: 25, assumedDepthM: 30,
  minDepthM: 20, maxDepthM: 60, shallowFailM: 10, deepFailM: 100, slopeOk: 2, slopeCaution: 5, podRatedMpa: 1.0,
}
export const OCEAN_WEIGHTS: Record<CategoryKey, number> = { site: 25, hazards: 20, regulation: 20, power: 15, surroundings: 15, connectivity: 5 }
export const OCEAN_CATEGORY_LABELS: Record<CategoryKey, Text> = {
  site: text('水深・海底', 'Depth & seabed'), hazards: text('海象・災害', 'Sea state & hazards'),
  regulation: text('漁業権・海域利用', 'Fisheries & sea use'), power: text('電力・陸揚げ', 'Power & landing'),
  connectivity: text('通信', 'Connectivity'), surroundings: text('航行・保守', 'Navigation & O&M'),
}
const MSIL = 'https://www.msil.go.jp/'
const JSHIS = 'https://www.j-shis.bosai.go.jp/'
const JMA_WAVE = 'https://www.data.jma.go.jp/kaiyou/db/wave/chart/daily/coastwave.html'
const OSM = 'https://www.openstreetmap.org/copyright'
const score: Record<Verdict, number> = { pass: 1, caution: .6, fail: 0, unknown: .5 }

export type OceanInfo = {
  pods: number; podRacks: number; podKw: number; spacingM: number; assumedDepthM: number; depthMeasured: boolean; pressureMpa: number
  seaFraction: number | null; landing: Nearest | null; cableKm: number | null
}

export function evaluateOcean(site: Feature<Polygon>, a: Assumptions, evidence: Evidence): Evaluation & { ocean: OceanInfo } {
  const at = evidence.sampledAt
  const areaM2 = area(site)
  const origin = centroid(site)
  const all = evidence.power.assets.features
  const substations = all.filter(f => f.properties.power === 'substation')
  const nearestSupply = nearestAsset(origin, substations)
  const nearest66 = nearestAsset(origin, substations.filter(f => (parseVoltage(f.properties.voltage) ?? 0) >= 66000))
  const landing = nearestAsset(origin, all.filter(f => ['primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'service', 'trunk'].includes(String(f.properties.highway))))
  const nearestDc = nearestAsset(origin, all.filter(f => isExistingDc(f, at)))
  const existing = checkExistingFeatures(site, evidence.power)
  const zoning = intersectZoning(site, evidence.zoning)
  const t = evidence.terrain
  // Sea: official no-data, or a valid elevation at/below 1 m (GSI coastal DEM can carry 0 m over water).
  const seaPoints = (t.points ?? []).filter(p => p.elevation === null || p.elevation <= 1).length
  const seaFraction = t.requested ? Math.min(1, Math.max(seaPoints, t.noData ?? 0) / t.requested) : null
  const bathy = evidence.bathy
  const depth = bathy?.meanDepth ?? null
  const designDepth = depth ?? OCEAN.assumedDepthM
  const pressure = seawaterPressure(bathy?.maxDepth ?? designDepth)
  const cableKm = landing && nearestSupply ? landing.km + distance(landing.coordinates, nearestSupply.coordinates) * a.routeFactor : null

  // Pod packing on a rotated grid inside the setback.
  const inner = buffer(site, -a.setbackM, { units: 'meters' }) as Feature<Polygon> | undefined
  const { angle, ring, projection } = orientedBounds(site)
  const rot = (p: number[], th: number) => [p[0] * Math.cos(th) - p[1] * Math.sin(th), p[0] * Math.sin(th) + p[1] * Math.cos(th)]
  const r = ring.map(p => rot(p, angle))
  const [minX, maxX, minY, maxY] = [Math.min(...r.map(p => p[0])), Math.max(...r.map(p => p[0])), Math.min(...r.map(p => p[1])), Math.max(...r.map(p => p[1]))]
  const stepX = OCEAN.podLengthM + OCEAN.spacingM, stepY = OCEAN.podWidthM + OCEAN.spacingM
  const features: Feature<Polygon, LayoutProperties>[] = []
  if (inner) for (let y = minY + stepY / 2; y + OCEAN.podWidthM / 2 <= maxY; y += stepY) {
    for (let x = minX + stepX / 2; x + OCEAN.podLengthM / 2 <= maxX; x += stepX) {
      const hx = OCEAN.podLengthM / 2, hy = OCEAN.podWidthM / 2
      const corners = [[x - hx, y - hy], [x + hx, y - hy], [x + hx, y + hy], [x - hx, y + hy]].map(p => projection.toLonLat(rot(p, -angle)))
      const pod = polygon([[...corners, corners[0]]])
      if (booleanContains(inner, pod)) features.push({ ...pod, properties: { id: `pod-${features.length + 1}`, role: 'hall', discipline: 'building', height: OCEAN.podHeightM, color: '#f0b43c' } })
    }
  }
  const pods = features.length
  const podKw = OCEAN.podRacks * a.rackKw
  const itMw = pods * podKw / 1000
  const supplyKw = itMw * a.pue * 1000
  const podArea = OCEAN.podLengthM * OCEAN.podWidthM
  const innerAreaM2 = inner ? area(inner) : 0
  const perPod = pods ? innerAreaM2 / pods : stepX * stepY
  const requiredAreaM2 = Math.ceil(a.targetMw * 1000 / podKw) * perPod

  const dates: Record<string, string | undefined> = {
    sea: t.retrievedAt, depth: bathy?.retrievedAt, pressure: bathy?.retrievedAt, slope: bathy?.retrievedAt,
    tsunami: evidence.hazards.tsunami.retrievedAt, zoning: evidence.zoning.retrievedAt,
    substation: evidence.power.retrievedAt, dc: evidence.power.retrievedAt,
    landing: landing ? evidence.power.retrievedAt : '', cable: cableKm !== null ? evidence.power.retrievedAt : '',
    crossings: existing.state === 'known' ? evidence.power.retrievedAt : '',
  }
  const m = (id: string, label: Text, value: Text, verdict: Verdict, detail: Text, source: Text, sourceUrl: string, formula: Text, confidence: Metric['confidence'], decisive = false): Metric =>
    ({ id, label, value, verdict, detail, source, sourceUrl, retrievedAt: dates[id] ?? '', formula, confidence, decisive })
  const notConnected = (ja: string, en: string) => text(`未接続 — ${ja}`, `Not connected — ${en}`)
  const km = (n: Nearest | null) => n ? `${n.km.toFixed(2)} km` : '—'

  const metrics: Record<CategoryKey, Metric[]> = {
    site: [
      m('sea', text('海域の判定', 'Open water check'),
        seaFraction === null ? text('不明', 'Unknown') : text(`海面と推定 ${(seaFraction * 100).toFixed(0)}%`, `Sea-level points ${(seaFraction * 100).toFixed(0)}%`),
        seaFraction === null ? 'unknown' : seaFraction >= .9 ? 'pass' : seaFraction >= .5 ? 'caution' : 'fail',
        text('国土地理院の標高タイルは、海上では欠測か0m付近になります。区画のほぼ全点がそうなら海域と推定します。海図での確認が必要です。', 'GSI elevation tiles return no-data or ~0 m over the sea. Near-total coverage suggests open water; confirm with a nautical chart.'),
        text('国土地理院 標高タイル', 'GSI DEM tiles'), GSI_DEM_DOC, text(`欠測または標高1m以下の点 ${Math.max(seaPoints, t.noData ?? 0)} / 要求 ${t.requested}`, `no-data or ≤1 m points ${Math.max(seaPoints, t.noData ?? 0)} / requested ${t.requested}`), 'estimated', true),
      m('depth', text('水深', 'Water depth'),
        depth === null ? notConnected('海底地形データなし', 'no bathymetry') : text(`平均 ${depth.toFixed(0)} m（${bathy!.minDepth!.toFixed(0)}〜${bathy!.maxDepth!.toFixed(0)} m）`, `mean ${depth.toFixed(0)} m (${bathy!.minDepth!.toFixed(0)}–${bathy!.maxDepth!.toFixed(0)} m)`),
        depth === null ? 'unknown' : depth < OCEAN.shallowFailM || depth > OCEAN.deepFailM ? 'fail' : depth < OCEAN.minDepthM || depth > OCEAN.maxDepthM ? 'caution' : 'pass',
        text(`目安は${OCEAN.minDepthM}〜${OCEAN.maxDepthM}m（Microsoft Natickは約36m）。浅すぎると船の錨・漁具・波・日光による付着生物の影響を受けやすく、深すぎると引き上げが難しく水圧も上がります。${OCEAN.shallowFailM}m未満または${OCEAN.deepFailM}m超は不適としています。元データは約${BATHY_SOURCE_RES_M / 1000}km格子の全球海底地形を補間したもので、岸近くでは誤差が大きくなります。`,
          `Target ${OCEAN.minDepthM}–${OCEAN.maxDepthM} m (Natick ≈36 m). Too shallow exposes pods to anchors, fishing gear, waves and biofouling; too deep makes retrieval hard and raises pressure. Below ${OCEAN.shallowFailM} m or beyond ${OCEAN.deepFailM} m is treated as unsuitable. Source is ~${BATHY_SOURCE_RES_M / 1000} km global bathymetry interpolated; large error near the coast.`),
        text('AWS Terrain Tiles（ETOPO1 / GEBCO 系）', 'AWS Terrain Tiles (ETOPO1 / GEBCO class)'), BATHY_CATALOG,
        text(`区画内 ${bathy?.sea ?? 0}/${bathy?.samples ?? 0} 点（約150m間隔）の平均`, `mean of ${bathy?.sea ?? 0}/${bathy?.samples ?? 0} points (~150 m)`), depth === null ? 'unknown' : 'estimated', true),
      m('pressure', text('水圧（最深部）', 'Water pressure (deepest)'),
        text(`約 ${pressure.atm.toFixed(1)} 気圧（${pressure.mpa.toFixed(2)} MPa）`, `≈ ${pressure.atm.toFixed(1)} atm (${pressure.mpa.toFixed(2)} MPa gauge)`),
        depth === null ? 'unknown' : pressure.mpa <= OCEAN.podRatedMpa * .6 ? 'pass' : pressure.mpa <= OCEAN.podRatedMpa ? 'caution' : 'fail',
        text(`水深10mごとに約1気圧増えます。ポッドの耐圧設計を${OCEAN.podRatedMpa} MPa（水深約100m相当）と仮定し、その60%以内を良好としています。Natick（約36m）では約0.36 MPaでした。`,
          `About 1 atm per 10 m. Pod rating assumed ${OCEAN.podRatedMpa} MPa (≈100 m); within 60% is Pass. Natick (≈36 m) saw ≈0.36 MPa.`),
        text('海水の静水圧 ρgh', 'Hydrostatic pressure ρgh'), BATHY_CATALOG, text('ρ=1025 kg/m³、g=9.80665 m/s²、P=ρgh（ゲージ圧）＋大気圧1気圧', 'ρ=1025 kg/m³, g=9.80665 m/s², P=ρgh (gauge) + 1 atm'), depth === null ? 'unknown' : 'estimated'),
      m('slope', text('海底の平らさ（傾斜）', 'Seabed flatness (slope)'),
        bathy?.meanSlope == null ? text('不明', 'Unknown') : text(`平均 ${bathy.meanSlope.toFixed(1)}°・最大 ${bathy.maxSlope!.toFixed(1)}°`, `mean ${bathy.meanSlope.toFixed(1)}° · max ${bathy.maxSlope!.toFixed(1)}°`),
        bathy?.maxSlope == null ? 'unknown' : bathy.maxSlope <= OCEAN.slopeOk ? 'pass' : bathy.maxSlope <= OCEAN.slopeCaution ? 'caution' : 'fail',
        text(`平らな海底ほどポッドを据え付けやすく、ケーブルの敷設や引き上げも楽になります。${OCEAN.slopeOk}°以下を良好、${OCEAN.slopeCaution}°超を懸念としています。格子が粗いため、細かな起伏や岩は写りません。`,
          `Flat seabed eases placement, cabling and retrieval. ≤${OCEAN.slopeOk}° Pass, >${OCEAN.slopeCaution}° Concern. The coarse grid hides small relief and rocks.`),
        text('AWS Terrain Tiles（ETOPO1 / GEBCO 系）', 'AWS Terrain Tiles (ETOPO1 / GEBCO class)'), BATHY_CATALOG, text('隣接点との差分から勾配を計算', 'Central differences between neighbours'), bathy?.meanSlope == null ? 'unknown' : 'estimated'),
      m('seabed', text('海底の地質', 'Seabed type'), notConnected('海しる 底質', 'MSIL sediment'), 'unknown',
        text('砂・泥なら重力式の基礎、岩盤ならアンカーや整地が必要です。', 'Sand / mud suits gravity bases; rock needs anchoring or levelling.'),
        text('海しる（海上保安庁）', 'MSIL (Japan Coast Guard)'), MSIL, text('底質図レイヤー', 'Sediment layer'), 'unknown'),
      m('area', text('海域の面積', 'Sea area'), text(`${(areaM2 / 10000).toFixed(2)} ha`, `${(areaM2 / 10000).toFixed(2)} ha`),
        areaM2 >= a.minAreaHa * 10000 ? 'pass' : 'fail', text('描いた区画の面積です。', 'Area of the drawn polygon.'),
        text('区画ジオメトリ', 'Parcel geometry'), OSM, text('turf.area', 'turf.area'), 'measured', true),
    ],
    hazards: [
      m('quake', text('地震動・活断層', 'Ground shaking & faults'), notConnected('J-SHIS', 'J-SHIS'), 'unknown',
        text('海底の揺れと、海底地すべり・液状化の可能性を確認します。', 'Check seabed shaking, submarine landslide and liquefaction potential.'),
        text('J-SHIS（防災科研）', 'J-SHIS (NIED)'), JSHIS, text('30年超過確率', '30-year exceedance'), 'unknown'),
      m('waves', text('台風・冬の高波', 'Typhoon & winter waves'), notConnected('気象庁 波浪', 'JMA waves'), 'unknown',
        text('響灘は冬の季節風で波が高くなります。設置と引き上げができる時期が限られます。', 'Winter monsoon waves are strong here; installation and retrieval windows are limited.'),
        text('気象庁 沿岸波浪', 'JMA coastal waves'), JMA_WAVE, text('有義波高の統計', 'Significant wave height statistics'), 'unknown'),
      m('tsunami', text('津波', 'Tsunami'), evidence.hazards.tsunami.state === 'outside' ? text('公表区域外（海上は対象外）', 'Outside published area (sea not mapped)') : text('陸揚げ地点で要確認', 'Check at landing site'), 'caution',
        text('公表の津波浸水想定は陸側だけです。海底の設備は流れと漂流物、陸揚げ局は浸水を確認します。', 'Published inundation covers land only. Check currents and debris for seabed assets and inundation at the landing station.'),
        text('ハザードマップポータル', 'Hazard Map Portal'), 'https://disaportal.gsi.go.jp/', text('z16 区域判定', 'z16 area check'), 'estimated'),
      m('current', text('海流・水温（冷却）', 'Currents & temperature'), notConnected('海しる 海流・水温', 'MSIL currents'), 'unknown',
        text('流れがあるほど排熱が拡散し冷却に有利です。夏の水温が冷却能力の上限を決めます。', 'Flow disperses heat; summer water temperature caps cooling.'),
        text('海しる（海上保安庁）', 'MSIL (Japan Coast Guard)'), MSIL, text('月平均の表層水温', 'Monthly mean surface temperature'), 'unknown'),
    ],
    regulation: [
      m('fishery', text('漁業権区域', 'Fishing rights'), notConnected('海しる 漁業権', 'MSIL fishing rights'), 'unknown',
        text('共同・定置・区画漁業権の区域なら、漁協との協議と補償が必要です。最も時間のかかる調整です。', 'Inside a fishing-right zone, consultation and compensation with the cooperative is required — usually the longest step.'),
        text('海しる（海上保安庁）', 'MSIL (Japan Coast Guard)'), MSIL, text('区画との重なり面積', 'Overlap with parcel'), 'unknown', true),
      m('port', text('港湾区域・占用許可', 'Port area & occupancy'), text('要確認（北九州港の近く）', 'Check (near Port of Kitakyushu)'), 'caution',
        text('港湾区域内なら港湾法にもとづく港湾管理者の占用許可、区域外なら都道府県の一般海域の条例による許可が必要です。', 'Inside the port area: occupancy permit from the port authority under the Port and Harbor Act; outside: prefectural general sea-area permit.'),
        text('国土交通省 港湾局', 'MLIT Ports Bureau'), 'https://www.mlit.go.jp/kowan/', text('港湾区域図との照合', 'Compare with port area map'), 'estimated'),
      m('zoning', text('用途地域', 'Zoning'), zoning.knownFraction > 0 ? zoning.names : text('対象外（海域）', 'Not applicable (sea)'), zoning.knownFraction > 0 ? 'caution' : 'pass',
        text('都市計画の用途地域は海上に指定されません。陸揚げ局の土地は別途確認します。', 'Urban zoning does not apply at sea. Check the landing-station land separately.'),
        text('国土数値情報 A29（2019）', 'MLIT A29 (2019)'), ZONING_CATALOG, text(`既知区域 ${(zoning.knownFraction * 100).toFixed(0)}%`, `Known ${(zoning.knownFraction * 100).toFixed(0)}%`), 'measured'),
    ],
    power: [
      m('substation', text('陸上変電所まで', 'Onshore substation'), text(km(nearestSupply), km(nearestSupply)),
        !nearestSupply ? 'unknown' : nearestSupply.km <= 5 ? 'pass' : nearestSupply.km <= a.maxPowerKm ? 'caution' : 'fail',
        text(`最寄り：${assetLabel(nearestSupply,'substation').ja}（OSM）。空き容量・受電時期は電力会社への相談で確認します。`, `Nearest: ${assetLabel(nearestSupply,'substation').en} (OSM). Capacity and timing need utility consultation.`),
        text('OpenStreetMap 電力設備', 'OpenStreetMap power'), OSM, text('区画重心からの直線距離', 'Straight line from centroid'), 'measured'),
      m('landing', text('陸揚げ候補（最寄りの道路）', 'Landing point (nearest road)'), text(km(landing), km(landing)),
        !landing ? 'unknown' : landing.km <= 2 ? 'pass' : landing.km <= 5 ? 'caution' : 'fail',
        text('海底ケーブルを陸に上げる地点の目安として、最寄りの道路を使っています。護岸・用地の権利は未確認です。', 'Nearest road used as a proxy landing point. Seawall and land rights unverified.'),
        text('OpenStreetMap 道路', 'OpenStreetMap roads'), OSM, text('区画重心からの直線距離', 'Straight line from centroid'), 'measured'),
      m('cable', text('海底＋陸上ケーブル長', 'Cable length'), cableKm === null ? text('不明', 'Unknown') : text(`約 ${cableKm.toFixed(1)} km`, `≈ ${cableKm.toFixed(1)} km`),
        cableKm === null ? 'unknown' : cableKm <= 6 ? 'pass' : 'caution',
        text('海底は直線、陸上は直線×ルート係数で概算しています。', 'Subsea straight line + onshore straight line × route factor.'),
        text('OpenStreetMap', 'OpenStreetMap'), OSM, text(`海底 + 陸上 × ${a.routeFactor}`, `subsea + onshore × ${a.routeFactor}`), 'estimated'),
    ],
    connectivity: [
      m('dc', text('既存データセンター', 'Existing data center'), nearestDc ? text(km(nearestDc), km(nearestDc)) : text('OSMに記録なし', 'None in OSM'), nearestDc ? nearestDc.km <= 20 ? 'pass' : 'caution' : 'unknown',
        text('近くに既存のデータセンターがあれば、光ファイバーの接続がしやすくなります。', 'A nearby data center eases fiber interconnection.'),
        text('OpenStreetMap', 'OpenStreetMap'), OSM, text('区画重心からの直線距離', 'Straight line from centroid'), 'measured'),
      m('fiber', text('光ファイバー・陸揚げ局', 'Fiber & landing station'), notConnected('通信事業者に確認', 'carrier inquiry'), 'unknown',
        text('既存の海底ケーブル陸揚げ局（北九州）との距離と、空き芯線を確認します。', 'Check distance to existing cable landing stations and dark fiber.'),
        text('通信事業者', 'Carriers'), MSIL, text('事業者ヒアリング', 'Carrier inquiry'), 'unknown'),
    ],
    surroundings: [
      m('crossings', text('区画内の既存構造物', 'Mapped structures inside'), text(`${existing.crossings.length} 件 / 建物 ${existing.buildings.features.length}`, `${existing.crossings.length} crossings / ${existing.buildings.features.length} buildings`),
        existing.state === 'unknown' ? 'unknown' : existing.crossings.length + existing.buildings.features.length === 0 ? 'pass' : 'caution',
        text('OSMの道路・鉄道・水路・建物との重なりです。防波堤や係留施設は未収録の場合があります。', 'Overlap with OSM roads, rail, waterways and buildings. Breakwaters and moorings may be missing.'),
        text('OpenStreetMap', 'OpenStreetMap'), OSM, text('区画との交差', 'Intersection with parcel'), 'measured'),
      m('cablekeepout', text('既存の海底ケーブル（光・電力）', 'Existing subsea cables'), notConnected('海しる 海底ケーブル', 'MSIL subsea cables'), 'unknown',
        text('既存の光ファイバー・電力ケーブルの上や近くには置けません。離す距離はケーブルの所有者と協議して決めます。', 'Pods cannot sit on or near existing fibre or power cables; separation is agreed with the cable owners.'),
        text('海しる（海上保安庁）', 'MSIL (Japan Coast Guard)'), MSIL, text('ケーブル線からの最短距離', 'Shortest distance to a cable route'), 'unknown', true),
      m('maintenance', text('保守のしやすさ（引き上げ）', 'Maintenance (retrieval)'),
        text(`水深 ${depth === null ? '—' : depth.toFixed(0)} m・陸揚げまで ${landing ? landing.km.toFixed(1) : '—'} km`, `depth ${depth === null ? '—' : depth.toFixed(0)} m · ${landing ? landing.km.toFixed(1) : '—'} km to landing`),
        depth === null || !landing ? 'unknown' : depth <= OCEAN.maxDepthM && landing.km <= 10 ? 'pass' : depth <= OCEAN.deepFailM && landing.km <= 30 ? 'caution' : 'fail',
        text('故障したらポッドごと船で引き上げます。浅く岸に近いほど、作業船の日数と天候待ちが減ります。Natickは引き上げにも凪の日を選び、丸一日かかりました。', 'Faulty pods are lifted by ship. Shallower and closer to shore means fewer vessel days and weather delays. Natick needed a calm day and a full day each way.'),
        text('水深＋陸揚げ距離', 'Depth + landing distance'), BATHY_CATALOG, text(`水深≤${OCEAN.maxDepthM}m かつ 岸から≤10km を良好`, `Pass if depth ≤${OCEAN.maxDepthM} m and ≤10 km from shore`), depth === null ? 'unknown' : 'estimated'),
      m('navigation', text('航路・船舶の通航', 'Shipping lanes'), notConnected('海しる 航路・AIS', 'MSIL lanes / AIS'), 'unknown',
        text('航路や錨地の近くでは、錨や底引き網でケーブルとポッドが傷つくおそれがあります。', 'Near lanes or anchorages, anchors and trawls can damage cables and pods.'),
        text('海しる（海上保安庁）', 'MSIL (Japan Coast Guard)'), MSIL, text('航路・AIS密度との重なり', 'Overlap with lanes / AIS density'), 'unknown'),
    ],
  }
  const weights = scoringWeights(a.scoringPriority, OCEAN_WEIGHTS)
  const categories: Category[] = (Object.keys(OCEAN_WEIGHTS) as CategoryKey[]).map(id => {
    const list = metrics[id]
    const mean = list.reduce((s, x) => s + score[x.verdict], 0) / list.length
    const verdict: Verdict = list.some(x => x.verdict === 'fail') ? 'fail' : list.every(x => x.verdict === 'unknown') ? 'unknown' : list.some(x => x.verdict !== 'pass') ? 'caution' : 'pass'
    return { id, label: OCEAN_CATEGORY_LABELS[id], weight: weights[id], score: Math.round(mean * weights[id] * 10) / 10, verdict, metrics: list }
  })
  const flat = categories.flatMap(c => c.metrics)
  const knockouts: Finding[] = flat.filter(x => x.decisive && x.verdict === 'fail').map(x => ({ ...text(`${x.label.ja}：${x.value.ja}`, `${x.label.en}: ${x.value.en}`), metricId: x.id }))
  if (!pods) knockouts.push({ ...text('ポッドを配置できません（区画が小さい、または形が細すぎる）', 'No pod fits (parcel too small or narrow)'), code: 'no-fit' })
  const evidenceWarnings: Finding[] = [
    { ...text('漁業権・航路・既存ケーブルは未接続（海しる）。判定前に必ず確認', 'Fishing rights, lanes and existing cables not yet connected (MSIL) — confirm before deciding'), category: 'regulation' },
  ]
  const totalScore = Math.round(categories.reduce((s, c) => s + c.score, 0))
  const completeness = Math.round(flat.filter(x => x.verdict !== 'unknown').length / flat.length * 100)
  const hazardMetrics = metrics.hazards
  const verdict: Verdict = knockouts.length ? 'fail' : totalScore >= 70 && completeness >= 70 ? 'pass' : 'caution'
  return {
    score: totalScore, verdict, completeness, knockouts, categories, areaM2, evaluatedAt: at,
    hazardCompleteness: Math.round(hazardMetrics.filter(x => x.verdict !== 'unknown').length / hazardMetrics.length * 100),
    evidenceWarnings, nearest66, nearest154: null, nearestLine: null, nearestDc, nearestSupply, existing, nearestRoad: landing,
    fit: {
      features: { type: 'FeatureCollection', features }, hallFootprintM2: pods * podArea, floorAreaM2: pods * podArea, footprintM2: pods * podArea,
      innerAreaM2, itMw, mva: itMw * a.pue / a.powerFactor, supplyKw, voltage: nearestSupply?.voltage ? `${nearestSupply.voltage / 1000} kV` : '—',
      transformers: 0, generators: 0, requiredAreaM2, targetFits: itMw >= a.targetMw, angle, rackPotentialMw: itMw, equipmentLimitMw: itMw,
      requiredParcel: null, option: 'A', shapeEfficiency: innerAreaM2 ? pods * stepX * stepY / innerAreaM2 : 0, buildable: inner ?? null,
    },
    ocean: { pods, podRacks: OCEAN.podRacks, podKw, spacingM: OCEAN.spacingM, assumedDepthM: Math.round(designDepth), depthMeasured: depth !== null, pressureMpa: pressure.mpa, seaFraction, landing, cableKm },
  }
}

