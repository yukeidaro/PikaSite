import { useContext } from 'react'
import { Account } from '../backend/account'
import { text, type Lang } from '../types'
import { Icon } from './ui'

export function ProgressNavButton({ lang, open, onOpen }: { lang: Lang; open: boolean; onOpen: () => void }) {
  const account = useContext(Account)
  return account ? <button data-testid="open-progress-nav" aria-expanded={open} onClick={onOpen}><Icon name="list" size={17} />{text('進捗', 'Progress')[lang]}</button> : null
}
