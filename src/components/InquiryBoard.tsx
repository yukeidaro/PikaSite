import { useEffect, useRef, useState } from 'react'
import { jstDate } from '../format'
import { text, type Lang, type Site } from '../types'
import { AgentMark } from './CorrespondenceAgent'
import { preparing } from '../engine/correspondence'
import { Icon } from './ui'
import type { inboxRows } from './officeLens'

type Rows = ReturnType<typeof inboxRows>
type Row = Rows[number]
const steps = [text('準備','Prepare'), text('照会','Contact'), text('回答受領','Response'), text('記録','Record')]
const categories = [text('未照会','Not asked'), text('回答待ち','Waiting'), text('回答確認中','To review'), text('回答記録済み','Recorded')]

export function InquiryTrack({ row, lang, expanded = false }: { row: Row; lang: Lang; expanded?: boolean }) {
  const { stage, record: r } = row
  const dates = ['', r.reAskedAt ? jstDate(r.reAskedAt, lang) : r.askedDate || (r.status === 'asked' && r.date),
    r.mailReply && !r.mailBounced && jstDate(r.mailReply.at, lang), stage === 3 && r.date]
  return <span className={expanded ? 'inquiry-track expanded' : 'inquiry-track'} data-stage={stage} data-state={row.state}
    role="img" aria-label={steps[stage][lang] + ' · ' + row.label}>
    {steps.map((step, index) => <span key={step.en} className={index < stage ? 'past' : index === stage ? 'current' : ''}>
      <i>{(index < stage || (stage === 3 && index === 3)) && <Icon name="check" size={12}/>}</i>
      {expanded && <><b>{step[lang]}</b><small>{index <= stage && dates[index]}</small></>}
    </span>)}
  </span>
}

function tally(rows: Rows) {
  const counts = [0,0,0,0]
  for (const row of rows) counts[row.stage]++
  return counts
}

export function SiteFolder({ site, rows, lang, active, open, unsaved, selected, onToggle, onSelect }: {
  site: Site; rows: Rows; lang: Lang; active: boolean; open: boolean; unsaved: boolean
  selected?: string; onToggle: () => void; onSelect: (topic: string) => void
}) {
  const t = (ja: string, en: string) => text(ja, en)[lang]
  const counts = tally(rows)
  const contacted = rows.length - counts[0]
  const current = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (selected && open) current.current?.scrollIntoView({ block: 'nearest' })
  }, [selected, open])
  const child = (row: Row) => {
    const { item, label, state } = row
    return <button key={item.id} className="folder-thread" data-testid={`contact-${item.id}`}
      ref={selected === item.id ? current : undefined} aria-current={selected === item.id || undefined}
      onClick={() => onSelect(item.id)} title={item.office[lang] + ' · ' + item.topic[lang]}>
      <span>{row.record.mailAgent && <AgentMark spinning={preparing(row.record)}/>}{item.topic[lang]}</span><small className="mail-state" data-state={state}>{label}</small>
    </button>
  }
  const pinned = rows.filter((row, index) => row.contacted || row.record.mailAgent || !!row.record.mailDraft || row.state === 'alert' || (!contacted && index < 3))
  const drafts = rows.filter(row => !pinned.includes(row))
  return <section data-testid={`folder-${site.id}`} className="site-folder">
    <button className="folder-heading" data-testid={`progress-site-${site.id}`} aria-current={active || undefined} aria-expanded={open} onClick={onToggle}>
      <Icon name="chevron" size={14}/><Icon name={open ? 'folderOpen' : 'folder'} size={20}/>
      <strong>{site.name[lang]}</strong>{unsaved && <small>{t('未保存','Not saved')}</small>}
      <span className="folder-gauge">
        <span className="folder-line" aria-hidden="true">{[3,2,1,0].map(i => counts[i] > 0 && <i key={i} data-stage={i} style={{ flex: counts[i] }}/>)}</span>
        <small>{contacted ? t(`照会 ${contacted} · 記録 ${counts[3]}`,`${contacted} asked · ${counts[3]} recorded`) : t(`未照会 ${rows.length}件`,`${rows.length} not asked`)}</small>
      </span>
    </button>
    {open && <div className="folder-threads">
      {pinned.map(child)}
      {drafts.length > 0 && <details open={drafts.some(row => row.item.id === selected)}>
        <summary>{t(`その他の未照会 ${drafts.length}件`, `Not contacted · drafts (${drafts.length})`)}</summary>
        {drafts.map(child)}
      </details>}
    </div>}
  </section>
}

export function InquiryBoard({ rows, lang, onSelect }: {rows: Rows; lang: Lang; onSelect: (topic: string) => void}) {
  const t = (ja: string, en: string) => text(ja, en)[lang]
  const [filter, setFilter] = useState<number>()
  const counts = tally(rows)
  const contacted = rows.length - counts[0]
  const labels = categories.map(category => category[lang])
  if (rows.some(r => r.stage === 1 && r.state === 'alert')) labels[1] = t('回答未受領','No response')
  const visible = filter === undefined ? rows.filter(row => row.contacted || !contacted || row.record.mailAgent || row.record.mailDraft || row.state === 'alert') : rows.filter(row => row.stage === filter)
  const rest = rows.filter(row => !visible.includes(row))
  const line = (row: Row) => {
    const { item, record, label, state } = row
    const who = record.who || record.sentRecipient || record.mailReply?.from || record.mailDraft?.to
    return <button key={item.id} className="board-line" data-testid={`track-${item.id}`} onClick={() => onSelect(item.id)}>
      <span className="board-contact"><strong>{record.mailAgent && <AgentMark spinning={preparing(record)}/>}{item.topic[lang]}</strong><small>{[item.office[lang],who].filter(Boolean).join(' · ')}</small></span>
      <InquiryTrack row={row} lang={lang}/>
      <span className="mail-state" data-state={state}>{label}</span><Icon name="chevron" size={15}/>
    </button>
  }
  return <section className="inquiry-board" data-testid="inquiry-board">
    <div className="board-summary">
      <div className="board-ratio" data-testid="recorded-ratio">
        <svg viewBox="0 0 80 80" aria-hidden="true"><circle cx="40" cy="40" r="35"/><circle cx="40" cy="40" r="35" pathLength="100" strokeDasharray={`${contacted ? counts[3]*100/contacted : 0} 100`}/></svg>
        <strong>{counts[3]}{contacted > 0 && <small> / {contacted}</small>}</strong><span>{t('記録済み','Recorded')}</span>
      </div>
      <div className="board-breakdown">
        <strong>{t(`照会済み ${contacted}件`, `${contacted} inquiries made`)}</strong>
        <div>{[1,2,3,0].map(i => <button key={i} data-stage={i} aria-pressed={filter === i} disabled={!counts[i] && filter !== i}
          onClick={() => setFilter(i === filter ? undefined : i)}>
          <small>{labels[i]}</small><b>{counts[i]}</b>
        </button>)}</div>
      </div>
    </div>
    <div className="board-key"><strong>{t('照会内容・窓口','Inquiry and contact')}</strong>
      <span>{steps.map(step => <small key={step.en}>{step[lang]}</small>)}</span>
      <small>{t('状況','Status')}</small>
    </div>
    {filter !== undefined && <button className="board-reset" onClick={() => setFilter(undefined)}>{t('絞り込みを解除','Clear filter')} ×</button>}
    {visible.map(line)}
    {filter === undefined && rest.length > 0 && <details className="board-rest"><summary>{t(`その他の未照会項目 ${rest.length}件`, `Other uncontacted offices (${rest.length})`)}</summary>{rest.map(line)}</details>}
  </section>
}
