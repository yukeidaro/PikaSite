import { afterEach, expect, it, vi } from 'vitest'
import { profilePrefix, startCloud } from './backend/cloudStore'
import type { Profile } from './engine/requirements'
import { readProfiles, writeProfile } from './requirementStorage'

const { withClient } = vi.hoisted(() => ({ withClient: vi.fn() }))
vi.mock('./backend/client', () => ({ withClient }))

function storage() {
  const data = new Map<string, string>()
  return {
    get length() { return data.size },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  }
}
const profile: Profile = { id: 'local', name: 'Local requirement', locations: ['kanto'], checks: [], powerMonths: 12 }
const remote = { ...profile, id: 'remote', name: 'Remote requirement' }
afterEach(() => { withClient.mockReset(); vi.unstubAllGlobals() })

it('round-trips local profiles and deletes one without losing another', () => {
  vi.stubGlobal('localStorage', storage())
  writeProfile(profile.id, profile)
  writeProfile(remote.id, remote)
  writeProfile(profile.id, { ...profile, powerMonths: 24 })
  expect(readProfiles()).toMatchObject({ profiles: [{ id: profile.id, powerMonths: 24 }, remote], error: false })
  writeProfile(remote.id, null)
  expect(readProfiles()).toMatchObject({ profiles: [{ id: profile.id }], error: false })
})

it('imports signed-out profiles and syncs independent account rows and deletion through the project store', async () => {
  type Row = { key: string; updated_at: string; payload: { value: string | null } }
  const table = new Map<string, Row>([[profilePrefix + remote.id, {
    key: profilePrefix + remote.id, updated_at: '2026-01-01T00:00:00Z', payload: { value: JSON.stringify(remote) },
  }]])
  const refresh = vi.fn()
  const upsert = (row: Row) => ({ select: async () => {
    table.set(row.key, row)
    return { data: [{ key: row.key }], error: null }
  } })
  const chain = { range: async () => ({ data: [...table.values()], error: null }), order: () => chain, eq: () => chain }
  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { id: 'account-a' } } }, error: null }) },
    from: () => ({
      select: () => chain,
      insert: upsert,
      update: (row: Row) => {
        const query = { ...upsert(row), eq: () => query }
        return query
      },
    }),
  }
  withClient.mockImplementation(async (run: (client: unknown) => Promise<void>) => {
    await run(client)
    return { ok: true }
  })
  const events = new EventTarget()
  vi.stubGlobal('localStorage', storage())
  vi.stubGlobal('sessionStorage', storage())
  vi.stubGlobal('window', events)
  writeProfile(profile.id, profile)
  const stop = startCloud('account-a', () => {}, refresh)
  try {
    await vi.waitFor(() => expect(table.get(profilePrefix + profile.id)?.payload.value).toBe(JSON.stringify(profile)))
    expect(refresh).toHaveBeenCalledWith(profilePrefix + remote.id)
    expect(readProfiles().profiles).toEqual(expect.arrayContaining([profile, remote]))
    writeProfile(remote.id, null)
    events.dispatchEvent(new Event('focus'))
    await vi.waitFor(() => expect(table.get(profilePrefix + remote.id)?.payload.value).toBeNull())
    expect(readProfiles().profiles).toEqual([profile])
  } finally { stop() }
  expect(readProfiles().profiles).toEqual([])
})
