import { describe, expect, it } from 'vitest'
import { featureCollection } from '@turf/turf'
import { parseBulkInput } from './bulkImport'
import { answerAge } from './powerAnswer'
import { residenceSeparation } from './residenceSeparation'
import { rectangle } from './geometry'
import type { Evidence } from '../types'

const today = '2026-12-21'
const address = '徳島県板野郡板野町大寺字郡頭'

describe('bulk candidate input', () => {
  it('reads BOM-prefixed CSV with quoted commas, escaped quotes and multiline notes', () => {
    const input = `\ufeff候補地名,住所,地番,回答容量（ｋＷ）,回答日,備考\r\n"候補地, A",${address},８４－１,"２,５００",２０２６／６／８,"１行目 ""引用""\r\n２行目"`
    const result = parseBulkInput(input, today)
    expect(result.rows).toMatchObject([{ line: 2, name: '候補地, A', address, lot: '８４－１',
      powerAnswer: { capacityKw: 2500, answeredOn: '2026-06-08' }, notes: '１行目 "引用"\n２行目', issues: [] }])
  })

  it('reads TSV with loose headers, a column unit and explicit units overriding it', () => {
    const input = `Location\tOffered_capacity (MW)\t最短受電時期\t回線数\t電柱番号（2回線目）\n${address}84-1\t２．５\t２０２７年４月\t２回線\tB-7\n${address}84-2\t2500 kW`
    const [first, second] = parseBulkInput(input, today).rows
    expect(first).toMatchObject({ powerAnswer: { capacityKw: 2500, energizationDate: '2027-04', lines: 2 }, poleNumbers: { line2: 'B-7' }, issues: [] })
    expect(second).toMatchObject({ powerAnswer: { capacityKw: 2500 }, issues: [] })
  })

  it('reads plain PDF lines, inline labels, and visible column boundaries without inventing missing fields', () => {
    const result = parseBulkInput([
      `${address}84-1 ２．５ＭＷ 2027-04 現地確認`,
      `${address}84-2 | 容量：４０００ kW | 回答日：２０２６年１０月８日 | 回線数：２ | 電柱番号１：A-1`,
      `${address}85-1  ２０００ kW  2027-06`,
      `${address}85-2`,
    ].join('\n'), today)
    expect(result.rows).toMatchObject([
      { address: `${address}84-1`, notes: '現地確認', powerAnswer: { capacityKw: 2500, energizationDate: '2027-04' }, issues: [] },
      { address: `${address}84-2`, powerAnswer: { capacityKw: 4000, answeredOn: '2026-10-08', lines: 2 }, poleNumbers: { line1: 'A-1' }, issues: [] },
      { address: `${address}85-1`, powerAnswer: { capacityKw: 2000, energizationDate: '2027-06' }, issues: [] },
      { address: `${address}85-2`, powerAnswer: undefined, issues: [] },
    ])
  })

  it('keeps incorrect rows for preview and does not silently accept extra columns', () => {
    const { rows } = parseBulkInput(`Address,Capacity,Answer date,Lines,Pole 2\n,2 kVA,2026-02-29,3,x,extra\n${address}84-1,2 MW,2027-01-01,1,x\n${address}84-2,"missing`, today)
    expect(rows.map(row => row.issues)).toEqual([
      ['location', 'columns', 'capacity', 'answered', 'lines'], ['futureAnswer', 'pole2'], ['quoting', 'capacity'],
    ])
    expect(parseBulkInput('Name,Capacity\n候補地,2500', today).issue).toBe('header')
  })
  it('accepts a location-only pasted column and a file with extra header names', () => {
    expect(parseBulkInput(`地番\n${address}84-1`, today).rows).toMatchObject([{ line: 2, lot: `${address}84-1`, issues: [] }])
    expect(parseBulkInput(`住所,任意列\n${address}84-1,x`, today, 'csv').rows).toMatchObject([{ line: 2, address: `${address}84-1`, issues: [] }])
  })
})

describe('utility answer age', () => {
  it('flags strictly after the cutoff, including a month-end anniversary, and supports other cutoffs', () => {
    expect(answerAge('2026-01-31', 1, '2026-02-28')).toEqual({ months: 1, stale: false })
    expect(answerAge('2026-01-31', 1, '2026-03-01')).toEqual({ months: 1, stale: true })
    expect(answerAge('2026-06-21', undefined, today)).toEqual({ months: 6, stale: false })
    expect(answerAge('2026-06-20', undefined, today)).toEqual({ months: 6, stale: true })
    expect(answerAge('2026-06-20', 7, today).stale).toBe(false)
  })

  it('does not assign an age to a missing, invalid or future answer date', () => {
    for (const date of [undefined, '2026-02-30', '2026-12-22']) {
      expect(answerAge(date, 6, today)).toEqual({ months: null, stale: false })
    }
  })
})

describe('residential separation', () => {
  const site = rectangle([140, 35], 100, 100)
  const evidence: Pick<Evidence, 'zoning' | 'power'> = {
    zoning: { features: featureCollection([]), source: '', retrievedAt: '', vintage: '' },
    power: { assets: featureCollection([]), state: 'unavailable', retrievedAt: '' },
  }
  it('keeps missing data and unclassified buildings unknown rather than zero or a pass', () => {
    expect(residenceSeparation(site, 50, evidence)).toMatchObject({ minimumM: 50, nearestM: null, verdict: 'unknown' })
    const building = { ...site, properties: { building: 'yes' } }
    expect(residenceSeparation(site, 50, { ...evidence, power: { ...evidence.power, assets: featureCollection([building]) } }).verdict).toBe('unknown')
  })

  it('measures the boundary rather than the centroid and uses the nearer residential evidence', () => {
    const zone = { ...rectangle([140.002, 35], 60, 100), properties: { A29_004: 5 } }
    const zoning = { ...evidence.zoning, features: featureCollection([zone]) }
    expect(residenceSeparation(site, 50, { ...evidence, zoning })).toMatchObject({ source: 'zoning', verdict: 'pass' })
    const house = { ...rectangle([140, 35], 20, 30), properties: { building: 'house' } }
    expect(residenceSeparation(site, 50, { zoning, power: { ...evidence.power, assets: featureCollection([house]) } })).toMatchObject({
      source: 'osm', nearestM: 0, verdict: 'fail',
    })
  })
})
