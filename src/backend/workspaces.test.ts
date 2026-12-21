import { expect, it } from 'vitest'
import { workspaceSettings } from './workspaces'

const profile = { id: 'demo-profile', name: 'Demo profile', locations: ['23'], checks: [], minMw: 2 }
const csv = '候補地名,所在地\n候補地,サンプル所在地\n'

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
  })
})

it('ignores malformed fields without discarding valid settings', () => {
  expect(workspaceSettings(null)).toEqual({})
  expect(workspaceSettings({
    focus: { center: ['137', 86], zoom: Infinity },
    tools: 'bulk',
    corridor: { region: 'shizuoka', line: 'chuo' },
    seed: { candidatesCsv: '候'.repeat(350000), requirementProfiles: [{ ...profile, id: '' }] },
    note: 'Read this first',
  })).toEqual({ note: 'Read this first' })
  expect(workspaceSettings({ focus: { center: [0, 0], zoom: 23 }, corridor: { region: 'nagoya', line: 'draw' } })).toEqual({})
})
