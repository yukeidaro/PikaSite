import { useState } from 'react'
import type { WorkspaceSettings, WorkspaceTool } from '../backend/workspaces'
import { tr, type UiKey } from '../i18n'
import { writeProfile } from '../requirementStorage'
import { readSaved } from '../storage'
import type { Lang } from '../types'

const labels = {
  bulk: 'bulkImport', corridor: 'corridorScan', matching: 'requirementMatching',
  envelope: 'buildingEnvelope', faults: 'activeFault', welcome: 'welcomeZone',
} as const satisfies Record<WorkspaceTool, UiKey>

export default function WorkspaceTools({ settings, lang, canSeed, canOpenEnvelope, onTool, onSeed }: {
  settings: WorkspaceSettings; lang: Lang; canSeed: boolean; canOpenEnvelope: boolean
  onTool: (tool: WorkspaceTool) => void; onSeed: (csv: string) => void
}) {
  const [message, setMessage] = useState<'workspaceSeedProfiles' | 'workspaceSeedFailed'>()
  const { tools, note, seed } = settings
  const showSeed = canSeed && seed && message !== 'workspaceSeedProfiles'
  if (!tools?.length && !note && !showSeed && !message) return null
  function loadDemo() {
    if (!seed) return
    const saved = readSaved()
    if (saved.error || saved.sites.length) { setMessage('workspaceSeedFailed'); return }
    try {
      for (const profile of seed.requirementProfiles ?? []) writeProfile(profile.id, profile, true)
    } catch { setMessage('workspaceSeedFailed'); return }
    if (seed.candidatesCsv) onSeed(seed.candidatesCsv)
    else setMessage('workspaceSeedProfiles')
  }
  return <section className="workspace-tools" aria-labelledby="workspace-tools-heading">
    {note && <p className="small">{note}</p>}
    <h3 id="workspace-tools-heading">{tr('workspaceTools', lang)}</h3>
    <div>
      {tools?.map(tool => <button key={tool} className="button secondary small-button" disabled={tool === 'envelope' && !canOpenEnvelope} onClick={() => onTool(tool)}>{tr(labels[tool], lang)}</button>)}
      {showSeed && <button className="button secondary small-button" onClick={loadDemo}>{tr('workspaceSeed', lang)}</button>}
    </div>
    {message && <p role={message === 'workspaceSeedFailed' ? 'alert' : 'status'} className="small">{tr(message, lang)}</p>}
  </section>
}
