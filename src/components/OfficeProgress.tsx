import './InquiryBoard.css'
import { DraftJob } from './CorrespondenceAgent'
import { preparing } from '../engine/correspondence'
import { useRef, useState } from 'react'
import { sitePlace } from '../engine/addressLots'
import { downloadCsv } from '../engine/deliverable'
import { inboxRows } from './officeLens'
import { InquiryBoard, SiteFolder } from './InquiryBoard'
import { InboxMessage } from './OfficeInbox'
import { progressCsv, siteProgress } from '../engine/officeProgress'
import { projectDecision } from '../engine/project'
import { jstDate } from '../format'
import { text, type InquiryRecord, type Lang, type MunicipalData, type SavedSite } from '../types'
import { SiteStatus } from './SiteStatus'
import { Icon, Modal } from './ui'

export { OutcomeChip } from './OutcomeChip'

type Props = {
  initialTopic?: string
  sites: SavedSite[]; unsavedId?: string; currentId?: string; lang: Lang; data?: MunicipalData | null
  current?: { busy: boolean; unsaved: boolean; onSave: () => void; onRecord: (id: string, record: InquiryRecord) => boolean }
  onOpen: (site: SavedSite, inquiryId?: string) => void; onClose: () => void
}

export function OfficeProgress({ initialTopic, sites, unsavedId, currentId, current, lang, data, onOpen, onClose }: Props) {
  const t = (ja: string, en: string) => text(ja, en)[lang]
  const [onlyStuck, setOnlyStuck] = useState(false)
  const [selectedId, setSelectedId] = useState(currentId)
  const pane = useRef<HTMLDivElement>(null)
  const [topic, setTopic] = useState(initialTopic)
  const today = jstDate(new Date().toISOString())
  const all = siteProgress(sites, today, data).map(row => ({ ...row, contacts: inboxRows(row.items, lang) }))
  const rows = onlyStuck ? all.filter(row => row.stuck.length) : all
  const selected = rows.find(row => row.candidate.site.id === selectedId) ?? rows[0]
  const candidate = selected?.candidate
  const [expanded, setExpanded] = useState<string[]>(() => candidate ? [candidate.site.id] : [])
  const contact = selected?.contacts.find(row => row.item.id === topic)
  const working = all.find(row => row.candidate.site.id === currentId)
  const active = candidate?.site.id === currentId ? current : undefined
  const select = (id: string, nextTopic?: string, collapse = false) => {
    setExpanded(ids => collapse ? ids.filter(key => key !== id) : ids.includes(id) ? ids : [...ids, id])
    setSelectedId(id)
    setTopic(nextTopic)
    if (pane.current) pane.current.scrollTop = 0
  }
  return <Modal title={t('候補地の進捗', 'Site progress')} lang={lang} onClose={onClose} className="comparison-dialog progress-dialog">
    <div className="dialog-content progress-hub" data-testid="office-progress">
      {current && working && working.contacts.filter(row => preparing(row.record)).map(({item,record}) =>
        <DraftJob key={working.candidate.site.id + '/' + item.id} item={item} record={record} candidate={working.candidate} lang={lang}
          save={next => current.onRecord(item.id, next)} />)}
      <aside className="progress-sidebar">
        <header><strong data-testid="progress-total">{t(`候補地 ${all.length}件`, `${all.length} sites`)}</strong>
          <label className="progress-filter"><input type="checkbox" checked={onlyStuck} onChange={event => {
            setOnlyStuck(event.target.checked)
            if (event.target.checked && !selected?.stuck.length) {
              const first = all.find(row => row.stuck.length)
              if (first) select(first.candidate.site.id)
            }
          }}/>{t('要対応のみ', 'Needs attention only')}</label>
        </header>
        <div className="progress-sites">
          {!all.length && <p>{t('候補地を評価して保存すると、ここに照会状況が表示されます。','No sites yet. Evaluate and save a site to see its inquiries here.')}</p>}
          {!!all.length && !rows.length && <p role="status">{t('要対応の窓口はありません。', 'No office needs attention.')}</p>}
          {rows.map(row => {
            const { site } = row.candidate
            const open = expanded.includes(site.id)
            const currentSite = site.id === candidate?.site.id
            return <SiteFolder key={site.id} site={site} rows={row.contacts} active={currentSite}
              lang={lang} open={open} selected={currentSite ? contact?.item.id : undefined} unsaved={site.id === unsavedId}
              onToggle={() => select(site.id, undefined, open && currentSite && !contact)}
              onSelect={id => select(site.id, id)}/>
          })}
        </div>
        <button className="export-inquiries" disabled={!all.length} onClick={() => downloadCsv(progressCsv(all, lang), `窓口確認の進捗_${today.replaceAll('-', '')}.csv`)}>{t('全候補地のCSVを書き出す', 'Export CSV')}</button>
      </aside>
      {candidate && <div className="progress-detail" ref={pane}>
        <header><div><h3>{candidate.site.name[lang]}</h3><small>{sitePlace(candidate.site, lang)}</small></div>
          {contact ? <button className="button secondary small-button" data-testid="back-to-board" onClick={() => select(candidate.site.id)}><Icon name="list" size={14}/>{t('照会一覧','All inquiries')}</button>
            : <button className="button secondary small-button" onClick={() => onOpen(candidate)}>{t('この候補地を開く', 'Open this site')}<Icon name="arrow" size={14} /></button>}
        </header>
        {!contact && <InquiryBoard key={`board-${candidate.site.id}`} rows={selected.contacts} lang={lang} onSelect={id => select(candidate.site.id, id)}/>}
        <SiteStatus inbox={contact && <InboxMessage key={contact.item.id} row={contact} candidate={candidate} lang={lang} save={active ? next => active.onRecord(contact.item.id, next) : undefined} onOpen={() => onOpen(candidate, contact.item.id)}/>}
          onInbox={() => select(candidate.site.id, selected.contacts[0]?.item.id)} key={candidate.site.id}
          result={candidate.evaluation} items={selected.items.map(entry => entry.item)} records={candidate.inquiries ?? {}} lang={lang}
          decision={projectDecision(candidate.evaluation, candidate.assumptions, candidate.inquiries, lang).label}
          busy={active?.busy ?? false} unsaved={active?.unsaved ?? false} onSave={active?.onSave} onRecord={active?.onRecord}
          onInquiry={id => onOpen(candidate, id)} onEvidence={() => onOpen(candidate)} />
      </div>}
    </div>
  </Modal>
}
