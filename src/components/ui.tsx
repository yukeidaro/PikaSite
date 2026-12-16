import { Feedback } from '../backend/launcher'
import { Component, Fragment, useEffect, useId, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { text, type Lang } from '../types'
import { isChunkError, retryFailedChunks } from '../lazyRetry'
import { tr } from '../i18n'

export function Icon({ name, size = 18 }: { name: string; size?: number }) {
  const paths: Record<string, ReactNode> = {
    import: <path d="M12 15V3m-5 5 5-5 5 5M4 16v5h16v-5" />,
    export: <path d="M12 15V3m-5 5 5-5 5 5M4 16v5h16v-5" />,
    plus: <path d="M12 5v14M5 12h14" />,
    map: <><path d="m3 5 6-2 6 2 6-2v16l-6 2-6-2-6 2Z" /><path d="M9 3v16M15 5v16" /></>,
    folder: <path d="M3 6a2 2 0 0 1 2-2h5l2.5 3H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
    folderOpen: <><path d="M2 17V6a2 2 0 0 1 2-2h5l3 3h7a2 2 0 0 1 2 2"/><path d="M2 18l3-7h18l-3 8a2 2 0 0 1-2 1H4a2 2 0 0 1-2-2Z"/></>,
    list: <path d="M3 5h2m3 0h13M3 12h2m3 0h13M3 19h2m3 0h13" />,
    phone: <path d="M5 3h4l2 5-3 2a14 14 0 0 0 6 6l2-3 5 2v4a2 2 0 0 1-2 2A18 18 0 0 1 3 5a2 2 0 0 1 2-2Z" />,
    email: <><rect x="2" y="4" width="20" height="16" rx="2" /><path d="m3 6 9 7 9-7" /></>,
    search: <><circle cx="10.5" cy="10.5" r="6" /><path d="m15 15 5 5" /></>,
    layers: <><path d="m12 3 10 5-10 5L2 8Z" /><path d="m2 12 10 5 10-5M2 16l10 5 10-5" /></>,
    pin: <><path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z" /><circle cx="12" cy="10" r="2" /></>,
    draw: <><path d="m4 6 14-2 2 15-13 1Z" /><path d="M2 4h4v4H2zm14-2h4v4h-4zm2 15h4v4h-4zM5 18h4v4H5z" fill="currentColor" stroke="none" /></>,
    rectangle: <><rect x="3" y="5" width="18" height="14" rx="1" /><path d="M8 3v4m8-4v4M8 17v4m8-4v4" /></>,
    settings: <><path d="M3 6h18M3 12h18M3 18h18" /><circle cx="8" cy="6" r="2" fill="currentColor" /><circle cx="16" cy="12" r="2" fill="currentColor" /><circle cx="10" cy="18" r="2" fill="currentColor" /></>,
    compare: <><path d="M3 3h7v18H3zM14 3h7v18h-7zM6 8h1m-1 5h1m10-5h1m-1 5h1" /></>,
    arrow: <><path d="M4 12h15m-5-5 5 5-5 5" /></>,
    chevron: <path d="m8 5 7 7-7 7" />,
    check: <path d="m5 12 4 4L19 6" />,
    close: <path d="m6 6 12 12M6 18 18 6" />,
    power: <path d="m13 2-9 12h7l-1 8 10-12h-7Z" />,
    hazards: <><path d="m12 3 10 18H2Z" /><path d="M12 9v5m0 3v1" /></>,
    site: <><path d="m3 8 9-5 9 5v8l-9 5-9-5Z" /><path d="m3 8 9 5 9-5M12 13v8" /></>,
    regulation: <><path d="M4 21h16M6 21V8m6 13V8m6 13V8M3 8h18L12 3Z" /></>,
    surroundings: <><path d="M3 21V9h7v12m0 0V3h8v18m0-9h3v9M2 21h20M6 12v2m7-7v2m2 3v2" /></>,
    connectivity: <><circle cx="12" cy="18" r="1" /><path d="M8 14a6 6 0 0 1 8 0M5 10a10 10 0 0 1 14 0M2 6a15 15 0 0 1 20 0" /></>,
    report: <><path d="M5 3h10l4 4v14H5Z" /><path d="M14 3v5h5M8 12h8m-8 4h6" /></>,
    save: <><path d="M5 3h14v18l-7-4-7 4Z" /></>,
    cube: <><path d="m12 2 9 5v10l-9 5-9-5V7Z" /><path d="m3 7 9 5 9-5m-9 5v10" /></>,
    focus: <><path d="M3 8V3h5m8 0h5v5M3 16v5h5m8 0h5v-5" /><circle cx="12" cy="12" r="3" /></>,
    edit: <><path d="m4 16 12-12 4 4L8 20H4Z" /><path d="m13 7 4 4" /></>,
    info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v6m0-11v1" /></>,
    copy: <><rect x="8" y="7" width="12" height="14" rx="1" /><path d="M15 7V3H4v14h4" /></>,
    print: <><path d="M7 8V3h10v5M7 17H3V8h18v9h-4M7 14h10v7H7Z" /><path d="M17 11h1" /></>,
    globe: <><circle cx="12" cy="12" r="9" /><ellipse cx="12" cy="12" rx="4" ry="9" /><path d="M3 12h18" /></>,
    cooling: <><path d="M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7M8 4l4 4 4-4M8 20l4-4 4 4" /></>,
    building: <><path d="M4 21V7l8-4 8 4v14ZM8 10h2m4 0h2m-8 4h2m4 0h2m-5 7v-4h2v4" /></>,
    civil: <><path d="m2 18 6-9 5 6 4-4 5 7M2 21h20M6 5l2-2 2 2" /></>,
    access: <><path d="m8 2-4 20m12-20 4 20M12 3v4m0 3v4m0 3v4" /></>,
    rotateLeft: <><path d="M4.5 13a7.5 7.5 0 1 0 2.2-6.3L4 9.5" /><path d="M4 4v5.5h5.5" /></>,
    rotateRight: <><path d="M19.5 13a7.5 7.5 0 1 1-2.2-6.3L20 9.5" /><path d="M20 4v5.5h-5.5" /></>,
    tiltUp: <><path d="M3 19h18" /><path d="m7 15 5-9 5 9" /></>,
    tiltDown: <><path d="M3 19h18" /><path d="M5 15.5 19 11" /></>,
    resetView: <><circle cx="12" cy="12" r="8" /><path d="m12 7 2.5 5H9.5Z" fill="currentColor" /><path d="M12 12v5" /></>,
    autoRotate: <><path d="M20 12a8 8 0 1 1-3-6.2" /><path d="M17 2v4h4" /><path d="m10 9 5 3-5 3Z" fill="currentColor" /></>,
    all: <><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></>,
  }
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name] ?? paths.info}</svg>
}

