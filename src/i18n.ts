import { storageKeys } from './storage.ts'

export const languages = {
  en: 'English',
  'zh-CN': '简体中文',
  'zh-TW': '繁體中文',
  ja: '日本語',
  es: 'Español',
} as const
export type Language = keyof typeof languages
type Table = Record<string, string>
const dictionaries: Record<Language, () => Promise<Table>> = {
  en: async () => (await import('./locales/en.json')).default,
  'zh-CN': async () => ({}),
  'zh-TW': async () => (await import('./locales/zh-TW.json')).default,
  ja: async () => (await import('./locales/ja.json')).default,
  es: async () => (await import('./locales/es.json')).default,
}
export function initialLanguage(): Language {
  try {
    const saved = localStorage.getItem(storageKeys.language)
    if (saved && Object.hasOwn(languages, saved)) return saved as Language
  } catch {
    /* Storage may be disabled. */
  }
  return 'en'
}

let current: Language = 'en'
let dictionary: Table = {}
let version = 0
export const language = () => current
export const languageEvent = 'image-language-change'
// Only authored UI strings go through this lookup. Never translate a prompt,
// file name, user template, server response, or arbitrary DOM text.
export function tr(message: string, ...values: (string | number)[]): string {
  const text = Object.hasOwn(dictionary, message) ? dictionary[message] : message
  if (!values.length) return text
  return text.replace(/\{(\d+)\}/g, (original, n) => values[Number(n)]?.toString() ?? original)
}
export async function changeLanguage(next: Language, save = false) {
  if (!Object.hasOwn(dictionaries, next)) return
  const seq = ++version
  const messages = await dictionaries[next]()
  if (seq !== version) return
  dictionary = messages
  current = next
  if (typeof document === 'undefined') return
  document.documentElement.lang = next
  document.title = 'gpt-image-webui · ' + tr('GPT Image 2.6 图像生成与编辑')
  document
    .querySelector('meta[name="description"]')
    ?.setAttribute('content', tr('用 GPT Image 2.6 把文字变成画面，上传参考图精细编辑，作品保存在本机。'))
  window.dispatchEvent(new Event(languageEvent))
  if (save)
    try {
      localStorage.setItem(storageKeys.language, next)
    } catch {
      throw new Error(tr('浏览器不允许保存语言偏好，本次选择只在当前页面生效。'))
    }
}
