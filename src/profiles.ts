import { parseLocal, writeLocal, local } from './workflow'
import { VAULT } from './vault'
export type Profile = { id: string; name: string; organization: string; project: string; minutes: number }
export const basic: Profile = { id: 'main', name: '默认配置', organization: '', project: '', minutes: 0 }
export const vaultKey = (id: string) => (id === 'main' ? VAULT : VAULT + ':' + id)
export const lockEvent = local('lock')
export const settingsSlot = (base: string, id: string) => (id === 'main' ? base : base + ':' + id)
export function profiles() {
  const rows = parseLocal<Profile[]>('profiles', [])
  return [rows.find((r) => r.id === 'main') || basic, ...rows.filter((r) => r.id !== 'main')]
}
export function selectedProfile() {
  return profiles().find((v) => v.id === parseLocal('selected', 'main')) || basic
}
export function storeProfile(p: Profile) {
  writeLocal('profiles', [...profiles().filter((v) => v.id !== p.id), p])
  writeLocal('selected', p.id)
}
