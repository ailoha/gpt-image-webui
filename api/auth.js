import { auth } from '../server/access.mjs'

export default { fetch: (request) => auth(request) }
