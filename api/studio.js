import { studio } from '../server/studio.mjs'
export default { fetch: (request) => studio(request) }
