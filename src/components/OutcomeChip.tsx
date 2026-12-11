import { OUTCOME_LABELS } from '../engine/officeProgress'
import type { InquiryOutcome, Lang } from '../types'

export function OutcomeChip({ outcome, lang, prefix = '' }: { outcome?: InquiryOutcome; lang: Lang; prefix?: string }) {
  return outcome ? <span className={`outcome-chip ${outcome}`}>{prefix}{OUTCOME_LABELS[outcome][lang]}</span> : null
}
