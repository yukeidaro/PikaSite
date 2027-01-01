import { recordUsage } from '../backend/client'
import { UtilityGuidance } from './UtilityGuidance'
import type { VoiceService } from '../engine/voiceCalls'
import { Fragment, useEffect, useState } from 'react'
import type { Assumptions, Evaluation, InquiryRecord, InquiryRecords, Lang, MunicipalData, SavedSite, Site } from '../types'
import { text } from '../types'
import { selectedRows, surveyLabels, officeRows } from '../engine/deliverable'
import { type Inquiry, officeKey, answerLog, emptyRecord, generateInquiries, INQUIRY_UI, inquiryCallRequest, inquiryDraft, isInzai, STATUS_LABELS } from '../engine/inquiries'
import { InquiryContact } from './InquiryContact'
import { InquiryAnswerEvidence } from './InquiryAnswerEvidence'
import { stakeholderPacket } from '../engine/stakeholderPacket'
import { COMPARISONS, hasRecordedAnswer, hasRecordedUtilityValues, isComparison, PUBLIC_PREDICTIONS, remaining, replyTo, updateReply, withReply } from '../engine/inquiryAnswers'
import { printedContact } from '../engine/printedContact'
import { OfficeContact, RegulatorySources, SiteRuleChecks } from './InquirySources'
import { Modal } from './ui'
import { jstDate } from '../format'
import type { InquiryMapUpdate } from '../engine/inquiryMap'
import { countProgress, emptyLevel, eventLabel, hasPrefectureRow, isOutcome, itemProgress, OUTCOME_LABELS } from '../engine/officeProgress'
import { OutcomeChip } from './OutcomeChip'
import { powerAnswerSummary } from '../engine/powerAnswer'

