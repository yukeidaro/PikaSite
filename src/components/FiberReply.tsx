import { answerText, BEFORE_BOUNDARY, hasRecordedAnswer } from '../engine/inquiryAnswers'
import { text, type InquiryRecord, type Lang } from '../types'

export function FiberReply({ record, lang }: { record?: InquiryRecord; lang: Lang }) {
  if (!record || !hasRecordedAnswer(record)) return null
  return <span className="fiber-reply"><b>{(record.beforeBoundary ? BEFORE_BOUNDARY : text('記録した回答', 'Recorded reply'))[lang]}</b> · {answerText(record)}</span>
}
