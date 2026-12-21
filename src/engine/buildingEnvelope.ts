import { area } from '@turf/turf'
import type { Assumptions, Evaluation } from '../types'

export function buildingEnvelope(
  { areaM2, envelopeLimits, fit }: Pick<Evaluation, 'areaM2' | 'envelopeLimits' | 'fit'>,
  { facilityType, floors }: Pick<Assumptions, 'facilityType' | 'floors'>,
) {
  const { coverage, far } = envelopeLimits ?? {}
  const hasHall = fit.features.features.some(f => f.properties.role === 'hall')
  const adminM2 = fit.features.features.reduce((sum, f) => sum + (f.properties.role === 'admin' ? area(f) : 0), 0)
  return {
    coverage, far,
    maxFootprintM2: coverage === undefined ? undefined : areaM2 * coverage / 100,
    maxFloorAreaM2: far === undefined ? undefined : areaM2 * far / 100,
    floors: hasHall ? facilityType === 'container' ? 1 : floors : undefined,
    floorAreaM2: hasHall ? fit.floorAreaM2 + adminM2 : undefined,
    buildingItMw: hasHall ? fit.rackPotentialMw : undefined,
  }
}