type Props = { target: { id: string } | null; site: Site; result: Evaluation; assumptions: Assumptions; records: InquiryRecords; saved: SavedSite[]; lang: Lang; data: MunicipalData | null; sourceError: boolean; voiceService: VoiceService | null | undefined; probeVoice: () => void; onSupplyDate: (date: string) => void; onChange: (id: string, record: InquiryRecord) => boolean; onMapUpdate: (update: InquiryMapUpdate | null) => void; onProgress?: () => void }
export function Inquiries({ target, site, result, assumptions, records, saved, lang, data, sourceError, voiceService, probeVoice, onSupplyDate, onChange, onMapUpdate, onProgress }: Props) {
  const [editing,setEditing] = useState<string | null>(null)
  const [feedback, setFeedback] = useState('')
  useEffect(() => {
    if (!target) return
    const card = document.getElementById(`inquiry-${target.id}`)
    if (card instanceof HTMLDetailsElement) {
      card.open = true
      card.querySelector('summary')?.focus({ preventScroll: true })
      card.scrollIntoView({ block: 'start' })
    }
  }, [target])
  useEffect(probeVoice, [probeVoice])
  const items = generateInquiries(site, result, assumptions, data)
  const priority = (item: Inquiry) => item.id === 'utility' ? 0 : item.id === 'planning' ? 1 : 2
  items.sort((a,b) => priority(a) - priority(b))
  const answered = items.filter(({id}) => hasRecordedAnswer(records[id]) && !records[id].beforeBoundary).length
  const asked = items.filter(({id}) => records[id]?.status === 'asked').length
  const blocked = items.filter(({id}) => records[id]?.status === 'blocked').length
  const unasked = items.length - answered - asked - blocked
  const progress = itemProgress(items, records, jstDate(new Date().toISOString()))
  const counts = countProgress(progress)
  const previous = answerLog(saved, data).filter(entry => entry.candidate.site.id !== site.id && entry.officeKey === officeKey(entry.item.id, site))
  const copy = async (value: string) => {
    try { await navigator.clipboard.writeText(value); void recordUsage('inquiry_copy', site.id); setFeedback(text('コピーしました', 'Copied')[lang]) }
    catch { setFeedback(text('コピー失敗。文面を選択して手動コピーしてください。', 'Copy failed. Select the draft and copy manually.')[lang]) }
  }
  return <section className="inquiries" data-testid="inquiries-tab">
    <h2>{INQUIRY_UI.title[lang]} · {text(`回答 ${answered}・照会中 ${asked}・未 ${unasked}`, `Answered ${answered} · In progress ${asked} · Outstanding ${unasked}`)[lang]}{blocked > 0 && text(`・保留 ${blocked}`, ` · On hold ${blocked}`)[lang]}{counts.ng > 0 && text(`・不可 ${counts.ng}`, ` · Not allowed ${counts.ng}`)[lang]}{counts.overdue > 0 && text(`・期日超過 ${counts.overdue}`, ` · Overdue ${counts.overdue}`)[lang]}</h2>
    {onProgress && <button className="button secondary small-button" data-testid="open-progress" onClick={onProgress}>{text('全候補地の進捗を見る', 'Progress across all sites')[lang]}</button>}
    <p className="notice info">{INQUIRY_UI.mock[lang]}</p>
    <details><summary>{text('注意事項', 'Notes')[lang]}</summary>
    {voiceService === null && <p className="small">{text('音声サービスに接続できません。', 'voice service is not reachable')[lang]}</p>}
    <p className="small">{data ? text('印西の公式出典の調査抜粋。現行法の認証・敷地別の行政回答ではありません。', 'Inzai official-source research excerpts; not certification of current law or a site-specific administrative reply.')[lang] : isInzai(site) && !sourceError ? text('印西の出典データを読み込み中。', 'Loading Inzai regulatory sources.')[lang] : INQUIRY_UI.generic[lang]}</p>
    {site.localityVerified === false && <p className="notice warning" role="alert">{text('所在地の逆引きを確認できません。入力/サンプル地域を使用しています。自治体と地番を窓口で確認してください。', 'Reverse locality could not be verified. Supplied / sample locality is used; confirm municipality and lot with the office.')[lang]}</p>}
    {sourceError && <p role="alert">{text('印西の出典データを読み込めません。汎用チェックリストを表示。再読込してください。', 'Inzai sources could not load. Generic checklist shown; reload to retry.')[lang]}</p>}
    </details>
    {feedback && <p role="status">{feedback}</p>}
    {items.map((item, index) => {
      const selection = selectedRows(item.id, records[item.id])
      const record = { ...(records[item.id] ?? emptyRecord()), appliesTo: selection }
      const script = inquiryDraft(remaining(item, record), site, result, assumptions, lang, true)
      const email = inquiryDraft(remaining(item, record), site, result, assumptions, lang)
      const update = (patch: Partial<InquiryRecord>) => onChange(item.id, { ...record, ...patch })
      const state = progress.find(entry => entry.item.id === item.id)
      const prefecture = hasPrefectureRow(item.id) ? record.prefecture : undefined
      const imported = item.id === 'utility' && site.powerAnswer
      return <Fragment key={item.id}>
        {index === 0 && <h3>{text('まず連絡', 'Contact first')[lang]}</h3>}
        {index === 2 && <h3>{text('その他の確認先', 'Other contacts')[lang]}</h3>}
        <details className="inquiry-card" id={`inquiry-${item.id}`} data-testid={`inquiry-${item.id}`} open={item.id === 'fire'}>
        <summary><strong>{index + 1}. {item.topic[lang]}<small className="office-name">{item.office[lang]}</small></strong><small className="contact-chip">{printedContact(item.official, 'phone') ? text('番号あり','Number listed')[lang] : text('窓口未確認','Contact unverified')[lang]}</small>{state?.overdue && <span className="outcome-chip ng">{text('期日超過', 'Overdue')[lang]}</span>}<OutcomeChip outcome={state?.outcome} lang={lang} /><span className={'reply-status '+(record.beforeBoundary ? 'blocked' : record.status)}>{((record.status === 'not-asked' && item.answerOnFile) || STATUS_LABELS[record.status])[lang]}</span></summary>
        {imported && <p className="small">{powerAnswerSummary(imported, assumptions.powerAnswerMaxMonths, lang)}</p>}
        {(record.nextAction || record.dueDate) && <p className="next-action" data-testid={`next-action-${item.id}`}><strong>{text('次にやること', 'Next action')[lang]}</strong> {record.nextAction || '—'}{record.dueDate && <> · {text('期日 ', 'Due ')[lang]}{record.dueDate}</>}</p>}
        {prefecture && (prefecture.outcome || prefecture.note || prefecture.who) && <p className="next-action"><strong>{text('県の窓口', 'Prefecture office')[lang]}</strong> <OutcomeChip outcome={prefecture.outcome} lang={lang} /> {[prefecture.date, prefecture.who, prefecture.note].filter(Boolean).join(' · ')}</p>}
        {record.beforeBoundary && <button onClick={() => update({ beforeBoundary: false })}>{text('新しい境界にも適用を確認済み', 'Confirm reply applies to new boundary')[lang]}</button>}
        {record.sentRecipient && <p className="small">{text('送信した宛先','Sent to')[lang]} · {record.sentRecipient}</p>}
        {record.mailReply && <div className="notice info">
          <strong>{text('返信メール','Reply email')[lang]} · {record.mailReply.from}</strong>
          <p>{record.mailReply.snippet}</p>
          {record.mailFrom && record.mailThreadId && <a href={`https://mail.google.com/mail/?authuser=${encodeURIComponent(record.mailFrom)}#all/${encodeURIComponent(record.mailThreadId)}`} target="_blank" rel="noreferrer">{text('Gmailで原文を開く','Read original in Gmail')[lang]} ↗</a>}
        </div>}
        {item.id !== "lots" && <><InquiryContact onMapUpdate={onMapUpdate} item={item} record={record} voiceService={voiceService} request={inquiryCallRequest(item, site, result, lang)} script={script} packet={stakeholderPacket(item, site, result, assumptions, lang)} site={site} result={result} requestedDate={assumptions.supplyDate} onRequestedDate={item.id === 'utility' ? onSupplyDate : undefined} lang={lang} onChange={next => onChange(item.id, next)} />
        {item.id === 'utility' && <><p className="small">{INQUIRY_UI.power[lang]}</p><details><summary>{text('参考','Reference')[lang]}</summary><UtilityGuidance site={site} result={result} assumptions={assumptions} lang={lang} copy={copy} /></details></>}
        <details><summary>{text('電話台本', 'Phone script')[lang]}</summary><button className="button secondary small-button" onClick={() => copy(script)}>{text('コピー', 'Copy')[lang]}</button><pre className="inquiry-readable-text">{script}</pre></details>
        </>}{item.official && <OfficeContact office={item.official} lang={lang} />}
        {!!item.relatedOffices?.length && <details><summary>{text('相談先候補（担当は要確認）', 'Possible consultation contacts — confirm responsibility')[lang]}</summary>{item.relatedOffices.map(office => <section key={office.id}><strong>{office.name} {office.division}</strong><OfficeContact office={office} lang={lang} /></section>)}</details>}
        {['planning','building','development','ordinance','farmland','heritage','hazards'].includes(item.id) && !isInzai(site) && <p className="small">{text('この自治体の連絡先は未収録です。', 'Contact not loaded for this municipality.')[lang]}</p>}
        <InquiryAnswerEvidence record={record} lang={lang} />
        {record.status === 'asked' && <p className="notice info">{text('照会後は下の回答欄に内容を記録してください。', 'Record the office’s answer below after contacting them.')[lang]}</p>}
        <details><summary>{text('参考情報', 'Details for reference')[lang]}</summary>
        <p><strong>{PUBLIC_PREDICTIONS[lang]}</strong></p>
        <p>{item.why[lang]}</p><p className="small">{item.law[lang]} · {text('適用・未収録基準は窓口確認', 'Confirm applicability and unrecorded rules with the office')[lang]}</p>
        <SiteRuleChecks item={item} lang={lang} />
        {item.questions.map((question, index) => <p key={index}>{question[lang]}</p>)}
        <p className="small">{text('通常の参考資料：', 'Typical reference documents: ')[lang]}{item.documents.map(d => d[lang]).join(' / ')}</p>
        </details>
        {!!record.history?.length && <details className="inquiry-history" data-testid={`history-${item.id}`}><summary>{text(`履歴（${record.history.length}件）`, `History (${record.history.length})`)[lang]}</summary><ol>{[...record.history].reverse().map((event, n) => <li key={n}><time dateTime={event.at}>{jstDate(event.at)}</time> {eventLabel(event, lang)}</li>)}</ol></details>}
        <button className="button secondary" data-testid={`record-reply-${item.id}`} onClick={() => setEditing(item.id)}>{text('回答・進捗を記録','Record reply / progress')[lang]}</button>
        {editing === item.id && <ReplyDialog item={item} initial={record} lang={lang} onClose={() => setEditing(null)} onSave={next => onChange(item.id,next)}/>}
        {previous.filter(entry => entry.item.id === item.id && !entry.record.agentCalls?.length).map(entry => <p className="previous-answer" key={entry.candidate.site.id}>{text('過去の窓口回答（担当・適用は再確認）', 'Previous office answer — reconfirm responsibility / applicability')[lang]} · {entry.item.office[lang]} · {entry.record.date || '—'} · {entry.candidate.site.name[lang]}: {entry.record.answer} {entry.item.id === 'utility' && hasRecordedUtilityValues(entry.record) && `${entry.record.capacityKva || '—'} kVA / ${entry.record.energizationDate || '—'} / ${entry.record.contributionYen || '—'} JPY`} {entry.record.reason} {entry.record.gap}</p>)}
        {item.id === "lots" ? <label><input type="checkbox" checked={record.registryChecked ?? false} onChange={e => update({registryChecked:e.target.checked})}/>{text('登記で筆数・地権者を確認した', 'I checked the lots and owners in the registry')[lang]}</label> : <details><summary>{text('メール文面（コピーして使う・自動送信しません）', 'Email text (copy to use, never sent automatically)')[lang]}</summary><button className="button secondary small-button" onClick={() => copy(email)}>{text('コピー', 'Copy')[lang]}</button><textarea readOnly rows={12} aria-label={`${item.topic[lang]} email`} value={email} /></details>}
      </details></Fragment>
    })}
    <RegulatorySources data={data} lang={lang} />
  </section>
}
function ReplyDialog({item,initial,lang,onSave,onClose}: {
  item: Inquiry; initial: InquiryRecord; lang: Lang; onSave:(record:InquiryRecord)=>boolean; onClose:()=>void
}) {
  const [record,setRecord] = useState(initial)
  const [feedback,setFeedback] = useState('')
  const selection = selectedRows(item.id, record)
  const update = (patch:Partial<InquiryRecord>) => setRecord(previous => ({...previous,...patch}))
  const updateAnswer = (patch:Partial<InquiryRecord>) => setRecord(previous => updateReply(previous,patch,jstDate(new Date().toISOString())))
  const level = record.prefecture ?? emptyLevel()
  const updateLevel = (patch: Partial<typeof level>) => update({ prefecture: { ...level, ...patch } })
  const outcomeOptions = <><option value="">{text('未記入', 'Not recorded')[lang]}</option>{Object.entries(OUTCOME_LABELS).map(([key, label]) => <option key={key} value={key}>{label[lang]}</option>)}</>
  return <Modal title={item.office[lang]+' · '+text('回答・進捗を記録','Record reply / progress')[lang]} lang={lang} onClose={onClose}>
    <form className="dialog-content inquiry-card reply-editor" onSubmit={e => {
      e.preventDefault()
      if (record.status === 'answered' && !hasRecordedAnswer(record)) {
        setFeedback(text('回答内容または電力会社の回答値を入力してください。', 'Enter the reply or a value supplied by the utility.')[lang])
        return
      }
      if (onSave(record)) onClose()
      else setFeedback(text('保存できませんでした。','Could not save the reply.')[lang])
    }}>
        <div className="inquiry-fields">
          <label>{text('状況', 'Status')[lang]}<select data-testid={`inquiry-status-${item.id}`} value={record.status} onChange={event => updateAnswer({ status: event.target.value as InquiryRecord['status'], date: record.date || jstDate(new Date().toISOString()) })}>{Object.entries(STATUS_LABELS).map(([key, label]) => <option key={key} value={key}>{label[lang]}</option>)}</select></label>
          <label>{(record.status === 'answered' ? text('回答日', 'Answer date') : text('照会日', 'Inquiry date'))[lang]}<input type="date" value={record.date} onChange={event => update({ date: event.target.value })} /></label>
          {record.status === 'answered' && <label>{text('照会日', 'Inquiry date')[lang]}<input data-testid={`inquiry-asked-${item.id}`} type="date" value={record.askedDate ?? ''} onChange={event => update({ askedDate: event.target.value || undefined })} /></label>}
          <label>{text('結果', 'Result')[lang]}<select data-testid={`inquiry-outcome-${item.id}`} value={record.outcome ?? ''} onChange={event => {
            const outcome = isOutcome(event.target.value) ? event.target.value : undefined
            updateAnswer(outcome ? { outcome, status: 'answered' } : { outcome })
          }}>{outcomeOptions}</select><small>{text('窓口の結論。選ぶと状況は「回答済み」になります。', 'The office’s conclusion. Choosing one marks the inquiry as answered.')[lang]}</small></label>
        </div>
        <div className="inquiry-fields">
          <label>{text('次にやること', 'Next action')[lang]}<input data-testid={`inquiry-next-${item.id}`} value={record.nextAction ?? ''} onChange={event => update({ nextAction: event.target.value })} /></label>
          <label>{text('期日', 'Due date')[lang]}<input data-testid={`inquiry-due-${item.id}`} type="date" value={record.dueDate ?? ''} onChange={event => update({ dueDate: event.target.value })} /></label>
        </div>
        <label>{text('回答記録', 'Recorded answer')[lang]}<textarea data-testid={`inquiry-answer-${item.id}`} rows={3} value={record.answer} onChange={event => updateAnswer({ answer: event.target.value })} /></label>
        {item.questions.length > 1 && <fieldset>
          <legend>{text('質問ごとの回答（空欄の質問は、再照会の対象として残ります）', 'Reply per question (questions left blank stay open for a follow-up)')[lang]}</legend>
          {item.questions.map((question, index) => <label key={question.ja}>{question[lang]}<input data-testid={`inquiry-reply-${item.id}-${index}`} value={replyTo(record, question.ja)} onChange={event => updateAnswer({ replies: withReply(record, question.ja, event.target.value) })} /></label>)}
        </fieldset>}
        <label>{text('公開データとの比較（任意）', 'Comparison with public data (optional)')[lang]}<select value={record.comparison ?? ''} onChange={event => {
          const choice = event.target.value
          updateAnswer({ comparison: isComparison(choice) ? choice : undefined })
        }}>
          <option value="">{text('未選択', 'Not chosen')[lang]}</option>
          {Object.entries(COMPARISONS).map(([key, label]) => <option key={key} value={key}>{label[lang]}</option>)}
        </select></label>
        <label>{text('理由・根拠','Reason given')[lang]}<textarea rows={2} value={record.reason ?? ''} onChange={event => update({ reason: event.target.value })} /><small>{text('類似案件で回答を再利用するため、窓口がその結論に至った理由を記録してください。','Record why the office reached its conclusion so colleagues can reuse the answer in similar cases.')[lang]}</small></label>
        <label>{text('証跡（メール・通話メモ・資料のリンクなど）','Evidence (links to the email, call notes or documents)')[lang]}<input data-testid={`inquiry-evidence-${item.id}`} value={record.evidence ?? ''} onChange={event => update({ evidence: event.target.value })} /></label>
        <div className="inquiry-fields">
          {record.sentRecipient && <p>{text('送信した宛先','Sent to')[lang]} · {record.sentRecipient}</p>}
          <label>{text('確認先（部署・担当者・電話）','Office, contact and phone')[lang]}<input value={record.who} onChange={event => update({ who: event.target.value })} /></label>
        </div>
        {item.id === 'lots' && <label>{text('確認した筆数','Verified lot count')[lang]}<input type="number" min="0" step="1" value={record.lots ?? ''} onChange={event => { if (event.currentTarget.validity.valid && /^\d*$/.test(event.target.value)) update({ lots: event.target.value }) }} /></label>}
        {officeRows(item.id).length > 0 && <fieldset>
          <legend>{text('この回答で分かった項目','Items answered by this reply')[lang]}</legend>
          {officeRows(item.id).map(no => <label key={no} htmlFor={`reply-${item.id}-${no}`}>
            <input id={`reply-${item.id}-${no}`} type="checkbox" checked={selection.includes(no)} onChange={e=>update({
              appliesTo:e.target.checked ? [...selection,no] : selection.filter(n=>n !== no),
            })}/><span>{no}. {surveyLabels[no-1][lang]}</span>
          </label>)}
        </fieldset>}
        {hasPrefectureRow(item.id) && <fieldset className="level-reply">
          <legend>{text('県の窓口の回答（市町村と分けて記録）', 'Prefecture office reply (recorded apart from the municipality)')[lang]}</legend>
          <div className="inquiry-fields">
            <label>{text('県の結果', 'Prefecture result')[lang]}<select data-testid={`prefecture-outcome-${item.id}`} value={level.outcome ?? ''} onChange={event => updateLevel({ outcome: isOutcome(event.target.value) ? event.target.value : undefined, date: level.date || jstDate(new Date().toISOString()) })}>{outcomeOptions}</select></label>
            <label>{text('回答日', 'Answer date')[lang]}<input type="date" value={level.date} onChange={event => updateLevel({ date: event.target.value })} /></label>
          </div>
          <label>{text('確認先（部署・担当者）', 'Office and contact')[lang]}<input value={level.who} onChange={event => updateLevel({ who: event.target.value })} /></label>
          <label>{text('回答の内容', 'What they said')[lang]}<textarea rows={2} value={level.note} onChange={event => updateLevel({ note: event.target.value })} /></label>
        </fieldset>}
        <label>{text('公開データと実回答の差', 'Gap between published data and actual reply')[lang]}<textarea rows={2} value={record.gap} onChange={event => update({ gap: event.target.value })} /></label>
        {item.id === 'utility' && <div className="inquiry-fields">{([
          ['capacityKva', text('回答の受電容量 (kVA)', 'Offered receiving capacity (kVA)')],
          ['energizationDate', text('回答の受電時期', 'Replied energization date')],
          ['contributionYen', text('工事費負担金 (円)', 'Construction contribution charge (JPY)')],
        ] as const).map(([key, label]) => <label key={key}>{label[lang]}<input type={key === 'energizationDate' ? 'date' : 'number'} min="0" step="any" value={record[key]} onChange={event => {
          if (!event.currentTarget.validity.valid) { setFeedback(text('回答値は0以上の有効な数値・日付を入力してください。', 'Enter a valid nonnegative reply value / date.')[lang]); return }
          setFeedback(''); updateAnswer({ [key]: event.target.value })
        }} /></label>)}</div>}
      {feedback && <p role="alert">{feedback}</p>}
      <div className="dialog-footer"><button type="button" onClick={onClose}>{text('キャンセル','Cancel')[lang]}</button><button className="button primary" type="submit">{text('記録を保存','Save reply')[lang]}</button></div>
    </form>
  </Modal>
}

