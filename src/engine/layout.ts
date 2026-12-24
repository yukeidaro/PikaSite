import { area, bbox, booleanIntersects, booleanWithin, buffer, centroid, distance, featureCollection, intersect, lineString, polygon, transformRotate, transformTranslate } from '@turf/turf'
import type { Feature, MultiPolygon, Polygon, Position } from 'geojson'
import type { Assumptions, LayoutInput, LayoutProperties, TestFit, Text as Label, UtilityArea } from '../types'
import { text } from '../types'
import { localProjection, orientedBounds, scaleParcel } from './geometry'
import { stableArea } from './features'
import { SCREENING } from '../config'

const ROLES: Record<LayoutProperties['role'], Pick<LayoutProperties, 'discipline' | 'color'>> = {
  hall: { discipline: 'building', color: '#80aaa8' },
  substation: { discipline: 'power', color: '#dcad65' },
  generator: { discipline: 'power', color: '#c6a575' },
  cooling: { discipline: 'cooling', color: '#7faac7' },
  admin: { discipline: 'building', color: '#b5c6c7' },
  road: { discipline: 'access', color: '#70818b' },
  battery: { discipline: 'power', color: '#bfa1c9' },
  fuel: { discipline: 'power', color: '#c78d72' },
}

export function receivingVoltageMin(supplyKw: number): number {
  return supplyKw <= 0 ? 0 : supplyKw < 2000 ? 6600 : supplyKw < 10000 ? 22000 : supplyKw < 50000 ? 66000 : 154000
}

export function indicativeVoltage(supplyKw: number): string {
  const minimum = receivingVoltageMin(supplyKw)
  return minimum === 0 ? '—' : minimum === 6600 ? '6.6 kV' : minimum === 22000 ? '22 / 33 kV' : minimum === 66000 ? '66 / 77 kV' : '154 kV'
}

export function receivingVoltages(supplyKw: number, utilityArea?: UtilityArea): number[] {
  const minimum = receivingVoltageMin(supplyKw)
  if (!minimum) return []
  if (minimum === 6600) return [6600]
  if (minimum === 22000) return [22000, 33000, 20000]
  if (minimum === 66000) return utilityArea === 'kansai' || utilityArea === 'chubu' ? [77000] : [66000, 77000]
  return utilityArea === 'hokkaido' ? [187000] : utilityArea === 'kyushu' ? [110000, 220000] : [154000]
}

function yardGrid(yard: Feature<Polygon>, unitArea: number, reservedArea = 0, yardArea?: number) {
  const [a, b, , d] = yard.geometry.coordinates[0]
  const width = distance(a, b, { units: 'meters' })
  const depth = distance(a, d, { units: 'meters' })
  const usableDepth = Math.max(0, depth - reservedArea / width)
  const sides = [Math.sqrt(unitArea * 2), Math.sqrt(unitArea / 2)]
  const options = [sides, [...sides].reverse()].map(([w, h]) => ({ w, h, columns: Math.floor((width + 1e-6) / w), rows: Math.floor((usableDepth + 1e-6) / h) }))
  const { w, h, columns, rows } = options.sort((a, b) => b.columns * b.rows - a.columns * a.rows)[0]
  return { a, b, d, width, depth, w, h, columns, count: Math.max(0, Math.min(columns * rows, Math.floor(((yardArea ?? area(yard)) - reservedArea + 1e-6) / unitArea))) }
}

export function equipmentEnvelopes(yard: Feature<Polygon>, unitArea: number, reservedArea = 0): Feature<Polygon>[] {
  const { a, b, d, width, depth, w, h, columns, count } = yardGrid(yard, unitArea, reservedArea)
  const at = (u: number, v: number) => [a[0] + (b[0] - a[0]) * u + (d[0] - a[0]) * v, a[1] + (b[1] - a[1]) * u + (d[1] - a[1]) * v]
  return Array.from({ length: count }, (_, i) => {
    const x = i % columns * w / width, y = Math.floor(i / columns) * h / depth
    return polygon([[at(x, y), at(x + w / width, y), at(x + w / width, y + h / depth), at(x, y + h / depth), at(x, y)]])
  })
}

/** IT load the racks on this hall floor area could carry (campus and small facilities). */
function rackMw(a: Assumptions, grossFloorM2: number, halls: number) {
  return Math.min(a.facilityType === 'small' ? 5 : Infinity, Math.max(0, grossFloorM2 - halls * a.floors * SCREENING.hallCoreM2PerFloor) * a.whiteSpace / 100 / a.rackAreaM2 * a.rackKw / 1000)
}

function capacity(features: TestFit['features'], a: Assumptions, floorAreaM2?: number) {
  const yards = (role: LayoutProperties['role']) => features.features.filter(f => f.properties.role === role)
  const yardArea = (role: LayoutProperties['role']) => yards(role).reduce((sum, f) => sum + area(f), 0)
  const halls = yards('hall')
  const hallFootprintM2 = yardArea('hall')
  const gross = floorAreaM2 ?? hallFootprintM2 * (a.facilityType === 'container' ? 1 : a.floors)
  const rackPotentialMw = a.facilityType === 'container' ? halls.reduce((sum, f) => sum + (f.properties.itKw ?? 0), 0) / 1000 : rackMw(a, gross, halls.length)
  const generatorSlots = yards('generator').map(yard => yardGrid(yard, a.generatorAreaM2).count)
  const generatorTotal = generatorSlots.reduce((sum, count) => sum + count, 0)
  // Yard areas are measured once: the search below asks for them about 45 times.
  const receiving = yards('substation').map(yard => ({ yard, area: area(yard) }))
  const receivingArea = receiving.reduce((sum, { area }) => sum + area, 0)
  const coolingArea = yardArea('cooling')
  const transformerSlots = (receivingMw: number) => receiving.map(({ yard, area }) =>
    yardGrid(yard, a.transformerAreaM2, receivingMw * a.switchgearM2PerMw * area / receivingArea, area).count)
  const accommodated = (it: number) => {
    const receivingMw = it * a.pue
    return Math.ceil(receivingMw / a.generatorMw) + 1 <= generatorTotal
      && receivingMw * a.coolingM2PerMw <= coolingArea
      && Math.ceil(receivingMw / a.powerFactor / a.transformerMva) + 1 <= transformerSlots(receivingMw).reduce((sum, count) => sum + count, 0)
  }
  let low = 0, high = rackPotentialMw
  for (let i = 0; i < 45; i++) {
    const mid = (low + high) / 2
    if (accommodated(mid)) low = mid
    else high = mid
  }
  const moduleKw = a.modules.find(m => m.id === a.moduleId)?.itKw ?? 0
  const itMw = low < .001 ? 0 : a.facilityType === 'container' && moduleKw ? Math.floor((low * 1000 + .0001) / moduleKw) * moduleKw / 1000 : Math.floor(low * 1e6) / 1e6
  const mva = itMw * a.pue / a.powerFactor
  for (const role of ['generator', 'substation'] as const) {
    const capacities = role === 'generator' ? generatorSlots : transformerSlots(itMw * a.pue)
    let remaining = itMw ? role === 'generator' ? Math.ceil(itMw * a.pue / a.generatorMw) + 1 : Math.ceil(mva / a.transformerMva) + 1 : 0
    yards(role).forEach((yard, index) => {
      yard.properties.units = Math.min(capacities[index], remaining)
      remaining -= yard.properties.units
    })
  }
  return {
    hallFootprintM2, floorAreaM2: gross, rackPotentialMw, equipmentLimitMw: low, itMw, mva,
    footprintM2: features.features.filter(f => f.properties.role !== 'road').reduce((sum, f) => sum + area(f), 0),
    supplyKw: itMw * a.pue * 1000, voltage: indicativeVoltage(itMw * a.pue * 1000),
    transformers: itMw ? Math.ceil(mva / a.transformerMva) + 1 : 0,
    generators: itMw ? Math.ceil(itMw * a.pue / a.generatorMw) + 1 : 0,
    targetFits: itMw >= a.targetMw,
    ...(a.facilityType === 'container' ? { moduleCount: halls.length } : {}),
  }
}

