import { Component, createContext, useContext, Suspense, useRef, useState, type ReactNode } from 'react'
import { text, type Lang } from '../types'
import { lazyRetry, retryFailedChunks } from '../lazyRetry'
import type { FeedbackContext } from './model'

const Panel = lazyRetry(() => import('./FeedbackPanel'))

/**
 * The feedback form downloads its code on first use. In a tab left open while a new version was published
 * that download fails, and without this the failure replaced the whole workspace with 「画面を復旧できませんでした」.
 */
class PanelBoundary extends Component<{ children: ReactNode; lang: Lang; close: () => void }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(error: unknown) { console.error('PikaSite feedback form failed to load', error) }
  render() {
    if (!this.state.failed) return this.props.children
    const t = (ja: string, en: string) => text(ja, en)[this.props.lang]
    return <div className="app-notice feedback-failed" role="alert" data-testid="feedback-failed">
      {t('フィードバック画面を開けませんでした。ページを再読み込みしてください。地図と保存データはそのままです。', 'The feedback form could not be opened. Please reload the page. The map and your saved data are unchanged.')}
      <button className="button primary" onClick={() => location.reload()}>{t('再読み込み', 'Reload')}</button>
      <button className="button secondary" onClick={() => { retryFailedChunks(); this.props.close() }}>{t('閉じる', 'Close')}</button>
    </div>
  }
}
export const FeedbackView = createContext<Omit<FeedbackContext, 'lang'>>({page: 'map'})

export function Feedback({table, inline, lang, ...overrides}: Partial<Omit<FeedbackContext, 'lang'>> & {
  lang: FeedbackContext['lang']; table?: boolean; inline?: boolean
}) {
  const context = {...useContext(FeedbackView), ...overrides, lang}
  const [snapshot, setSnapshot] = useState<FeedbackContext | null>(null)
  const launcher = useRef<HTMLButtonElement>(null)
  return <><button ref={launcher} className={table || inline ? 'feedback-link no-print' : 'feedback-launch no-print'} aria-haspopup="dialog" onClick={() => setSnapshot(context)}>
    {(table ? text('この表へのフィードバック','Feedback on this table') : text('フィードバックはこちら','Send feedback'))[context.lang]}</button>
    {snapshot && <PanelBoundary lang={context.lang} close={() => setSnapshot(null)}><Suspense fallback={null}><Panel context={snapshot} table={table} close={() => { setSnapshot(null); requestAnimationFrame(() => launcher.current?.focus()) }} /></Suspense></PanelBoundary>}</>
}
