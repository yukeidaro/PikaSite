import type { MunicipalOffice } from '../types'

/** The phone number or email address of an office, only when one of its quoted sources prints it. */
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
