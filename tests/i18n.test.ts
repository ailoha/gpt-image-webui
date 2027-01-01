import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { languages, initialLanguage } from '../src/i18n.ts'

test('English is the first-visit default and each language has all UI messages and placeholders', () => {
  assert.equal(initialLanguage(), 'en')
  const load = (name: string): Record<string, string> =>
    JSON.parse(readFileSync(new URL('../src/locales/' + name + '.json', import.meta.url), 'utf8'))
  const source = load('en')
  const keys = Object.keys(source).sort()
  for (const name of Object.keys(languages)) {
    if (name === 'zh-CN') continue
    const table = load(name)
    assert.deepEqual(Object.keys(table).sort(), keys)
    for (const [message, value] of Object.entries(table)) {
      assert(value.trim().length > 0, name + ' ' + message)
      if (['en', 'es'].includes(name)) assert(!/\p{Script=Han}/u.test(value), name + ' ' + message)
      assert.equal(
        value.match(/\{[^}]+\}/g)?.length ?? 0,
        message.match(/\{[^}]+\}/g)?.length ?? 0,
        message,
      )
      assert.deepEqual(
        value.match(/\{\d+\}/g)?.sort() ?? [],
        message.match(/\{\d+\}/g)?.sort() ?? [],
        message,
      )
    }
  }
  for (const dir of ['src', 'demo']) {
    for (const file of readdirSync(dir).filter((f) => /\.tsx?$/.test(f))) {
      const code = readFileSync(dir + '/' + file, 'utf8')
      for (const [, key] of code.matchAll(/\btr\(\s*['"]([^'"\n]+)['"]/gu)) {
        if (!/\p{Script=Han}/u.test(key)) continue
        assert(Object.hasOwn(source, key.replaceAll('\\n', '\n')), file + ' missing ' + key)
      }
    }
  }
})

test('both READMEs offer separate password and explicit public deployments without preset credentials', () => {
  for (const file of ['README.md', 'README.zh-CN.md']) {
    const links = Array.from(
      readFileSync(file, 'utf8').matchAll(/\]\((https:\/\/vercel.com\/new\/clone\?[^)]+)\)/g),
    )
    assert.equal(links.length, 2)
    const options = links.map((m) => new URL(m[1]).searchParams)
    for (const params of options) {
      assert.equal(params.get('repository-url'), 'https://github.com/ailoha/gpt-image-webui')
      assert(!params.has('envDefaults'))
      assert(params.get('envLink')?.includes('/' + file + '#'))
      assert(params.get('envDescription'))
    }
    assert.equal(options[0].get('env'), 'OPENAI_API_KEY,ACCESS_PASSWORD')
    assert.equal(options[1].get('env'), 'OPENAI_API_KEY,ALLOW_PUBLIC_ACCESS')
  }
})