type PackOptions = {
  available?: Feature<Polygon | MultiPolygon> | null; angleOffset?: number; option?: 'A' | 'B' | 'C'; gridSide?: Position
  /** Turns a packed layout into the final one (battery / fuel yards, modules, separations). Candidate layouts are tried in turn and the one with the most capacity is kept. */
  finalize?: (fit: TestFit) => TestFit
  /** The caller only asks whether the target fits: compact layouts are tried only when the grid gives no capacity, and only halls that could reach the target. */
  targetOnly?: boolean
}
export function emptyTestFit(angle = 0, buildable: TestFit['buildable'] = null, option: TestFit['option'] = 'A'): TestFit {
  return {
    features: { type: 'FeatureCollection', features: [] }, hallFootprintM2: 0, floorAreaM2: 0, footprintM2: 0,
    innerAreaM2: buildable ? area(buildable) : 0, itMw: 0, mva: 0, supplyKw: 0, voltage: indicativeVoltage(0), transformers: 0,
    generators: 0, requiredAreaM2: null, requiredParcel: null, rackPotentialMw: 0, equipmentLimitMw: 0,
    targetFits: false, angle, buildable, option, shapeEfficiency: 0,
  }
}

function pack(site: Feature<Polygon>, assumptions: Assumptions, officialCoverage?: number, far?: number, options: PackOptions = {}): TestFit {
  const a = assumptions
  const heights: Record<LayoutProperties['role'], number> = {
    hall: a.floors * a.floorHeightM, substation: a.substationHeightM, generator: a.generatorHeightM,
    cooling: a.coolingHeightM, admin: a.adminHeightM, road: a.roadSurfaceM, battery: 3, fuel: 2,
  }
  const siteArea = area(site)
  const { angle, projection } = orientedBounds(site)
  const bestAngle = angle + (options.angleOffset ?? 0) * Math.PI / 180
  const rotate = (p: Position, angle: number): [number, number] => [p[0] * Math.cos(angle) - p[1] * Math.sin(angle), p[0] * Math.sin(angle) + p[1] * Math.cos(angle)]
  const inset = a.setbackM === 0 ? site : buffer(site, -a.setbackM, { units: 'meters', steps: 4 })
  const inner = stableArea(inset && options.available !== null ? options.available ? intersect(featureCollection([inset, options.available])) : inset : null)
  const base: TestFit = {
    ...emptyTestFit(bestAngle, inner, options.option),
    reason: text('12枠の等面積配置と5枠の小規模配置では、道路で全棟を接続した設備一式を確認できません。セットバック・容積率・設備面積を含む概念探索の限界で、物理的・法的な開発不可の証明ではありません。', 'Neither the 12-slot grid nor compact five-module concept found a road-served full-plant layout within setbacks, FAR and plant-area assumptions. This is a concept-search limit, not proof of physical or legal impossibility.'),
  }
  if (!inner || area(inner) < 100) return (options.finalize ?? (fit => fit))(base)
  if (inner.geometry.type === 'MultiPolygon') {
    const best = inner.geometry.coordinates.map(rings => pack(site, a, officialCoverage, far, { ...options, available: polygon(rings) }))
      .sort((left, right) => right.itMw - left.itMw)[0]
    return { ...best, buildable: inner, innerAreaM2: area(inner), shapeEfficiency: best.features.features.reduce((sum, f) => sum + area(f), 0) / area(inner) }
  }
  const rotated = inner.geometry.coordinates[0].map(p => rotate(projection.toXY(p), bestAngle))
  const xmin = Math.min(...rotated.map(p => p[0]))
  const xmax = Math.max(...rotated.map(p => p[0]))
  const ymin = Math.min(...rotated.map(p => p[1]))
  const ymax = Math.max(...rotated.map(p => p[1]))
  const allowedFootprint = Math.min(siteArea * (officialCoverage ?? a.coverage) / 100, area(inner))
  type Box = { x: number; y: number; w: number; h: number }
  const boxes = new WeakMap<Feature<Polygon>, Box>()
  const makeRectangle = (x: number, y: number, w: number, h: number): Feature<Polygon> => {
    const feature = polygon([[[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]].map(p => projection.toLonLat(rotate(p, -bestAngle)).map(n => Math.round(n * 1e8) / 1e8))])
    boxes.set(feature, { x, y, w, h })
    return feature
  }
  const touches = (left: Feature<Polygon>, right: Feature<Polygon>) => {
    const p = boxes.get(left)!, q = boxes.get(right)!
    const overlapX = Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x)
    const overlapY = Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y)
    return overlapX >= -.001 && overlapY >= a.roadWidthM / 2 || overlapY >= -.001 && overlapX >= a.roadWidthM / 2
  }
  const served = (candidates: Feature<Polygon>[], candidateRoads: Feature<Polygon>[]) => {
    let best = { slots: [] as Feature<Polygon>[], roads: [] as Feature<Polygon>[] }
    const remaining = new Set(candidateRoads)
    while (remaining.size) {
      const connected = [remaining.values().next().value!]
      remaining.delete(connected[0])
      for (let i = 0; i < connected.length; i++) for (const road of remaining) {
        if (touches(connected[i], road)) { connected.push(road); remaining.delete(road) }
      }
      const accessible = candidates.filter(slot => connected.some(road => touches(slot, road)))
      if (accessible.length > best.slots.length) best = { slots: accessible, roads: connected }
    }
    return best
  }
  /**
   * Fallback for small or irregular parcels: find the largest rectangles that fit inside the buildable area
   * (a 36×36 grid in the layout frame), lay the five-module plant out inside each one with several proportions,
   * and keep the variant with the most IT capacity. Option B mirrors it so the hall sits on the other side.
   */
  const inscribedCompact = (area_: Feature<Polygon>) => {
    const rings = area_.geometry.coordinates.map(ring => ring.map(p => rotate(projection.toXY(p), bestAngle)))
    const inside = (x: number, y: number) => rings.every((ring, index) => {
      let hit = false
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i], [xj, yj] = ring[j]
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) hit = !hit
      }
      return index === 0 ? hit : !hit
    })
    const n = 36, cw = (xmax - xmin) / n, ch = (ymax - ymin) / n
    const free = Array.from({ length: n }, (_, j) => Array.from({ length: n }, (_, i) =>
      [[.02, .02], [.98, .02], [.02, .98], [.98, .98], [.5, .5]].every(([u, v]) => inside(xmin + (i + u) * cw, ymin + (j + v) * ch))))
    const column = new Array<number>(n).fill(0)
    const found = new Map<string, Box>()
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) column[i] = free[j][i] ? column[i] + 1 : 0
      for (let i = 0; i < n; i++) {
        if (!column[i]) continue
        let left = i, right = i
        while (left > 0 && column[left - 1] >= column[i]) left--
        while (right < n - 1 && column[right + 1] >= column[i]) right++
        found.set(`${left},${right},${j},${column[i]}`, { x: xmin + left * cw, y: ymin + (j - column[i] + 1) * ch, w: (right - left + 1) * cw, h: column[i] * ch })
      }
    }
    const road = a.roadWidthM
    /** Depth a yard of this width needs for `count` units of the 2:1 envelope used by yardGrid. */
    const unitsHeight = (unitArea: number, count: number, width: number, reservedArea = 0) => {
      let depth = Infinity
      for (const [w, h] of [[Math.sqrt(unitArea * 2), Math.sqrt(unitArea / 2)], [Math.sqrt(unitArea / 2), Math.sqrt(unitArea * 2)]]) {
        const columns = Math.floor((width + 1e-6) / w)
        if (columns) depth = Math.min(depth, Math.max(Math.ceil(count / columns) * h, count * unitArea / width))
      }
      return depth * 1.003 + reservedArea / width + .02
    }
    const variants: { slots: Feature<Polygon>[]; roads: Feature<Polygon>[]; itMw: number }[] = []
    for (let r of [...found.values()].filter(r => r.w * r.h >= SCREENING.hallMinFootprintM2 + SCREENING.adminMinFootprintM2).sort((p, q) => q.w * q.h - p.w * p.h).slice(0, 6)) {
      // Keep 0.3 m clear of the setback line (edges on the line fail containment checks by rounding), and give up one grid cell if still outside.
      r = { x: r.x + .3, y: r.y + .3, w: r.w - .6, h: r.h - .6 }
      if (!booleanWithin(makeRectangle(r.x, r.y, r.w, r.h), area_)) r = { x: r.x + cw, y: r.y + ch, w: r.w - 2 * cw, h: r.h - 2 * ch }
      if (r.w <= road || r.h <= road || !booleanWithin(makeRectangle(r.x, r.y, r.w, r.h), area_)) continue
      for (const swap of [false, true]) {
        const W = swap ? r.h : r.w, H = swap ? r.w : r.h
        const place = (x: number, y: number, w: number, h: number) => {
          const mx = options.option === 'B' ? W - x - w : x
          return swap ? makeRectangle(r.x + y, r.y + mx, h, w) : makeRectangle(r.x + mx, r.y + y, w, h)
        }
        const adminArea = SCREENING.adminMinFootprintM2 * 1.001
        const farBudget = far !== undefined ? siteArea * far / 100 - adminArea : Infinity
        for (const share of [.2, .25, .3, .35, .4, .45, .5, .6]) {
          const col = (W - road) * share, yardWidth = W - road - col
          if (yardWidth <= 0) continue
          // The admin block sits under the hall with its own stub road, across the foot of the hall column on the spine,
          // or in the yard band so the hall takes the whole depth.
          for (const adminPlace of ['stub', 'foot', 'yard'] as const) {
            const adminInYard = adminPlace === 'yard'
            // Admin blocks keep both sides at least 6 m: a sliver is not a building.
            const adminWidth = adminPlace === 'foot' ? col : Math.min(col, Math.sqrt(SCREENING.adminMinFootprintM2) * 1.3)
            const adminDepth = Math.max(adminArea / adminWidth, 6)
            if (!adminInYard && adminWidth < 6) continue
            const hallHeight = adminInYard ? H : H - adminDepth - (adminPlace === 'stub' ? road : 0)
            if (hallHeight <= 0 || col * hallHeight < SCREENING.hallMinFootprintM2) continue
            const hall = place(0, 0, col, hallHeight)
            const hallRoads = [place(col, 0, road, H), ...adminPlace === 'stub' ? [place(col - adminWidth, hallHeight, adminWidth, road)] : []]
            const hallAdmin = place(col - adminWidth, H - adminDepth, adminWidth, adminDepth)
            // A hall that cannot beat the layouts already kept is not worth sizing yards for. The statutory floor-area budget
            // caps the hall floor as build() does, and a budget below one minimum hall rejects the layout outright.
            const hallFloor = Math.min(col * hallHeight * a.floors, farBudget)
            if (hallFloor < a.floors * SCREENING.hallMinFootprintM2) continue
            const bound = rackMw(a, hallFloor, 1)
            if (variants.length >= 8 && bound <= variants[7].itMw || options.targetOnly && bound < a.targetMw) continue
            // Size the receiving and generator yards for N+1 units (plus switchgear), leave the rest to heat rejection.
            // More units than the hall could ever use only take space from the other yards.
            // When only the target matters, just the units the target needs are sized.
            const sized = options.targetOnly ? Math.min(bound, a.targetMw) : bound
            const needTransformers = Math.ceil(sized * a.pue / a.powerFactor / a.transformerMva) + 1
            const needGenerators = Math.ceil(sized * a.pue / a.generatorMw) + 1
            const upTo = (counts: number[], need: number) => counts.filter((count, i) => options.targetOnly ? count >= need && (i === 0 || counts[i - 1] < need) || i === counts.length - 1 && count < need : i === 0 || counts[i - 1] < need)
            for (const transformers of upTo([2, 3, 4], needTransformers)) for (const generators of upTo([2, 3, 4, 6, 8, 12], needGenerators)) {
              const reserve = (generators - 1) * a.generatorMw * a.switchgearM2PerMw
              const arrangements: { yards: Feature<Polygon>[]; admin: Feature<Polygon>; roads: Feature<Polygon>[] }[] = []
              // Stacked along the spine, with a cross road in front of the heat-rejection yard for the battery / fuel yards.
              const yardAdminWidth = Math.min(yardWidth, Math.sqrt(SCREENING.adminMinFootprintM2) * 1.3)
              const top = adminInYard ? Math.max(adminArea / yardAdminWidth, 6) : 0
              const receivingH = unitsHeight(a.transformerAreaM2, transformers, yardWidth, reserve)
              const generatorH = unitsHeight(a.generatorAreaM2, generators, yardWidth)
              const coolingY = top + receivingH + generatorH + road
              if (H - coolingY >= 4 && (!adminInYard || yardAdminWidth >= 6)) arrangements.push({
                yards: [place(col + road, top, yardWidth, receivingH), place(col + road, top + receivingH, yardWidth, generatorH), place(col + road, coolingY, yardWidth, H - coolingY)],
                admin: adminInYard ? place(col + road, 0, yardAdminWidth, top) : hallAdmin,
                roads: [place(col + road, top + receivingH + generatorH, yardWidth, road)],
              })
              // Side by side along a road at the far edge, for wide and shallow rectangles. Heat rejection sits at the spine corner.
              const depth = H - road
              const receivingW = unitsHeight(a.transformerAreaM2, transformers, depth, reserve)
              const generatorW = unitsHeight(a.generatorAreaM2, generators, depth)
              const adminW = adminInYard ? Math.sqrt(SCREENING.adminMinFootprintM2) * 1.3 : 0
              const adminH = Math.min(depth, Math.max(adminArea / Math.max(adminW, 1), 6))
              const coolingW = yardWidth - receivingW - generatorW - adminW
              if (depth > 0 && coolingW >= 4) arrangements.push({
                yards: [place(col + road + coolingW, 0, receivingW, depth), place(col + road + coolingW + receivingW, 0, generatorW, depth), place(col + road, 0, coolingW, depth)],
                admin: adminInYard ? place(col + road + coolingW + receivingW + generatorW, depth - adminH, adminW, adminH) : hallAdmin,
                roads: [place(col + road, depth, yardWidth, road)],
              })
              // Receiving and heat rejection side by side on the far-edge road, generators behind them along the spine.
              const generatorRow = unitsHeight(a.generatorAreaM2, generators, yardWidth - adminW)
              const frontDepth = depth - generatorRow
              const receivingFront = frontDepth > 0 ? unitsHeight(a.transformerAreaM2, transformers, frontDepth, reserve) : Infinity
              const coolingFront = yardWidth - adminW - receivingFront
              if (coolingFront >= 4) arrangements.push({
                yards: [place(col + road + coolingFront, generatorRow, receivingFront, frontDepth), place(col + road, 0, yardWidth - adminW, generatorRow), place(col + road, generatorRow, coolingFront, frontDepth)],
                admin: adminInYard ? place(col + road + yardWidth - adminW, depth - adminH, adminW, adminH) : hallAdmin,
                roads: [place(col + road, depth, yardWidth, road)],
              })
              for (const { yards, admin, roads: yardRoads } of arrangements) {
                const candidates = [hall, ...yards, admin]
                if (candidates.reduce((sum, f) => sum + area(f), 0) > allowedFootprint) continue
                const trial: TestFit['features'] = { type: 'FeatureCollection', features: candidates.map((f, i) => {
                  const role = (['hall', 'substation', 'generator', 'cooling', 'admin'] as const)[i]
                  return { ...f, properties: { id: `trial-${i}`, role, ...ROLES[role], height: heights[role] } }
                }) }
                const itMw = capacity(trial, a).itMw
                if (options.targetOnly && itMw >= a.targetMw) return [{ itMw, slots: candidates, roads: [...hallRoads, ...yardRoads] }]
                if (itMw > 0) {
                  variants.push({ itMw, slots: candidates, roads: [...hallRoads, ...yardRoads] })
                  variants.sort((p, q) => q.itMw - p.itMw)
                }
              }
            }
          }
        }
      }
    }
    // Best first; the caller finalizes them in turn, since battery / fuel separations are checked only then.
    return variants.sort((p, q) => q.itMw - p.itMw).slice(0, 8)
  }
  let slots: Feature<Polygon>[] = []
  let roads: Feature<Polygon>[] = []
  // Disconnected road fragments never justify occupied modules.
  for (const scale of [1, .8, .6, .4]) {
    const cellW = Math.min((xmax - xmin - 3 * a.roadWidthM) / 4, (ymax - ymin - 2 * a.roadWidthM) / (3 * .75), Math.sqrt(allowedFootprint / (12 * .75))) * scale * .985
    const cellH = cellW * .75
    if (cellW * cellH < SCREENING.hallMinFootprintM2) continue
    const startX = (xmin + xmax - (4 * cellW + 3 * a.roadWidthM)) / 2
    const startY = (ymin + ymax - (3 * cellH + 2 * a.roadWidthM)) / 2
    const candidates: Feature<Polygon>[] = []
    const candidateRoads: Feature<Polygon>[] = []
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 3; col++) {
        const spine = makeRectangle(startX + col * (cellW + a.roadWidthM) + cellW, startY + row * (cellH + a.roadWidthM), a.roadWidthM, cellH)
        if (booleanWithin(spine, inner)) candidateRoads.push(spine)
      }
      for (let col = 0; col < 4; col++) {
        const candidate = makeRectangle(startX + col * (cellW + a.roadWidthM), startY + row * (cellH + a.roadWidthM), cellW, cellH)
        if (booleanWithin(candidate, inner)) candidates.push(candidate)
      }
      if (row < 2) {
        for (let col = 0; col < 4; col++) {
          const road = makeRectangle(startX + col * (cellW + a.roadWidthM), startY + row * (cellH + a.roadWidthM) + cellH, cellW + (col < 3 ? a.roadWidthM : 0), a.roadWidthM)
          if (booleanWithin(road, inner)) candidateRoads.push(road)
        }
      }
    }
    const accessible = served(candidates, candidateRoads)
    if (accessible.slots.length > slots.length) { slots = accessible.slots; roads = accessible.roads }
    if (slots.length === 12) break
  }
  const fixedCompact = () => {
    for (const scale of [1, .85, .7, .55]) for (const [swap, hallWidthShare] of [[false, .35], [true, .35], [false, .5], [true, .5]] as const) for (const ox of [.5, .25, .75]) for (const oy of [.5, .25, .75]) for (const [receivingShare, generatorShare] of [[.55, .25], [.5, .35]]) {
      const width = (swap ? ymax - ymin : xmax - xmin) * .985 * scale
      const height = (swap ? xmax - xmin : ymax - ymin) * .985 * scale
      const col = (width - a.roadWidthM) * hallWidthShare
      const yardWidth = width - a.roadWidthM - col
      const availableHeight = height - 2 * a.roadWidthM
      const hallHeight = Math.max(SCREENING.hallMinFootprintM2 * 1.001 / col, (height - a.roadWidthM) * a.hallShare / 100)
      const adminWidth = Math.min(col, Math.sqrt(SCREENING.adminMinFootprintM2) * 1.3)
      const adminHeight = SCREENING.adminMinFootprintM2 * 1.001 / adminWidth
      if (col * hallHeight < SCREENING.hallMinFootprintM2 || adminHeight > height - hallHeight - a.roadWidthM || availableHeight <= 0) continue
      const rect = (x: number, y: number, w: number, h: number) => swap
        ? makeRectangle(xmin + (xmax - xmin - height) * ox + y, ymin + (ymax - ymin - width) * oy + x, h, w)
        : makeRectangle(xmin + (xmax - xmin - width) * ox + x, ymin + (ymax - ymin - height) * oy + y, w, h)
      const right = col + a.roadWidthM
      const receivingH = availableHeight * receivingShare, generatorH = availableHeight * generatorShare, coolingH = availableHeight * (1 - receivingShare - generatorShare)
      const candidates = [
        rect(0, 0, col, hallHeight), rect(right, 0, yardWidth, receivingH),
        rect(right, receivingH + a.roadWidthM, yardWidth, generatorH),
        rect(right, receivingH + generatorH + 2 * a.roadWidthM, yardWidth, coolingH),
        rect(col - adminWidth, hallHeight + a.roadWidthM, adminWidth, adminHeight),
      ]
      const candidateRoads = [
        rect(col, 0, a.roadWidthM, height), rect(col - adminWidth, hallHeight, adminWidth, a.roadWidthM),
        rect(right, receivingH, yardWidth, a.roadWidthM), rect(right, receivingH + generatorH + a.roadWidthM, yardWidth, a.roadWidthM),
      ]
      if (candidates.reduce((sum, f) => sum + area(f), 0) > allowedFootprint || ![...candidates, ...candidateRoads].every(f => booleanWithin(f, inner))) continue
      const trial: TestFit['features'] = { type: 'FeatureCollection', features: candidates.map((f, i) => {
        const role = (['hall', 'substation', 'generator', 'cooling', 'admin'] as const)[i]
        return { ...f, properties: { id: `trial-${i}`, role, ...ROLES[role], height: heights[role] } }
      }) }
      if (capacity(trial, a).itMw <= 0) continue
      return { slots: candidates, roads: candidateRoads }
    }
    return null
  }
  /** Option C: of the four mirror images of a compact plant that stay inside the buildable area, the one with its receiving yard nearest the grid. */
  const gridSide = (plant: { slots: Feature<Polygon>[]; roads: Feature<Polygon>[] }) => {
    if (options.option !== 'C' || !options.gridSide) return plant
    const all = [...plant.slots, ...plant.roads].map(f => boxes.get(f)!)
    const left = Math.min(...all.map(b => b.x)), right = Math.max(...all.map(b => b.x + b.w))
    const low = Math.min(...all.map(b => b.y)), high = Math.max(...all.map(b => b.y + b.h))
    const toGrid = (slots: Feature<Polygon>[]) => distance(centroid(slots[1]), options.gridSide!)
    let nearest = plant
    for (const [flipX, flipY] of [[true, false], [false, true], [true, true]]) {
      const mirror = (f: Feature<Polygon>) => {
        const b = boxes.get(f)!
        return makeRectangle(flipX ? left + right - b.x - b.w : b.x, flipY ? low + high - b.y - b.h : b.y, b.w, b.h)
      }
      const slots = plant.slots.map(mirror), roads = plant.roads.map(mirror)
      if (toGrid(slots) < toGrid(nearest.slots) - 1e-6 && [...slots, ...roads].every(f => booleanWithin(f, inner))) nearest = { slots, roads }
    }
    return nearest
  }
  const finalize = options.finalize ?? (fit => fit)
  let best: TestFit | undefined
  function* attempts() {
    if (slots.length >= 5) yield { slots, roads, compact: false }
    if (options.targetOnly && (best?.itMw ?? 0) > 0) return
    const fixed = fixedCompact()
    if (fixed) yield { ...gridSide(fixed), compact: true }
    for (const found of inscribedCompact(inner as Feature<Polygon>)) yield { ...gridSide(found), compact: true }
  }
  for (const candidate of attempts()) {
    const built = build(candidate.slots, candidate.roads, candidate.compact)
    if (!built) continue
    const done = finalize(built)
    // The first layout that reaches the target wins; otherwise the one with the most capacity.
    if (done.targetFits) return done
    if (!best || done.itMw > best.itMw) best = done
  }
  return best ?? finalize(base)

  function build(slots: Feature<Polygon>[], roads: Feature<Polygon>[], compact: boolean): TestFit | null {
  const features: TestFit['features'] = { type: 'FeatureCollection', features: [] }
  const halls = compact ? 1 : Math.max(1, Math.min(slots.length - 4, Math.floor(slots.length * a.hallShare / 100)))
  if (compact) { /* hall, substation, generator, cooling, admin: roles are positional */ }
  else if (options.option === 'C' && options.gridSide) slots.sort((left, right) => distance(centroid(left), options.gridSide!) - distance(centroid(right), options.gridSide!))
  else if (options.option === 'B') slots.reverse()
  const services: LayoutProperties['role'][] = ['substation', 'generator', 'cooling', 'admin']
  slots.forEach((slot, index) => {
    const role = compact ? (['hall', 'substation', 'generator', 'cooling', 'admin'] as const)[index] : options.option === 'C' ? index < slots.length - halls ? services[index % services.length] : 'hall' : index < halls ? 'hall' : services[(index - halls) % services.length]
    features.features.push({ ...slot, properties: { id: `${role}-${index}`, role, ...ROLES[role], height: heights[role] } })
  })
  roads.forEach((road, index) => features.features.push({ ...road, properties: { id: `road-${index}`, role: 'road', ...ROLES.road, height: heights.road } }))
  const rawHallFootprint = features.features.filter(f => f.properties.role === 'hall').reduce((sum, f) => sum + area(f), 0)
  const adminFloorArea = features.features.filter(f => f.properties.role === 'admin').reduce((sum, f) => sum + area(f), 0)
  // Keep coordinate rounding from exceeding the actual statutory floor-area budget.
  const floorBudget = far !== undefined ? Math.max(0, siteArea * far / 100 - adminFloorArea - Math.max(1, siteArea * far / 100 * .0001)) : Infinity
  const availableHallFloor = Math.min(rawHallFootprint * a.floors, floorBudget)
  if (availableHallFloor < halls * a.floors * SCREENING.hallMinFootprintM2) return null
  if (capacity(features, a, availableHallFloor).itMw <= 0) return null
  // Keep viable envelopes instead of shrinking high-density halls into micro-towers.
  const hallScale = Math.sqrt(availableHallFloor / (rawHallFootprint * a.floors))
  const driveways: Feature<Polygon>[] = []
  features.features = features.features.map(f => {
    if (f.properties.role !== 'hall' || hallScale >= 1 - 1e-9) return f
    const slot = slots.find(slot => slot.geometry === f.geometry)!
    const box = boxes.get(slot)!
    const w = box.w * hallScale, h = box.h * hallScale
    const x = box.x + (box.w - w) / 2, y = box.y + (box.h - h) / 2
    const road = roads.find(road => touches(slot, road))!
    const r = boxes.get(road)!
    if (Math.abs(r.x + r.w - box.x) < .001) driveways.push(makeRectangle(box.x, y + (h - a.roadWidthM) / 2, x - box.x, a.roadWidthM))
    else if (Math.abs(box.x + box.w - r.x) < .001) driveways.push(makeRectangle(x + w, y + (h - a.roadWidthM) / 2, r.x - x - w, a.roadWidthM))
    else if (Math.abs(r.y + r.h - box.y) < .001) driveways.push(makeRectangle(x + (w - a.roadWidthM) / 2, box.y, a.roadWidthM, y - box.y))
    else driveways.push(makeRectangle(x + (w - a.roadWidthM) / 2, y + h, a.roadWidthM, r.y - y - h))
    return { ...makeRectangle(x, y, w, h), properties: f.properties }
  })
  driveways.forEach((road, index) => features.features.push({ ...road, properties: { id: `driveway-${index}`, role: 'road', ...ROLES.road, height: heights.road } }))
  return { ...base, reason: undefined, features, ...capacity(features, a), shapeEfficiency: Math.min(1, features.features.reduce((sum, f) => sum + area(f), 0) / area(inner!)) }
  }
}

