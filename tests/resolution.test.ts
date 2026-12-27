import assert from 'node:assert/strict'
import test from 'node:test'
import { levels, largestSize, ratioOf, ratios, sizeError } from '../src/resolution.ts'

test('every preset is valid, increases with level and preserves the selected aspect ratio', () => {
  for (const r of ratios) {
    let previous = 0
    for (const level of levels) {
      const size = r[level]
      const [w, h] = size.split('x').map(Number)
      assert.equal(sizeError(size, false), '', size)
      assert.equal(ratioOf(size), r.name)
      assert(w * h > previous)
      assert.equal(largestSize(size), r.maximum)
      previous = w * h
    }
    assert.equal(sizeError(r.gif, true), '')
    assert.equal(ratioOf(r.gif), r.name)
    assert.ok(Math.max(...r.gif.split('x').map(Number)) <= 512)
  }
})

test('the true pixel limit is available in both orientations and square', () => {
  assert.equal(largestSize('1536x864'), '3840x2160')
  assert.equal(largestSize('864x1536'), '2160x3840')
  assert.equal(largestSize('1024x1024'), '2880x2880')
  assert.equal(largestSize('1536x1024'), '3504x2336')
  assert.equal(largestSize('1152x864'), '3264x2448')
  assert.equal(largestSize('1280x1024'), '3200x2560')
  for (const value of ['3840x2160', '2160x3840', '2880x2880']) {
    assert.equal(sizeError(value, false), '')
    const [w, h] = value.split('x').map(Number)
    assert.equal(w * h, 8294400)
    assert.ok(sizeError(w + 16 + 'x' + h, false))
    assert.ok(sizeError(w + 'x' + (h + 16), false))
  }
  for (const invalid of ['4096x2160', '3840x3840', '1920x1080', '3840x1264', '2880x2896'])
    assert.ok(sizeError(invalid, false))
  for (const invalid of ['auto', 'x16', '16x', '0x0', '4000x16']) assert.equal(largestSize(invalid), '')
})

test('an exhaustive independent grid search confirms the maximum for every legal ratio', () => {
  const maxima = new Map<string, string>()
  for (let w = 16; w <= 3840; w += 16)
    for (let h = 16; h <= 3840; h += 16) {
      if (w * h < 655360 || w * h > 8294400 || w > 3 * h || h > 3 * w) continue
      const size = w + 'x' + h
      maxima.set(ratioOf(size), size)
    }
  for (const [ratio, max] of maxima) {
    assert.equal(largestSize(max), max, ratio)
    const [w, h] = ratio.split(':').map(Number)
    assert.equal(largestSize(w + 'x' + h), max, ratio)
  }
})
