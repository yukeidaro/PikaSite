import { text, type Lang } from '../types'
import { Modal } from './ui'

// Progress tracking belongs to an account: without one the records stay on this device only.
// The notice is non-modal so it never blocks the header tabs or the map; a click elsewhere dismisses it.
export function LoginRequired({ lang, onClose }: { lang: Lang; onClose: () => void }) {
  const t = (ja: string, en: string) => text(ja, en)[lang]
  return <Modal title={t('ログインが必要です', 'Sign-in required')} lang={lang} onClose={onClose} className="login-required-dialog" modal={false}>
    <div className="dialog-content" data-testid="progress-login-required">
      <p>{t('進捗の管理は、ログインして使う機能です。候補地ごとの「やること・返事待ち・結果」をアカウントに保存し、ほかの端末からも続きを確認できます。', 'Progress tracking needs an account. What to do, what is waiting and each office result are kept in your account, so you can pick up from any device.')}</p>
      <p>{t('メールアドレスを入れるとログイン用リンクが届きます。はじめての方も、そのまま登録されます。', 'Enter your email address to get a login link. New users are registered by the same link.')}</p>
      <p className="small muted">{t('候補地の評価と窓口への確認の記録は、ログインしなくても使えます。その場合、記録はこの端末にだけ保存されます。', 'Site evaluation and office-check records work without signing in. They are then saved on this device only.')}</p>
      <div className="login-required-actions"><button className="button primary" data-testid="progress-login" onClick={() => { onClose(); window.dispatchEvent(new Event('pika:login')) }}>{t('ログイン', 'Sign in')}</button><button className="button secondary" onClick={onClose}>{t('閉じる', 'Close')}</button></div>
    </div>
  </Modal>
}
