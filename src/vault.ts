import { storageKeys } from './storage.ts'

const encoder = new TextEncoder()
export const VAULT = storageKeys.key
type Sealed = { salt: string; iv: string; cipher: string }

function encode(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
}
function decode(str: string) {
  return Uint8Array.from(atob(str), (c) => c.charCodeAt(0))
}

async function derive(password: string, salt: Uint8Array<ArrayBuffer>) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, [
    'deriveKey',
  ])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600000 },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

export async function seal(key: string, password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const secret = await derive(password, salt)
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, secret, encoder.encode(key)),
  )
  return JSON.stringify({ salt: encode(salt), iv: encode(iv), cipher: encode(cipher) })
}

export async function unseal(value: string, password: string) {
  const { salt, iv, cipher }: Sealed = JSON.parse(value)
  const secret = await derive(password, decode(salt))
  return new TextDecoder().decode(
    await crypto.subtle.decrypt({ name: 'AES-GCM', iv: decode(iv) }, secret, decode(cipher)),
  )
}
