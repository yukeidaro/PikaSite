import { BEFORE_BOUNDARY, AGENT_REVIEW, COMPARISONS, hasAgentAnswers, hasRecordedAnswer, RECORDED_ANSWER } from '../engine/inquiryAnswers'
import type { InquiryCall, InquiryRecord, Lang } from '../types'
import { text } from '../types'
import { InquiryUpdateVisual } from './InquiryUpdateVisual'

function CallEvidence({ call, lang, report }: { call: InquiryCall; lang: Lang; report: boolean }) {
  const questions = call.questions ?? call.answers.map(answer => ({ id: answer.questionId, text: answer.question, prediction: null }))
  const rows = questions.map(question => {
    const answer = call.answers.find(answer => answer.questionId === question.id)
    return { id: question.id, question: question.text, before: question.prediction, answer: answer?.answer, comparison: answer?.comparison, note: answer?.note }
  })
  return <section className="inquiry-call-record">
    <InquiryUpdateVisual rows={rows} lang={lang} state="saved" compact totalKnown={!!call.questions} />
    <p className="inquiry-update-source"><span>{text('出典：AIエージェント通話・デモ参加者', 'Source: agent call · demo participant')[lang]}</span><time dateTime={call.date}>{call.date}</time></p>
    <p className="small">{AGENT_REVIEW[lang]}</p>
    {call.summary && <p>{call.summary}</p>}
    {!!call.nextSteps.length && <p>{text('次の手順：', 'Next steps: ')[lang]}{call.nextSteps.join(' / ')}</p>}
    {call.error && <p>{text('通話サービスのエラー：', 'Voice service error: ')[lang]}{call.error}</p>}
    {!report && !!call.transcript.length && <details>
      <summary>{text('保存済みの通話記録', 'Saved transcript')[lang]}</summary>
      {call.transcript.map((line, index) => <p key={`${line.t}-${index}`}><strong>{line.speaker === 'agent' ? text('エージェント', 'Agent')[lang] : text('窓口役', 'Office participant')[lang]}:</strong> {line.text}</p>)}
    </details>}
  </section>
}

export function InquiryAnswerEvidence({ record, lang, report = false }: { record?: InquiryRecord; lang: Lang; report?: boolean }) {
  if (!record) return null
  const agent = hasAgentAnswers(record)
  const answered = hasRecordedAnswer(record)
  const calls = [...(record.agentCalls ?? [])].reverse()
  return <div className="inquiry-answer-evidence">
    {answered && <p><strong className="inquiry-answer-badge">{(record.beforeBoundary ? BEFORE_BOUNDARY : RECORDED_ANSWER)[lang]}</strong>
      {record.comparison && <> · {COMPARISONS[record.comparison][lang]}</>}
      {!agent && !record.comparison && <> · {text('過去の記録：比較タグなし', 'Legacy reply: no comparison tag')[lang]}</>}
      {agent && <> · {text('デモ参加者の回答（実際の窓口回答ではありません）', 'Demo participant answer (not a real office reply)')[lang]}</>}
    </p>}
    {answered && record.reason && <p><strong>{text('理由・根拠', 'Reason given')[lang]}</strong> · {record.reason}</p>}
    {calls[0] && <CallEvidence call={calls[0]} lang={lang} report={report} />}
    {calls.length > 1 && <details className="inquiry-update-history" open={report}>
      <summary>{text(`以前の通話 ${calls.length - 1}件`, `${calls.length - 1} earlier call${calls.length > 2 ? 's' : ''}`)[lang]}</summary>
      {calls.slice(1).map(call => <CallEvidence key={call.id} call={call} lang={lang} report={report} />)}
    </details>}
  </div>
}
