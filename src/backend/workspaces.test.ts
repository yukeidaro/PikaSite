import { expect, it } from 'vitest'
import { workspaceSettings } from './workspaces'

const profile = { id: 'demo-profile', name: 'Demo profile', locations: ['23'], checks: [], minMw: 2 }
const csv = '候補地名,所在地\n候補地,サンプル所在地\n'
const disclosure = { mode: 'full', previewTopN: 3 }

it('preserves ordered unique tools and validates seed profiles with the matching rules', () => {
  expect(workspaceSettings({
    focus: { center: [137.734, 34.703], zoom: 13 },
    tools: ['corridor', 'bulk', 'not-a-tool', 'corridor', 'matching'],
    corridor: { region: 'nagoya', line: 'chuo' },
    seed: { candidatesCsv: csv, requirementProfiles: [profile, { ...profile, maxMw: 1 }] },
    note: ' Demo note ',
    unexpected: true,
  })).toEqual({
    focus: { center: [137.734, 34.703], zoom: 13 },
    tools: ['corridor', 'bulk', 'matching'],
    corridor: { region: 'nagoya', line: 'chuo' },
    seed: { candidatesCsv: csv, requirementProfiles: [profile] },
    note: 'Demo note',
    disclosure,
  })
})

it('ignores malformed fields without discarding valid settings', () => {
  expect(workspaceSettings(null)).toEqual({ disclosure })
  expect(workspaceSettings({
    focus: { center: ['137', 86], zoom: Infinity },
    tools: 'bulk',
    corridor: { region: 'shizuoka', line: 'chuo' },
    seed: { candidatesCsv: '候'.repeat(350000), requirementProfiles: [{ ...profile, id: '' }] },
    note: 'Read this first',
  })).toEqual({ note: 'Read this first', disclosure })
  expect(workspaceSettings({ focus: { center: [0, 0], zoom: 23 }, corridor: { region: 'nagoya', line: 'draw' } })).toEqual({ disclosure })
})

it('accepts preview at both limits and keeps it restricted when its count is malformed', () => {
  for (const count of [0, 20]) {
    expect(workspaceSettings({ disclosure: { mode: 'preview', previewTopN: count } }).disclosure).toEqual({ mode: 'preview', previewTopN: count })
  }
  for (const count of [-1, 21, 1.5, '3', Infinity, undefined]) {
    expect(workspaceSettings({ disclosure: { mode: 'preview', previewTopN: count } }).disclosure).toEqual({ mode: 'preview', previewTopN: 3 })
  }
  expect(workspaceSettings({ disclosure: { mode: 'other', previewTopN: 3 } }).disclosure).toEqual(disclosure)
})
