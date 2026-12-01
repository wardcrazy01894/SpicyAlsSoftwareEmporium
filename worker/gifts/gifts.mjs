/**
 * Cloudflare Worker `emporium-gifts`: the gift registry behind site/gifts.html.
 *
 *   GET    /items        public: the items nobody has bought yet.
 *                        With an admin session: every item, bought ones too.
 *   POST   /login        { password } -> { token, expires }
 *   POST   /items        admin: { title, details?, links?, priceMin?, priceMax? } -> { item }
 *   PATCH  /items/:id    admin: any of { title, details, links, priceMin, priceMax,
 *                        bought } -> { item }
 *   DELETE /items/:id    admin: remove the row for good
 *
 * Items live in D1 (schema.sql). "Bought" sets bought_at and keeps the row; the
 * public list simply leaves those out.
 *
 * SECURITY: reading is public, every write needs an admin session.
 *   - who is admin        → one password (ADMIN_PASSWORD secret). /login trades
 *                           it for a signed, expiring token (gifts-lib.mjs)
 *                           sent as `Authorization: Bearer`. No cookies, so
 *                           another site cannot ride a logged-in browser.
 *   - password guessing   → per-IP rate limit on /login (fails CLOSED without
 *                           it), and a password under 12 characters is refused
 *   - other websites      → server-side Origin allowlist. A non-browser client
 *                           can omit Origin; the session is what guards writes
 *   - script injection    → the page only ever sets text, never HTML, and a
 *                           link is stored only if it parses as https
 *   - giant payloads      → Content-Length early reject + cap on bytes read
 *
 * Vars / secrets (wrangler.toml, `wrangler secret put`):
 *   ADMIN_PASSWORD  (secret) the admin password, 12+ characters
 *   SESSION_SECRET  (secret) random key that signs sessions, 32+ characters
 *   ALLOWED_ORIGIN  comma-separated origin allowlist ("*" disables — dev only)
 *   DB              (D1 binding) the registry database
 *   LOGIN_LIMITER   (native rate-limit binding) per-IP limiter for /login
 */

import { originAllowed } from '../bug-report-lib.mjs'
import {
  bearer,
  cleanItem,
  cors,
  issueToken,
  passwordConfigured,
  passwordMatches,
  publicItem,
  tokenValid,
} from './gifts-lib.mjs'

// Room for five links at their longest, in any script.
const MAX_BODY_BYTES = 10_000

function json(obj, status, headers) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { ...headers, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}

/** The parsed JSON body, or a { status, error } to answer with. */
async function readJson(request) {
  const len = parseInt(request.headers.get('Content-Length') || '0', 10)
  if (len > MAX_BODY_BYTES) return { status: 413, error: 'payload too large' }
  try {
    const raw = await request.text()
    if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES)
      return { status: 413, error: 'payload too large' }
    return { body: JSON.parse(raw) }
  } catch {
    return { status: 400, error: 'invalid json' }
  }
}

async function login(request, env, headers) {
  // Fail CLOSED without the brute-force control or a usable password.
  if (!env.LOGIN_LIMITER || !passwordConfigured(env))
    return json(
      { error: 'login disabled: configure a rate limit, a password and a session secret' },
      503,
      headers,
    )
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown'
  const { success } = await env.LOGIN_LIMITER.limit({ key: ip })
  if (!success) return json({ error: 'too many tries, wait a minute' }, 429, headers)

  const { body, status, error } = await readJson(request)
  if (error) return json({ error }, status, headers)
  if (!(await passwordMatches(env, body?.password)))
    return json({ error: 'wrong password' }, 401, headers)
  return json({ ok: true, ...(await issueToken(env)) }, 200, headers)
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin')
    const headers = cors(env, origin)
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
    if (origin && !originAllowed(env, origin))
      return json({ error: 'forbidden origin' }, 403, headers)

    const path = new URL(request.url).pathname.replace(/\/+$/, '')
    const method = request.method
    const id = path.match(/^\/items\/([1-9]\d{0,14})$/)?.[1]
    const route =
      path === '/login' && method === 'POST'
        ? 'login'
        : path === '/items' && (method === 'GET' || method === 'POST')
          ? method === 'GET'
            ? 'list'
            : 'add'
          : id && (method === 'PATCH' || method === 'DELETE')
            ? method === 'PATCH'
              ? 'change'
              : 'remove'
            : null
    if (!route) return json({ error: 'not found' }, 404, headers)

    try {
      if (route === 'login') return await login(request, env, headers)
      if (!env.DB) return json({ error: 'registry disabled: no database bound' }, 503, headers)

      // A presented session must be good, even on the public read: that 401
      // is how the page learns its saved session has expired.
      const token = bearer(request)
      const admin = token ? await tokenValid(env, token) : false
      if (token && !admin) return json({ error: 'session expired' }, 401, headers)
      if (route !== 'list' && !admin) return json({ error: 'not signed in' }, 401, headers)

      if (route === 'list') {
        const sql = admin
          ? 'SELECT * FROM items ORDER BY id DESC'
          : 'SELECT * FROM items WHERE bought_at IS NULL ORDER BY id DESC'
        const { results } = await env.DB.prepare(sql).all()
        return json({ admin, items: results.map(publicItem) }, 200, headers)
      }

      if (route === 'remove') {
        const gone = await env.DB.prepare('DELETE FROM items WHERE id = ? RETURNING id')
          .bind(Number(id))
          .first()
        return gone
          ? json({ ok: true }, 200, headers)
          : json({ error: 'no such item' }, 404, headers)
      }

      const { body, status, error } = await readJson(request)
      if (error) return json({ error }, status, headers)
      const now = new Date().toISOString()

      if (route === 'add') {
        const { value, error: bad } = cleanItem(body)
        if (bad) return json({ error: bad }, 400, headers)
        const row = await env.DB.prepare(
          'INSERT INTO items (title, details, links, price_min, price_max, created_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING *',
        )
          .bind(
            value.title,
            value.details ?? '',
            JSON.stringify(value.links ?? []),
            value.priceMin ?? null,
            value.priceMax ?? null,
            now,
          )
          .first()
        return json({ ok: true, item: publicItem(row) }, 201, headers)
      }

      // change: column names come from this fixed list, never from the request.
      const { value, error: bad } = cleanItem(body, { partial: true })
      if (bad) return json({ error: bad }, 400, headers)
      const sets = []
      const args = []
      for (const [col, field] of [
        ['title', 'title'],
        ['details', 'details'],
        ['links', 'links'],
        ['price_min', 'priceMin'],
        ['price_max', 'priceMax'],
      ]) {
        if (value[field] === undefined) continue
        sets.push(`${col} = ?`)
        args.push(field === 'links' ? JSON.stringify(value.links) : value[field])
      }
      if (value.bought !== undefined) {
        sets.push('bought_at = ?')
        args.push(value.bought ? now : null)
      }
      const row = await env.DB.prepare(
        `UPDATE items SET ${sets.join(', ')} WHERE id = ? RETURNING *`,
      )
        .bind(...args, Number(id))
        .first()
      return row
        ? json({ ok: true, item: publicItem(row) }, 200, headers)
        : json({ error: 'no such item' }, 404, headers)
    } catch (e) {
      // Never the password or a token: only what went wrong, and where.
      console.error('gifts request failed', { route, error: String(e) })
      return json({ error: 'server error' }, 500, headers)
    }
  },
}
