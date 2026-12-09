import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { text, type Lang } from '../types'
import { requestRevision, type DraftRequest, type Proposal } from '../engine/draftAssist'

const assistUrl = import.meta.env.VITE_DRAFT_ASSIST_URL?.trim()
export const draftHeading = text('電力供給の事前相談（下書き・未送信）', 'Electricity supply pre-consultation (draft · unsent)')
type Props = { lang: Lang; draft: string; generated: string; edited: string | null; facts: DraftRequest['facts']; save: (value: string | null) => void }
type Selection = { start: number; end: number; top: number }
export function DraftEditor({lang, draft, generated, edited, facts, save}: Props) {
  const editor = useRef<HTMLTextAreaElement>(null)
  const mirror = useRef<HTMLDivElement>(null)
  const [selection, select] = useState<Selection>({start:0,end:0,top:0})
  const [undo, setUndo] = useState<{before:string; automatic:boolean; after:string} | null>(null)
  useLayoutEffect(() => {
    const field = editor.current!
    const resize = () => { field.style.height = 'auto'; field.style.height = field.scrollHeight + field.offsetHeight - field.clientHeight + 'px' }
    resize()
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [draft])
  function selectionChanged(field: HTMLTextAreaElement) {
    if (!assistUrl || !mirror.current) return
    const start = field.selectionStart, end = field.selectionEnd
    mirror.current.textContent = field.value.slice(0,field.selectionDirection === 'backward' ? start : end) + '\u200b'
    select({start,end,top:Math.min(field.offsetHeight, mirror.current.offsetHeight - field.scrollTop)})
  }
  return <>
    <label htmlFor="consultation-body" className="draft-heading">{draftHeading[lang]}</label>
    <div className="draft-editor">
      <textarea id="consultation-body" className="draft-text" ref={editor} value={draft} onChange={e => { setUndo(null); save(e.target.value) }} onSelect={e => selectionChanged(e.currentTarget)} />
      {assistUrl && <>
        <div ref={mirror} aria-hidden="true" className="draft-text draft-mirror" />
        <Assist key={JSON.stringify([lang,draft,facts,selection.start,selection.end])} lang={lang} draft={draft} facts={facts} selection={selection} apply={after => {
          setUndo({before:draft,automatic:edited === null,after}); save(after); select({start:0,end:0,top:0})
        }} />
      </>}
    </div>
    {edited !== null && <p>{text('手で編集した文面です。入力を変えても自動では書き換わりません。','You edited this draft. Changing the inputs will leave your wording in place.')[lang]} <button className="button secondary" onClick={() => {
      if (draft === generated || window.confirm(text('手で編集した文面を破棄しますか？','Discard your edits?')[lang])) { setUndo(null); save(null) }
    }}>{text('自動の文面に戻す','Restore generated draft')[lang]}</button></p>}
    {undo && undo.after === draft && <button className="button secondary" onClick={() => { save(undo.automatic && generated === undo.before ? null : undo.before); setUndo(null) }}>{text('元に戻す','Undo revision')[lang]}</button>}
  </>
}

function Assist({lang,draft,facts,selection,apply}: Pick<Props,'lang'|'draft'|'facts'> & {selection:Selection; apply:(value:string)=>void}) {
  const [instruction, instruct] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [proposal, propose] = useState<Proposal | null>(null)
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [])
  const partial = selection.start !== selection.end
  const start = partial ? selection.start : 0, end = partial ? selection.end : draft.length
  const selectedText = draft.slice(start,end)
  function cancel() {
    controller.current?.abort(); setBusy(false); propose(null); instruct(''); setError(false)
  }
  async function request() {
    const current = new AbortController()
    controller.current = current
    setBusy(true); setError(false)
    try {
      const next = await requestRevision(assistUrl, {lang,draft,facts,selectionStart:start,selectionEnd:end,selectedText,instruction},current.signal)
      if (!current.signal.aborted) propose(next)
    } catch { if (!current.signal.aborted) setError(true) }
    finally { if (!current.signal.aborted) setBusy(false) }
  }
  return <div className={'draft-assist' + (partial ? ' selection' : '')} style={partial ? {top:selection.top} : undefined}>
    {proposal ? <>
      <b>{text('変更前','Before')[lang]}</b><pre>{selectedText}</pre>
      <b>{text('変更後','After')[lang]}</b><pre>{proposal.replacement}</pre>{proposal.note && <p>{proposal.note}</p>}
      <button className="button primary" onClick={() => apply(draft.slice(0,start) + proposal.replacement + draft.slice(end))}>{text('反映する','Apply')[lang]}</button>
    </> : <>
      <label>{(partial ? text('この部分をどう直しますか？','How should this selection change?') : text('文面全体について依頼','Request changes to the whole draft'))[lang]}
        <textarea value={instruction} onChange={e => instruct(e.target.value)} disabled={busy} /></label>
      <p>{text('選んだ文面と候補地の数値をAIに送ります。地権者の氏名などは含めないでください。','The selection and site figures go to the AI. Leave out landowners’ names and personal information.')[lang]} {text('文脈として本文全体も送ります。','The full body is also sent for context.')[lang]}</p>
      <button className="button secondary" disabled={busy || !instruction.trim()} onClick={request}>{text('AIに直してもらう','Ask AI to revise')[lang]}</button>
    </>}
    {(busy || proposal) && <button className="button secondary" onClick={cancel}>{text('やめる','Cancel')[lang]}</button>}
    {error && <p role="alert">{text('修正案を取得できませんでした。もう一度お試しください。','Could not retrieve a revision. Please try again.')[lang]}</p>}
  </div>
}
