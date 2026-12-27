import test from 'node:test'
import assert from 'node:assert/strict'
import { fitSize, scenes, sizeError } from '../src/resolution.ts'

test('photo fit, print and social presets always send legal API sizes', () => {
  for (const [label, size] of scenes) assert.equal(sizeError(size, false), '', label)
  for (const [w, h] of [
    [1, 1],
    [8000, 3],
    [300, 8000],
    [123, 10456],
    [2048, 1152],
    [5173, 7640],
    [4032, 3024],
    [1920, 1080],
    [1080, 1920],
  ]) {
    for (const max of [true, false]) {
      const size = fitSize(w, h, max)
      assert.equal(sizeError(size, false), '', size)
      const [x, y] = size.split('x').map(Number)
      const aspect = Math.min(3, Math.max(w / h, 1 / 3))
      assert.ok(Math.abs(1 - x / y / aspect) < 0.03)
      if (!sizeError(w + 'x' + h, false) && !max) assert.equal(size, w + 'x' + h)
    }
  }
  assert.equal(fitSize(3840, 2160, true), '3840x2160')
  assert.equal(fitSize(0, 0), '')
})

import { mergePixels } from '../src/imageFiles.ts'
test('strict mask preserves protected pixels including alpha, replaces selected pixels, blends feathered edges', () => {
  const source = Uint8ClampedArray.from([18, 67, 155, 0, 0, 12, 23, 123, 0, 255, 0, 255, 255, 255, 255, 0])
  const mask = Uint8ClampedArray.from([0, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 128, 0, 0, 0, 128])
  const edited = Uint8ClampedArray.from([23, 52, 78, 200, 11, 15, 16, 44, 0, 0, 255, 255, 0, 0, 255, 255])
  mergePixels(source, mask, edited)
  assert.deepEqual([...edited], [18, 67, 155, 0, 11, 15, 16, 44, 0, 128, 127, 255, 0, 0, 255, 127])
})