export function AnswerLog({ saved, lang, onClose }: { saved: SavedSite[]; lang: Lang; onClose: () => void }) {
  const entries = answerLog(saved).sort((a, b) => `${a.officeKey}-${a.item.id}`.localeCompare(`${b.officeKey}-${b.item.id}`))
  return <Modal title={text('回答の記録', 'Recorded replies')[lang]} lang={lang} onClose={onClose}><div className="dialog-content">
    <p>{text('会社の照会記録。別敷地への適用・有効性は再確認してください。', 'Company inquiry records. Reconfirm applicability and validity for another site.')[lang]}</p>
    {!entries.length && <p>{text('回答記録はまだありません。', 'No recorded answers yet.')[lang]}</p>}
    {entries.map(entry => <section className="inquiry-card" key={`${entry.candidate.site.id}-${entry.item.id}`}><h3>{entry.item.office[lang]} · {entry.item.topic[lang]}</h3><p>{entry.candidate.site.name[lang]} · {entry.record.date || '—'} · {entry.record.who} · {STATUS_LABELS[entry.record.status][lang]}</p><InquiryAnswerEvidence record={entry.record} lang={lang} report /><p>{entry.record.answer}</p>{entry.item.id === 'utility' && hasRecordedUtilityValues(entry.record) && <p>{text('電力会社回答：', 'Utility reply: ')[lang]}{entry.record.capacityKva || '—'} kVA / {entry.record.energizationDate || '—'} / {entry.record.contributionYen || '—'} JPY</p>}<p>{text('公開データとの差：', 'Published-data gap: ')[lang]}{entry.record.gap || '—'}</p></section>)}
  </div></Modal>
}