function localRect(slot: Feature<Polygon>, x: number, y: number, w: number, h: number) {
  const [a, b, , d] = slot.geometry.coordinates[0]
  const width = distance(a, b, { units: 'meters' }), height = distance(a, d, { units: 'meters' })
  const at = (u: number, v: number) => [a[0] + (b[0] - a[0]) * u / width + (d[0] - a[0]) * v / height, a[1] + (b[1] - a[1]) * u / width + (d[1] - a[1]) * v / height]
  return polygon([[at(x, y), at(x + w, y), at(x + w, y + h), at(x, y + h), at(x, y)]])
}

function practitionerFit(site: Feature<Polygon>, a: Assumptions, fit: TestFit): TestFit {
  if (fit.itMw <= 0) return fit
  const features = structuredClone(fit.features)
  const yard = features.features.find(f => f.properties.role === 'cooling')
  if (yard) {
    const [p, q, , r] = yard.geometry.coordinates[0]
    const w = distance(p, q, { units: 'meters' }), h = distance(p, r, { units: 'meters' })
    const original = structuredClone(yard)
    const stripH = Math.min(h * .2, 5), stripW = Math.min(w * .2, 5)
    const alternatives = [
      [[0, stripH, w, h - stripH], [0, 0, w / 2, stripH], [w / 2, 0, w / 2, stripH]],
      [[0, 0, w, h - stripH], [0, h - stripH, w / 2, stripH], [w / 2, h - stripH, w / 2, stripH]],
      [[stripW, 0, w - stripW, h], [0, 0, stripW, h / 2], [0, h / 2, stripW, h / 2]],
      [[0, 0, w - stripW, h], [w - stripW, 0, stripW, h / 2], [w - stripW, h / 2, stripW, h / 2]],
    ].map(boxes => boxes.map(([x, y, width, height]) => localRect(original, x, y, width, height)))
    const roads = features.features.filter(f => f.properties.role === 'road')
    const roadBands = roads.map(road => buffer(road, .15, { units: 'meters' })!)
    const selected = alternatives.find(parts => parts.every(part => roadBands.some(road => booleanIntersects(part, road))))
    if (!selected) return { ...fit, features: { type: 'FeatureCollection', features: [] }, ...capacity({ type: 'FeatureCollection', features: [] }, a), reason: text('蓄電池・燃料ヤードへの道路アクセスを確保できません。配置を調整してください。', 'Road access to battery / fuel yards could not be reserved. Adjust the layout.') }
    yard.geometry = selected[0].geometry
    for (const [index, role] of (['battery', 'fuel'] as const).entries()) features.features.push({
      ...selected[index + 1], properties: { id: `${role}-0`, role, ...ROLES[role], height: role === 'battery' ? 3 : 2 },
    })
  }
  if (a.facilityType === 'container') {
    const spec = a.modules.find(m => m.id === a.moduleId)
    if (!spec) return { ...fit, reason: text('モジュール仕様がありません。', 'Module specifications missing.'), features: { type: 'FeatureCollection', features: [] }, ...capacity({ type: 'FeatureCollection', features: [] }, a) }
    const halls = features.features.filter(f => f.properties.role === 'hall')
    features.features = features.features.filter(f => f.properties.role !== 'hall')
    for (const slot of halls) {
      const [p, q, , r] = slot.geometry.coordinates[0]
      const w = distance(p, q, { units: 'meters' }), h = distance(p, r, { units: 'meters' })
      const gap = Math.max(a.roadWidthM, spec.clearanceM * 2)
      const edge = gap / 2
      const columns = Math.max(0, Math.floor((w - edge * 2 + gap) / (spec.lengthM + gap)))
      const rows = Math.max(0, Math.floor((h - edge * 2 + gap) / (spec.widthM + gap)))
      if (!columns || !rows) continue
      const roads = [[0, 0, w, edge], [0, h - edge, w, edge], [0, edge, edge, h - 2 * edge], [w - edge, edge, edge, h - 2 * edge]]
      for (let row = 0; row < rows - 1; row++) roads.push([edge, edge + row * (spec.widthM + gap) + spec.widthM, w - 2 * edge, gap])
      for (const [index, [x, y, rw, rh]] of roads.entries()) features.features.push({ ...localRect(slot, x, y, rw, rh), properties: { id: `${slot.properties.id}-road-${index}`, role: 'road', ...ROLES.road, height: a.roadSurfaceM } })
      for (let row = 0; row < rows; row++) for (let col = 0; col < columns; col++) features.features.push({
        ...localRect(slot, edge + col * (spec.lengthM + gap), edge + row * (spec.widthM + gap), spec.lengthM, spec.widthM),
        properties: { id: `${slot.properties.id}-module-${row}-${col}`, role: 'hall', ...ROLES.hall, height: spec.heightM ?? 3, moduleId: spec.id, itKw: spec.itKw },
      })
    }
    const limited = capacity(features, a)
    const count = Math.round(limited.itMw * 1000 / spec.itKw)
    let remaining = count
    features.features = features.features.filter(f => f.properties.role !== 'hall' || remaining-- > 0)
  }
  const invalid = separationViolation(site, a, features)
  if (invalid) return { ...fit, features: { type: 'FeatureCollection', features: [] }, ...capacity({ type: 'FeatureCollection', features: [] }, a), reason: invalid }
  const values = capacity(features, a)
  return { ...fit, features, ...values, reason: values.itMw ? undefined : text('必要離隔と設備一式を含むモジュールが収まりません。仮定・メーカー仕様を再確認。', 'No modules fit with required clearances and the full plant. Recheck assumptions / manufacturer specifications.') }
}

