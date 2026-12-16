import { useEffect, useRef, useState, type ReactNode } from 'react'
import { STATUS_LABELS, type Inquiry } from '../engine/inquiries'
import { hasRecordedUtilityValues } from '../engine/inquiryAnswers'
import { applyThreadStatus, contactState, eventLabel, itemProgress, officeOutcome, prefectureOutcome, siteStatus, todoReason, waitingDays, type ProgressItem } from '../engine/officeProgress'
import { GMAIL_READ_SCOPE, GMAIL_SCOPE, GoogleMailError, signIn, threadStatus, type GoogleSession } from '../engine/googleMail'
import { googleMailErrorText } from '../engine/googleMailErrorText'
import { setGoogleSession, useGoogleSession } from '../engine/googleSession'
import { jstDate } from '../format'
import { CATEGORY_LABELS } from '../i18n'
import { text, type Evaluation, type InquiryRecord, type InquiryRecords, type Lang } from '../types'
import { AgentActivity } from './AgentActivity'
import { OutcomeChip } from './OutcomeChip'
import { Icon } from './ui'

type Props = {
  inbox?: ReactNode; onInbox: () => void
  result: Evaluation; items: Inquiry[]; records: InquiryRecords; lang: Lang; decision: string
  unsaved: boolean; busy: boolean
  onInquiry: (id?: string) => void; onEvidence: () => void; onSave?: () => void
  onRecord?: (id: string, record: InquiryRecord) => boolean
}

