import { createContext, useContext } from 'react'
import { text, type Lang } from '../types'

export const Account = createContext<{email: string; plan: string; logout: () => void} | null>(null)
export function AccountHeader({lang}: {lang: Lang}) {
  const account = useContext(Account)
  if (!account) return null
  return <span className="account-header"><span title={account.email}>{account.email}</span>
    <small>{account.plan === 'unlimited' ? text('無制限', 'Unlimited')[lang] : account.plan}</small>
    <button onClick={account.logout}>{text('ログアウト', 'Sign out')[lang]}</button></span>
}
