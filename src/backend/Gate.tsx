import { Suspense, useEffect, useReducer, useRef, useState, useLayoutEffect, type ReactNode } from 'react'
import { text, type Lang } from '../types'
import { readLanguage } from '../storage'
import { startCloud, type SaveState } from './cloudStore'
import { Account } from './account'
import { getSession, isAllowed, observeSession, openLoginLink, recordEvent, signInWithEmail, signOut, withClient, workspaceMemberships } from './client'
import { gateReducer } from './model'
import { Feedback } from './launcher'
import type { Workspace } from './workspaces'
import { trialContact, trialExpired, workspaceAccess, type Membership } from './trials'

// Set when this browser asks for a login email, so the link from that email signs in without another click.
// Anything else that opens the link (a mail scanner, another device) must press the button, and so cannot use it up unseen.
const REQUESTED = 'pikasite:login-requested:v1'
const REQUESTED_WS = 'pikasite:login-workspace'
const spacePreference = (id: string) => `pika:space:${id}`
function requestedSpace(id: string) {
  const direct = new URLSearchParams(location.search).get('ws')
  if (direct !== null) return direct
  try { return localStorage.getItem(spacePreference(id)) } catch { return null }
}

const opened = new Set<string>()
function SignedIn({id,email,plan,lang,logout,membership,trialOnly,children}:{
  id:string; email:string; plan:string; lang:Lang; logout:()=>void; membership?:Membership; trialOnly?:boolean; children:ReactNode
}) {
  const [save,setSave]=useState<SaveState>('saving')
  const [workspaces,setWorkspaces]=useState<Workspace[]>()
  const preference = spacePreference(id)
  const selectedSlug = membership?.slug
  const [workspace,setWorkspace]=useState<Workspace>()
  const [ready,setReady]=useState(false)
  const sync=useRef<ReturnType<typeof startCloud>>(null)
  useEffect(()=>{
    const abort = new AbortController()
    const deadline = window.setTimeout(() => abort.abort(), 5000)
    let active = true
    void withClient(async client => {
      const {data,error} = await client.from('pikasite_workspaces').select('id,slug,name,settings').order('slug').abortSignal(abort.signal)
      if (error) throw error
      return data.length ? (await import('./workspaces')).parseWorkspaces(data) : []
    }).then(result => {
      window.clearTimeout(deadline)
      if (!active) return
      const spaces = result.ok ? result.value : []
      const direct = new URLSearchParams(location.search).get('ws')
      const slug = selectedSlug ?? requestedSpace(id)
      const selected = spaces.find(space => space.slug === slug)
      if (selected && direct !== null) try { localStorage.setItem(preference, selected.slug) } catch { /* URL still opens it. */ }
      if (selected && direct !== selected.slug) {
        const url = new URL(location.href)
        url.searchParams.set('ws',selected.slug)
        history.replaceState(history.state,'',url)
      }
      setWorkspace(selected)
      setWorkspaces(spaces)
    })
    return () => { active=false; abort.abort(); window.clearTimeout(deadline) }
  },[id,preference,selectedSlug])
  useEffect(()=>{
    if (opened.has(id)) return
    opened.add(id)
    recordEvent('app_open',lang)
  // Once per account per page load; a later language switch is not a new visit.
  },[id])
  useLayoutEffect(()=>{
    if (!workspaces || (selectedSlug && workspace?.slug !== selectedSlug)) return
    const stop=startCloud(id,setSave,key=>window.dispatchEvent(new CustomEvent('pika:projects',{detail:key})),workspace?.id)
    sync.current=stop
    setReady(true)
    return () => { sync.current=null; stop() }
  },[id,workspaces,workspace,selectedSlug])
  async function switchSpace(slug: string) {
    if (!slug && trialOnly) return false
    if (slug === (workspace?.slug ?? '') || slug && !workspaces?.some(space => space.slug === slug)) return true
    try { if (!await sync.current?.flush()) return false } catch { return false }
    const url = new URL(location.href)
    for (const key of ['site', 'region', 'focus', 'targetMw', 'targetStated']) url.searchParams.delete(key)
    if (slug) {
      url.searchParams.set('ws',slug)
      url.searchParams.set('workspace','map')
      if (url.hash === '#agent') url.hash = ''
    } else url.searchParams.delete('ws')
    try { localStorage.setItem(preference,slug) } catch { if (!slug) url.searchParams.set('ws','') }
    history.replaceState(history.state,'',url)
    location.reload()
    return true
  }
  const loading = <div className="research-map-loading" role="status">{text('読み込み中…','Loading…')[lang]}</div>
  if (workspaces && selectedSlug && workspace?.slug !== selectedSlug) return <main className="login-page" lang={lang}><section className="login-card">
    <p role="alert">{text('ワークスペースを読み込めませんでした。','Could not load the workspace.')[lang]}</p>
    <button onClick={() => location.reload()}>{text('再試行','Retry')[lang]}</button>
    <button onClick={logout}>{text('ログアウト','Sign out')[lang]}</button>
  </section></main>
  return <Account.Provider value={{id,email,plan,logout,save,workspace,membership,trialOnly,workspaces:workspaces ?? [],switchSpace}}>
    {/* Lazy routes must not suspend the layout effect that owns the active store. */}
    <Suspense fallback={loading}>{ready ? children : loading}</Suspense>
  </Account.Provider>
}

