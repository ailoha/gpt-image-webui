// The original origin must keep its own IndexedDB and encrypted keys readable.
// Never transfer a user's storage between origins, including sites we operate.
export const previousSite = globalThis.location?.hostname === 'zaojing-sigma.vercel.app'
export const projectName = 'gpt-image-webui'
export const galleryDatabase = previousSite ? 'zaojing' : projectName
const prefix = previousSite ? 'zj' : projectName
export const storageKeys = {
  theme: prefix + ':theme',
  keep: prefix + ':keep',
  settings: prefix + ':settings',
  key: prefix + ':key:v1',
}