export function separationBands(features: TestFit['features'], a: Assumptions, site?: Feature<Polygon>): TestFit['features'] {
  const bands: TestFit['features']['features'] = []
  for (const f of features.features) {
    if (f.properties.role !== 'battery' && f.properties.role !== 'fuel') continue
    const metres = f.properties.role === 'battery' ? a.batteryBuildingM : a.fuelBuildingM
    const band = metres ? buffer(f, metres, { units: 'meters' }) : null
    if (band?.geometry.type === 'Polygon') bands.push({ type: 'Feature', geometry: band.geometry, properties: { ...f.properties, id: `${f.properties.id}-separation`, height: .25, color: '#d19758' } })
    const boundaryM = f.properties.role === 'battery' ? a.batteryBoundaryM : a.fuelBoundaryM
    const inset = site && boundaryM ? buffer(site, -boundaryM, { units: 'meters' }) : null
    if (inset?.geometry.type === 'Polygon') bands.push({ type: 'Feature', geometry: inset.geometry, properties: { ...f.properties, id: `${f.properties.id}-boundary`, height: 0, color: '#d19758' } })
  }
  return featureCollection(bands)
}
/** Shapes whose bounding boxes are apart cannot overlap: skips the exact (slow) intersection for most pairs of a large container layout. */
function boxesApart(p: number[], q: number[]) {
  return p[2] < q[0] || q[2] < p[0] || p[3] < q[1] || q[3] < p[1]
}

