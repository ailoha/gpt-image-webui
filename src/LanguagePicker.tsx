import { useState, useSyncExternalStore } from 'react'
import { Globe2, ChevronDown } from 'lucide-react'
import { tr, languageEvent, language, languages, changeLanguage, type Language } from './i18n'

function subscribe(refresh: () => void) {
  window.addEventListener(languageEvent, refresh)
  return () => window.removeEventListener(languageEvent, refresh)
}
export const useLanguage = () => useSyncExternalStore(subscribe, language)

export function LanguagePicker() {
  const selected = useLanguage()
  const [busy, setBusy] = useState(false)
  return (
    <label className="language-choice">
      <Globe2 size={16} aria-hidden="true" />
      <span lang={selected}>{languages[selected]}</span>
      <ChevronDown size={14} aria-hidden="true" />
      <select
        value={selected}
        aria-label={tr('语言')}
        disabled={busy}
        onChange={async (e) => {
          const value = e.target.value as Language
          setBusy(true)
          try {
            await changeLanguage(value, true)
          } catch (err) {
            alert(language() === value ? (err as Error).message : tr('语言包加载失败，请检查网络后重试。'))
          } finally {
            setBusy(false)
          }
        }}
      >
        {Object.entries(languages).map(([id, name]) => (
          <option lang={id} value={id} key={id}>
            {name}
          </option>
        ))}
      </select>
    </label>
  )
}
