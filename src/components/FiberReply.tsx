import { answerText, BEFORE_BOUNDARY, hasRecordedAnswer } from '../engine/inquiryAnswers'
import { answerAge, oldAnswer } from '../engine/powerAnswer'
import { text, type InquiryRecord, type Lang } from '../types'

export function FiberReply({ record, maxMonths, lang }: { record?: InquiryRecord; maxMonths?: number; lang: Lang }) {
  if (!record || !hasRecordedAnswer(record)) return null
  const stale = answerAge(record.date, maxMonths).stale
  return <span className="fiber-reply"><b>{(record.beforeBoundary ? BEFORE_BOUNDARY : text('記録した回答', 'Recorded reply'))[lang]}</b>{record.date && ` · ${record.date}`} · {answerText(record)}{stale && <b className="stale-answer" data-testid="fiber-stale"> · {oldAnswer[lang]}</b>}</span>
}
