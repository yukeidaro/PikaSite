import { useEffect, useRef, useState } from 'react'
import type { Lang } from '../types'
import { text } from '../types'
import { IncorrectAccessCode, readVoiceCall, type VoiceQuestion, type VoiceResult, type VoiceSession } from '../engine/voiceCalls'
import { tr, UI } from '../i18n'
import { Icon } from './ui'
import { AGENT_REVIEW } from '../engine/inquiryAnswers'
import { InquiryUpdateVisual } from './InquiryUpdateVisual'
import { mapCallAnswers, type InquiryMapUpdate } from '../engine/inquiryMap'

export const DEMO_NOTICE = text('デモ：参加リンクを開いた人が窓口役として応答します。実際の窓口には発信しません。', 'Demo: the office side is answered by a person on the join link. No real office is called.')
const STATUS = {
  ringing: UI.ringingOffice,
  in_progress: text('通話中', 'In progress'),
  ended: text('終了', 'Ended'),
}

type Props = { session: VoiceSession; script: string; questions: VoiceQuestion[]; lang: Lang; onFinish: (result: VoiceResult) => boolean; onClose: () => void;
  mapContext: Pick<InquiryMapUpdate, 'siteId' | 'inquiryId' | 'topic' | 'office'>; onMapUpdate: (update: InquiryMapUpdate | null) => void }