function separationViolation(site: Feature<Polygon>, a: Assumptions, features: TestFit['features']) {
  const buildings = features.features.filter(f => ['hall', 'admin'].includes(f.properties.role))
  for (const f of features.features) {
    if (f.properties.role !== 'battery' && f.properties.role !== 'fuel') continue
    const boundary = f.properties.role === 'battery' ? a.batteryBoundaryM : a.fuelBoundaryM
    const building = f.properties.role === 'battery' ? a.batteryBuildingM : a.fuelBuildingM
    const inner = boundary ? buffer(site, -boundary, { units: 'meters' }) : site
    const band = building ? buffer(f, Math.max(0, building - .01), { units: 'meters' }) : f
    const bandBox = band && bbox(band)
    if (!inner || !booleanWithin(f, inner) || band && buildings.some(b => {
      if (boxesApart(bandBox!, bbox(b))) return false
      const clip = intersect(featureCollection([band, b]))
      return clip && area(clip) > .01
    })) return text('蓄電池・燃料の建物/境界離隔の仮定を満たしません。配置・離隔を調整してください。', 'Battery / fuel building or boundary separation assumptions are not met. Adjust layout / separation.')
  }
  if (a.facilityType === 'container') {
    const spec = a.modules.find(m => m.id === a.moduleId)
    if (!spec) return text('モジュール仕様がありません。', 'Module specifications missing.')
    const others = features.features.filter(f => f.properties.role !== 'road').map(feature => ({ feature, box: bbox(feature) }))
    for (const module of features.features.filter(f => f.properties.role === 'hall')) {
      const band = spec.clearanceM ? buffer(module, Math.max(0, spec.clearanceM - .01), { units: 'meters' }) : module
      const bandBox = band && bbox(band)
      if (!band || !booleanWithin(band, site) || others.some(({ feature: other, box }) => {
        if (other === module || boxesApart(bandBox!, box)) return false
        const clip = intersect(featureCollection([band, other]))
        return clip && area(clip) > .01
      })) return text('メーカー置換用のモジュール離隔を満たしません。', 'Required module clearance (replace with manufacturer specification) is not met.')
    }
  }
}

