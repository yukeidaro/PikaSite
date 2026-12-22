import { projectRead, projectWrite } from '../backend/cloudStore'
import { AccountHeader, TrialBanner, WorkspaceChip } from '../backend/account'
import { Feedback } from '../backend/launcher'
import { Suspense, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { api, emptyBrief, readResearch } from '../agent'
import type { Brief, MapAction, Message, Reply, ResearchTask } from '../agent'
import { readLanguage, writeLanguage } from '../storage'
import { text, type Lang } from '../types'
import { Icon, Modal, SectionBoundary } from './ui'
import { lazyRetry } from '../lazyRetry'
import { PikaAvatar } from './PikaAvatar'
import '../conversation.css'

const ResearchMap = lazyRetry(() => import('./ResearchMap'))
const SESSION = 'pikasite:conversation:v1'
type Session = { messages: Message[]; brief: Brief; focus: MapAction | null; ready: boolean; gaps: string[]; tasks: ResearchTask[] }
const fresh = (): Session => ({ messages: [], brief: { ...emptyBrief }, focus: null, ready: false, gaps: [], tasks: [] })
function restore(): Session {
  try {
    const value = JSON.parse(projectRead(SESSION,sessionStorage) || 'null')
    if (!value || !Array.isArray(value.messages) || !value.brief || !Array.isArray(value.tasks) || !Array.isArray(value.gaps)) return fresh()
    if (value.messages.some((m: Message) => !['user', 'assistant'].includes(m.role) || typeof m.content !== 'string')) return fresh()
    return { ...value, tasks: value.tasks.map((t: ResearchTask) => t.status === 'researching' ? { ...t, status: 'failed', error: 'Research was interrupted. Retry to continue.' } : t) }
  } catch { return fresh() }
}
function CitedAnswer({ task }: { task: ResearchTask }) {
  const answer = task.answer || task.error || task.question
  const allowed = new Set(task.sources?.map(source => source.url))
  const parts: ReactNode[] = []
  const tokens = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*]+)\*\*/g
  let previous = 0
  for (const match of answer.matchAll(tokens)) {
    parts.push(answer.slice(previous, match.index))
    parts.push(match[3] ? <strong key={match.index}>{match[3]}</strong> : allowed.has(match[2]) ? <a key={match.index} href={match[2]} target="_blank" rel="noreferrer">{match[1]}</a> : match[1])
    previous = match.index! + match[0].length
  }
  parts.push(answer.slice(previous))
  return <p>{parts}</p>
}
const copy = {
  en: { title: 'Where will you build your next data center?', placeholder: 'Which country are you considering?', followup: 'Tell Pika a little more…', send: 'Send message', map: 'Map workspace', connect: 'Connect AI', connected: 'AI connected', connection: 'AI connection', new: 'New conversation', stop: 'Stop', thinking: 'Pika is thinking…', brief: 'Your site brief', research: 'Research missing information', researching: 'Researching public sources', sources: 'Public sources', unknown: 'Still to confirm', retry: 'Retry unfinished research', checked: 'topics researched', sourceNote: 'Public research is not confirmation from an authority.', mapNote: 'Approximate location · not a parcel boundary', startOver: 'Start a new conversation?', resetNote: 'This clears the current conversation and research. Your saved map candidates are kept.', cancel: 'Cancel', reset: 'Start new', keyNote: 'Connect your OpenAI account for conversation and web research. API usage is billed to that account.', keyPrivacy: 'The key stays in this local server’s memory. It is never saved in browser storage or the repository.', keyAction: 'Connect', connecting: 'Connecting…', disconnect: 'Disconnect', disconnected: 'Connect AI to send your message. Your draft is kept.', serviceError: 'AI service unavailable. Retry the connection.', savedError: 'This browser could not save the conversation. Keep this tab open.', openMap: 'Open parcel workspace', noAnswer: 'No answer was added. You can edit or retry your message.', interrupted: 'Stopped. Completed findings are kept; unfinished questions remain open.', connectionReady: 'Connected to OpenAI. You can chat and research public sources.', researchPlan: 'Questions to investigate', country: 'Country', location: 'Location', budget: 'Budget', power: 'IT power', timeline: 'Operating date', mapView: 'Map', conversationView: 'Conversation' },
  ja: { title: '次のデータセンターは、どの国に？', placeholder: 'どの国で検討していますか？', followup: 'Pikaに続きを伝える…', send: 'メッセージを送信', map: '地図ワークスペース', connect: 'AIを接続', connected: 'AI接続済み', connection: 'AI接続', new: '新しい会話', stop: '停止', thinking: 'Pikaが考えています…', brief: '検討条件', research: '不足情報を調査する', researching: '公開資料を調査中', sources: '公開資料', unknown: '要確認', retry: '未完了の調査を再試行', checked: '項目の調査完了', sourceNote: '公開資料の調査は、機関による確認ではありません。', mapNote: 'おおよその位置・敷地境界ではありません', startOver: '新しい会話を始めますか？', resetNote: 'この会話と調査を消去します。保存した候補地は残ります。', cancel: 'キャンセル', reset: '新しく始める', keyNote: '会話とウェブ調査にはOpenAIを接続してください。API利用料は接続したアカウントに請求されます。', keyPrivacy: 'キーはローカルサーバーのメモリだけに保持し、ブラウザやリポジトリには保存しません。', keyAction: '接続する', connecting: '接続中…', disconnect: '接続を解除', disconnected: 'AIを接続すると送信できます。入力内容は保持しています。', serviceError: 'AIサービスに接続できません。再試行してください。', savedError: '会話を保存できませんでした。このタブを開いたままにしてください。', openMap: '敷地ワークスペースを開く', noAnswer: '回答は追加されていません。編集または再送信できます。', interrupted: '停止しました。完了した調査を保持し、未完了の質問は要確認のままです。', connectionReady: 'OpenAIに接続済みです。会話と公開資料の調査を利用できます。', researchPlan: '調査する質問', country: '国', location: '地域', budget: '予算', power: 'IT電力', timeline: '稼働時期', mapView: '地図', conversationView: '会話' },
}
export default function Conversation() {
  const [lang, setLang] = useState<Lang>(() => readLanguage().lang)
  const t = copy[lang]
  const [session, setSession] = useState<Session>(restore)
  useEffect(()=>{
    const refresh=(event:Event)=>{if ((event as CustomEvent<string>).detail===SESSION) setSession(restore())}
    window.addEventListener('pika:projects',refresh)
    return ()=>window.removeEventListener('pika:projects',refresh)
  },[])
  const [draft, setDraft] = useState('')
  const [connected, setConnected] = useState(false)
  const [service, setService] = useState<'checking' | 'available' | 'unavailable'>('checking')
  const [busy, setBusy] = useState<'chat' | 'research' | null>(null)
  const [error, setError] = useState('')
  const [storageError, setStorageError] = useState(false)
  const [connectionOpen, setConnectionOpen] = useState(false)
  const [confirmNew, setConfirmNew] = useState(false)
  const [key, setKey] = useState('')
  const [connecting, setConnecting] = useState(false)
  const [connectionError, setConnectionError] = useState('')
  const [mobileView, setMobileView] = useState<'conversation' | 'map'>('conversation')
  const controller = useRef<AbortController | null>(null)
  const composer = useRef<HTMLTextAreaElement>(null)
  const end = useRef<HTMLDivElement>(null)
  const hasMap = !!session.brief.location && !!session.focus
  const started = session.messages.length > 0
  const workspace = `${import.meta.env.BASE_URL}?workspace=map${session.focus ? `&focus=${session.focus.longitude},${session.focus.latitude}` : ''}`
  const checkConnection = () => api<{ connected: boolean }>('/api/status').then(s => { setConnected(s.connected); setService('available') }).catch(() => { setConnected(false); setService('unavailable') })
  useEffect(() => { void checkConnection(); window.addEventListener('focus', checkConnection); return () => { window.removeEventListener('focus', checkConnection); controller.current?.abort() } }, [])
  useEffect(() => { document.documentElement.lang = lang; document.title = 'PikaSite — Your site research partner' }, [lang])
  useEffect(() => { try { projectWrite(SESSION, session.messages.length || session.tasks.length ? JSON.stringify(session) : null,sessionStorage); setStorageError(false) } catch { setStorageError(true) } }, [session])
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' }) }, [session.messages, session.tasks, busy])
  const switchLanguage = () => { const next = lang === 'en' ? 'ja' : 'en'; setLang(next); try { writeLanguage(next) } catch { setStorageError(true) } }
  const openConnection = () => { setConnectionError(''); setKey(''); setConnectionOpen(true) }
  const send = async (value = draft) => {
    const content = value.trim()
    if (!content || busy) return
    if (!connected) { setDraft(content); setError(t.disconnected); openConnection(); return }
    const messages: Message[] = [...session.messages, { role: 'user', content }]
    const abort = new AbortController(); controller.current = abort
    setBusy('chat'); setError('')
    try {
      const reply = await api<Reply>('/api/chat', { messages, findings: session.tasks.filter(task => task.status === 'researched').map(task => ({ topic: task.name, answer: task.answer, sources: task.sources })) }, abort.signal)
      const locationChanged = reply.brief.country !== session.brief.country || reply.brief.location !== session.brief.location
      const briefChanged = Object.keys(emptyBrief).some(k => reply.brief[k as keyof Brief] !== session.brief[k as keyof Brief])
      setSession(previous => ({ messages: [...messages, { role: 'assistant', content: reply.message }], brief: reply.brief, focus: reply.map.move ? reply.map : locationChanged ? null : previous.focus ? { ...previous.focus, layer: reply.map.layer } : null, ready: reply.ready, gaps: reply.gaps, tasks: briefChanged ? [] : previous.tasks }))
      setDraft('')
    } catch (failure) { if (!abort.signal.aborted) setError(`${failure instanceof Error ? failure.message : t.serviceError} ${t.noAnswer}`) }
    finally { setBusy(null); composer.current?.focus() }
  }
  const research = async () => {
    if (busy || !session.ready) return
    if (!connected) { openConnection(); return }
    const abort = new AbortController(); controller.current = abort
    setBusy('research'); setError('')
    const topics = session.tasks.length ? session.tasks.filter(task => task.status !== 'researched').map(task => task.id) : undefined
    try {
      const response = await fetch('/api/research', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ brief: session.brief, topics, language: lang }), signal: abort.signal })
      await readResearch(response, task => setSession(previous => ({ ...previous, tasks: [...previous.tasks.filter(t => t.id !== task.id), task].sort((a, b) => ['power', 'planning', 'risk'].indexOf(a.id) - ['power', 'planning', 'risk'].indexOf(b.id)) })))
    } catch (failure) { if (!abort.signal.aborted) setError(failure instanceof Error ? failure.message : t.serviceError) }
    finally { setBusy(null); setSession(previous => ({ ...previous, tasks: previous.tasks.map(task => task.status === 'researching' ? { ...task, status: 'failed', error: t.interrupted } : task) })) }
  }
  const stop = () => { controller.current?.abort(); setError(t.interrupted) }
  const reset = () => { controller.current?.abort(); setSession(fresh()); setDraft(''); setError(''); setConfirmNew(false); setMobileView('conversation'); composer.current?.focus() }
  return <main className={`conversation-shell${hasMap ? ' with-research-map' : ''}`}>
    <TrialBanner lang={lang} />
    <Feedback lang={lang} page="map" position={session.focus?.longitude != null && session.focus.latitude != null ? [session.focus.longitude, session.focus.latitude] : undefined} />
    <header className="pika-header"><AccountHeader lang={lang} />
      <a className="pika-brand" href={import.meta.env.BASE_URL} onClick={event => { event.preventDefault(); if (started) setConfirmNew(true) }} aria-label="PikaSite"><PikaAvatar /><strong>PikaSite</strong><WorkspaceChip lang={lang} /></a>
      <nav aria-label={lang === 'ja' ? 'ワークスペース' : 'Workspace'}>
        {started && <button className="quiet-control new-conversation" onClick={() => setConfirmNew(true)}><Icon name="plus" size={16} /><span>{t.new}</span></button>}
        <a className="quiet-control workspace-link" href={workspace}><Icon name="map" size={16} /><span>{t.map}</span></a>
        <button className="quiet-control connection-control" onClick={openConnection}><span className={`connection-dot${connected ? ' is-connected' : ''}`} /><span>{connected ? t.connected : t.connect}</span></button>
        <button className="quiet-control conversation-language" aria-label={text('英語に切り替え','Switch to Japanese')[lang]} onClick={switchLanguage}>{lang === 'en' ? 'EN' : 'JA'}<Icon name="chevron" size={12} /></button>
      </nav>
    </header>
    {hasMap && <div className="mobile-view-switch" role="group" aria-label={t.map}><button aria-pressed={mobileView === 'conversation'} onClick={() => setMobileView('conversation')}>{t.conversationView}</button><button aria-pressed={mobileView === 'map'} onClick={() => setMobileView('map')}>{t.mapView}</button></div>}
    <div className={`conversation-workspace mobile-${mobileView}`}>
      {hasMap && <section className="research-map-panel" aria-label={t.map}>
        <SectionBoundary lang={lang}><Suspense fallback={<div className="research-map-loading" role="status">{lang === 'ja' ? '地図を読み込み中…' : 'Loading map…'}</div>}><ResearchMap focus={session.focus!} lang={lang} /></Suspense></SectionBoundary>
        <div className="research-map-heading"><Icon name="pin" size={17} /><div><strong>{session.focus!.label || session.brief.location}</strong><span>{t.mapNote}</span></div></div>
        <a className="open-parcel-workspace" href={workspace}>{t.openMap}<Icon name="arrow" size={16} /></a>
      </section>}
      <section className={`conversation-pane${started ? ' has-conversation' : ' conversation-welcome'}`} aria-label={lang === 'ja' ? 'Pikaとの会話' : 'Conversation with Pika'}>
        {!started ? <div className="welcome-intro"><PikaAvatar size="hero" busy={busy === 'chat'} /><h1>{t.title}</h1></div> : <>
          <div className="conversation-heading"><PikaAvatar /><div><h1>{session.brief.location || (lang === 'ja' ? '候補地を探す' : 'Find your next site')}</h1><span>{lang === 'ja' ? 'Pikaと一緒に、ひとつずつ。' : 'With Pika, one question at a time.'}</span></div></div>
          <div className="conversation-scroll">
            {session.brief.country && <details className="site-brief"><summary>{t.brief}<span>{Object.values(session.brief).filter(Boolean).length} / 5</span></summary><dl>{Object.entries(session.brief).map(([field, value]) => <div key={field}><dt>{t[field as keyof Brief]}</dt><dd>{value || '—'}</dd></div>)}</dl></details>}
            <div className="conversation-messages" role="log" aria-label={lang === 'ja' ? '会話の履歴' : 'Conversation history'} aria-live="polite" aria-relevant="additions text">
              {session.messages.map((message, index) => <div className={`chat-message message-${message.role}`} key={index}>{message.role === 'assistant' && <PikaAvatar />}<div><span className="message-author">{message.role === 'assistant' ? 'Pika' : lang === 'ja' ? 'あなた' : 'You'}</span><p>{message.content}</p></div></div>)}
              {busy === 'chat' && <p className="thinking-status" role="status"><span className="thinking-dots"><i /><i /><i /></span>{t.thinking}</p>}
            </div>
            {session.ready && !session.tasks.length && <div className="research-plan"><h2>{t.researchPlan}</h2><ul>{session.gaps.map(gap => <li key={gap}>{gap}</li>)}</ul><button className="button primary" disabled={!!busy} onClick={research}><Icon name="search" size={16} />{t.research}</button></div>}
            {!!session.tasks.length && <section className="research-tasks" aria-label={t.researching}><div className="research-title"><h2>{busy === 'research' ? t.researching : t.sources}</h2><span>{session.tasks.filter(task => task.status === 'researched').length} / 3 {t.checked}</span></div>{session.tasks.map(task => <details className={`research-task task-${task.status}`} key={task.id}><summary><span className={`task-icon ${task.id}`}><Icon name={task.id === 'power' ? 'power' : task.id === 'planning' ? 'regulation' : 'hazards'} size={18} /></span><span><strong>{lang === 'ja' ? ({ power: '電力', planning: '規制・許認可', risk: '敷地リスク' }[task.id] || task.name) : task.name}</strong><small>{task.status === 'researching' ? (lang === 'ja' ? '調査中…' : 'Searching…') : task.status === 'researched' ? (lang === 'ja' ? '公開資料を確認' : 'Sources found') : t.unknown}</small></span><Icon name={task.status === 'researched' ? 'check' : 'chevron'} size={15} /></summary><div className="research-task-body"><CitedAnswer task={task} />{task.sources?.length ? <ol className="research-sources">{task.sources.map(source => <li key={source.url}><a href={source.url} target="_blank" rel="noreferrer">{source.title}<Icon name="arrow" size={13} /></a></li>)}</ol> : null}{task.status === 'researched' && <small>{t.sourceNote}</small>}</div></details>)}{!busy && session.tasks.some(task => task.status === 'failed') && <button className="button secondary" onClick={research}>{t.retry}</button>}</section>}
            <div ref={end} />
          </div>
        </>}
        <div className="composer-area">
          {!started && busy === 'chat' && <p className="thinking-status initial-thinking" role="status">{t.thinking}</p>}
          {error && <p className="conversation-error" role="alert">{error}</p>}
          {storageError && <p className="conversation-error" role="alert">{t.savedError}</p>}
          <form className="pika-composer" onSubmit={event => { event.preventDefault(); void send() }}>
            <textarea ref={composer} rows={2} value={draft} maxLength={6000} aria-label={started ? t.followup : t.placeholder} placeholder={started ? t.followup : t.placeholder} disabled={!!busy} onChange={event => setDraft(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send() } }} />
            <div className="composer-toolbar">{busy ? <button type="button" className="composer-send" onClick={stop} aria-label={t.stop}><span className="stop-square" /></button> : <button className="composer-send" type="submit" disabled={!draft.trim()} aria-label={t.send}><Icon name="arrow" size={20} /></button>}</div>
          </form>
        </div>
      </section>
    </div>
    {connectionOpen && <Modal title={t.connection} lang={lang} onClose={() => { if (!connecting) { setConnectionOpen(false); setKey('') } }} className="connection-dialog"><div className="dialog-content">{connected ? <><p>{t.connectionReady}</p><button className="button secondary" disabled={connecting} onClick={async () => { setConnecting(true); try { await api('/api/disconnect', {}); setConnected(false); setConnectionError('') } catch (failure) { setConnectionError(failure instanceof Error ? failure.message : t.serviceError) } finally { setConnecting(false) } }}>{t.disconnect}</button></> : <form onSubmit={async event => { event.preventDefault(); setConnecting(true); setConnectionError(''); try { await api('/api/connect', { key: key.trim() }); setConnected(true); setService('available'); setConnectionOpen(false); setError('') } catch (failure) { setConnectionError(failure instanceof Error ? failure.message : t.serviceError) } finally { setKey(''); setConnecting(false) } }}><p>{t.keyNote}</p><label htmlFor="openai-key">OpenAI API key</label><input id="openai-key" type="password" autoComplete="off" spellCheck={false} required value={key} onChange={event => setKey(event.target.value)} placeholder="sk-…" /><p className="connection-privacy">{t.keyPrivacy}</p>{service === 'unavailable' && <p className="conversation-error">{t.serviceError}</p>}<button className="button primary" disabled={connecting || !key.trim()}>{connecting ? t.connecting : t.keyAction}</button></form>}{connectionError && <p className="conversation-error" role="alert">{connectionError}</p>}</div></Modal>}
    {confirmNew && <Modal title={t.startOver} lang={lang} onClose={() => setConfirmNew(false)} className="connection-dialog"><div className="dialog-content"><p>{t.resetNote}</p><div className="reset-actions"><button className="button secondary" onClick={() => setConfirmNew(false)}>{t.cancel}</button><button className="button primary" onClick={reset}>{t.reset}</button></div></div></Modal>}
  </main>
}
