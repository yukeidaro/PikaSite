import { text, type Lang } from '../types'
import { GoogleMailError } from './googleMail'

export function googleMailErrorText(error: unknown, lang: Lang) {
  const t = (ja: string, en: string) => text(ja, en)[lang]
  return error instanceof GoogleMailError
    ? { blocked: t('サインインの画面を開けませんでした。ブラウザでこのサイトのポップアップを許可してから、もう一度押してください。', 'The sign-in window was blocked. Allow pop-ups for this site in your browser, then try again.'), closed: t('サインインが完了しませんでした。', 'Sign-in did not finish.'), denied: t('Googleでの許可がされませんでした。', 'Google access was not granted.'), expired: t('サインインの有効期限が切れました。もう一度サインインしてください。', 'Your sign-in expired. Please sign in again.'), failed: t('Gmailとの通信に失敗しました。', 'Gmail request failed.') }[error.kind]
    : t('Gmailとの通信に失敗しました。', 'Gmail request failed.')
}
