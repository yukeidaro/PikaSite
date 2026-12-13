// The fixed text of the email a person gets after their first login, and of the note the owner gets about it.
// No AI and nothing about the person goes into it: only the address it is sent to.

export type MailLang = 'ja' | 'en'
export type Mail = { subject: string; text: string }

export const SENDER = { ja: '浅野 悠（Jin AI）', en: 'Yu Asano (Jin AI)', address: 'hello@jinai.md' }

export function welcomeMessage(lang: MailLang): Mail {
  if (lang === 'en') return {
    subject: 'Thank you for signing up to PikaSite',
    text: [
      'Hello, this is Yu Asano from Jin AI.',
      'Thank you for signing up to PikaSite.',
      'PikaSite screens data center sites using maps and public records, tracks the open questions and prepares a site survey sheet.',
      'If anything is unclear or missing as you use it, a reply to this email would help a lot. I am also happy to walk you through it online in about 15 minutes.',
      'We may email you about PikaSite from time to time. If you would rather not receive these, just reply to this email.',
      'Yu Asano\nJin AI\nhttps://pikasite.jinai.md',
    ].join('\n\n') + '\n',
  }
  return {
    subject: 'PikaSite にご登録いただきありがとうございます',
    text: [
      'はじめまして。株式会社Jin AI の浅野 悠です。',
      'このたびは PikaSite にご登録いただき、ありがとうございます。',
      'PikaSite は、地図と公開資料でデータセンターの候補地を調べ、確認が必要な項目を整理して調査票にまとめるツールです。',
      'お使いいただく中で、分かりにくい点や足りない情報がありましたら、このメールへの返信でお知らせいただけると助かります。ご希望があれば、オンラインで 15 分ほどのご説明もいたします。',
      '今後、PikaSite についてのご案内をお送りすることがあります。不要な場合は、このメールにご返信ください。',
      '株式会社Jin AI\n浅野 悠\nhttps://pikasite.jinai.md',
    ].join('\n\n') + '\n',
  }
}

/** One note to the owner for everyone who was just sent the welcome email. Times are shown in Japan time. */
export function ownerNotice(people: { email: string; signedUp: string }[]): Mail {
  const when = (iso: string) => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))
  return {
    subject: `PikaSite に新しい登録が ${people.length} 件ありました`,
    text: [
      'PikaSite にはじめてログインした方に、お礼のメールを自動で送りました。',
      people.map(person => `・${person.email}（登録 ${when(person.signedUp)}）`).join('\n'),
      'このメールは PikaSite から自動で送っています。',
    ].join('\n\n') + '\n',
  }
}
