// Keep local galleries and preferences on their original origin.
// Never transfer a user's storage between origins, including sites we operate.
export const previousSite = globalThis.location?.hostname === 'zaojing-sigma.vercel.app'
export const projectName = 'gpt-image-webui'
export const galleryDatabase = previousSite ? 'zaojing' : projectName
const prefix = previousSite ? 'zj' : projectName
export const storageKeys = {
  language: prefix + ':language',
  theme: prefix + ':theme',
  keep: prefix + ':keep',
  settings: prefix + ':settings',
}
export const grants = 'https://platform.openai.com/settings/organization/billing/credit-grants'
