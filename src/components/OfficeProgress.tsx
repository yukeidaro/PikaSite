import { useState } from 'react'
import { sitePlace } from '../engine/addressLots'
import { downloadCsv } from '../engine/deliverable'
import { contactState, officeOutcome, OUTCOME_LABELS, prefectureOutcome, progressCsv, progressSummary, PROGRESS_TITLE, siteProgress, stuckReason, type ProgressItem } from '../engine/officeProgress'
import { jstDate } from '../format'
import { text, type InquiryOutcome, type Lang, type MunicipalData, type SavedSite } from '../types'
import { Icon, Modal } from './ui'

type Props = { sites: SavedSite[]; unsavedId?: string; lang: Lang; data?: MunicipalData | null; onOpen: (site: SavedSite, inquiryId?: string) => void; onClose: () => void }

export function OutcomeChip({ outcome, lang, prefix = '' }: { outcome?: InquiryOutcome; lang: Lang; prefix?: string }) {
  return outcome ? <span className={`outcome-chip ${outcome}`}>{prefix}{OUTCOME_LABELS[outcome][lang]}</span> : null
}

/** Every saved candidate site on one screen: which offices have answered, which refused, and what is overdue. */
export function OfficeProgress({ sites, unsavedId, lang, data, onOpen, onClose }: Props) {
  const t = (ja: string, en: string) => text(ja, en)[lang]
  const [onlyStuck, setOnlyStuck] = useState(false)
  const today = jstDate(new Date().toISOString())
  const all = siteProgress(sites, today, data)
  const rows = onlyStuck ? all.filter(row => row.stuck.length) : all
  const sum = (key: 'ng' | 'overdue' | 'asked' | 'notAsked') => all.reduce((total, row) => total + row.counts[key], 0)
  const line = (entry: ProgressItem, site: SavedSite) => <tr key={entry.item.id} className={entry.stuck ? 'stuck' : undefined}>
    <th scope="row"><button className="link-button" onClick={() => onOpen(site, entry.item.id)}>{entry.item.topic[lang]}</button><small>{entry.item.office[lang]}</small></th>
    <td><span className={`reply-status ${entry.record.beforeBoundary ? 'blocked' : entry.record.status}`}>{contactState(entry, lang)}</span>{entry.record.date && <small>{entry.record.date}</small>}</td>
    <td><OutcomeChip outcome={officeOutcome(entry.record)} lang={lang} /><OutcomeChip outcome={prefectureOutcome(entry.item.id, entry.record)} lang={lang} prefix={t('県：', 'Pref.: ')} />{!entry.outcome && '—'}</td>
    <td>{entry.record.nextAction || '—'}</td>
    <td className={entry.overdue ? 'overdue' : undefined}>{entry.record.dueDate || '—'}{entry.overdue && <small>{t('期日超過', 'Overdue')}</small>}</td>
  </tr>
  return <Modal title={PROGRESS_TITLE[lang]} lang={lang} onClose={onClose} className="comparison-dialog progress-dialog">
    <div className="dialog-content" data-testid="office-progress">
      <div className="comparison-tools">
        <p className="progress-total" data-testid="progress-total">{t(`${all.length}候補地`, `${all.length} sites`)} · {t(`不可 ${sum('ng')}`, `Not allowed ${sum('ng')}`)} · {t(`期日超過 ${sum('overdue')}`, `Overdue ${sum('overdue')}`)} · {t(`照会中 ${sum('asked')}`, `In progress ${sum('asked')}`)} · {t(`未照会 ${sum('notAsked')}`, `Not asked ${sum('notAsked')}`)}</p>
        <label><input type="checkbox" checked={onlyStuck} onChange={event => setOnlyStuck(event.target.checked)} />{t('要対応だけ表示', 'Needs attention only')}</label>
        <button className="button secondary" disabled={!all.length} onClick={() => downloadCsv(progressCsv(all, lang), `窓口確認の進捗_${today.replaceAll('-', '')}.csv`)}>{t('CSVで書き出す', 'Export CSV')}</button>
      </div>
      <p className="muted small">{t('保存した候補地と、いま開いている候補地の記録です。結果・次にやること・期日は、各窓口の「回答・進捗を記録」で入力します。', 'Records for saved sites and the site now open. Enter the result, next action and due date under “Record reply / progress” for each office.')}</p>
      {!all.length && <div className="comparison-empty"><Icon name="report" size={40} /><p>{t('候補地がまだありません。候補地を評価して保存すると、ここに窓口確認の進捗が並びます。', 'No sites yet. Evaluate and save a site to see its office checks here.')}</p></div>}
      {!!all.length && !rows.length && <p role="status">{t('要対応の窓口はありません。', 'No office needs attention.')}</p>}
      {rows.map(row => {
        const { site } = row.candidate
        const { counts } = row
        const shown = onlyStuck ? row.stuck : row.items
        return <section className="progress-site" key={site.id} data-testid={`progress-site-${site.id}`}>
          <header>
            <div><h3>{site.name[lang]}{site.id === unsavedId && <span className="tag">{t('未保存', 'Not saved')}</span>}</h3><small>{sitePlace(site, lang)}</small></div>
            <p className="progress-counts">{progressSummary(counts, lang)}</p>
            <button className="button secondary small-button" onClick={() => onOpen(row.candidate)}>{t('開く', 'Open')}<Icon name="arrow" size={14} /></button>
          </header>
          <div className="progress-bar" role="img" aria-label={progressSummary(counts, lang)}>
            {([['answered', counts.answered], ['asked', counts.asked], ['blocked', counts.blocked], ['not-asked', counts.notAsked]] as const).map(([key, value]) => value > 0 && <i key={key} className={key} style={{ flexGrow: value }} />)}
          </div>
          {row.stuck.length > 0 && <ul className="progress-stuck">{row.stuck.map(entry => <li key={entry.item.id}>
            <strong>{entry.item.topic[lang]}</strong> · {entry.item.office[lang]} — {stuckReason(entry, lang)}{entry.record.nextAction && <> · {t('次：', 'Next: ')}{entry.record.nextAction}</>}
          </li>)}</ul>}
          <details open={onlyStuck || all.length === 1}>
            <summary>{onlyStuck ? t(`要対応の窓口（${shown.length}件）`, `Needs attention (${shown.length})`) : t(`すべての確認事項（${shown.length}件）`, `All checks (${shown.length})`)}</summary>
            <div className="comparison-table-wrap"><table className="progress-table">
              <thead><tr><th>{t('確認事項・窓口', 'Topic / office')}</th><th>{t('状況', 'Status')}</th><th>{t('結果', 'Result')}</th><th>{t('次にやること', 'Next action')}</th><th>{t('期日', 'Due')}</th></tr></thead>
              <tbody>{shown.map(entry => line(entry, row.candidate))}</tbody>
            </table></div>
          </details>
        </section>
      })}
    </div>
  </Modal>
}