function LocalWorkspace({children}:{children:ReactNode}) {
  // Read local storage after the previous account's layout-effect cleanup.
  const [ready,setReady]=useState(false)
  useLayoutEffect(()=>setReady(true),[])
  return ready ? children : null
}

export default function Gate({children, required}: {children: ReactNode; required: boolean}) {
  const [lang, setLang] = useState<Lang>(() => {
    try { return localStorage.getItem('sitecheck:language:v1') === 'en' ? 'en' : 'ja' } catch { return 'ja' }
  })
  const t = (ja: string, en: string) => text(ja, en)[lang]
  const [state, dispatch] = useReducer(gateReducer, {status: 'checking'})
  const workspaceLink = Boolean(new URLSearchParams(location.search).get('ws'))
  const [login,showLogin]=useState(false)
  useEffect(()=>{
    const open=()=>showLogin(true)
    window.addEventListener('pika:login',open)
    return ()=>window.removeEventListener('pika:login',open)
  },[])
  const [userId,setUserId]=useState('')
  const [remaining,setRemaining]=useState(0)
  useEffect(()=>{
    if (!remaining) return
    const timer=setTimeout(()=>setRemaining(remaining-1),1000)
    return ()=>clearTimeout(timer)
  },[remaining])
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [refresh, retry] = useReducer(n => n + 1, 0)
  const [link, setLink] = useState(() => new URLSearchParams(location.search).get('login') ?? '')
  const [linkFailed, setLinkFailed] = useState(false)
  const linkSeen = useRef(false)
  const viewed = useRef(false)
  async function openLink() {
    setBusy(true); setError(false)
    try {
      const url = new URL(location.href)
      const ws = localStorage.getItem(REQUESTED_WS)
      if (ws && !url.searchParams.has('ws') && Date.now() - Number(localStorage.getItem(REQUESTED)) < 3600_000) {
        url.searchParams.set('ws',ws)
        history.replaceState(history.state,'',url)
      }
    } catch { /* Optional preference. */ }
    const result = await openLoginLink(link)
    try { localStorage.removeItem(REQUESTED); localStorage.removeItem(REQUESTED_WS) } catch { /* storage unavailable */ }
    setBusy(false); setLink(''); setLinkFailed(!result.ok)
    if (result.ok) { recordEvent('login_done', lang); retry() }
  }
  useEffect(() => {
    if (!link) return
    const url = new URL(location.href)
    url.searchParams.delete('login')
    history.replaceState(history.state, '', url)
  }, [link])
  useEffect(() => {
    if (state.status !== 'signedOut' || viewed.current || !(required || login || link)) return
    viewed.current = true
    recordEvent('login_view', lang)
  // Once per page load, when the login card is first shown to someone signed out.
  }, [state.status, required, login, link])
  useEffect(() => {
    if (!link || state.status !== 'signedOut' || linkSeen.current) return
    linkSeen.current = true
    recordEvent('login_link', lang)
    let asked = 0
    try { asked = Number(localStorage.getItem(REQUESTED)) } catch { /* storage unavailable */ }
    if (Date.now() - asked < 3600_000) void openLink()
  // Runs once, when the first session check finds nobody signed in.
  }, [link, state.status])
  useEffect(() => {
    let current = true
    let generation = 0
    let identity: string | undefined
    async function check() {
      const id = ++generation
      const session = await getSession()
      if (!current || id !== generation) return
      if (!session.ok) return dispatch({type: 'error'})
      if (!session.value) return dispatch({type: 'signedOut'})
      identity = session.value.user.id
      const [invite, memberships] = await Promise.all([isAllowed(), workspaceMemberships()])
      if (!current || id !== generation) return
      if (!invite.ok || !memberships.ok) return dispatch({type: 'error'})
      const access = workspaceAccess(invite.value, memberships.value, requestedSpace(identity))
      if (access.status === 'expired') {
        setLang(readLanguage().lang)
        return dispatch({type: 'expired'})
      }
      setUserId(session.value.user.id)
      dispatch({type: 'signedIn', email: session.value.user.email || '', plan: access.plan,
        access: { membership: access.selected, deadline: access.deadline, trialOnly: access.trialOnly } })
    }
    void check()
    const observer = observeSession(session => {
      if (!current) return
      if (!session) {
        generation++
        identity = undefined
        dispatch({type: 'signedOut'})
        return
      }
      if (session.user.id !== identity) dispatch({type: 'checking'})
      void check()
    })
    return () => { current = false; void observer.then(result => { if (result.ok) result.value() }) }
  }, [refresh, required])
  const deadline = state.status === 'allowed' ? state.deadline : null
  useEffect(() => {
    if (deadline == null) return
    let timer: ReturnType<typeof setTimeout>
    const check = () => {
      clearTimeout(timer)
      if (deadline <= Date.now()) {
        setLang(readLanguage().lang)
        dispatch({ type: 'expired' })
      }
      else timer = setTimeout(check, Math.min(deadline - Date.now(), 2_147_483_647))
    }
    check()
    document.addEventListener('visibilitychange', check)
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', check) }
  }, [deadline])
  async function logout() {
    setBusy(true)
    const result = await signOut()
    setBusy(false)
    setError(!result.ok)
    if (result.ok) dispatch({type: 'signedOut'})
  }
  const failure = <p role="alert">{t('通信できません。もう一度お試しください。', 'Connection failed. Please try again.')}</p>
  if (state.status === 'allowed') return <SignedIn key={`${userId}:${state.email}:${state.membership?.slug ?? ''}`} id={userId} email={state.email} plan={state.plan} lang={lang} logout={logout} membership={state.membership} trialOnly={state.trialOnly}>{children}{error && failure}</SignedIn>
  if (state.status === 'expired') return <main className="login-page" lang={lang}><section className="login-card">
    <button className="login-language" onClick={() => setLang(lang === 'ja' ? 'en' : 'ja')}>{t('English', '日本語')}</button>
    <h1>{trialExpired[lang]}</h1><p>{trialContact[lang]}</p>
    <button disabled={busy} onClick={logout}>{t('ログアウト','Sign out')}</button>
    {error && failure}
  </section></main>
  if (!required && !login && !link && !workspaceLink && state.status !== 'checking') return <LocalWorkspace>{children}{error && failure}</LocalWorkspace>
  async function sendLink() {
    if (busy || remaining) return
    setBusy(true); setError(false)
    const result=await signInWithEmail(email)
    setBusy(false)
    if (result.ok) {
      setRemaining(60); setLinkFailed(false); dispatch({type:'linkSent'})
      recordEvent('login_request', lang)
      try {
        localStorage.setItem(REQUESTED, String(Date.now()))
        localStorage.setItem(REQUESTED_WS, new URLSearchParams(location.search).get('ws') ?? '')
      } catch { /* storage unavailable */ }
    }
    else setError(true)
  }
  return <main className="login-page" lang={lang}><section className="login-card">
    <button className="login-language" onClick={() => setLang(lang === 'ja' ? 'en' : 'ja')}>{t('English', '日本語')}</button>
    <h1><img src={import.meta.env.BASE_URL + 'pika.svg'} alt="" />PikaSite</h1>
    <p>{t('地図と公開資料で、データセンターの候補地を調べます。','Screen data center sites using maps and public records.')}<br/>{t('確認が必要な項目を整理し、調査票にまとめます。','Track open questions and prepare a site survey sheet.')}</p>
    {state.status === 'checking' ? <p role="status">{t('確認中…','Checking…')}</p> :
      state.status === 'error' ? <>{failure}<button onClick={() => { dispatch({type: 'checking'}); retry() }}>{t('再試行','Retry')}</button></> :
      state.status === 'notAllowed' ? <><p>{t('招待制です。利用については管理者にお問い合わせください。','Access is by invitation. Contact the administrator.')}</p><button disabled={busy} onClick={logout}>{t('ログアウト','Sign out')}</button></> :
      link ? <><p>{t('メールのリンクを確認しました。下のボタンを押すと、ログインが完了します。','Your login link is ready. Press the button to finish signing in.')}</p><button className="button primary" data-testid="open-login-link" disabled={busy} onClick={openLink}>{t('ログインする','Sign in')}</button></> :
      state.status === 'linkSent' ? <><p role="status">{t('メールを確認してください','Check your email.')}</p><button disabled={busy || remaining>0} onClick={sendLink}>{t('再送する','Resend')}{remaining>0 && ' ('+remaining+'s)'}</button></> :
      <>{linkFailed && <p role="alert" data-testid="login-link-failed">{t('このリンクは使えませんでした。期限が切れたか、すでに使われています。もう一度メールアドレスを入力してください。','This link could not be used. It has expired or was already used. Enter your email address again.')}</p>}<form onSubmit={async event => {
        event.preventDefault(); await sendLink()
      }}><label>{t('メールアドレス','Email address')}<input type="email" required autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} /></label>
        <button className="button primary" disabled={busy}>{t('ログイン用リンクを送る','Send login link')}</button></form></>}
    {!required && !workspaceLink && <button onClick={()=>showLogin(false)}>{t('デモに戻る','Return to demo')}</button>}
    <small>{required ? <>{t('はじめての方も、メールアドレスを入れるとログイン用リンクが届き、そのまま登録されます。','New here? Enter your email address: the login link also registers you.')}<span data-testid="login-notice">{t('メールアドレスは、ログインと、アカウントごとの利用状況（開いた画面や操作）の記録に使います。この画面を開いた回数も、個人を特定しない形で記録します。PikaSite についてのご案内をメールでお送りすることがあります。不要な場合は hello@jinai.md までご連絡ください。','Your address is used for signing in and for recording usage per account (screens opened and actions taken). Visits to this screen are also counted without identifying you. We may email you about PikaSite; to stop these emails, write to hello@jinai.md.')}</span></> : t('この端末にだけ保存','Saved on this device only')}</small>
    {error && failure}
  </section><Feedback page="login" lang={lang} /></main>
}
