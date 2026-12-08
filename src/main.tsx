import React, { lazy, Suspense } from 'react'
import ReactDOM from 'react-dom/client'
import { text } from './types'
import './styles.css'

const Workspace = lazy(() => import('./Workspace'))
const Gate = import.meta.env.VITE_SUPABASE_URL?.trim() && import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() ? lazy(() => import('./backend/Gate')) : null
const lang = document.documentElement.lang === 'en' ? 'en' : 'ja'
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><Suspense fallback={<div className="research-map-loading" role="status">{text('読み込み中…','Loading…')[lang]}</div>}>
    {Gate ? <Gate required={import.meta.env.VITE_REQUIRE_LOGIN === '1'}><Workspace /></Gate> : <Workspace />}
  </Suspense></React.StrictMode>,
)
