import { createContext, useContext, useId, useState } from 'react'
import { text, type Lang } from '../types'
import type { SaveState } from './cloudStore'
import { backendConfigured, monthlyUsage } from './client'
import { planLabel } from './model'
import type { Workspace } from './workspaces'
import { previewLimit, trialContact, trialUntil, type Membership } from './trials'

export const Account = createContext<{
  id:string; email:string; plan:string; save:SaveState; logout:() => void
  workspaces: Workspace[]; workspace?: Workspace; membership?: Membership; trialOnly?: boolean; switchSpace: (slug: string) => Promise<boolean>
} | null>(null)
export function WorkspaceChip({lang}: {lang: Lang}) {
  const workspace = useContext(Account)?.workspace
  return workspace && <span className="workspace-chip" title={workspace.name[lang]}>{workspace.name[lang]}</span>
}
export function TrialBanner({lang}: {lang: Lang}) {
  const account = useContext(Account)
  const membership = account?.membership
  if (!membership || previewLimit(membership, account?.workspace?.settings.disclosure) === undefined) return null
  return <aside className="workspace-trial no-print" data-testid="workspace-trial">
    <span>{trialUntil(membership.expires_at, lang)}</span><span>{trialContact[lang]}</span>
  </aside>
}
const kinds = [text('用地の評価','Site evaluations'),text('用地の読み込み','Site imports'),text('成果表の表示','Survey views'),text('レポートの表示','Report views'),text('書き出し','Exports'),text('照会文のコピー','Inquiry copies')]
export function AccountHeader({lang}: {lang: Lang}) {
  const account = useContext(Account)
  const spaceId = useId()
  const [counts,setCounts]=useState<number[]|null>()
  const [switching,setSwitching]=useState(false)
  const [switchError,setSwitchError]=useState(false)
  if (!account) return <>{backendConfigured() && <button className="header-login no-print" title={text('いまはこの端末にだけ保存されます。ログインするとクラウドにも保存できます。','Saved on this device only for now. Sign in to also save to the cloud.')[lang]} onClick={()=>window.dispatchEvent(new Event('pika:login'))}>{text('ログイン','Sign in')[lang]}</button>}</>
  const status = account.save==='saved' ? text('クラウドに保存済み','Saved to cloud') : account.save==='saving' ? text('保存中…','Saving…') : text('オフライン · この端末にだけ保存','Offline · saved on this device only')
  return <details className="account-header" onToggle={async e=>{
    if (!e.currentTarget.open) return
    setCounts(undefined)
    const result=await monthlyUsage(account.id)
    setCounts(result.ok ? result.value : null)
  }}><summary aria-label={text('アカウント','Account')[lang]}>{account.email.slice(0,1).toUpperCase()}</summary>
    <section><strong>{account.email}</strong>{account.plan && <small>{planLabel(account.plan,lang)}</small>}
    {!!account.workspaces.length && <div className="workspace-switcher"><label htmlFor={spaceId}>{text('ワークスペース','Workspace')[lang]}</label>
      <select id={spaceId} value={account.workspace?.slug ?? ''} disabled={switching} onChange={async event => {
        setSwitching(true)
        setSwitchError(false)
        if (!await account.switchSpace(event.target.value)) { setSwitching(false); setSwitchError(true) }
      }}>
        {!account.trialOnly && <option value="">{text('個人','Personal')[lang]}</option>}
        {account.workspaces.map(space => <option key={space.id} value={space.slug}>{space.name[lang]}</option>)}
      </select>
    </div>}
    {switchError && <small role="alert">{text('変更を同期できませんでした。接続を確認して、もう一度切り替えてください。','Could not sync changes. Check your connection and try switching again.')[lang]}</small>}
    <b>{text('今月の利用回数','Usage this month')[lang]}</b>
    {counts ? <dl>{kinds.map((k,i)=><div key={k.en}><dt>{k[lang]}</dt><dd>{counts[i]}</dd></div>)}</dl> : <small>{(counts===null ? text('取得できませんでした','Usage unavailable') : text('読み込み中…','Loading…'))[lang]}</small>}
    <small role="status">{status[lang]}</small><button onClick={account.logout}>{text('ログアウト','Sign out')[lang]}</button></section></details>
}
