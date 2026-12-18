import { describe, expect, it, vi } from 'vitest'
import { parseLotQuery, type RegistryLot } from './lotSearch'
import { registryRange, searchTiles } from './lotTiles'

// Shaped like the bundled cells of 板野町 (registry map 2026, AIGID conversion): same numbers in several 字.
const lot = (aza: string, azaCode: string, number: string, x: number): RegistryLot => ({
  type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[x, 34.1389], [x + .0002, 34.1389], [x + .0002, 34.1391], [x, 34.1391], [x, 34.1389]]] },
  properties: { 市区町村コード: '36404', 市区町村名: '板野郡板野町', 大字コード: '004', 大字名: '大寺', 丁目コード: '000', 小字コード: azaCode, 小字名: aza, 予備コード: '00', 地番: number, 精度区分: '乙一', 出典: 'test|https://example.org' },
})
const bundle = [
  ...['84-1', '84-2', '85-1', '85-2'].map((n, i) => lot('字郡頭', '0011', n, 134.462 + i * .0002)),
  ...['84-1', '85-1'].map((n, i) => lot('字大向', '0003', n, 134.471 + i * .0002)),
]

describe('lot search with bundled registry cells', () => {
  it('retries only transient archive reads and respects cancellation', async()=>{
    const abort=new AbortController()
    const read=vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce('ok')
    expect(await registryRange(read,abort.signal)).toBe('ok')
    expect(read).toHaveBeenCalledTimes(2)
    for(const status of [404,503]){
      const fail=vi.fn().mockRejectedValue(new Error('Bad response code: '+status))
      await expect(registryRange(fail,abort.signal)).rejects.toThrow(String(status))
      expect(fail).toHaveBeenCalledTimes(status===503?2:1)
    }
    const cancelled=vi.fn(async()=>{abort.abort();throw new TypeError('Cancelled')})
    await expect(registryRange(cancelled,abort.signal)).rejects.toMatchObject({name:'AbortError'})
    expect(cancelled).toHaveBeenCalledTimes(1)
  })
  it('does not return even bundled matches after cancellation',async()=>{
    const abort=new AbortController()
    const result=await searchTiles([134.464264,34.138615],1800,parseLotQuery('徳島県板野郡板野町大寺字郡頭84-1'),abort.signal,()=>{},async()=>{
      abort.abort()
      return bundle
    })
    expect(result).toMatchObject({ok:false,error:'cancelled'})
  })
  it('finds all four lots of 大寺字郡頭 without reading the registry tiles', async () => {
    const loader = vi.fn(async () => bundle)
    const result = await searchTiles([134.464264, 34.138615], 1800, parseLotQuery('徳島県板野郡板野町大寺字郡頭84-1,84-2,85-1,85-2'), new AbortController().signal, () => {}, loader)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.matches.map(f => f.properties.地番).sort()).toEqual(['84-1', '84-2', '85-1', '85-2'])
    expect(result.matches.every(f => f.properties.小字名 === '字郡頭')).toBe(true)
    expect(result.missing).toEqual([])
    expect(result.suggestions.map(f => f.properties.小字名)).toEqual(['字大向', '字大向'])
    const [bounds] = loader.mock.calls[0] as unknown as [number[]]
    expect(bounds[0]).toBeLessThan(134.462)
    expect(bounds[2]).toBeGreaterThan(134.471)
  })
  it('flags a number typed without its 字 when several 字 have it', async () => {
    const result = await searchTiles([134.464264, 34.138615], 1800, parseLotQuery('徳島県板野郡板野町大寺84-1'), new AbortController().signal, () => {}, async () => bundle)
    expect(result.ok && result.ambiguous).toEqual(['84-1'])
  })
})