/** Secondary explanation revealed on hover or keyboard focus; the text stays in the DOM for assistive tech. */
export function Tip({ label, children, className = '', placement = '' }: { label: string; children: ReactNode; className?: string; placement?: '' | 'end' | 'up' | 'up end' }) {
  const id = useId()
  const host = useRef<HTMLSpanElement>(null)
  const [position, setPosition] = useState<CSSProperties | null>(null)
  // Fixed positioning keeps the bubble clear of the scrolling sidebar and result panel.
  const open = () => {
    const rect = host.current?.getBoundingClientRect()
    if (!rect) return
    const up = placement.includes('up') || rect.bottom > innerHeight * .62
    const horizontal = placement.includes('end')
      ? { right: Math.max(8, innerWidth - rect.right - 4), maxWidth: Math.min(264, rect.right - 4) }
      : { left: Math.max(8, rect.left - 4), maxWidth: Math.min(264, innerWidth - rect.left - 4) }
    setPosition({ ...horizontal, ...(up ? { bottom: innerHeight - rect.top + 6 } : { top: rect.bottom + 6 }) })
  }
  const close = () => setPosition(null)
  return <span ref={host} className="tip" onMouseEnter={open} onMouseLeave={close} onFocus={open} onBlur={close}>
    <button type="button" className="tip-trigger" aria-label={label} aria-describedby={id} onKeyDown={event => { if (event.key === 'Escape') close() }}><Icon name="info" size={14} /></button>
    <span id={id} role="tooltip" className={`tip-bubble ${className}`} data-open={!!position} style={position ?? undefined}>{children}</span>
  </span>
}

