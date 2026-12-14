import { fiveQuestions, levels } from '../engine/diligence'
import type { Inquiry } from '../engine/inquiries'
import type { ReactNode } from 'react'
import { text, type Evaluation, type InquiryRecords, type Lang } from '../types'

/** power: what to show under the power question, such as how to apply to the utility. */
export function FiveQuestions({ result, items, records, lang, required, wanted, compact, power }: {
  result: Evaluation; items: Inquiry[]; records: InquiryRecords; lang: Lang; required: number; wanted?: string; compact?: boolean; power?: ReactNode
}) {
  return <section className="five-questions">{!compact && <h2>{text('まず答える5つの問い', 'Five questions to answer first')[lang]}</h2>}
    <ol>{fiveQuestions(result, items, records, lang, required, wanted).map((q, index) => <li key={q.title.en}>
      <strong>{q.title[lang]}</strong> <span className={`diligence-chip chip-${q.status}`}>{levels[q.status][lang]}</span>
      {q.detail && (compact ? <details><summary>{text('根拠', 'Details')[lang]}</summary><p>{q.detail}</p></details> : <p>{q.detail}</p>)}
      {q.next && <small>{text('次に聞く相手', 'Who to ask next')[lang]} · {q.next}</small>}
      {index === 0 && power}
    </li>)}</ol></section>
}
