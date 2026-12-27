import test from 'node:test'
import assert from 'node:assert/strict'
import {
  checkLimits,
  combinations,
  day,
  defaultLimits,
  forecast,
  interpolate,
  periods,
  readPrompts,
  scopeId,
  toCsv,
  type RecordRow,
} from '../src/workflow.ts'
import type { Settings } from '../src/api.ts'
const now = +new Date(2026, 0, 3, 12)
const date = (i: number) => +new Date(2026, 0, 3 + i, 12)
const row = (time: number): RecordRow => ({
  id: String(time),
  time,
  kind: '生成',
  model: 'gpt-image-2.6-flare',
  quality: 'high',
  format: 'png',
  size: '1024x1024',
  duration: 5500,
  count: 10,
  status: '完成',
  cost: 1,
  input: 10,
  output: 20,
})
const settings: Settings = {
  model: 'gpt-image-2.6-flare',
  quality: 'high',
  complexity: 'high',
  size: '1024x1024',
  n: 1,
  output_format: 'png',
  background: 'auto',
  partial_images: 0,
  output_compression: 90,
  frame_count: 9,
  frame_duration_ms: 200,
}
test('local day, month and rolling seven days span a year boundary and count a multi-image bill once', () => {
  const limits = { ...defaultLimits, from: day(date(-1)), expires: day(now) }
  const p = periods(
    [0, -1, -2, -6, -7].map((i) => row(date(i))),
    limits,
    now,
  )
  assert.equal(p.today.cost, 1)
  assert.equal(p.week.cost, 4)
  assert.equal(p.month.cost, 3)
  assert.equal(p.all.images, 50)
  assert.equal(p.cycle.cost, 2)
  assert.equal(p.cycle.input, 20)
  assert.deepEqual(p.days.slice(0, 2), ['2025-12-28', '2025-12-29'])
})
test('check limits handles reserved spend, missing prices, threshold and expiration warnings', () => {
  const limits = { ...defaultLimits, amount: 2, confirm: 0.1, daily: 2, monthly: 3, expires: day(now) }
  assert.match(checkLimits(limits, [row(now)], 1.01, 0, now).blocked, /每日/)
  assert.equal(checkLimits(limits, [row(now)], 1, 0, now).blocked, '')
  assert.match(checkLimits(limits, [row(date(-1)), row(date(-2))], 1.05, 0, now).blocked, /每月/)
  const info = checkLimits(limits, [row(now)], 0.6, 1, now).warnings.join('|')
  for (const re of [/80[.]0%/, /即将到期/, /单次/, /无法完整预估/]) assert.match(info, re)
  assert.equal(checkLimits(defaultLimits, [], 0, 1, now).warnings.length, 0)
})
test('parse prompt files with quoted newlines, escaped quotes, Unicode and explicit headers', () => {
  assert.deepEqual(readPrompts('\uFEFFid,prompt\r\n1,"a, b"\r\n2,"a\n""b"""', 'csv'), ['a, b', 'a\n"b"'])
  assert.deepEqual(readPrompts('[{"prompt":"一棵树"},"🌸"]', 'json'), ['一棵树', '🌸'])
  assert.deepEqual(readPrompts('\n头一行\n\n 第二行  ', 'txt'), ['头一行', '第二行'])
  assert.throws(() => readPrompts('not JSON', 'json'))
  assert.throws(() => readPrompts('"dangling', 'csv'))
})
test('downloaded CSV neutralizes spreadsheet formulas and retains embedded quotes', () => {
  const csv = toCsv([{ ...row(now), model: '=X("v")' }])
  assert.ok(csv.includes("'=X("))
  assert.ok(csv.includes('""v""'))
})
test('template interpolation and comparison matrix preserve input state and identify unknown prices', () => {
  assert.equal(interpolate('{色} {色} {位置}', { 色: '蓝' }), '蓝 蓝 {位置}')
  const output = combinations(
    { settings, prompt: 'x' },
    { quality: ['high', 'max'], size: ['auto', '1024x1024'] },
  )
  assert.equal(output.length, 4)
  assert.equal(settings.size, '1024x1024')
  const f = forecast(output.map((t) => t.settings))
  assert.equal(f.unknown, 2)
  assert.ok(Math.abs(f.subtotal - 0.2634) < 1e-8)
})
test('local continuation requires matching key and project and never serializes the token', async () => {
  const a = await scopeId('local-test-key', 'one', 'proj')
  assert.equal(a, await scopeId('local-test-key', 'one', 'proj'))
  assert.notEqual(a, await scopeId('local-test-key', 'one', 'proj2'))
  assert.notEqual(a, await scopeId('another-test', 'one', 'proj'))
  assert(!a.includes('local-test-key'))
})
