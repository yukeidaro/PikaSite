import { profileKeys, profilePrefix, projectRead, projectWrite } from './backend/cloudStore'
import { isProfile, type Profile } from './engine/requirements'

export function readProfiles() {
  const profiles: Profile[] = []
  let error = false
  let keys
  try { keys = profileKeys() }
  catch { return { profiles, error: true } }
  for (const key of keys) {
    try {
      const raw = projectRead(key, localStorage)
      if (raw === null) continue
      const value: unknown = JSON.parse(raw)
      if (isProfile(value) && key === profilePrefix + value.id) profiles.push(value)
      else error = true
    } catch { error = true }
  }
  return { profiles, error }
}

export function writeProfile(id: string, value: Profile | null, createOnly = false) {
  projectWrite(profilePrefix + id, value && JSON.stringify(value), localStorage, createOnly)
}
