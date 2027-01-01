import { useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowUpRight } from 'lucide-react'
import '../src/styles.css'
import '../src/access.css'
import App from '../src/main'
import { useLanguage } from '../src/LanguagePicker'
import { changeLanguage, initialLanguage, tr } from '../src/i18n'
import { storageKeys } from '../src/storage'
import { prefs } from '../src/studio'
import { previewSample } from './sample'
import './styles.css'

function Demo() {
  const lang = useLanguage()
  useEffect(() => {
    document.title = 'gpt-image-webui · ' + tr('交互演示')
    document
      .querySelector('meta[name="description"]')
      ?.setAttribute('content', tr('使用内置示例图在本机预览，无需登录或 API 密钥。'))
  }, [lang])
  const docs =
    'https://github.com/ailoha/gpt-image-webui' +
    (lang.startsWith('zh') ? '/blob/main/README.zh-CN.md#部署到-vercel' : '#deploy-on-vercel')
  return (
    <App
      previewSample={previewSample}
      banner={
        <aside className="demo-bar">
          <div className="container">
            <strong>{tr('演示')}</strong>
            <span>{tr('仅在本机预览内置示例。提示词和图片不会上传。')}</span>
            <a href={docs} target="_blank" rel="noreferrer">
              {tr('部署自己的站点')}
              <ArrowUpRight size={15} />
            </a>
          </div>
        </aside>
      }
    />
  )
}

document.documentElement.dataset.theme =
  prefs.get(storageKeys.theme) || (matchMedia('(prefers-color-scheme:dark)').matches ? 'dark' : 'light')
void changeLanguage(initialLanguage())
  .catch(() => changeLanguage('zh-CN'))
  .then(() => {
    createRoot(document.getElementById('root')!).render(<Demo />)
  })