export function Modal({ title, children, onClose, lang, className = '', initialFocus, modal = true }: { title: string; children: ReactNode; onClose?: () => void; lang: Lang; className?: string; initialFocus?: string; modal?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  const close = useRef(onClose)
  useEffect(() => { close.current = onClose })
  useEffect(() => {
    const dialog = ref.current
    const previous = document.activeElement
    if (modal) dialog?.showModal()
    else dialog?.show()
    dialog?.querySelector<HTMLElement>(initialFocus ?? '.dialog-heading h2')?.focus()
    // A non-modal notice leaves the page usable: a click elsewhere or Escape dismisses it, and the click still lands.
    const outside = (event: PointerEvent) => { if (dialog && event.target instanceof Node && !dialog.contains(event.target)) close.current?.() }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') close.current?.() }
    if (!modal) { document.addEventListener('pointerdown', outside, true); document.addEventListener('keydown', escape) }
    return () => {
      document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', escape)
      dialog?.close()
      if (modal && previous instanceof HTMLElement) previous.focus()
    }
  }, [initialFocus, modal])
  return <dialog ref={ref} className={`dialog ${className}`} onCancel={event => { event.preventDefault(); onClose?.() }} aria-label={title}>
    <div className="dialog-heading no-print"><h2 tabIndex={-1}>{title}</h2>{!className.includes('site-drawer') && !className.includes('report-dialog') && <Feedback inline lang={lang} />}{onClose && <button className="icon-button" aria-label={tr('close', lang)} onClick={onClose}><Icon name="close" /></button>}</div>
    {children}
  </dialog>
}

export class RecoveryBoundary extends Component<{ children: ReactNode; lang: Lang; onClose: () => void }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    return this.state.failed ? <Modal title={tr('storageError', this.props.lang)} lang={this.props.lang} onClose={this.props.onClose}><p className="dialog-content" role="alert">{tr('storageError', this.props.lang)}</p></Modal> : this.props.children
  }
}

/**
 * Keeps a failure inside one sheet or dialog. Without it, any error opening 調査成果表 or 検討書 reached
 * WorkspaceBoundary and replaced the whole map workspace with 「画面を復旧できませんでした」.
 * With modalTitle the fallback is shown in its own dialog (for children that render their own dialog).
 */
export class SectionBoundary extends Component<{ children: ReactNode; lang: Lang; modalTitle?: string; onClose?: () => void }, { failed?: unknown; attempt: number }> {
  state: { failed?: unknown; attempt: number } = { attempt: 0 }
  static getDerivedStateFromError(failed: unknown) { return { failed } }
  componentDidCatch(error: unknown) { console.error('PikaSite section failed to render', error) }
  render() {
    const { lang, modalTitle, onClose } = this.props
    if (this.state.failed === undefined) return <Fragment key={this.state.attempt}>{this.props.children}</Fragment>
    const t = (ja: string, en: string) => text(ja, en)[lang]
    const fallback = <div className="dialog-content section-error" role="alert" data-testid="sheet-error">
      <p>{t('この画面を表示できませんでした。地図と保存データはそのままです。', 'This view could not be shown. The map and your saved data are unchanged.')}</p>
      {isChunkError(this.state.failed) && <p className="small muted">{t('通信が不安定か、サイトが更新された可能性があります。再試行で直らないときは、ページを再読み込みしてください。', 'The connection may be unstable or the site was just updated. If retrying does not help, reload the page.')}</p>}
      <div className="login-required-actions"><button className="button primary" onClick={() => { retryFailedChunks(); this.setState(state => ({ failed: undefined, attempt: state.attempt + 1 })) }}>{t('再試行', 'Retry')}</button><button className="button secondary" onClick={() => location.reload()}>{t('ページを再読み込み', 'Reload page')}</button></div>
    </div>
    return modalTitle ? <Modal title={modalTitle} lang={lang} onClose={onClose}>{fallback}</Modal> : fallback
  }
}

export class WorkspaceBoundary extends Component<{ children: ReactNode }, { failed: boolean; attempt: number }> {
  state = { failed: false, attempt: 0 }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    return this.state.failed
      ? <main className="workspace-recovery" role="alert"><h1>PikaSite</h1><p>{tr('workspaceError', 'ja')}</p><p>{tr('workspaceError', 'en')}</p><button className="button primary" onClick={() => { retryFailedChunks(); this.setState(state => ({ failed: false, attempt: state.attempt + 1 })) }}>{tr('retry', 'ja')} / {tr('retry', 'en')}</button></main>
      : <div key={this.state.attempt}>{this.props.children}</div>
  }
}

export function CoordinateField({ coordinate, axis, label, lang, onCommit }: { coordinate: number; axis: number; label: string; lang: Lang; onCommit: (coordinate: number) => void }) {
  const [invalid, setInvalid] = useState(false)
  const limit = axis ? 85 : 180
  return <span className="coordinate-field"><input aria-label={label} type="number" step=".000001" min={-limit} max={limit} required defaultValue={coordinate.toFixed(6)} aria-invalid={invalid} onChange={event => setInvalid(!event.currentTarget.validity.valid)} onBlur={event => {
    const value = event.currentTarget.valueAsNumber
    const valid = event.currentTarget.validity.valid && Number.isFinite(value)
    setInvalid(!valid)
    if (valid && Math.abs(value - coordinate) > .0000005) onCommit(value)
  }} />{invalid && <small className="error-text" role="alert">{tr(axis ? 'invalidLatitude' : 'invalidLongitude', lang)}</small>}</span>
}
