import { useState } from 'react'
import { sitePlace } from '../engine/addressLots'
import { downloadCsv } from '../engine/deliverable'
import { generateInquiries } from '../engine/inquiries'
import { progressCsv, progressSummary, siteProgress } from '../engine/officeProgress'
import { projectDecision } from '../engine/project'
import { jstDate } from '../format'
import { text, type InquiryRecord, type Lang, type MunicipalData, type SavedSite } from '../types'
import { SiteStatus } from './SiteStatus'
import { Icon, Modal } from './ui'

export { OutcomeChip } from './OutcomeChip'

type Props = {
  onMap: () => void
  sites: SavedSite[]; unsavedId?: string; currentId?: string; lang: Lang; data?: MunicipalData | null
  current?: { busy: boolean; unsaved: boolean; onSave: () => void; onRecord: (id: string, record: InquiryRecord) => boolean }
  onOpen: (site: SavedSite, inquiryId?: string) => void; onClose: () => void
}

export function OfficeProgress({ onMap, sites, unsavedId, currentId, current, lang, data, onOpen, onClose }: Props) {
  const t = (ja: string, en: string) => text(ja, en)[lang]
  const [onlyStuck, setOnlyStuck] = useState(false)
  const [selectedId, setSelectedId] = useState(currentId)
  const today = jstDate(new Date().toISOString())
  const all = siteProgress(sites, today, data)
  const rows = onlyStuck ? all.filter(row => row.stuck.length) : all
  const selected = rows.find(row => row.candidate.site.id === selectedId) ?? rows[0]
  const sum = (key: 'ng' | 'overdue' | 'asked' | 'notAsked') => all.reduce((total, row) => total + row.counts[key], 0)
  const candidate = selected?.candidate
  const active = candidate?.site.id === currentId ? current : undefined
  return <Modal title={t('候補地の進捗', 'Site progress')} lang={lang} onClose={onClose} className="comparison-dialog progress-dialog">
    <div className="dialog-content" data-testid="office-progress">
      <div className="progress-hub">
        <div className="progress-sidebar">
          <p className="progress-total" data-testid="progress-total">{t(`${all.length}候補地`, `${all.length} sites`)} · {t(`不可 ${sum('ng')}`, `Not allowed ${sum('ng')}`)} · {t(`期日超過 ${sum('overdue')}`, `Overdue ${sum('overdue')}`)} · {t(`照会中 ${sum('asked')}`, `In progress ${sum('asked')}`)} · {t(`未照会 ${sum('notAsked')}`, `Not asked ${sum('notAsked')}`)}</p>
          <label className="progress-filter"><input type="checkbox" checked={onlyStuck} onChange={event => {
            const checked = event.target.checked
            setOnlyStuck(checked)
            if (checked && selected && !selected.stuck.length) setSelectedId(all.find(row => row.stuck.length)?.candidate.site.id)
          }} />{t('要対応だけ表示', 'Needs attention only')}</label>
          <button className="button secondary" disabled={!all.length} onClick={() => downloadCsv(progressCsv(all, lang), `窓口確認の進捗_${today.replaceAll('-', '')}.csv`)}>{t('CSVで書き出す', 'Export CSV')}</button>
          {!all.length && <div className="comparison-empty"><Icon name="report" size={40} /><p>{t('候補地がまだありません。候補地を評価して保存すると、ここに窓口確認の進捗が並びます。', 'No sites yet. Evaluate and save a site to see its office checks here.')}</p></div>}
          {!!all.length && !rows.length && <p role="status">{t('要対応の窓口はありません。', 'No office needs attention.')}</p>}
          <div className="progress-sites">{rows.map(row => {
            const { site } = row.candidate
            const { counts } = row
            return <button className="progress-site" key={site.id} data-testid={`progress-site-${site.id}`} aria-current={selected?.candidate.site.id === site.id ? 'true' : undefined} onClick={() => setSelectedId(site.id)}>
              <span className="progress-site-heading"><strong>{site.name[lang]}</strong>{row.stuck.length > 0 && <span className="outcome-chip ng">{row.stuck.length}</span>}{site.id === unsavedId && <span className="tag">{t('未保存', 'Not saved')}</span>}</span>
              <small>{sitePlace(site, lang)}</small>
              <span className="progress-counts">{progressSummary(counts, lang)}</span>
              <span className="progress-bar" role="img" aria-label={progressSummary(counts, lang)}>
                {([['answered', counts.answered], ['asked', counts.asked], ['blocked', counts.blocked], ['not-asked', counts.notAsked]] as const).map(([key, value]) => value > 0 && <i key={key} className={key} style={{ flexGrow: value }} />)}
              </span>
            </button>
          })}</div>
        </div>
        {candidate && <div className="progress-detail">
          <header><div><h3>{candidate.site.name[lang]}</h3><small>{sitePlace(candidate.site, lang)}</small></div>{active && !candidate.evaluation.ocean && <button className="button secondary small-button" onClick={onMap}>{t('3Dで窓口を見る','Offices in 3D')}</button>}<button className="button secondary small-button" onClick={() => onOpen(candidate)}>{t('この候補地を開く', 'Open this site')}<Icon name="arrow" size={14} /></button></header>
          <SiteStatus key={candidate.site.id} result={candidate.evaluation} items={generateInquiries(candidate.site, candidate.evaluation, candidate.assumptions, data)} records={candidate.inquiries ?? {}} lang={lang} decision={projectDecision(candidate.evaluation, candidate.assumptions, candidate.inquiries, lang).label} busy={active?.busy ?? false} unsaved={active?.unsaved ?? false} onSave={active?.onSave} onRecord={active?.onRecord} onInquiry={id => onOpen(candidate, id)} onEvidence={() => onOpen(candidate)} />
        </div>}
      </div>
    </div>
  </Modal>
}