function addProvisionalAccess(site: Feature<Polygon>, assumptions: Assumptions, fit: TestFit, available?: Feature<Polygon | MultiPolygon> | null): TestFit {
  if (fit.itMw <= 0) return fit
  const { angle, projection, ring } = orientedBounds(site)
  const rotate = (p: Position, a: number): [number, number] => [p[0] * Math.cos(a) - p[1] * Math.sin(a), p[0] * Math.sin(a) + p[1] * Math.cos(a)]
  const boundary = ring.map(p => rotate(p, angle))
  const xmin = Math.min(...boundary.map(p => p[0])), xmax = Math.max(...boundary.map(p => p[0]))
  const ymin = Math.min(...boundary.map(p => p[1])), ymax = Math.max(...boundary.map(p => p[1]))
  const candidates = fit.features.features.filter(f => f.properties.role === 'road').flatMap(road => {
    const points = road.geometry.coordinates[0].map(p => rotate(projection.toXY(p), angle))
    const x = Math.min(...points.map(p => p[0])), right = Math.max(...points.map(p => p[0]))
    const y = Math.min(...points.map(p => p[1])), top = Math.max(...points.map(p => p[1]))
    const width = Math.min(assumptions.roadWidthM, right - x), height = Math.min(assumptions.roadWidthM, top - y)
    return [[xmin, y, x - xmin, height], [right, y, xmax - right, height], [x, ymin, width, y - ymin], [x, top, width, ymax - top]]
      .filter(([, , w, h]) => w > .001 && h > .001)
      .flatMap(([x, y, w, h]) => {
        const rect = polygon([[[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]].map(p => projection.toLonLat(rotate(p, -angle)))])
        const clip = intersect(featureCollection([site, rect]))
        if (!clip || clip.geometry.type !== 'Polygon' || !booleanWithin(clip, site) || available === null || available && !booleanWithin(clip, available)
          || !booleanIntersects(clip, buffer(road, .01, { units: 'meters' })!)
          || !booleanIntersects(clip, lineString(site.geometry.coordinates[0]))
          || fit.features.features.some(f => {
            const overlap = intersect(featureCollection([clip, f]))
            return overlap && area(overlap) > .02
          })) return []
        return [{ type: 'Feature' as const, geometry: clip.geometry, properties: { id: 'provisional-access', role: 'road' as const, ...ROLES.road, color: '#be8451', height: assumptions.roadSurfaceM } }]
      })
  }).sort((a, b) => area(a) - area(b))
  const spur = candidates[0]
  return {
    ...fit, features: { ...fit.features, features: [...fit.features.features, ...(spur ? [spur] : [])] },
    accessWarning: text(
      `${spur ? '敷地端まで仮の門・進入路を描画（建物セットバックの対象外）。' : '敷地端までの進入路を探索で確保できず、門・進入用地は未確保。'}公道との接続・接道権・勾配・消防動線は未確認。車両旋回・荷捌き用地は未配分で、別途確保が必要です。`,
      `${spur ? 'Provisional gate / access spur reaches the parcel edge (not a building setback).' : 'No boundary access spur found; gate / ingress area is not reserved.'} Public-road link, frontage rights, gradients and fire access are unverified. Turning / loading area is NOT allocated and must be reserved separately.`,
    ),
  }
}

