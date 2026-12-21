import type { Position } from 'geojson'
import type { Rail } from './corridor'

export const corridorCities = ['hamamatsu', 'shizuoka', 'nagoya'] as const
export type CorridorCity = typeof corridorCities[number]
export type TrackChoice = Rail['properties']['line'] | 'draw'
export type ScanChoice = { city: CorridorCity; track: TrackChoice; regional: boolean; points: Position[] }
export const blankChoice: ScanChoice = { city: 'hamamatsu', track: 'shinkansen', regional: false, points: [] }
export const railOptions = (city: CorridorCity): TrackChoice[] => city === 'nagoya' ? ['shinkansen', 'main', 'chuo', 'draw'] : ['shinkansen', 'main', 'draw']
