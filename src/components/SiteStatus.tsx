import type { ReactNode } from 'react'
import { STATUS_LABELS, type Inquiry } from '../engine/inquiries'
import { hasRecordedUtilityValues } from '../engine/inquiryAnswers'
import { contactState, eventLabel, itemProgress, officeOutcome, prefectureOutcome, siteStatus, todoReason, waitingDays, type ProgressItem } from '../engine/officeProgress'
import { jstDate } from '../format'
import { CATEGORY_LABELS } from '../i18n'
import { text, type Evaluation, type InquiryRecords, type Lang } from '../types'
import { OutcomeChip } from './OfficeProgress'
import { Icon } from './ui'

type Props = {
  result: Evaluation; items: Inquiry[]; records: InquiryRecords; lang: Lang; decision: string
  unsaved: boolean; busy: boolean
  onInquiry: (id?: string) => void; onEvidence: () => void; onSave: () => void; onBoard?: () => void
}

/** Everything recorded for one office check, shown when its row is opened. */
function OfficeDetail({ entry, lang, onInquiry }: { entry: ProgressItem; lang: Lang; onInquiry: (id?: string) => void }) {
  const t = (ja: string, en: string) => text(ja, en)[lang]
  const { item, record } = entry
  const prefecture = prefectureOutcome(item.id, record) || record.prefecture?.note || record.prefecture?.who ? record.prefecture : undefined
  const rows: [string, ReactNode][] = [
    [t('窓口', 'Office'), item.office[lang]],
    [t('状況', 'Status'), <>{contactState(entry, lang)}{record.date && ` · ${record.date}`}{record.beforeBoundary && ` · ${t('境界変更前の回答', 'answered before the boundary change')}`}</>],
    [t('結果', 'Result'), officeOutcome(record) ? <OutcomeChip outcome={officeOutcome(record)} lang={lang} /> : t('未記入', 'Not recorded')],
    ...(prefecture ? [[t('県の窓口', 'Prefecture office'), <><OutcomeChip outcome={prefecture.outcome} lang={lang} />{[prefecture.date, prefecture.who, prefecture.note].filter(Boolean).join(' · ')}</>] as [string, ReactNode]] : []),
    ...(record.who ? [[t('確認先', 'Contact'), record.who] as [string, ReactNode]] : []),
    ...(record.sentRecipient ? [[t('送信した宛先', 'Sent to'), record.sentRecipient] as [string, ReactNode]] : []),
    ...(record.answer.trim() ? [[t('回答', 'Reply'), <span className="status-answer">{record.answer}</span>] as [string, ReactNode]] : []),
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
export function SiteStatus({ result, items, records, lang, decision, unsaved, busy, onInquiry, onEvidence, onSave, onBoard }: Props) {
  const t = (ja: string, en: string) => text(ja, en)[lang]
  const today = jstDate(new Date().toISOString())
  const progress = itemProgress(items, records, today)
  const status = siteStatus(progress)
  const { counts } = status
  const drafts = items.filter(item => item.id !== 'lots').length
  const yours = status.todo.length + (status.notAsked.length ? 1 : 0) + (unsaved ? 1 : 0)
  const tiles: [string, string | number, string][] = [
    [t('あなたの対応', 'For you'), yours, yours ? 'attention' : ''],
    [t('返事待ち', 'Waiting'), counts.asked, ''],
    [t('回答済み', 'Answered'), `${counts.answered}/${counts.total}`, ''],
    [t('不可', 'Refused'), counts.ng, counts.ng ? 'alert' : ''],
  ]
  return <section className="site-status" data-testid="site-status">
    <div className="status-tiles" data-testid="status-tiles">{tiles.map(([label, value, tone]) => <div key={label} className={tone}><small>{label}</small><strong>{value}</strong></div>)}</div>

    <ol className="status-stages">
      <li className="done"><span><Icon name="check" size={13} /></span><details data-testid="status-screening">
        <summary><strong>{t('公開データの一次評価', 'Public-data screening')}</strong><small>{decision} · {result.score}/100 · {t(`データ充足 ${result.completeness}%`, `data ${result.completeness}% complete`)}</small></summary>
        <div className="status-detail">
          <dl>{result.categories.map(category => <div key={category.id}><dt>{CATEGORY_LABELS[category.id][lang]}</dt><dd>{category.score} / {category.weight}</dd></div>)}</dl>
          {result.knockouts.map((knockout, index) => <p key={index} className="status-knockout">{knockout[lang]}</p>)}
          <button className="button secondary small-button" onClick={onEvidence}>{t('評価の根拠を見る', 'See the evidence')}<Icon name="arrow" size={14} /></button>
        </div>
      </details></li>
      <li className={counts.answered === counts.total ? 'done' : counts.answered + counts.asked > 0 ? 'active' : ''}><span>{counts.answered === counts.total ? <Icon name="check" size={13} /> : 2}</span><div><strong>{t('窓口への確認', 'Office checks')}</strong><small data-testid="status-offices">{t(`回答 ${counts.answered}/${counts.total} · 返事待ち ${counts.asked} · 未照会 ${counts.notAsked}`, `Answered ${counts.answered}/${counts.total} · Waiting ${counts.asked} · Not asked ${counts.notAsked}`)}{counts.ng > 0 && t(` · 不可 ${counts.ng}`, ` · Not allowed ${counts.ng}`)}</small>
        <div className="progress-bar" role="img" aria-label={t(`回答 ${counts.answered}/${counts.total}`, `Answered ${counts.answered}/${counts.total}`)}>{([['answered', counts.answered], ['asked', counts.asked], ['blocked', counts.blocked], ['not-asked', counts.notAsked]] as const).map(([key, value]) => value > 0 && <i key={key} className={key} style={{ flexGrow: value }} />)}</div></div></li>
    </ol>

    <h3>{t('あなたがやること', 'Your next actions')}<span className="inquiry-count">{yours}</span></h3>
    <ul className="status-list" data-testid="status-todo">
      {status.todo.map(entry => <Row key={entry.item.id} entry={entry} lang={lang} title={todoReason(entry, lang)} onInquiry={onInquiry} alert={entry.overdue || entry.outcome === 'ng'} />)}
      {status.notAsked.length > 0 && <li><details data-testid="status-not-asked">
        <summary><span className="status-row-main"><strong>{t(`まだ聞いていない窓口が${status.notAsked.length}件あります`, `${status.notAsked.length} offices have not been asked yet`)}</strong><small>{status.notAsked.slice(0, 3).map(entry => entry.item.topic[lang]).join(t('、', ', '))}{status.notAsked.length > 3 && t(' ほか', ' and more')}</small></span></summary>
        <ul className="status-list nested">{status.notAsked.map(entry => <Row key={entry.item.id} entry={entry} lang={lang} onInquiry={onInquiry} />)}</ul>
      </details></li>}
      {unsaved && <li className="plain">
        <span className="status-row-main"><strong>{t('この候補地を保存する', 'Save this site')}</strong><small>{t('保存すると、全候補地の進捗一覧と比較に並びます。', 'Saved sites appear on the progress board and in the comparison.')}</small></span>
        <button className="button secondary action-pill" onClick={onSave}>{t('保存', 'Save')}</button>
      </li>}
      {yours === 0 && <li className="quiet">{t('いまあなたがやることはありません。', 'Nothing for you to do right now.')}</li>}
    </ul>

    <h3>{t('返事待ち（窓口が確認中）', 'Waiting on an office')}<span className="inquiry-count">{status.waiting.length}</span></h3>
    <ul className="status-list" data-testid="status-waiting">
      {status.waiting.map(entry => {
        const days = waitingDays(entry.record.date, today)
        const asked = entry.record.date ? t(`${entry.record.date} に照会`, `Asked ${entry.record.date}`) : t('照会日の記録なし', 'No inquiry date')
        return <Row key={entry.item.id} entry={entry} lang={lang} onInquiry={onInquiry} note={asked + (days === null ? '' : days === 0 ? t(' · 今日', ' · today') : t(` · ${days}日経過`, ` · ${days} days ago`))} />
      })}
      {!status.waiting.length && <li className="quiet">{t('返事を待っている窓口はありません。', 'No office reply is outstanding.')}</li>}
    </ul>

    <h3>{t('PikaSite（AI）が進めたこと', 'What PikaSite (AI) has done')}</h3>
    <ul className="status-list status-ai" data-testid="status-ai">
      <li className="plain"><span className="status-row-main"><strong>{busy ? t('公開データを取得して評価中です', 'Fetching public data and evaluating') : t('公開データで一次評価を済ませました', 'Screened the site with public data')}</strong><small>{busy ? t('終わると結果が更新されます。', 'Results update when it finishes.') : `${jstDate(result.evaluatedAt, lang)} · ${t('電力・災害・法規制・規模', 'power, hazards, regulation, scale')}`}</small></span><span className={`status-dot ${busy ? 'caution' : 'pass'}`} /></li>
      <li className="plain"><span className="status-row-main"><strong>{t(`窓口ごとの質問と文面を${drafts}件用意しました`, `Prepared questions and draft messages for ${drafts} offices`)}</strong><small>{t('電話台本とメール文面です。送信・電話はあなたが行います。', 'Phone scripts and email text. You send and call.')}</small></span><span className="status-dot pass" /></li>
      {status.emails > 0 && <li className="plain"><span className="status-row-main"><strong>{t(`あなたが送ったメール ${status.emails}件を記録しました`, `Logged ${status.emails} emails you sent`)}</strong></span><span className="status-dot pass" /></li>}
      {status.calls > 0 && <li className="plain"><span className="status-row-main"><strong>{t(`AI通話（デモ）の記録 ${status.calls}件`, `${status.calls} AI call (demo) records`)}</strong><small>{t('デモです。実際の窓口には発信していません。', 'Demo only. No office was dialled.')}</small></span><span className="status-dot unknown" /></li>}
      <li className="quiet">{busy ? t('このほかに自動で動いている作業はありません。', 'Nothing else is running automatically.') : t('いま自動で動いている作業はありません。PikaSiteが窓口に勝手に連絡することはありません。', 'Nothing is running automatically now. PikaSite never contacts an office on its own.')}</li>
    </ul>

    <details className="status-all" data-testid="status-all">
      <summary>{t(`すべての確認事項（${progress.length}件）`, `All checks (${progress.length})`)}</summary>
      <ul className="status-list">{progress.map(entry => <Row key={entry.item.id} entry={entry} lang={lang} onInquiry={onInquiry} alert={entry.overdue || entry.outcome === 'ng'} />)}</ul>
    </details>

    {status.recent.length > 0 && <><h3>{t('最近の動き', 'Recent activity')}</h3>
      <ol className="status-recent" data-testid="status-recent">{status.recent.map(({ item, event }, index) => <li key={index}><time dateTime={event.at}>{jstDate(event.at)}</time><span>{item.topic[lang]} — {eventLabel(event, lang)}</span></li>)}</ol></>}
    {onBoard && <button className="button secondary small-button" onClick={onBoard}>{t('全候補地の進捗を見る', 'Progress across all sites')}</button>}
  </section>
}