/** Why no concept layout was found, with the buildable area and the smaller setback that would give one, if any. */
function noLayoutReason(fit: TestFit, a: Assumptions, smaller?: { setbackM: number; itMw: number }): Label {
  const inner = Math.round(fit.innerAreaM2).toLocaleString('en-US')
  const hint = smaller ? {
    ja: `参考：セットバックを${smaller.setbackM} mにすると概念配置が出ます（約${smaller.itMw.toFixed(1)} MW）。必要な離隔は条例・協議で確認してください。`,
    en: `For reference, a ${smaller.setbackM} m setback gives a concept layout (about ${smaller.itMw.toFixed(1)} MW). Confirm the required setback with the local rules.`,
  } : { ja: '', en: '' }
  const others = a.facilityType === 'campus' ? { ja: '、または小規模・コンテナ型で', en: ', or re-evaluate as a small or container facility' } : { ja: 'て', en: '' }
  return text(
    `セットバック${a.setbackM} m後の配置可能域は約${inner} m²です。この形では、データホール（${SCREENING.hallMinFootprintM2} m²以上）・管理棟・受電と発電機のN+1ヤード・冷却ヤードを幅${a.roadWidthM} mの構内道路でつなぐ最小構成を収められませんでした。${hint.ja}区画を広げる、セットバック・道路幅を見直す${others.ja}再評価してください。概念探索の限界で、開発不可の証明ではありません。`,
    `The buildable area after a ${a.setbackM} m setback is about ${inner} m². In this shape the smallest concept plant (a data hall of ${SCREENING.hallMinFootprintM2} m² or more, an admin block, N+1 receiving and generator yards and a heat-rejection yard on a ${a.roadWidthM} m site road) did not fit. ${hint.en}${hint.en ? ' ' : ''}Enlarge the parcel or review the setback or road width${others.en}. This is a concept-search limit, not proof that the site cannot be developed.`,
  )
}

export function createTestFit(site: Feature<Polygon>, assumptions: Assumptions, officialCoverage?: number, far?: number, options: PackOptions = {}, edit?: LayoutInput): TestFit {
  const packing = assumptions.facilityType === 'container' ? { ...assumptions, facilityType: 'campus' as const, floors: 1 } : assumptions
  const packOptions = (a: Assumptions): PackOptions => ({ ...options, option: edit?.option ?? 'A', angleOffset: (edit?.rotation ?? 0) + (edit?.option === 'B' ? 90 : 0), finalize: packed => practitionerFit(site, a, packed) })
  const packed = pack(site, packing, officialCoverage, far, packOptions(assumptions))
  let fit = packed
  if (!packed.features.features.length && !edit?.features && packed.innerAreaM2 > 0) {
    // Say whether a smaller setback would give a layout, so the next step is clear.
    let smaller: { setbackM: number; itMw: number } | undefined
    for (const setbackM of [5, 3].filter(m => m < assumptions.setbackM)) {
      const probe = pack(site, { ...packing, setbackM }, officialCoverage, far, packOptions({ ...assumptions, setbackM }))
      if (probe.itMw > 0) { smaller = { setbackM, itMw: probe.itMw }; break }
    }
    fit = { ...packed, reason: noLayoutReason(packed, assumptions, smaller) }
  }
  if (edit?.features) {
    const features = structuredClone(edit.features)
    const heights: Record<LayoutProperties['role'], number> = { hall: assumptions.facilityType === 'container' ? (assumptions.modules.find(m=>m.id===assumptions.moduleId)?.heightM ?? 3) : assumptions.floors * assumptions.floorHeightM, substation: assumptions.substationHeightM, generator: assumptions.generatorHeightM, cooling: assumptions.coolingHeightM, admin: assumptions.adminHeightM, road: assumptions.roadSurfaceM, battery: 3, fuel: 2 }
    features.features.forEach(f => { f.properties.height = heights[f.properties.role] })
    const validation = validateLayout(site, assumptions, features, options.available, officialCoverage, far)
    if (validation) {
      const empty: TestFit['features'] = { type: 'FeatureCollection', features: [] }
      return { ...fit, features: empty, ...capacity(empty, assumptions), edited: true, reason: text(
        `${validation.ja} 編集配置は適用していません。前提を戻すか自動配置に戻してください。`,
        `${validation.en} Edited layout not applied. Restore assumptions or restore the automatic layout.`,
      ) }
    }
    return { ...fit, features, ...capacity(features, assumptions), edited: edit.edited, requiredAreaM2: null, requiredParcel: null,
      shapeEfficiency: Math.min(1, features.features.filter(f => f.properties.id !== 'provisional-access').reduce((sum, f) => sum + area(f), 0) / Math.max(1, fit.innerAreaM2)) }
  }
  if (assumptions.facilityType === 'small' && assumptions.targetMw > 5) return addProvisionalAccess(site, assumptions, fit, options.available)
  let low = 0
  let high = Math.max(1, Math.sqrt(assumptions.minAreaHa * 10000 / area(site)))
  const test = (scale: number) => {
    const parcel = scaleParcel(site, scale)
    // Only whether the target fits matters here, which keeps this 40-step search quick.
    return area(parcel) >= assumptions.minAreaHa * 10000 && pack(parcel, packing, officialCoverage, far, { finalize: packed => practitionerFit(parcel, assumptions, packed), targetOnly: true }).targetFits
  }
  let found = test(high)
  for (let i = 0; i < 24 && !found; i++) {
    low = high; high *= 1.4; found = test(high)
  }
  if (!found) return { ...addProvisionalAccess(site, assumptions, fit, options.available), edited: edit?.edited }
  for (let i = 0; i < 20; i++) {
    const mid = (low + high) / 2
    if (test(mid)) high = mid
    else low = mid
  }
  const requiredParcel = scaleParcel(site, high)
  return addProvisionalAccess(site, assumptions, { ...fit, requiredParcel, requiredAreaM2: area(requiredParcel), edited: edit?.edited }, options.available)
}

