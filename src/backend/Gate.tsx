import { useEffect, useReducer, useState, type ReactNode } from 'react'
import { text, type Lang } from '../types'
import { Account } from './account'
import { getSession, isAllowed, observeSession, signInWithEmail, signOut } from './client'
import { gateReducer } from './model'
import { Feedback } from './launcher'

export default function Gate({children, required}: {children: ReactNode; required: boolean}) {
  const [lang, setLang] = useState<Lang>(() => {
    try { return localStorage.getItem('sitecheck:language:v1') === 'en' ? 'en' : 'ja' } catch { return 'ja' }
  })
  const t = (ja: string, en: string) => text(ja, en)[lang]
  const [state, dispatch] = useReducer(gateReducer, {status: 'checking'})
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [refresh, retry] = useReducer(n => n + 1, 0)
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
      const plan = await isAllowed()
      if (!current || id !== generation) return
      if (!plan.ok) return dispatch({type: 'error'})
      dispatch({type: 'signedIn', email: session.value.user.email || '', plan: required ? plan.value : plan.value ?? ''})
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
  async function logout() {
    setBusy(true)
    const result = await signOut()
    setBusy(false)
    setError(!result.ok)
    if (result.ok) dispatch({type: 'signedOut'})
  }
  const failure = <p role="alert">{t('通信できません。もう一度お試しください。', 'Connection failed. Please try again.')}</p>
  if (state.status === 'allowed' || !required) return <Account.Provider value={state.status === 'allowed' ? {...state, logout} : null}>{children}{error && failure}</Account.Provider>
  return <main className="login-page"><section className="login-card">
    <button className="login-language" onClick={() => setLang(lang === 'ja' ? 'en' : 'ja')}>{t('English', '日本語')}</button>
    <h1><img src={import.meta.env.BASE_URL + 'pika.svg'} alt="" />PikaSite</h1>
    {state.status === 'checking' ? <p role="status">{t('確認中…','Checking…')}</p> :
      state.status === 'error' ? <>{failure}<button onClick={() => { dispatch({type: 'checking'}); retry() }}>{t('再試行','Retry')}</button></> :
      state.status === 'notAllowed' ? <><p>{t('このメールアドレスはまだ招待されていません','This email address has not been invited yet.')}</p><button disabled={busy} onClick={logout}>{t('ログアウト','Sign out')}</button></> :
      state.status === 'linkSent' ? <><p role="status">{t('メールを確認してください','Check your email.')}</p><button onClick={() => dispatch({type: 'signedOut'})}>{t('戻る','Back')}</button></> :
      <form onSubmit={async event => {
        event.preventDefault(); setBusy(true); setError(false)
        const result = await signInWithEmail(email)
        setBusy(false)
        if (result.ok) dispatch({type: 'linkSent'})
        else setError(true)
      }}><label>{t('メールアドレス','Email address')}<input type="email" required autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} /></label>
        <button className="button primary" disabled={busy}>{t('ログイン用のリンクを送る','Send login link')}</button></form>}
    {error && failure}
  </section><Feedback page="login" lang={lang} /></main>
}