export function LiveInquiryCall({ session, script, questions, lang, onFinish, onClose, mapContext, onMapUpdate }: Props) {
  const [result, setResult] = useState<VoiceResult | null>(null)
  const [officeJoined, setOfficeJoined] = useState(false)
  const [start] = useState(Date.now)
  const [elapsed, setElapsed] = useState(0)
  const [ending, setEnding] = useState(false)
  const [saved, setSaved] = useState(true)
  const [copyStatus, setCopyStatus] = useState<'copied' | 'failed' | null>(null)
  const [issue, setIssue] = useState<'poll' | 'end' | 'code' | null>(null)
  const finished = useRef(false)
  const hangup = useRef<AbortController | null>(null)
  const status = result?.status ?? 'ringing'
  const { siteId, inquiryId, topic, office } = mapContext

  useEffect(() => {
    onMapUpdate({ siteId, inquiryId, topic: { ja: topic.ja, en: topic.en }, office: { ja: office.ja, en: office.en }, callId: session.callId,
      rows: mapCallAnswers(questions, result), state: status !== 'ended' ? 'listening' : saved ? 'saved' : 'unsaved', live: true })
  }, [siteId, inquiryId, topic.ja, topic.en, office.ja, office.en, session.callId, questions, result, status, saved, onMapUpdate])
  useEffect(() => () => onMapUpdate(null), [onMapUpdate])

  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    async function poll() {
      if (controller.signal.aborted || finished.current) return
      try {
        const value = await readVoiceCall(session, controller.signal)
        if (controller.signal.aborted || finished.current) return
        if (value.status === 'in_progress') setOfficeJoined(true)
        setResult(value)
        setIssue(issue => issue === 'poll' ? null : issue)
        if (value.status === 'ended') {
          finished.current = true
          setSaved(onFinish(value))
          return
        }
      } catch {
        if (!controller.signal.aborted && !finished.current) setIssue(issue => issue ?? 'poll')
      }
      if (!controller.signal.aborted && !finished.current) timer = setTimeout(poll, 1000)
    }
    void poll()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [session, onFinish])
  useEffect(() => {
    if (status === 'ended') return
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [status, start])
  useEffect(() => () => hangup.current?.abort(), [])

  const end = async () => {
    if (hangup.current || finished.current) return
    const controller = new AbortController()
    hangup.current = controller
    setEnding(true)
    setIssue(null)
    try {
      const value = await readVoiceCall(session, controller.signal, true)
      if (controller.signal.aborted || finished.current) return
      if (value.status !== 'ended') throw new Error('Voice service has not ended the call')
      finished.current = true
      setResult(value)
      setSaved(onFinish(value))
    } catch (error) {
      if (!controller.signal.aborted && !finished.current) setIssue(error instanceof IncorrectAccessCode ? 'code' : 'end')
    } finally {
      hangup.current = null
      if (!controller.signal.aborted) setEnding(false)
    }
  }
  const copy = async () => {
    try { await navigator.clipboard.writeText(session.officeJoinUrl); setCopyStatus('copied') }
    catch { setCopyStatus('failed') }
  }
  const clock = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}`
  const answered = new Set(result?.answers.filter(answer => answer.answer.trim()).map(answer => answer.question_id))
  const unanswered = questions.filter(question => !answered.has(question.id))
  const missed = status === 'ended' && !officeJoined && !answered.size && !result?.transcript.some(entry => entry.speaker === 'office')
  const updates = questions.map(question => {
    const answer = result?.answers.find(answer => answer.question_id === question.id && answer.answer.trim())
    return { id: question.id, question: question.text, before: question.prediction, answer: answer?.answer,
      comparison: answer && (question.prediction?.trim() ? answer.matches_prediction : 'new_info' as const), note: answer?.note }
  })
  return <div className="dialog-content live-inquiry-call" data-testid="live-inquiry-call">
    <p className="notice info">{DEMO_NOTICE[lang]}</p>
    <div className={status === 'ringing' ? 'office-waiting' : undefined}><p role="status"><strong>{STATUS[status][lang]}</strong> · <time>{clock}</time></p>
      {status === 'ringing' && <p>{tr('joinGuide', lang)}</p>}
      {status !== 'ended' && <a className="button primary action-pill office-join" href={session.officeJoinUrl} target="_blank" rel="noopener"><Icon name="phone" />{tr('joinOffice', lang)}</a>}
    </div>
    {status !== 'ended' && <div className="inquiry-action-row">
      <button className="button secondary small-button" onClick={() => void copy()}>{text('窓口役の参加リンクをコピー', 'Copy office join link')[lang]}</button>
      <button className="button secondary" onClick={() => void end()} disabled={ending}>{ending ? text('終了処理中…', 'Ending…')[lang] : text('通話を終了', 'Hang up')[lang]}</button>
    </div>}
    {copyStatus === 'copied' && <p role="status">{text('コピーしました', 'Copied')[lang]}</p>}
    {copyStatus === 'failed' && <label>{text('コピーできません。リンクを選択してコピーしてください。', 'Copy failed. Select and copy the invitation link.')[lang]}<input readOnly value={session.officeJoinUrl} onFocus={event => event.currentTarget.select()} /></label>}
    {issue === 'poll' && status !== 'ended' && <p role="alert">{text('状態を取得できませんでした。再試行しています。', 'Could not refresh the call. Retrying.')[lang]}</p>}
    {issue === 'code' && status !== 'ended' && <p role="alert">{tr('incorrectAccessCode', lang)}</p>}
    {issue === 'end' && status !== 'ended' && <div>
      <p role="alert">{text('通話終了を確認できません。再試行するか、回答を取り込まずにパネルを閉じてください。閉じるだけでは通話は終了しません。', 'Could not confirm hangup. Retry, or close without importing a reply. Closing does not end the call.')[lang]}</p>
      <button className="button secondary" onClick={onClose}>{text('終了せずに閉じる', 'Close without ending the call')[lang]}</button>
    </div>}
    {result?.error && <p role="alert">{text('通話サービスのエラー：', 'Voice service error: ')[lang]}{result.error}</p>}
    <p className="call-map-guide"><Icon name="pin" size={16} />{text('回答は地図上の候補地に反映されます。', 'Watch answers arrive on the site map.')[lang]}</p>
    <div className="live-inquiry-columns">
      <section><h3>{text('通話記録', 'Live transcript')[lang]}</h3>
        {!result?.transcript.length && <p>{text('発言を待っています。', 'Waiting for speech.')[lang]}</p>}
        <div className="live-inquiry-transcript" data-testid="voice-transcript">{result?.transcript.map((entry, index) => <p key={`${entry.t}-${index}`}><strong>{entry.speaker === 'agent' ? text('エージェント', 'Agent')[lang] : text('窓口役', 'Office participant')[lang]}:</strong> {entry.text}</p>)}</div>
      </section>
      <details open><summary>{text('電話台本', 'Phone script')[lang]}</summary><pre className="inquiry-readable-text">{script}</pre></details>
    </div>
    <details className="call-answer-details"><summary>{text('回答と変更の詳細', 'Answer details & changes')[lang]} · {answered.size} / {questions.length}</summary>
      <InquiryUpdateVisual rows={updates} lang={lang} state={status !== 'ended' ? 'listening' : saved ? 'saved' : 'unsaved'} />
    </details>
    {result?.status === 'ended' && <>
      <p className="notice info">{AGENT_REVIEW[lang]}</p>
      {missed && <p role="status" className="notice warning">{tr('missedOffice', lang)}</p>}
      {!missed && unanswered.length === questions.length && <p>{text('回答は記録されませんでした。', 'No answers were recorded.')[lang]}</p>}
      {unanswered.length > 0 && unanswered.length < questions.length && <p>{text(`未回答の質問：${unanswered.length}件`, `Unanswered questions: ${unanswered.length}`)[lang]}</p>}
      {!missed && result.summary && <p><strong>{text('通話要約：', 'Call summary: ')[lang]}</strong>{result.summary}</p>}
      {!missed && !!result.next_steps.length && <ul>{result.next_steps.map((step, index) => <li key={index}>{step}</li>)}</ul>}
      {!saved && <p role="alert">{text('通話を保存できませんでした。', 'Could not save this call.')[lang]} <button className="button secondary" onClick={() => setSaved(onFinish(result))}>{text('再試行', 'Retry')[lang]}</button></p>}
      <button className={`button ${saved && answered.size ? 'primary' : 'secondary'}`} onClick={onClose}>{(saved && answered.size ? text('通話記録を見る', 'View the call record') : text('閉じる', 'Close call panel'))[lang]}{saved && answered.size > 0 && <Icon name="arrow" size={15} />}</button>
    </>}
  </div>
}
