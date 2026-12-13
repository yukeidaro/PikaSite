import React, { lazy, Suspense } from 'react'
import ReactDOM from 'react-dom/client'
import { text } from './types'
import './styles.css'

const Workspace = lazy(() => import('./Workspace'))
const Gate = import.meta.env.VITE_SUPABASE_URL?.trim() && import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() ? lazy(() => import('./backend/Gate')) : null
const lang = document.documentElement.lang === 'en' ? 'en' : 'ja'

// A tab left open while a new version was published asks for code the server no longer has, so parts of the
// app stop opening until the page is reloaded. Say so, with a reload button. When the published version is
// still this one the failure is network trouble, and the part that failed shows its own retry instead.
let updated: HTMLElement | undefined
window.addEventListener('vite:preloadError', () => {
  const place = () => (document.querySelector('dialog[open]') ?? document.body).append(updated!)
  if (updated) return place()
  const entry = document.querySelector('script[type=module][src]')?.getAttribute('src')
  if (!entry) return
  void fetch(location.pathname, { cache: 'no-store' }).then(reply => reply.ok ? reply.text() : '').then(page => {
    if (updated || !page || page.includes(entry)) return
    const english = document.documentElement.lang === 'en'
    updated = document.createElement('div')
    updated.className = 'app-notice'
    updated.setAttribute('role', 'alert')
    updated.dataset.testid = 'updated-notice'
    const button = document.createElement('button')
    button.className = 'button primary'
    button.textContent = english ? 'Reload' : '再読み込み'
    button.onclick = () => location.reload()
    updated.append(english ? 'PikaSite has been updated. Reload the page to keep going. Saved sites are kept.' : 'PikaSite が新しい版に更新されました。続けるにはページを再読み込みしてください。保存した候補地はそのまま残ります。', button)
    place()
  }, () => { /* offline: the failed part shows its own retry */ })
})
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><Suspense fallback={<div className="research-map-loading" role="status">{text('読み込み中…','Loading…')[lang]}</div>}>
    {Gate ? <Gate required={import.meta.env.VITE_REQUIRE_LOGIN === '1'}><Workspace /></Gate> : <Workspace />}
  </Suspense></React.StrictMode>,
)
