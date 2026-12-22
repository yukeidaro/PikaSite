import { MAX_BULK_BYTES } from '../config'
import { corridorCities, railOptions, type ScanChoice } from '../engine/corridorOptions'
import { isProfile, type Profile } from '../engine/requirements'
import { isRecord } from '../validation'
import type { Text } from '../types'
import type { Disclosure } from './trials'

const tools = ['bulk', 'corridor', 'matching', 'envelope', 'faults', 'welcome'] as const
export type WorkspaceTool = typeof tools[number]
export type WorkspaceSettings = {
  focus?: { center: [number, number]; zoom: number }
  tools?: WorkspaceTool[]
  corridor?: { region: ScanChoice['city']; line: Exclude<ScanChoice['track'], 'draw'> }
  disclosure: Disclosure
  seed?: { candidatesCsv?: string; requirementProfiles?: Profile[] }
  note?: string
}
export type Workspace = { id: string; slug: string; name: Text; settings: WorkspaceSettings }

const shortText = (value: unknown, limit: number) => typeof value === 'string' && value.trim() && value.length <= limit ? value.trim() : undefined
const inRange = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max

export function workspaceSettings(value: unknown): WorkspaceSettings {
  const settings: WorkspaceSettings = { disclosure: { mode: 'full', previewTopN: 3 } }
  if (!isRecord(value)) return settings
  const { focus, corridor, disclosure, seed } = value
  if (isRecord(disclosure)) {
    if (disclosure.mode === 'full' || disclosure.mode === 'preview') settings.disclosure.mode = disclosure.mode
    if (inRange(disclosure.previewTopN, 0, 20) && Number.isInteger(disclosure.previewTopN)) settings.disclosure.previewTopN = disclosure.previewTopN
  }
  if (isRecord(focus) && Array.isArray(focus.center) && focus.center.length === 2) {
    const [lon, lat] = focus.center
    if (inRange(lon, -180, 180) && inRange(lat, -85, 85) && inRange(focus.zoom, 3, 19)) {
      settings.focus = { center: [lon, lat], zoom: focus.zoom }
    }
  }
  if (Array.isArray(value.tools)) {
    settings.tools = [...new Set(value.tools.filter((tool): tool is WorkspaceTool => tools.some(id => id === tool)))]
  }
  if (isRecord(corridor)) {
    const region = corridorCities.find(city => city === corridor.region)
    const line = region && railOptions(region).find(track => track !== 'draw' && track === corridor.line)
    if (region && line && line !== 'draw') settings.corridor = { region, line }
  }
  if (isRecord(seed)) {
    const csv = seed.candidatesCsv
    const candidatesCsv = shortText(csv, MAX_BULK_BYTES) && typeof csv === 'string'
      && new TextEncoder().encode(csv).length <= MAX_BULK_BYTES ? csv : undefined
    const profiles = Array.isArray(seed.requirementProfiles)
      ? seed.requirementProfiles.filter((profile): profile is Profile => isProfile(profile) && !!shortText(profile.id, 100))
      : []
    if (candidatesCsv || profiles.length) settings.seed = { candidatesCsv, requirementProfiles: profiles }
  }
  const note = shortText(value.note, 240)
  if (note) settings.note = note
  return settings
}

export function parseWorkspaces(rows: unknown[]): Workspace[] {
  return rows.flatMap(row => {
    if (!isRecord(row) || typeof row.id !== 'string' || typeof row.slug !== 'string' || !row.slug.trim() || !isRecord(row.name)) return []
    const ja = shortText(row.name.ja, 120), en = shortText(row.name.en, 120)
    if (!ja || !en) return []
    return [{ id: row.id, slug: row.slug, name: { ja, en }, settings: workspaceSettings(row.settings) }]
  })
}
