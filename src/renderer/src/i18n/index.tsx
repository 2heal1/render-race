import React, { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { MESSAGES, type Locale, type MessageCatalog } from './messages'

const LOCALE_STORAGE_KEY = 'render-race:v1:locale'

function detectSystemLocale(): Locale {
  if (typeof navigator !== 'undefined') {
    const lang = (navigator.language || (navigator.languages && navigator.languages[0]) || '').toLowerCase()
    if (lang.startsWith('zh')) return 'zh'
  }
  return 'en'
}

function getInitialLocale(): Locale {
  try {
    const saved = localStorage.getItem(LOCALE_STORAGE_KEY)
    if (saved === 'zh' || saved === 'en') return saved
  } catch {
    // ignore storage errors
  }
  return detectSystemLocale()
}

interface I18nContextValue {
  locale: Locale
  t: MessageCatalog
  setLocale: (next: Locale) => void
  toggleLocale: () => void
}

const I18nContext = createContext<I18nContextValue | null>(null)

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [locale, setLocaleState] = useState<Locale>(() => getInitialLocale())

  const setLocale = (next: Locale) => {
    setLocaleState(next)
    try {
      localStorage.setItem(LOCALE_STORAGE_KEY, next)
    } catch {
      // ignore
    }
  }

  const toggleLocale = () => {
    setLocale(locale === 'zh' ? 'en' : 'zh')
  }

  useEffect(() => {
    document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en'
  }, [locale])

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      t: MESSAGES[locale],
      setLocale,
      toggleLocale
    }),
    [locale]
  )

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext)
  if (!ctx) {
    throw new Error('useI18n must be used within I18nProvider')
  }
  return ctx
}

/**
 * Normalizes stopReason emitted by main process / probe into active UI locale.
 */
export function localizeStopReason(reason: string | undefined, t: MessageCatalog): string {
  if (!reason) return ''
  if (reason.startsWith('元素: ')) {
    return `${t.stopReasonElementPrefix}: ${reason.slice('元素: '.length)}`
  }
  if (reason.startsWith('超时 ')) {
    return `${t.stopReasonTimeoutPrefix} ${reason.slice('超时 '.length)}`
  }
  if (reason === 'JS 条件命中') {
    return t.stopReasonExprHit
  }
  return reason
}
