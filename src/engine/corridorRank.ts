import { SCREENING } from '../config'
import type { HazardKey } from '../types'
import { zoningClass, type Candidate } from './corridor'

// Sales-screening assumptions, not siting standards. Missing evidence earns no points.
export const PROPOSAL = {
  weights: { railway: 17, vacancy: 17, hazards: 20, power: 15, homes: 10, road: 6, area: 10, zoning: 5, photo: 0 },
  openWeights: { railway: 0, vacancy: 22, hazards: 20, power: 15, homes: 10, road: 6, area: 10, zoning: 5, photo: 12 },
  shortlist: 15, maximum: 50, receivingKw: 1900, minClearM2: 1000, homesM: 100, roadM: 30, roadWidthM: 4, gridKm: 5,
  parkingMajority: .5, lotContainment: .995, lotSnapShare: .8, preferredAreaM2: [2000, 20000],
  materialInundationDepthM: SCREENING.materialInundationDepthM, materialHazardFraction: SCREENING.materialHazardFraction,
  liquefactionPl: 5, severeLiquefactionPl: 15, attachedParkingM: 30, largeBuildingM2: 3000,
} as const
export type RankKey = keyof typeof PROPOSAL.weights
export type HazardCode = HazardKey | 'liquefaction'
export type HazardFact = { id: HazardCode; known: number; affected: number | null; material: number | null; severe: boolean | null }
export type Constraint = HazardCode | 'residentialZoning' | 'trafficOnly' | 'publicPlan'
export type RankEvidence = {
  currentUse: 'open' | 'parking' | 'built' | 'unknown'; mostlyTraffic: boolean | null; clearM2: number | null
  hazards: (HazardFact | null)[]; voltageMatches: boolean | null; routeKm: number | null
  homesM: number | null; roadM: number | null; roadWidthM: number | null; registryMatched: boolean
  terrainKnown: boolean; residentialRestricted?: boolean
}

export function reuseTier(land: NonNullable<Candidate['openLand']>) {
  const { type, aerial, attachedParking } = land
  if (land.freightYard) return 7
  if (aerial.suggestsStorage) return 6
  if (attachedParking) return 5
  if (type === 'parking' || aerial.suggestsInUse) return 4
  if (type === 'farmland') return 2
  if (type === 'brownfield' || (type === 'plain' || type === 'greenfield') && aerial.suggestsBare && aerial.suggestsStructures === false) return 0
  if (type === 'grass' || type === 'greenfield' || type === 'plain' && (aerial.shares?.vegetation ?? 0) >= .5 && aerial.suggestsStructures === false) return 1
  return 3
}

export const compareReuse = (a: Candidate, b: Candidate) => a.openLand && b.openLand ? reuseTier(a.openLand) - reuseTier(b.openLand) : 0

export function scanConstraints(candidate: Candidate): Constraint[] {
  const reasons: Constraint[] = []
  if (candidate.reason === 'residentialZoning') reasons.push('residentialZoning')
  if (candidate.publicPlans?.length) reasons.push('publicPlan')
  return reasons
}

export const weightsFor = (candidate: Candidate) => candidate.openLand ? PROPOSAL.openWeights : PROPOSAL.weights
function openPoints(candidate: Candidate) {
  const land = candidate.openLand
  if (!land) return null
  const [small, large] = PROPOSAL.preferredAreaM2
  const m2 = candidate.areaM2
  const { aerial } = land
  const tier = reuseTier(land)
  return { vacancy: [22, 14, 8][tier] ?? 0, area: m2 < PROPOSAL.minClearM2 ? 0 : m2 >= small && m2 <= large ? 10 : 4,
    photo: tier < 4 && aerial.suggestsStructures === false && aerial.shares
      ? Math.round(PROPOSAL.openWeights.photo * (aerial.shares.bareSoil + aerial.shares.gravelLike + aerial.shares.vegetation * .5)) : 0 }
}

