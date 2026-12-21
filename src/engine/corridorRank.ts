import { SCREENING } from '../config'
import { zoningClass, type Candidate } from './corridor'

// Sales-screening assumptions, not siting standards. Missing evidence earns no points.
export const PROPOSAL = {
  weights: { railway: 17, vacancy: 17, hazards: 20, power: 15, homes: 10, road: 6, area: 10, zoning: 5 },
  shortlist: 15, maximum: 50, receivingKw: 1900, minClearM2: 1000, homesM: 100, roadM: 30, roadWidthM: 4, gridKm: 5,
  parkingMajority: .5, lotContainment: .995, lotSnapShare: .8,
} as const
export type RankKey = keyof typeof PROPOSAL.weights
export type HazardFact = { known: number; affected: number; severe: boolean }
export type RankEvidence = {
  currentUse: 'open' | 'built' | 'unknown'; mostlyTraffic: boolean | null; clearM2: number | null
  hazards: (HazardFact | null)[]; voltageMatches: boolean | null; routeKm: number | null
  homesM: number | null; roadM: number | null; roadWidthM: number | null; registryMatched: boolean
  terrainKnown: boolean
}

export function proposalRank(candidate: Candidate, facts: RankEvidence) {
  const { weights, gridKm, homesM, roadM, roadWidthM, minClearM2 } = PROPOSAL
  const { currentUse, mostlyTraffic, clearM2, hazards, voltageMatches, routeKm, registryMatched, terrainKnown } = facts
  const zone = candidate.zone === null ? 'unknown' : zoningClass(candidate.zone)
  const hazardPoints = hazards.reduce((sum, hazard) => sum + (hazard && !hazard.severe && !hazard.affected ? hazard.known : 0), 0)
  const points: Record<RankKey, number> = {
    railway: candidate.source === 'railway' ? weights.railway : 0,
    vacancy: currentUse === 'open' && mostlyTraffic === false ? weights.vacancy : 0,
    hazards: candidate.flood && candidate.flood.lower >= SCREENING.severeDepthM ? 0 : Math.round(weights.hazards * hazardPoints / hazards.length),
    power: voltageMatches && routeKm !== null && routeKm <= gridKm ? weights.power : 0,
    homes: facts.homesM !== null && facts.homesM >= homesM ? weights.homes : 0,
    road: facts.roadM !== null && facts.roadM <= roadM ? facts.roadWidthM === null ? weights.road / 2
      : facts.roadWidthM >= roadWidthM ? weights.road : 0 : 0,
    area: mostlyTraffic === false && clearM2 !== null && clearM2 >= minClearM2 ? weights.area : 0,
    zoning: zone === 'eligible' ? weights.zoning : 0,
  }
  const checks = [
    ...hazards.map(hazard => hazard?.known ?? 0), zone !== 'unknown', currentUse !== 'unknown', mostlyTraffic !== null,
    clearM2 !== null, voltageMatches !== null, routeKm !== null, facts.homesM !== null, facts.roadM !== null,
    facts.roadWidthM !== null, registryMatched, terrainKnown, candidate.elevated !== null,
    false, false, false, false, // Owner/availability, actual usable land, grid capacity, access rights.
  ]
  const confidence = Math.round(checks.reduce<number>((sum, known) => sum + Number(known), 0) * 100 / checks.length)
  const adverse = Number(zone === 'residential' || !!(candidate.flood && candidate.flood.lower >= SCREENING.severeDepthM)
    || mostlyTraffic === true || hazards.some(hazard => hazard?.severe))
  return { points, score: Object.values(points).reduce((sum, n) => sum + n, 0), confidence, adverse }
}

export function shortlistOrder(a: Candidate, b: Candidate) {
  const eligibility = (candidate: Candidate) => candidate.zone !== null && zoningClass(candidate.zone) === 'residential'
    || !!(candidate.flood && candidate.flood.lower >= SCREENING.severeDepthM) ? 2 : candidate.rating === 'promising' ? 0 : 1
  return eligibility(a) - eligibility(b) || b.areaM2 - a.areaM2 || a.id - b.id
}
