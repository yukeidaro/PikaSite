import { createContext, lazy, useContext, Suspense, useRef, useState } from 'react'
import { text } from '../types'
import type { FeedbackContext } from './model'

const Panel = lazy(() => import('./FeedbackPanel'))
export const FeedbackView = createContext<Omit<FeedbackContext, 'lang'>>({page: 'map'})

export function Feedback({table, inline, lang, ...overrides}: Partial<Omit<FeedbackContext, 'lang'>> & {
  lang: FeedbackContext['lang']; table?: boolean; inline?: boolean
}) {
  const context = {...useContext(FeedbackView), ...overrides, lang}
  const [snapshot, setSnapshot] = useState<FeedbackContext | null>(null)
  const launcher = useRef<HTMLButtonElement>(null)
  return <><button ref={launcher} className={table || inline ? 'feedback-link no-print' : 'feedback-launch no-print'} aria-haspopup="dialog" onClick={() => setSnapshot(context)}>
    {(table ? text('この表へのフィードバック','Feedback on this table') : text('フィードバックはこちら','Send feedback'))[context.lang]}</button>
    {snapshot && <Suspense fallback={null}><Panel context={snapshot} table={table} close={() => { setSnapshot(null); requestAnimationFrame(() => launcher.current?.focus()) }} /></Suspense>}</>
}
