import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { Languages } from 'lucide-react'

type Language = 'zh-CN' | 'en'
export type Translate = (zh: string, en: string) => string
const Locale = createContext<{ lang: Language; t: Translate; swap: () => void } | null>(null)
const key = 'dn7.language'

function initialLanguage(): Language {
  try {
    return localStorage.getItem(key) === 'en' ? 'en' : 'zh-CN'
  } catch {
    return 'zh-CN'
  }
}

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<Language>(initialLanguage)
  function swap() {
    setLang(lang === 'zh-CN' ? 'en' : 'zh-CN')
  }
  useEffect(() => {
    document.documentElement.lang = lang
    document.title = lang === 'en' ? 'DN7 · Digital Network Seven' : 'DN7 · 第七网络'
    try {
      localStorage.setItem(key, lang)
    } catch {
      /* Storage is optional. */
    }
  }, [lang])
  return (
    <Locale.Provider value={{ lang, t: (zh, en) => (lang === 'en' ? en : zh), swap }}>
      {children}
    </Locale.Provider>
  )
}

export function useLocale() {
  const value = useContext(Locale)
  if (!value) throw new Error('Locale provider is missing')
  return value
}

export function LanguageButton({ compact = false }: { compact?: boolean }) {
  const { t, swap } = useLocale()
  const label = t('English', '简体中文')
  return (
    <button
      className={compact ? 'icon' : 'language'}
      type="button"
      title={label}
      aria-label={label}
      onClick={swap}
    >
      <Languages size={18} />
      {!compact && label}
    </button>
  )
}