export function validateLayout(site: Feature<Polygon>, a: Assumptions, features: TestFit['features'], available?: Feature<Polygon | MultiPolygon> | null, coverage?: number, far?: number) {
  const separation = separationViolation(site, a, features)
  if (separation) return separation
  const inset = a.setbackM ? buffer(site, -a.setbackM, { units: 'meters', steps: 4 }) : site
  const inner = inset && available !== null ? available ? intersect(featureCollection([inset, available])) : inset : null
  const modules = features.features.filter(f => f.properties.role !== 'road')
  const roads = features.features.filter(f => f.properties.role === 'road')
  if (!inner || modules.some(f => !booleanWithin(f, inner))) return text('敷地・セットバック・既存道路コリドーの外です。元の位置に戻しました。', 'Outside parcel / setback or in an existing corridor. Snapped back.')
  if (roads.some(f => !booleanWithin(f, site) || available && !booleanWithin(f, available))) return text('構内道路が敷地外・既存コリドーと重なります。', 'Internal road leaves the parcel or crosses an existing corridor.')
  const extents = features.features.map(f => bbox(f))
  for (let i = 0; i < features.features.length; i++) for (let j = i + 1; j < features.features.length; j++) {
    if (boxesApart(extents[i], extents[j])) continue
    const clip = intersect(featureCollection([features.features[i], features.features[j]]))
    if (clip && area(clip) > .5) return text('モジュール・構内道路が重なります。元の位置に戻しました。', 'Modules / internal roads overlap. Snapped back.')
  }
  const remaining = new Set(roads)
  const connected = roads.length ? [roads[0]] : []
  remaining.delete(roads[0])
  for (let i = 0; i < connected.length; i++) for (const road of remaining) {
    const band = buffer(connected[i], .1, { units: 'meters' })!
    if (booleanIntersects(band, road)) { connected.push(road); remaining.delete(road) }
  }
  if (modules.some(f => !connected.some(road => booleanIntersects(buffer(f, .15, { units: 'meters' })!, road))))
    return text('接続した構内道路へのアクセスを維持してください。元の位置に戻しました。', 'Keep access to the connected internal road. Snapped back.')
  if (modules.reduce((sum, f) => sum + area(f), 0) > area(site) * (coverage ?? a.coverage) / 100 + .5)
    return text('建蔽率の仮定・収録上限を超えます。', 'Exceeds assumed / mapped building coverage limit.')
  if (far !== undefined && modules.reduce((sum, f) => sum + area(f) * (f.properties.role === 'hall' ? a.facilityType === 'container' ? 1 : a.floors : f.properties.role === 'admin' ? 1 : 0), 0) > area(site) * far / 100 + .5)
    return text('容積率の収録上限を超えます。', 'Exceeds mapped FAR limit.')
  if (a.facilityType !== 'container' && modules.filter(f => f.properties.role === 'hall').some(f => area(f) < SCREENING.hallMinFootprintM2))
    return text('ホールは最低400m²の概念設計仮定を満たす必要があります。', 'Hall must meet the stated minimum 400m² concept assumption.')
  return undefined
}

export type LayoutAction = { type: 'move'; id: string; to: Position; snapToGrid?: boolean } | { type: 'swap'; first: string; second: string } | { type: 'remove'; id: string } | { type: 'add' } | { type: 'rotate'; degrees: number }
export function editLayout(site: Feature<Polygon>, a: Assumptions, fit: TestFit, action: LayoutAction, available?: Feature<Polygon | MultiPolygon> | null, coverage?: number, far?: number): { features?: TestFit['features']; reason?: import('../types').Text } {
  const features = structuredClone(fit.features)
  const modules = features.features.filter(f => f.properties.role !== 'road')
  const translated = (module: (typeof modules)[number], to: Position) => {
    const origin = centroid(module).geometry.coordinates
    const dx = to[0] - origin[0], dy = to[1] - origin[1]
    return { ...module, geometry: { ...module.geometry, coordinates: module.geometry.coordinates.map(ring => ring.map(p => [p[0] + dx, p[1] + dy])) } }
  }
  if (action.type === 'move') {
    const module = modules.find(f => f.properties.id === action.id)
    if (!module) return { reason: text('モジュールが見つかりません。', 'Module not found.') }
    let to = action.to
    if (action.snapToGrid) {
      const projection = localProjection(centroid(site).geometry.coordinates)
      const origin = projection.toXY(centroid(module).geometry.coordinates)
      const target = projection.toXY(to)
      const ring = module.geometry.coordinates[0].map(projection.toXY)
      const edge = [ring[1][0] - ring[0][0], ring[1][1] - ring[0][1]]
      const length = Math.hypot(...edge), ux = edge[0] / length, uy = edge[1] / length
      const dx = target[0] - origin[0], dy = target[1] - origin[1]
      const x = Math.round((dx * ux + dy * uy) / 5) * 5
      const y = Math.round((-dx * uy + dy * ux) / 5) * 5
      to = projection.toLonLat([origin[0] + x * ux - y * uy, origin[1] + x * uy + y * ux])
    }
    const moved = translated(module, to)
    features.features = features.features.map(f => f.properties.id === action.id ? moved : f)
  } else if (action.type === 'swap') {
    const first = modules.find(f => f.properties.id === action.first), second = modules.find(f => f.properties.id === action.second)
    if (!first || !second || first === second) return { reason: text('異なる2つのモジュールを選んでください。', 'Choose two different modules.') }
    const one = translated(first, centroid(second).geometry.coordinates)
    const two = translated(second, centroid(first).geometry.coordinates)
    first.geometry = one.geometry; second.geometry = two.geometry
  } else if (action.type === 'remove') {
    if (!modules.some(f => f.properties.id === action.id && f.properties.role === 'hall')) return { reason: text('削除するホールを選んでください。', 'Choose a hall to remove.') }
    features.features = features.features.filter(f => f.properties.id !== action.id)
  } else if (action.type === 'rotate') {
    const pivot = centroid(site).geometry.coordinates
    features.features = features.features.filter(f => f.properties.id !== 'provisional-access').map(f => transformRotate(f, action.degrees, { pivot }))
  } else {
    const template = modules.find(f => f.properties.role === 'hall')
    if (!template) return { reason: text('復元するには自動配置に戻してください。', 'Restore the automatic layout to restore a hall.') }
    const candidates = []
    for (let bearing = 0; bearing < 360; bearing += 45) for (const meters of [35, 60, 90, 120, 160]) {
      const hall = transformTranslate(template, meters, bearing, { units: 'meters' })
      hall.properties.id = `hall-added-${modules.length}`
      candidates.push(hall)
    }
    for (const hall of candidates) {
      const next = { ...features, features: [...features.features, hall] }
      if (!validateLayout(site, a, next, available, coverage, far)) return { features: next }
    }
    return { reason: text('接続道路沿いに制約を満たすホール用地がありません。削除した位置に復元するか、自動配置に戻してください。', 'No road-served hall position satisfies constraints. Restore a removed position or restore the automatic layout.') }
  }
  const reason = validateLayout(site, a, features, available, coverage, far)
  return reason ? { reason } : { features }
}
