import { Readable } from 'node:stream'
import { auth } from './access.mjs'
import { studio } from './studio.mjs'
import { jobs } from './jobs.mjs'

// The dev and preview servers run the same Web handlers as the deployed functions.
// Only bind these endpoints to loopback. Vite never serializes env into a define.
export function localApi(env, transport = () => fetch, jobStore) {
  if (!jobStore) env = { ...env, BACKGROUND_JOBS: 'false' }
  function install(server) {
    server.middlewares.use(async (req, res, next) => {
      if (!req.url?.startsWith('/api/')) return next()
      if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host || '')) {
        res.writeHead(403).end()
        return
      }
      const controller = new AbortController()
      res.once('close', () => {
        if (!res.writableEnded) controller.abort()
      })
      try {
        const url = new URL('http://' + req.headers.host + req.url)
        const handler =
          url.pathname === '/api/auth'
            ? auth
            : url.pathname === '/api/studio'
              ? studio
              : url.pathname === '/api/jobs'
                ? jobs
                : null
        if (!handler) {
          res.writeHead(404).end()
          return
        }
        const request = new Request(url, {
          method: req.method,
          headers: req.headers,
          body: req.method === 'POST' ? Readable.toWeb(req) : undefined,
          duplex: 'half',
          signal: controller.signal,
        })
        const target = transport(request)
        const response = await handler(
          request,
          env,
          handler === jobs ? jobStore?.(request, target, env) : target,
        )
        const headers = Object.fromEntries(response.headers)
        if (response.headers.has('set-cookie')) headers['set-cookie'] = response.headers.getSetCookie()
        res.writeHead(response.status, headers)
        if (response.body)
          Readable.fromWeb(response.body)
            .on('error', () => res.destroy())
            .pipe(res)
        else res.end()
      } catch {
        if (!res.headersSent) res.writeHead(500)
        res.end()
      }
    })
  }
  return { name: 'local-studio', configureServer: install, configurePreviewServer: install }
}
