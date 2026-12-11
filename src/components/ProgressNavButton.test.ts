import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Account } from '../backend/account'
import { ProgressNavButton } from './ProgressNavButton'

describe('ProgressNavButton', () => {
  it('only appears for a signed-in account', () => {
    const button = createElement(ProgressNavButton, { lang: 'en', open: false, onOpen() {} })
    expect(renderToStaticMarkup(button)).toBe('')
    const account = { id: 'user', email: 'user@example.invalid', plan: 'free', save: 'saved' as const, logout() {} }
    const html = renderToStaticMarkup(createElement(Account.Provider, { value: account }, button))
    expect(html).toContain('data-testid="open-progress-nav"')
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('Progress')
  })
})
