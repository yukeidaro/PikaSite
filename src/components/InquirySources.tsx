import developmentReview from '../../research/inzai/verification-development.md?url'
import fireReview from '../../research/inzai/verification-fire.md?url'
import utilitiesReview from '../../research/inzai/verification-utilities.md?url'
import { INQUIRY_UI } from '../engine/inquiries'
import type { Inquiry } from '../engine/inquiries'
import type { Lang, MunicipalData, MunicipalOffice } from '../types'
import { text } from '../types'

const reviews = [
  ['verification-fire.md', fireReview],
  ['verification-development.md', developmentReview],
  ['verification-utilities.md', utilitiesReview],
]
const contactScope: Record<string, ReturnType<typeof text>> = {
  'utilities-O01': text('掲載番号は分岐工事の検査・書類の問い合わせ。給水事業者・大口協議先は要確認。', 'The printed number concerns branch-work inspection and documents; confirm the provider and large-demand consultation contact.'),
  'utilities-O03': text('県営水道の担当区域に限る。', 'Limited to the prefectural utility’s service area.'),
  'utilities-O08': text('団の代表照会先。開発・新規加入の専用窓口は不明。', 'General inquiry contact; a dedicated development or new-service intake is not established.'),
  'utilities-O11': text('高圧・特別高圧の申込概要についての問い合わせ。正式申込・審査先は要確認。', 'Application-overview inquiry for high/extra-high voltage; confirm formal filing and review channels separately.'),
}

export function RegulatorySources({ data, lang, expanded = false }: { data: MunicipalData | null; lang: Lang; expanded?: boolean }) {
  if (!data) return null
  const sources = [...new Map(data.rules.flatMap(rule => rule.sources).map(source => [source.url, source])).values()]
  return <details className="regulatory-sources" open={expanded}><summary>{INQUIRY_UI.sources[lang]}</summary>
    <p>{text('提示引用のみ。取得日は調査記録によるもので、取得証跡・現行版・個別適用は未照合です。', 'Supplied excerpts only. Retrieval dates are from the research; acquisition evidence, current versions and site applicability were not independently established.')[lang]}</p>
    {reviews.map(([name, url]) => <p key={name}><a href={url} target="_blank" rel="noreferrer">{name}</a> · {text('引用の検証記録', 'Verification record for the excerpts')[lang]}</p>)}
    {sources.map(source => <p key={source.url}><a href={source.url} target="_blank" rel="noreferrer">{source.title}</a> · {source.retrievedAt}</p>)}
  </details>
}

export function printedContact(office: MunicipalOffice | undefined, kind: 'phone' | 'email') {
  const value = office?.[kind]
  const format = kind === 'phone' ? /^\+?[\d-]+$/ : /^[\w.%+-]+@[\w.-]+\.[a-z]{2,}$/i
  if (!office || typeof value !== 'string' || !format.test(value)) return null
  const digits = (value: string) => value.replace(/[^\d]/g, '')
  const source = office.sources.find(source => source.quotes.some(quote => {
    const normalized = quote.normalize('NFKC')
    return kind === 'phone' ? digits(normalized).includes(digits(value)) : normalized.includes(value)
  }))
  return source ? { value, source } : null
}

export function OfficeContact({ office, lang }: { office: MunicipalOffice; lang: Lang }) {
  const mainSource = office.sources.find(source => source.url === office.url) ?? office.sources[0]
  const phone = printedContact(office, 'phone'), email = printedContact(office, 'email')
  return <div className="inquiry-office-contact">
    {[phone, email].map(contact => contact && <p key={contact.value}>{contact.value} · {text('掲載資料の連絡先：', 'Contact as printed in ')[lang]}<a href={contact.source.url} target="_blank" rel="noreferrer">{contact.source.title}</a> · {contact.source.retrievedAt}</p>)}
    <p><a href={office.url} target="_blank" rel="noreferrer">{phone || email
      ? text('公式窓口ページ', 'Official office page')[lang]
      : text('連絡先未確認 — 公式ページを開く', 'Contact not confirmed — open the official page')[lang]}</a>{mainSource && ` · ${mainSource.retrievedAt}`}
      {' · '}{text('この敷地の提出先・許可権者は要確認', 'Submitting office and permitting authority for this site: to be confirmed')[lang]}</p>
    {contactScope[office.id] && <p className="small">{contactScope[office.id][lang]}</p>}
  </div>
}

export function SiteRuleChecks({ item, lang, expanded = false }: { item: Inquiry; lang: Lang; expanded?: boolean }) {
  if (!item.rules.length) return null
  return <div className="site-rule-checks">
    <p>{text('上記の敷地・計画値と下記の一般則を比較できます。適用・例外・未収録の基準は窓口確認。敷地の許可を示しません。', 'Compare the site and concept values above with the general rules below. Confirm applicability, exceptions and unlisted criteria with the office. This is not site approval.')[lang]}</p>
    <details open={expanded}><summary>{text('引用上の一般則', 'General rules as quoted')[lang]}</summary>
      {item.rules.map(rule => <section key={rule.id}>
        <p>{rule.excerpt[lang]}</p>
        {rule.sources.map((source, index) => <p className="small" key={index}>
          {text('引用上の一般則：', 'General rule as quoted from ')[lang]}<a href={source.url} target="_blank" rel="noreferrer">{source.title} · {source.section}</a> {text(`（取得記録 ${source.retrievedAt}）— 窓口確認`, `(retrieved ${source.retrievedAt}) — confirm with the office`)[lang]}
        </p>)}
      </section>)}
    </details>
  </div>
}
