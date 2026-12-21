import { describe, expect, it } from 'vitest'
import { DEFAULTS } from '../config'
import { text, type InquiryRecord, type SavedSite } from '../types'
import { evaluate } from './evaluate'
import { rectangle } from './geometry'
import { boundaryRecords } from './inquiryAnswers'
import { emptyRecord } from './inquiries'
import { summarizeRaster, summarizeTerrain } from './raster'
import { isProfile, matchMatrix, matchRequirements, powerDeadline, topPairs, type Profile } from './requirements'

const today = '2028-01-31'
const polygon = rectangle([140.13, 35.8], 300, 240)
const outside = summarizeRaster([{ status: 'outside' }], true)
const site = { id: 'sample', polygon, name: text('試験区画', 'Fixture parcel'), location: text('千葉県', 'Chiba') }
const evaluation = evaluate(polygon, DEFAULTS, {
  sampledAt: today, power: { assets: { type: 'FeatureCollection', features: [] }, state: 'unavailable', retrievedAt: '' },
  hazards: { flood: outside, surge: outside, tsunami: outside, debris: outside, steep: outside, landslip: outside },
  terrain: summarizeTerrain([], 10), zoning: { features: { type: 'FeatureCollection', features: [] }, retrievedAt: '', vintage: '', source: '' },
})
const candidate: SavedSite = { site, savedAt: today, assumptions: { ...DEFAULTS, powerFactor: 0.9 }, evaluation }
const profile: Profile = { id: 'profile', name: 'Test profile', locations: [], checks: [] }
const utility = (changes: Partial<InquiryRecord>) => ({ ...emptyRecord(), status: 'answered' as const, ...changes })
const run = (saved: SavedSite, criteria: Partial<Profile>) => matchRequirements(saved, { ...profile, ...criteria }, today)

describe('saved candidate and profile matching', () => {
  it('does not pass on layout MW, requested dates, missing values or replies for old boundaries', () => {
    const saved = { ...candidate, assumptions: { ...candidate.assumptions, targetMw: 12, targetStated: true, supplyDate: today },
      inquiries: { utility: utility({ capacityKva: '8000', energizationDate: today, beforeBoundary: true }) } }
    const match = run(saved, { minMw: 1, powerMonths: 12, fiberGbps: 100, fiberRoutes: 2, powerLines: 2, residenceM: 50 })
    expect(match).toMatchObject({ status: 'unknown', unknowns: 6, fails: 0 })
    expect(match.criteria.every(item => item.status === 'unknown')).toBe(true)
    expect(isProfile(profile)).toBe(false)
  })

  it('uses inclusive MW bounds, and converts recorded kVA only with the disclosed assumed factor', () => {
    const saved = { ...candidate, inquiries: { utility: utility({ capacityKva: '10000' }) } }
    expect(run(saved, { minMw: 9, maxMw: 9 }).criteria[0]).toMatchObject({ status: 'pass', reason: { en: expect.stringContaining('assumed power factor 0.9') } })
    expect(run(saved, { minMw: 9.01 }).status).toBe('fail')
    expect(run(saved, { maxMw: 8.99 }).status).toBe('fail')
    expect(run({ ...saved, matchFacts: { powerMw: 0 } }, { minMw: 1 }).status).toBe('fail')
    expect(run({ ...saved, inquiries: { utility: utility({ capacityKva: ' ' }) } }, { maxMw: 1 }).status).toBe('unknown')
    expect(isProfile({ ...profile, minMw: 10, maxMw: 9 })).toBe(false)
  })

  it('clamps the inclusive date window at month-end and rejects invalid or unconfirmed dates', () => {
    expect(powerDeadline(today, 1)).toBe('2028-02-29')
    expect(powerDeadline('2028-02-29', 12)).toBe('2029-02-28')
    for (const [energizationDate, status] of [['2028-02-29', 'pass'], ['2028-03-01', 'fail'], ['2028-02-30', 'unknown'], ['', 'unknown']]) {
      expect(run({ ...candidate, inquiries: { utility: utility({ energizationDate }) } }, { powerMonths: 1 }).status).toBe(status)
    }
    expect(run({ ...candidate, inquiries: { utility: utility({ energizationDate: today, status: 'asked' }) } }, { powerMonths: 0 }).status).toBe('unknown')
  })

  it('uses actual geographic areas and only passes a required check with current affirmative evidence', () => {
    expect(run(candidate, { locations: ['kanto', '27'] }).status).toBe('pass')
    expect(run(candidate, { locations: ['kinki'] }).status).toBe('fail')
    expect(run({ ...candidate, site: { ...site, location: text('不明', 'Unknown') } }, { locations: ['kanto'] }).status).toBe('unknown')
    const answered = { ...candidate, inquiries: { planning: utility({ answer: 'Test reply', outcome: 'ok' }), lots: { ...emptyRecord(), registryChecked: true } } }
    expect(run(answered, { checks: ['planning', 'lots'] }).status).toBe('pass')
    const revised = { ...site, polygon: rectangle([140.13, 35.8], 300, 200) }
    expect(run({ ...answered, site: revised, inquiries: boundaryRecords(answered, revised) }, { checks: ['planning', 'lots'] }).unknowns).toBe(2)
    expect(run({ ...candidate, inquiries: { planning: utility({ answer: 'Test reply', outcome: 'conditional' }) } }, { checks: ['planning'] }).status).toBe('unknown')
  })

  it('only treats incomplete flood coverage as decisive when the sampled class already exceeds the limit', () => {
    const matchFlood = (floodDepth: SavedSite['evaluation']['floodDepth'], floodLimit: number | null) =>
      run({ ...candidate, evaluation: { ...evaluation, floodDepth } }, { floodLimit }).status
    expect(run(candidate, { floodLimit: 0 }).status).toBe('pass')
    expect(matchFlood({ lower: 0, upper: 0, complete: false }, 0)).toBe('unknown')
    expect(matchFlood({ lower: 3, upper: 5, complete: false }, 3)).toBe('fail')
    expect(matchFlood({ lower: 0.5, upper: 3, complete: true }, 1)).toBe('unknown')
    expect(matchFlood({ lower: 0.5, upper: 3, complete: true }, 3)).toBe('pass')
    expect(matchFlood({ lower: 20, upper: null, complete: true }, 20)).toBe('fail')
  })

  it('ranks fewer fails before fewer unknowns, with a shortlist of three pairs', () => {
    const candidates = [
      { ...candidate, site: { ...site, id: 'fail' }, matchFacts: { fiberGbps: 10, residenceM: 100 } },
      { ...candidate, site: { ...site, id: 'two-unknown' } },
      { ...candidate, site: { ...site, id: 'one-unknown' }, matchFacts: { fiberGbps: 100 } },
      { ...candidate, site: { ...site, id: 'pass' }, matchFacts: { fiberGbps: 100, residenceM: 100 } },
    ]
    const matrix = matchMatrix(candidates, [{ ...profile, fiberGbps: 100, residenceM: 100 }], today)
    expect(topPairs(matrix).map(pair => pair.candidate.site.id)).toEqual(['pass', 'one-unknown', 'two-unknown'])
  })
})
