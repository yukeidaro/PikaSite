import { comparisonCells, comparisonCsv, energizationOf } from '../engine/comparison'
import { recordUsage } from '../backend/client'
import { downloadCsv } from '../engine/deliverable'
import { text } from '../types'
import { sitePlace } from '../engine/addressLots'
import { lazy, Suspense, useState, useEffect } from 'react'
import type { Lang, SavedSite } from '../types'
import { tr } from '../i18n'
import { Icon, Modal } from './ui'
import { jstDate } from '../format'
import { ASSUMPTION_FIELDS } from '../config'
import { hasRecordedUtilityValues } from '../engine/inquiryAnswers'

const RequirementMatching = lazy(() => import('./RequirementMatching'))

export function Comparison({ saved, onOpen, onRemove, onMatchFacts, onClose, lang, initialMatching = false }: { saved: SavedSite[]; onOpen: (site: SavedSite) => void; onRemove: (id: string) => void; onMatchFacts: (site: SavedSite) => boolean; onClose: () => void; lang: Lang; initialMatching?: boolean }) {
  const [exported, setExported] = useState(0)
  const [matching, setMatching] = useState(initialMatching)
  useEffect(() => {
    if (!exported) return
    const timeout = setTimeout(() => setExported(0),3600)
    return () => clearTimeout(timeout)
  },[exported])
  const [sort, setSort] = useState('score')
  const ordered = [...saved].sort((a, b) => sort === 'score' ? b.evaluation.score - a.evaluation.score : sort === 'capacity' ? b.evaluation.fit.itMw - a.evaluation.fit.itMw : sort === 'energization' ? (energizationOf(a) || '9999').localeCompare(energizationOf(b) || '9999') : b.savedAt.localeCompare(a.savedAt))
  const moduleSpec = (s: SavedSite) => s.assumptions.facilityType === 'container' ? s.assumptions.modules.find(m => m.id === s.assumptions.moduleId) : undefined
  const facilityDiffers = saved.some(s => s.assumptions.facilityType !== saved[0].assumptions.facilityType || JSON.stringify(moduleSpec(s)) !== JSON.stringify(moduleSpec(saved[0])))
  const different = facilityDiffers || saved.some(s => !!s.assumptions.targetStated !== !!saved[0].assumptions.targetStated || (s.assumptions.scoringPriority ?? 'standard') !== (saved[0].assumptions.scoringPriority ?? 'standard')
    || ASSUMPTION_FIELDS.some(field => s.assumptions[field.key] !== saved[0].assumptions[field.key]))
  const showUtility = saved.some(s=>hasRecordedUtilityValues(s.inquiries?.utility))
  const columns = ordered.map(s=>comparisonCells(s,lang,showUtility))
  const exportShortlist = () => {
    downloadCsv(comparisonCsv(ordered,columns,lang),`候補地比較_${jstDate(new Date().toISOString()).replaceAll('-','')}.csv`)
    setExported(Date.now())
    void recordUsage('export', ordered.length === 1 ? ordered[0].site.id : undefined)
  }
  return <Modal title={tr('comparison', lang)} lang={lang} onClose={onClose} className="comparison-dialog">
    <div className="tabs no-print">
      <button className={!matching ? 'active' : ''} aria-pressed={!matching} onClick={() => setMatching(false)}>{text('候補地比較', 'Site comparison')[lang]}</button>
      <button className={matching ? 'active' : ''} aria-pressed={matching} onClick={() => setMatching(true)}>{tr('requirementMatching', lang)}</button>
    </div>
    {matching ? <Suspense fallback={<p className="dialog-content">{tr('loadingView', lang)}</p>}><RequirementMatching saved={saved} onMatchFacts={onMatchFacts} lang={lang} /></Suspense>
      : <div className="dialog-content"><div className="comparison-tools"><button className="button secondary" disabled={!ordered.length} onClick={exportShortlist}>{text('CSVで書き出す','Export CSV')[lang]}</button><p className="muted small">{tr('compareHint', lang)}</p><label>{tr('sort', lang)}<select value={sort} onChange={event => setSort(event.target.value)}><option value="score">{tr('sortScore', lang)}</option><option value="capacity">{tr('sortCapacity', lang)}</option><option value="energization">{text('受電時期が早い順','Earliest energization')[lang]}</option><option value="recent">{tr('sortRecent', lang)}</option></select></label></div>
      {exported > 0 && <p role="status" className="comparison-export-toast">{text("CSVを書き出しました","CSV exported")[lang]}</p>}{different && <div className="notice warning" role="status" data-testid="assumptions-differ">{tr('assumptionsDiffer', lang)} {facilityDiffers && text('施設タイプ・モジュール仕様を確認してください。', 'Check the facility type and module specifications.')[lang]}</div>}
      {ordered.length === 0 ? <div className="comparison-empty"><Icon name="compare" size={40} /><p>{tr('noSaved', lang)}</p></div> : <div className="comparison-table-wrap"><table className="comparison-table"><thead><tr><th>{text('項目','Item')[lang]}</th>{ordered.map(s => <th key={s.site.id}><span>{s.site.name[lang]}</span><small>{sitePlace(s.site,lang)}</small><button className="icon-button" aria-label={`${tr('remove', lang)} ${s.site.name[lang]} ${sitePlace(s.site,lang)}`} onClick={() => onRemove(s.site.id)}><Icon name="close" size={14} /></button></th>)}</tr></thead><tbody>{columns[0]?.map((row,r) => <tr key={row.label}><th>{row.label}</th>{columns.map((cells,i)=>{
        const cell = cells[r]
        return <td key={ordered[i].site.id}><span className={cell.className}>{cell.value}</span>{cell.notes?.map((note,n)=><small key={n}>{note}</small>)}{cell.details && <details><summary>{tr('viewSavedAssumptions',lang)}</summary>{cell.details.map(detail=><div key={detail}>{detail}</div>)}</details>}</td>
      })}</tr>)}<tr><th /><>{ordered.map(s => <td key={s.site.id}><button className="button secondary small-button" aria-label={`${tr('openSite', lang)} ${s.site.name[lang]} ${sitePlace(s.site,lang)}`} onClick={() => onOpen(s)}>{tr('openSite', lang)}<Icon name="arrow" size={14} /></button></td>)}</></tr></tbody></table></div>}
    </div>}
  </Modal>
}
