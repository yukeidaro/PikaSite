import type { AnswerComparison, Lang } from '../types'
import { text } from '../types'
import { Icon } from './ui'
import './inquiryUpdates.css'

export type InquiryUpdateRow = { id: string; question: string; before?: string | null; answer?: string; comparison?: AnswerComparison; note?: string }
type Props = { rows: InquiryUpdateRow[]; lang: Lang; state: 'listening' | 'saved' | 'unsaved'; compact?: boolean; totalKnown?: boolean }
const LABELS = {
  matches: text('一致', 'Matches'), differs: text('更新', 'Changed'), new_info: text('新情報', 'New information'),
}

/** Shows what a demo call said next to the earlier prediction. The call is kept as a record; it is not an office reply. */
export function InquiryUpdateVisual({ rows, lang, state, compact = false, totalKnown = true }: Props) {
  const answered = rows.filter(row => row.answer?.trim())
  const pending = rows.length - answered.length
  const counts = (kind: AnswerComparison) => answered.filter(row => row.comparison === kind).length
  const heading = state === 'listening' ? text('通話で情報を確認中', 'Learning from the call')
    : state === 'unsaved' ? text('回答の保存待ち', 'Answers waiting to be saved')
      : answered.length ? text('デモ通話を記録しました', 'Demo call recorded') : text('新しい回答はありません', 'No new answers')
  return <section className={`inquiry-update ${compact ? 'compact' : ''}`} data-testid="inquiry-update" aria-label={heading[lang]}>
    <header className="inquiry-update-heading">
      <span className="inquiry-update-mark"><Icon name={state === 'saved' && answered.length ? 'check' : 'connectivity'} size={21} /></span>
      <div><span className="inquiry-update-eyebrow">{text('デモ通話の記録（窓口の回答には含めません）', 'DEMO CALL RECORD · NOT AN OFFICE REPLY')[lang]}</span><h3>{heading[lang]}</h3></div>
      <div className="inquiry-update-count"><strong>{answered.length}</strong>{totalKnown && <span> / {rows.length}</span>}<small>{text('回答を記録', 'answers recorded')[lang]}</small></div>
    </header>
    {!compact && <ol className="inquiry-update-flow" aria-label={text('情報更新の流れ', 'Information update progress')[lang]}>
      <li><Icon name="report" size={14} />{text('既存の情報', 'Previous information')[lang]}</li>
      <li className={state === 'listening' ? 'active' : ''}><Icon name="connectivity" size={14} />{text('通話の回答', 'Call answers')[lang]}</li>
      <li className={state === 'saved' ? 'complete' : ''}><Icon name={state === 'saved' ? 'check' : 'save'} size={14} />{(state === 'saved' ? text('通話記録に保存済み', 'Saved as a call record') : text('通話記録に保存', 'Save as a call record'))[lang]}</li>
    </ol>}
    <div className="inquiry-update-summary" role="status" aria-live="polite">
      {(['differs', 'new_info', 'matches'] as const).map(kind => counts(kind) > 0 && <span key={kind} className={`inquiry-change-label ${kind}`}><i aria-hidden="true" />{counts(kind)} {LABELS[kind][lang]}</span>)}
      {pending > 0 && <span className="inquiry-change-label pending"><i aria-hidden="true" />{pending} {text('未確認', 'still open')[lang]}</span>}
    </div>
    <div className="inquiry-update-rows">
      {rows.map((row, index) => {
        const hasAnswer = !!row.answer?.trim()
        const kind = hasAnswer ? row.comparison ?? 'new_info' : 'pending'
        return <article key={row.id} className={`inquiry-update-row ${kind}`} data-testid={`information-update-${row.id}`}>
          <div className="inquiry-update-question"><span className="inquiry-update-number">{String(index + 1).padStart(2, '0')}</span><h4>{row.question}</h4><span className={`inquiry-change-label ${kind}`}>{kind === 'pending' ? text('未確認', 'Open')[lang] : LABELS[kind][lang]}</span></div>
          <div className="inquiry-update-diff">
            <div className="inquiry-update-before"><small>{text('通話前の予測', 'BEFORE · PUBLIC-DATA PREDICTION')[lang]}</small><p>{row.before || (row.comparison && row.comparison !== 'new_info' ? text('以前の予測の本文は未保存', 'Earlier prediction text was not retained') : text('情報なし・未確認', 'Not yet known'))[lang]}</p></div>
            <span className="inquiry-update-arrow" aria-hidden="true"><Icon name="arrow" size={18} /></span>
            <div className="inquiry-update-after"><small>{(hasAnswer ? text('通話で得た回答', 'LEARNED FROM THE CALL') : text('引き続き未確認', 'STILL OPEN'))[lang]}</small><p>{hasAnswer ? row.answer : text('回答がないため、既存の情報を維持しています。', 'No answer yet. Previous information is unchanged.')[lang]}</p>{row.note && <p className="inquiry-update-note">{row.note}</p>}</div>
          </div>
        </article>
      })}
    </div>
  </section>
}
