import { bbox, booleanIntersects } from '@turf/turf'
import type { Feature, MultiPolygon, Polygon } from 'geojson'
import { zoningProperties } from '../validation'
import { text, type Evaluation, type Evidence, type Lang } from '../types'
import { boundaryDistance } from './fillRegulation'
import { localProjection } from './geometry'
import { unknownAnswer } from './powerAnswer'

export const maxSeparationM = 1000
const residentialBuildings = new Set(['residential', 'apartments', 'house', 'detached', 'semidetached_house', 'terrace', 'bungalow', 'dormitory'])
export const isResidentialZone = (code: number | undefined) => code !== undefined && (code <= 7 || code === 13)

export function nearestResidentialFeature(site: Feature<Polygon | MultiPolygon>, features: Feature[]) {
  const [w, s, e, n] = bbox(site)
  const xy = localProjection([w, (s + n) / 2]).toXY
  const [width, top] = xy([e, n])
  const [, bottom] = xy([w, s])
  let nearestM = Infinity
  for (const f of features) {
    const geometry = f.geometry
    if (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon') continue
    const [west, south, east, north] = bbox(f)
    const [x1, y1] = xy([west, south])
    const [x2, y2] = xy([east, north])
    if (Math.hypot(Math.max(0, -x2, x1 - width), Math.max(0, bottom - y2, y1 - top)) > Math.min(maxSeparationM + 10, nearestM + 10)) continue
    const shape: Feature<Polygon | MultiPolygon> = { ...f, geometry }
    if (booleanIntersects(site, shape)) return 0
    nearestM = boundaryDistance(site, shape, nearestM)
  }
  return nearestM <= maxSeparationM ? nearestM : null
}

type Separation = NonNullable<Evaluation['separation']>
export function residenceSeparation(site: Feature<Polygon>, minimumM: number, evidence: Pick<Evidence, 'zoning' | 'power' | 'planning'>): Separation {
  const osm = nearestResidentialFeature(site, evidence.power.assets.features.filter(f => residentialBuildings.has(String(f.properties.building))))
  const a29 = nearestResidentialFeature(site, evidence.zoning.features.features.filter(f => isResidentialZone(zoningProperties(f.properties).code)))
  const a55 = evidence.planning?.state === 'ready' ? evidence.planning.residentialZoneM : undefined
  const zoning = Math.min(a29 ?? Infinity, a55 ?? Infinity)
  const nearest = Math.min(osm ?? Infinity, zoning)
  if (!Number.isFinite(nearest)) return { minimumM, nearestM: null, verdict: 'unknown' }
  return { minimumM, nearestM: nearest, source: osm === nearest ? 'osm' : 'zoning', verdict: nearest < minimumM ? 'fail' : 'pass' }
}

export function separationValue(result: Separation, lang: Lang) {
  const status = result.verdict === 'unknown' ? unknownAnswer : result.verdict === 'fail' ? text('基準未達', 'Below minimum') : text('地図上は基準を満たす', 'Meets minimum on map')
  const basis = result.source === 'osm' ? text('OSMの住宅建物', 'OSM residential buildings') : text('住居系用途地域', 'Residential zoning')
  return [status[lang], result.nearestM !== null && `${text('約', 'Approx. ')[lang]}${result.nearestM.toFixed(1)} m (${basis[lang]})`,
    `${text('基準', 'Minimum')[lang]} ${result.minimumM} m`].filter(Boolean).join(' · ')
}
