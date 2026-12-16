import type { Position } from 'geojson'
import { text, type Assumptions, type Evaluation, type LayoutProperties, type Site } from '../../types'
import { campus } from '../campusModel'

// Close-up 3D works in local metres around the parcel: x east, y up, z south (three.js axes).
export type Frame = { lon0: number; lat0: number }
export type Kind = 'hall' | 'container' | 'prefab' | 'admin' | 'generator' | 'transformer' | 'chiller' | 'battery' | 'fuel' | 'pad' | 'road'
export type Unit = {
  id: string; parent: string; role: LayoutProperties['role']; kind: Kind; moduleId?: string; itKw?: number
  /** Centre in local metres. */ x: number; z: number
  /** Along the footprint's first edge, along its second edge, and up, in metres. */ width: number; length: number; height: number
  /** Turn of the first edge from east toward south, in radians. */ angle: number
}

const M_LAT = 110_574, M_LON = 111_320

export function frameFor(site: Site): Frame {
  const ring = site.polygon.geometry.coordinates[0]
  const lons = ring.map(p => p[0]), lats = ring.map(p => p[1])
  return { lon0: (Math.min(...lons) + Math.max(...lons)) / 2, lat0: (Math.min(...lats) + Math.max(...lats)) / 2 }
}

export const toLocal = (f: Frame, [lon, lat]: Position): [number, number] =>
  [(lon - f.lon0) * M_LON * Math.cos(f.lat0 * Math.PI / 180), -(lat - f.lat0) * M_LAT]

export const toLonLat = (f: Frame, x: number, z: number): [number, number] =>
  [f.lon0 + x / (M_LON * Math.cos(f.lat0 * Math.PI / 180)), f.lat0 - z / M_LAT]

/** Centre, edge lengths and turn of a four-cornered footprint ring given in lon/lat. */
export function footprint(ring: Position[], f: Frame) {
  const [a, b, c, d] = ring.slice(0, 4).map(p => toLocal(f, p))
  const ux = b[0] - a[0], uz = b[1] - a[1], vx = d[0] - a[0], vz = d[1] - a[1]
  return { x: (a[0] + b[0] + c[0] + d[0]) / 4, z: (a[1] + b[1] + c[1] + d[1]) / 4, width: Math.hypot(ux, uz), length: Math.hypot(vx, vz), angle: Math.atan2(uz, ux) }
}

function kindOf(p: LayoutProperties, unit: boolean): Kind {
  switch (p.role) {
    case 'hall': return p.moduleId ? p.moduleId === 'smartmod-dx' ? 'prefab' : 'container' : 'hall'
    case 'generator': return unit ? 'generator' : 'pad'
    case 'substation': return unit ? 'transformer' : 'pad'
    case 'cooling': return unit ? 'chiller' : 'pad'
    default: return p.role
  }
}

/** Every piece of the concept layout as a box to model: halls, plant units, yards and roads. */
export function unitsFor(result: Evaluation, assumptions: Assumptions, f: Frame): Unit[] {
  return campus(result, assumptions, false).features.flatMap(feature => {
    const p = feature.properties, unit = p.id.includes('-unit-')
    const shape = footprint(feature.geometry.coordinates[0], f)
    if (!(shape.width > .2 && shape.length > .2)) return []
    return [{ ...shape, id: p.id, parent: unit ? p.id.split('-unit-')[0] : p.id, role: p.role, kind: kindOf(p, unit), moduleId: p.moduleId, itKw: p.itKw, height: p.height }]
  })
}

export const KIND_LABELS: Record<Kind, ReturnType<typeof text>> = {
  hall: text('データホール', 'Data hall'), container: text('コンテナ型データセンター', 'Container data center'),
  prefab: text('プレハブ棟', 'Prefab unit'), admin: text('管理棟', 'Admin building'),
  generator: text('非常用発電機', 'Standby generator'), transformer: text('受電変圧器', 'Transformer'),
  chiller: text('冷却機（チラー）', 'Chiller'), battery: text('蓄電池コンテナ', 'Battery container'),
  fuel: text('燃料タンク', 'Fuel tank'), pad: text('設備ヤード', 'Equipment yard'), road: text('構内道路', 'Site road'),
}

/** Pieces a person can pick: equipment and buildings, not yards or roads. */
export const pickable = (u: Unit) => u.kind !== 'pad' && u.kind !== 'road'

export function unitNames(units: Unit[], lang: 'ja' | 'en') {
  const seen = new Map<Kind, number>(), totals = new Map<Kind, number>()
  for (const u of units) totals.set(u.kind, (totals.get(u.kind) ?? 0) + 1)
  return new Map(units.map(u => {
    const n = (seen.get(u.kind) ?? 0) + 1
    seen.set(u.kind, n)
    return [u.id, KIND_LABELS[u.kind][lang] + ((totals.get(u.kind) ?? 0) > 1 ? ' ' + n : '')]
  }))
}

/** Box that holds the pieces, in local metres, with a margin. */
export function extent(units: Unit[], margin = 0) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity
  for (const u of units) {
    const r = Math.hypot(u.width, u.length) / 2
    minX = Math.min(minX, u.x - r); maxX = Math.max(maxX, u.x + r); minZ = Math.min(minZ, u.z - r); maxZ = Math.max(maxZ, u.z + r)
  }
  if (!Number.isFinite(minX)) return { minX: -50, maxX: 50, minZ: -50, maxZ: 50, cx: 0, cz: 0, size: 100 }
  minX -= margin; maxX += margin; minZ -= margin; maxZ += margin
  return { minX, maxX, minZ, maxZ, cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2, size: Math.max(maxX - minX, maxZ - minZ) }
}

/** Slippy-map tiles at zoom z covering a lon/lat box, west-north first. */
export function tilesFor(west: number, south: number, east: number, north: number, z: number) {
  const n = 2 ** z
  const tx = (lon: number) => Math.floor((lon + 180) / 360 * n)
  const ty = (lat: number) => { const r = lat * Math.PI / 180; return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n) }
  const x0 = tx(west), x1 = tx(east), y0 = ty(north), y1 = ty(south)
  const lon = (x: number) => x / n * 360 - 180
  const lat = (y: number) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) * 180 / Math.PI
  return { x0, x1, y0, y1, west: lon(x0), east: lon(x1 + 1), north: lat(y0), south: lat(y1 + 1) }
}
