import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seal, unseal } from '../src/vault.ts'

test('Local vault requires password, randomizes ciphertext, detects changes', async () => {
  const key = 'sk-not-a-real-credential'
  const pass = 'local-only-password'
  const value = await seal(key, pass)
  assert.notEqual(value, await seal(key, pass))
  assert.ok(!value.includes(key) && !value.includes(pass))
  assert.equal(await unseal(value, pass), key)
  await assert.rejects(unseal(value, pass + 'x'))
  const data = JSON.parse(value)
  data.iv = (data.iv[0] === 'A' ? 'B' : 'A') + data.iv.slice(1)
  await assert.rejects(unseal(JSON.stringify(data), pass))
})