const jstTime = (at: string, lang: Lang) => Number.isFinite(Date.parse(at)) ? `${jstDate(at, lang)} ${new Intl.DateTimeFormat(lang === 'ja' ? 'ja-JP' : 'en-GB', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(at))} JST` : '—'
/** Everything recorded for one office check, shown when its row is opened. */
function OfficeDetail({ entry, lang, onInquiry }: { entry: ProgressItem; lang: Lang; onInquiry: (id?: string) => void }) {
  const t = (ja: string, en: string) => text(ja, en)[lang]
  const { item, record } = entry
  const prefecture = prefectureOutcome(item.id, record) || record.prefecture?.note || record.prefecture?.who ? record.prefecture : undefined
  const rows: [string, ReactNode][] = [
    [t('窓口', 'Office'), item.office[lang]],
    [t('状況', 'Status'), <>{contactState(entry, lang)}{record.date && ` · ${record.askedDate && record.status === 'answered' ? `${t('照会', 'asked')} ${record.askedDate} → ${t('回答', 'answered')} ` : ''}${record.date}`}{record.reAskedAt && ` · ${t('未回答分を再照会', 'asked again for the rest')} ${jstDate(record.reAskedAt)}`}{record.beforeBoundary && ` · ${t('境界変更前の回答', 'answered before the boundary change')}`}</>],
    [t('結果', 'Result'), officeOutcome(record) ? <OutcomeChip outcome={officeOutcome(record)} lang={lang} /> : t('未記入', 'Not recorded')],
    ...(prefecture ? [[t('県の窓口', 'Prefecture office'), <><OutcomeChip outcome={prefecture.outcome} lang={lang} />{[prefecture.date, prefecture.who, prefecture.note].filter(Boolean).join(' · ')}</>] as [string, ReactNode]] : []),
    ...(record.who ? [[t('確認先', 'Contact'), record.who] as [string, ReactNode]] : []),
    ...(record.sentRecipient ? [[t('送信した宛先', 'Sent to'), record.sentRecipient] as [string, ReactNode]] : []),
    ...(record.mailReply ? [[t('返信メール', 'Reply email'), <>{jstTime(record.mailReply.at, lang)} · {record.mailReply.from}<br />{record.mailReply.snippet}<br />{record.mailFrom && record.mailThreadId && <a href={`https://mail.google.com/mail/?authuser=${encodeURIComponent(record.mailFrom)}#all/${encodeURIComponent(record.mailThreadId)}`} target="_blank" rel="noreferrer">{t('Gmailで開く', 'Open in Gmail')} ↗</a>}<p>{t('このメールは窓口の回答として記録されていません。内容を読み、回答を記録してください。', 'This email has not been recorded as the office’s answer. Read it and record the reply.')}</p></>] as [string, ReactNode]] : []),
    ...(record.answer.trim() ? [[t('回答', 'Reply'), <span className="status-answer">{record.answer}</span>] as [string, ReactNode]] : []),
    ...(record.status === 'answered' && record.replies?.length ? [[t('質問ごとの回答', 'Answers by question'), <span className="status-answer">{record.replies.map(reply => <span key={reply.q}>{reply.q} → {reply.a}<br /></span>)}</span>] as [string, ReactNode]] : []),
    ...(item.id === 'utility' && hasRecordedUtilityValues(record) ? [[t('電力会社の回答値', 'Utility values'), `${record.capacityKva || '—'} kVA / ${record.energizationDate || '—'} / ${record.contributionYen || '—'} JPY`] as [string, ReactNode]] : []),
    ...(record.reason ? [[t('理由・根拠', 'Reason given'), record.reason] as [string, ReactNode]] : []),
    ...(record.gap ? [[t('公開データとの差', 'Gap from public data'), record.gap] as [string, ReactNode]] : []),
    ...(record.nextAction || record.dueDate ? [[t('次にやること', 'Next action'), <>{record.nextAction || '—'}{record.dueDate && ` · ${t('期日', 'Due')} ${record.dueDate}`}</>] as [string, ReactNode]] : []),
  ]
  return <div className="status-detail">
    <dl>{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    {record.status === 'not-asked' && <><p className="status-detail-heading">{t('この窓口に聞くこと', 'What to ask this office')}</p><ul>{item.questions.map((question, index) => <li key={index}>{question[lang]}</li>)}</ul></>}
    {!!record.history?.length && <><p className="status-detail-heading">{t('履歴', 'History')}</p><ol className="status-recent">{[...record.history].reverse().map((event, index) => <li key={index}><time dateTime={event.at}>{jstDate(event.at)}</time><span>{eventLabel(event, lang)}</span></li>)}</ol></>}
    <button className="button secondary small-button" onClick={() => onInquiry(item.id)}>{record.status === 'not-asked' ? t('電話台本・メール文面を開く', 'Open the phone script and email text') : t('この窓口を開いて記録する', 'Open this office to record')}<Icon name="arrow" size={14} /></button>
  </div>
}

function Row({ entry, lang, title, note, onInquiry, alert }: { entry: ProgressItem; lang: Lang; title?: string; note?: string; onInquiry: (id?: string) => void; alert?: boolean }) {
  const t = (ja: string, en: string) => text(ja, en)[lang]
  const { item, record } = entry
  return <li className={alert ? 'alert' : undefined}><details data-testid={`status-row-${item.id}`}>
    <summary>
      <span className="status-row-main"><strong>{title ?? item.topic[lang]}</strong><small>{title ? `${item.topic[lang]} · ${item.office[lang]}` : item.office[lang]}</small>{note && <small>{note}</small>}</span>
      <span className="status-row-chips">{entry.overdue && <span className="outcome-chip ng">{t('期日超過', 'Overdue')}</span>}<OutcomeChip outcome={entry.outcome} lang={lang} /><span className={`reply-status ${record.beforeBoundary ? 'blocked' : record.status}`}>{STATUS_LABELS[record.status][lang]}</span></span>
    </summary>
    <OfficeDetail entry={entry} lang={lang} onInquiry={onInquiry} />
  </details></li>
}

/** The "Progress" tab: the whole picture for this site first, with each line opening into what was recorded. */
export function SiteStatus({ inbox, onInbox, result, items, records, lang, decision, unsaved, busy, onInquiry, onEvidence, onSave, onRecord }: Props) {
  const t = (ja: string, en: string) => text(ja, en)[lang]
  const session = useGoogleSession()
  const [checking, setChecking] = useState(false)
  const [checkMessage, setCheckMessage] = useState('')
  const current = useRef({ records, onRecord, lang })
  current.current = { records, onRecord, lang }
  const initialSession = useRef(session)
  const active = useRef(false)
  const inFlight = useRef(false)
  const tracked = Object.entries(records).filter(([, record]) => !!record.mailThreadId)
  const lastChecked = tracked.map(([, record]) => record.mailCheckedAt).filter((at): at is string => !!at && Number.isFinite(Date.parse(at))).sort().at(-1)

  async function checkMail(existing: GoogleSession | null, prompt: boolean, delegatedOnly = false) {
    if (inFlight.current || !current.current.onRecord) return
    inFlight.current = true
    setChecking(true); setCheckMessage('')
    let account = existing
    let checked = 0, replies = 0, skipped = 0
    try {
      if (!account || !account.scopes.includes(GMAIL_READ_SCOPE)) {
        if (!prompt) return
        account = await signIn(account?.email, undefined, [GMAIL_SCOPE, GMAIL_READ_SCOPE])
        setGoogleSession(account)
        if (!account.scopes.includes(GMAIL_READ_SCOPE)) throw new GoogleMailError('denied')
      }
      const list = Object.entries(current.current.records).filter(([, record]) => !!record.mailThreadId &&
        (!delegatedOnly || (record.mailAgent && !record.mailBounced && (record.status === 'asked' || record.reAskedAt))))
      for (const [id, record] of list) {
        if (!active.current) break
        if (!record.mailFrom || record.mailFrom.toLowerCase() !== account.email.toLowerCase()) { skipped++; continue }
        const status = await threadStatus(account, record.mailThreadId!, record.mailMessageId)
        if (!active.current) break
        const latest = current.current.records[id]
        if (!latest || latest.mailMessageId !== record.mailMessageId || (delegatedOnly && !latest.mailAgent) || latest.mailThreadId !== record.mailThreadId || latest.mailFrom?.toLowerCase() !== account.email.toLowerCase()) continue
        const recordReply = current.current.onRecord
        if (!recordReply) break
        if (!recordReply(id, applyThreadStatus(latest, status, new Date().toISOString()))) throw new Error('Could not save inquiry')
        checked++
        if (status.reply) replies++
      }
      if (active.current) setCheckMessage(text(`${checked}件を確認、返信${replies}件${skipped ? ` · 別のアカウントから送信した${skipped}件をスキップ` : ''}`, `Checked ${checked}, ${replies} replies${skipped ? ` · Skipped ${skipped} sent from another account` : ''}`)[current.current.lang])
    } catch (error) {
      if (error instanceof GoogleMailError && error.kind === 'expired') setGoogleSession(null)
      if (active.current) setCheckMessage(googleMailErrorText(error, current.current.lang))
    } finally { inFlight.current = false; if (active.current) setChecking(false) }
  }
  const autoCheck = useRef(checkMail)
  autoCheck.current = checkMail
  useEffect(() => {
    active.current = true
    const timer = window.setTimeout(() => {
      const account = initialSession.current
      const entries = Object.values(current.current.records).filter(record => record.mailThreadId && record.mailFrom?.toLowerCase() === account?.email.toLowerCase())
      const latest = entries.map(record => record.mailCheckedAt).filter((at): at is string => !!at && Number.isFinite(Date.parse(at))).sort().at(-1)
      if (current.current.onRecord && account && account.scopes.includes(GMAIL_READ_SCOPE) && entries.length && (!latest || Date.now() - Date.parse(latest) > 5 * 60 * 1000)) void autoCheck.current(account, false)
    }, 0)
    return () => { active.current = false; window.clearTimeout(timer) }
  }, [])
  const monitor = !!onRecord && !!session?.scopes.includes(GMAIL_READ_SCOPE) && tracked.some(([,record]) =>
    record.mailAgent && !record.mailBounced && (record.status === 'asked' || record.reAskedAt) && record.mailFrom?.toLowerCase() === session.email.toLowerCase())
  useEffect(() => {
    if (!monitor) return
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void autoCheck.current(session, false, true)
    }, 60_000)
    return () => window.clearInterval(interval)
  }, [monitor, session])
  const today = jstDate(new Date().toISOString())
  const mailControl = onRecord && <li className="plain"><span className="status-row-main"><strong>{t('Gmailで返信を確認', 'Check Gmail for replies')}</strong>
        {!tracked.length ? <small>{t('この画面から送ったメールはまだありません', 'No email has been sent from here yet')}</small> : <>
          <small>{t(`送信したメール ${tracked.length}件`, `${tracked.length} sent emails tracked`)}{lastChecked && ` · ${t('最終確認', 'Last checked')}: ${jstTime(lastChecked, lang)}`}</small>
          {(!session || !session.scopes.includes(GMAIL_READ_SCOPE)) && <small>{t('返信を確認するには、Gmailを読む許可が必要です。Googleの画面には「メールの閲覧」と表示されますが、PikaSiteが読むのは、ここから送ったメールとその返信だけです。', 'Checking for replies needs permission to read Gmail. Google will show “view your email”, but PikaSite reads only the emails sent from here and their replies.')}</small>}
          {checkMessage && <small role="status">{checkMessage}</small>}
        </>}</span>{tracked.length > 0 && <button className="button secondary" disabled={checking} onClick={() => void checkMail(session, true)}>{checking ? t('確認中…', 'Checking…') : t('返信を確認', 'Check for replies')}</button>}</li>
  const monitoring = monitor && <small role="status" className="agent-monitor">{checking ? t('新しい返信を確認中…','Checking for replies…') :
    t('この画面を表示中、担当中の照会を1分ごとに確認します。','While this view is visible, delegated threads are checked every minute.')}</small>
  if (inbox) return <>
    {inbox}
    {monitoring}
    {tracked.length > 0 && mailControl && <ul className="status-list inbox-sync" data-testid="inbox-sync">{mailControl}</ul>}
  </>
  const progress = itemProgress(items, records, today)
  const status = siteStatus(progress)
  const { counts } = status
  const drafts = items.filter(item => item.id !== 'lots').length
  const yours = status.todo.length + (status.notAsked.length ? 1 : 0) + (unsaved && onSave ? 1 : 0)
  const tiles: [string, string | number, string][] = [
    [t('要対応', 'For you'), yours, yours ? 'attention' : ''],
    [t('回答待ち', 'Waiting'), status.waiting.length, ''],
    [t('回答済み', 'Answered'), `${counts.answered}/${counts.total}`, ''],
    [t('不可', 'Refused'), counts.ng, counts.ng ? 'alert' : ''],
  ]
  return <>{monitoring}<details className="site-status progress-more" data-testid="site-status">
    <summary data-testid="show-site-status">{t('候補地の評価・対応事項・履歴','Site evaluation, tasks and history')}</summary>
    <AgentActivity items={items} records={records} lang={lang} today={today} busy={busy} checking={checking} onInbox={onInbox} />
    <div className="status-tiles"  data-testid="status-tiles">{tiles.map(([label, value, tone]) => <div key={label} className={tone}><small>{label}</small><strong>{value}</strong></div>)}</div>

    <ol className="status-stages">
      <li className="done"><span><Icon name="check" size={13} /></span><details data-testid="status-screening">
        <summary><strong>{t('公開データの一次評価', 'Public-data screening')}</strong><small>{decision} · {result.score}/100 · {t(`データ充足 ${result.completeness}%`, `data ${result.completeness}% complete`)}</small></summary>
        <div className="status-detail">
          <dl>{result.categories.map(category => <div key={category.id}><dt>{CATEGORY_LABELS[category.id][lang]}</dt><dd>{category.score} / {category.weight}</dd></div>)}</dl>
          {result.knockouts.map((knockout, index) => <p key={index} className="status-knockout">{knockout[lang]}</p>)}
          <button className="button secondary small-button" onClick={onEvidence}>{t('評価の根拠を見る', 'See the evidence')}<Icon name="arrow" size={14} /></button>
        </div>
      </details></li>
      <li className={counts.answered === counts.total ? 'done' : counts.answered + counts.asked > 0 ? 'active' : ''}><span>{counts.answered === counts.total ? <Icon name="check" size={13} /> : 2}</span><div><strong>{t('窓口への確認', 'Office checks')}</strong><small data-testid="status-offices">{t(`回答 ${counts.answered}/${counts.total} · 回答待ち ${status.waiting.length} · 未照会 ${counts.notAsked}`, `Answered ${counts.answered}/${counts.total} · Waiting ${status.waiting.length} · Not asked ${counts.notAsked}`)}{counts.ng > 0 && t(` · 不可 ${counts.ng}`, ` · Not allowed ${counts.ng}`)}</small>
        <div className="progress-bar" role="img" aria-label={t(`回答 ${counts.answered}/${counts.total}`, `Answered ${counts.answered}/${counts.total}`)}>{([['answered', counts.answered], ['asked', counts.asked], ['blocked', counts.blocked], ['not-asked', counts.notAsked]] as const).map(([key, value]) => value > 0 && <i key={key} className={key} style={{ flexGrow: value }} />)}</div></div></li>
    </ol>

    <h3>{t('次の対応事項', 'Your next actions')}<span className="inquiry-count">{yours}</span></h3>
    <ul className="status-list" data-testid="status-todo">
      {status.todo.map(entry => <Row key={entry.item.id} entry={entry} lang={lang} title={todoReason(entry, lang)} onInquiry={onInquiry} alert={entry.overdue || entry.outcome === 'ng'} />)}
      {status.notAsked.length > 0 && <li><details data-testid="status-not-asked">
        <summary><span className="status-row-main"><strong>{t(`未照会の窓口 ${status.notAsked.length}件`, `${status.notAsked.length} offices have not been asked yet`)}</strong><small>{status.notAsked.slice(0, 3).map(entry => entry.item.topic[lang]).join(t('、', ', '))}{status.notAsked.length > 3 && t(' ほか', ' and more')}</small></span></summary>
        <ul className="status-list nested">{status.notAsked.map(entry => <Row key={entry.item.id} entry={entry} lang={lang} onInquiry={onInquiry} />)}</ul>
      </details></li>}
      {unsaved && onSave && <li className="plain">
        <span className="status-row-main"><strong>{t('この候補地を保存する', 'Save this site')}</strong><small>{t('保存すると、全候補地の進捗一覧と比較に並びます。', 'Saved sites appear on the progress board and in the comparison.')}</small></span>
        <button className="button secondary action-pill" onClick={onSave}>{t('保存', 'Save')}</button>
      </li>}
      {yours === 0 && <li className="quiet">{t('いま次の対応事項はありません。', 'Nothing for you to do right now.')}</li>}
    </ul>

    <h3>{t('回答待ち（照会済み）', 'Waiting on an office')}<span className="inquiry-count">{status.waiting.length}</span></h3>
    <ul className="status-list" data-testid="status-waiting">
      {status.waiting.map(entry => {
        const days = waitingDays(entry.record.date, today)
        const asked = entry.record.date ? t(`${entry.record.date} に照会`, `Asked ${entry.record.date}`) : t('照会日の記録なし', 'No inquiry date')
        return <Row key={entry.item.id} entry={entry} lang={lang} onInquiry={onInquiry} note={asked + (days === null ? '' : days === 0 ? t(' · 今日', ' · today') : t(` · ${days}日経過`, ` · ${days} days ago`))} />
      })}
      {!status.waiting.length && <li className="quiet">{t('返事を待っている窓口はありません。', 'No office reply is outstanding.')}</li>}
    </ul>

    <h3>{t('エージェントの処理履歴', 'What PikaSite (AI) has done')}</h3>
    <ul className="status-list status-ai" data-testid="status-ai">
      <li className="plain"><span className="status-row-main"><strong>{busy ? t('公開データを取得して評価中です', 'Fetching public data and evaluating') : t('公開データで一次評価を済ませました', 'Screened the site with public data')}</strong><small>{busy ? t('終わると結果が更新されます。', 'Results update when it finishes.') : `${jstDate(result.evaluatedAt, lang)} · ${t('電力・災害・法規制・規模', 'power, hazards, regulation, scale')}`}</small></span><span className={`status-dot ${busy ? 'caution' : 'pass'}`} /></li>
      <li className="plain"><span className="status-row-main"><strong>{t(`窓口ごとの質問と文面を${drafts}件用意しました`, `Prepared questions and draft messages for ${drafts} offices`)}</strong><small>{t('電話台本とメール文面です。送信・電話はあなたが行います。', 'Phone scripts and email text. You send and call.')}</small></span><span className="status-dot pass" /></li>
      {status.emails > 0 && <li className="plain"><span className="status-row-main"><strong>{t(`あなたが送ったメール ${status.emails}件を記録しました`, `Logged ${status.emails} emails you sent`)}</strong></span><span className="status-dot pass" /></li>}
      {mailControl}
      {status.calls > 0 && <li className="plain"><span className="status-row-main"><strong>{t(`AI通話（デモ）の記録 ${status.calls}件`, `${status.calls} AI call (demo) records`)}</strong><small>{t('デモです。実際の窓口には発信していません。', 'Demo only. No office was dialled.')}</small></span><span className="status-dot unknown" /></li>}
      <li className="quiet">{busy ? t('このほかに自動で動いている作業はありません。', 'Nothing else is running automatically.') : t('いま自動で動いている作業はありません。PikaSiteが窓口に勝手に連絡することはありません。', 'Nothing is running automatically now. PikaSite never contacts an office on its own.')}</li>
    </ul>

    <details className="status-all" data-testid="status-all">
      <summary>{t(`すべての確認事項（${progress.length}件）`, `All checks (${progress.length})`)}</summary>
      <ul className="status-list">{progress.map(entry => <Row key={entry.item.id} entry={entry} lang={lang} onInquiry={onInquiry} alert={entry.overdue || entry.outcome === 'ng'} />)}</ul>
    </details>

    {status.recent.length > 0 && <><h3>{t('最近の動き', 'Recent activity')}</h3>
      <ol className="status-recent" data-testid="status-recent">{status.recent.map(({ item, event }, index) => <li key={index}><time dateTime={event.at}>{jstDate(event.at)}</time><span>{item.topic[lang]} — {eventLabel(event, lang)}</span></li>)}</ol></>}
  </details></>
}