export function proposalRank(candidate: Candidate, facts: RankEvidence) {
  const { gridKm, homesM, roadM, roadWidthM, minClearM2 } = PROPOSAL
  const weights = weightsFor(candidate)
  const open = openPoints(candidate)
  const { currentUse, mostlyTraffic, clearM2, hazards, voltageMatches, routeKm, registryMatched, terrainKnown } = facts
  const zone = candidate.zone === null ? 'unknown' : zoningClass(candidate.zone)
  const constrainedHazards = hazards.flatMap(hazard => hazard && (hazard.severe || (hazard.material ?? 0) >= PROPOSAL.materialHazardFraction) ? [hazard.id] : [])
  const constraints = new Set<Constraint>(scanConstraints(candidate))
  if (zone === 'residential' || facts.residentialRestricted) constraints.add('residentialZoning')
  if (mostlyTraffic) constraints.add('trafficOnly')
  for (const id of constrainedHazards) constraints.add(id)
  const hazardPoints = hazards.reduce((sum, hazard) => sum + (hazard && !hazard.severe && hazard.affected !== null ? Math.max(0, hazard.known - hazard.affected) : 0), 0)
  const points: Record<RankKey, number> = {
    railway: candidate.source === 'railway' ? weights.railway : 0,
    vacancy: open?.vacancy ?? (currentUse === 'open' && mostlyTraffic === false ? weights.vacancy : 0),
    hazards: Math.round(Math.min(constrainedHazards.length ? weights.hazards / 2 : weights.hazards,
      weights.hazards * hazardPoints / Math.max(1, hazards.length))),
    power: voltageMatches && routeKm !== null && routeKm <= gridKm ? weights.power : 0,
    homes: facts.homesM !== null && facts.homesM >= homesM ? weights.homes : 0,
    road: facts.roadM !== null && facts.roadM <= roadM ? facts.roadWidthM === null ? weights.road / 2
      : facts.roadWidthM >= roadWidthM ? weights.road : 0 : 0,
    area: open?.area ?? (mostlyTraffic === false && clearM2 !== null && clearM2 >= minClearM2 ? weights.area : 0),
    zoning: zone === 'eligible' ? weights.zoning : 0,
    photo: open?.photo ?? 0,
  }
  const checks = [
    ...hazards.map(hazard => hazard?.known ?? 0), zone !== 'unknown', currentUse !== 'unknown', mostlyTraffic !== null,
    clearM2 !== null, voltageMatches !== null, routeKm !== null, facts.homesM !== null, facts.roadM !== null,
    facts.roadWidthM !== null, registryMatched, terrainKnown, candidate.elevated !== null,
    false, false, false, false, // Owner/availability, actual usable land, grid capacity, access rights.
  ]
  const confidence = Math.round(checks.reduce<number>((sum, known) => sum + Number(known), 0) * 100 / checks.length)
  return { points, score: Object.values(points).reduce((sum, n) => sum + n, 0), confidence, constraints: [...constraints] }
}

export function shortlistOrder(a: Candidate, b: Candidate) {
  const eligibility = (candidate: Candidate) => candidate.zone !== null && zoningClass(candidate.zone) === 'residential'
    || !!(candidate.flood && candidate.flood.lower >= SCREENING.severeDepthM) ? 2 : candidate.rating === 'promising' ? 0 : 1
  const preliminary = (candidate: Candidate) => {
    const points = openPoints(candidate)
    return points ? points.vacancy + points.area + points.photo : 0
  }
  const aRisk = eligibility(a), bRisk = eligibility(b)
  return a.openLand && b.openLand
    ? compareReuse(a, b) || Number(!!scanConstraints(a).length) - Number(!!scanConstraints(b).length)
      || Number(aRisk === 2) - Number(bRisk === 2) || preliminary(b) - preliminary(a) || aRisk - bRisk || a.id - b.id
    : aRisk - bRisk || b.areaM2 - a.areaM2 || a.id - b.id
}
