import { config, fail, json, session } from '../server/access.mjs'
import { placeNames } from '../server/places/index.mjs'
import { history, sessionTag } from '../server/activity.mjs'

export async function analytics(req, env = process.env, store) {
  const cfg = config(req, env)
  if (!cfg.analytics) return fail('not_found', 404)
  if (req.method !== 'GET') return fail('method_not_allowed', 405)
  const user = session(req, cfg)
  if (!user) return fail('login_required', 401)
  if (
    user.method !== 'github' ||
    cfg.origin !== cfg.callbackOrigin ||
    req.headers.get('sec-fetch-site') === 'cross-site'
  )
    return fail('access_denied', 403)
  try {
    store ??= (await import('../server/job-store.mjs')).jobStore
    const { events, days, limit } = await history(cfg, store)
    return json({ events, places: placeNames(events), days, limit, current: sessionTag(cfg, user) })
  } catch {
    return fail('analytics_unavailable', 503)
  }
}

export default { fetch: (request) => analytics(request) }
