/**
 * Pure helpers for the gift-registry Worker: CORS, the admin session token and
 * item validation. Kept out of the entry module so that one exports only
 * `default`.
 */

import { allowedOrigins } from '../bug-report-lib.mjs'

export const MAX_TITLE = 80
export const MAX_DETAILS = 1_000
export const MAX_URL = 500
export const MAX_LINKS = 5
export const MAX_LINK_LABEL = 40
export const MAX_PRICE = 1_000_000
export const MIN_PASSWORD = 12
export const MIN_SESSION_SECRET = 32
export const SESSION_SECONDS = 30 * 24 * 60 * 60
export const CLAIM_SECONDS = 21 * 24 * 60 * 60

export function cors(env, origin) {
  const list = allowedOrigins(env)
  const allow = list.includes('*') ? '*' : origin && list.includes(origin) ? origin : list[0] || '*'
  return {
    'Access-Control-Allow-Origin': allow,
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
  }
}

const enc = new TextEncoder()

async function hmac(key, message) {
  const k = await crypto.subtle.importKey(
    'raw',
    enc.encode(key),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const sig = await crypto.subtle.sign('HMAC', k, enc.encode(message))
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Compares two strings without stopping at the first difference. */
function sameString(a, b) {
  let diff = a.length ^ b.length
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i % (b.length || 1))
  return diff === 0
}

/** True only for a configured password of a sensible length AND a random
 *  session-signing secret. */
export function passwordConfigured(env) {
  return (
    typeof env.ADMIN_PASSWORD === 'string' &&
    env.ADMIN_PASSWORD.length >= MIN_PASSWORD &&
    typeof env.SESSION_SECRET === 'string' &&
    env.SESSION_SECRET.length >= MIN_SESSION_SECRET
  )
}

/** Sessions are signed with the random SESSION_SECRET, so a leaked token gives
 *  nothing to guess the password against offline. The password is mixed in so
 *  that changing it still signs every device out. */
const sessionKey = (env) => `${env.SESSION_SECRET}\n${env.ADMIN_PASSWORD}`

/** Both sides are hashed first, so the comparison leaks neither length nor
 *  how many leading characters matched. */
export async function passwordMatches(env, candidate) {
  if (!passwordConfigured(env) || typeof candidate !== 'string' || !candidate) return false
  const [want, got] = await Promise.all([
    hmac(env.ADMIN_PASSWORD, 'login'),
    hmac(candidate, 'login'),
  ])
  return sameString(want, got)
}

/** A session is "<expiry, epoch seconds>.<HMAC of it>". Nothing is stored
 *  server-side, so a session cannot be revoked one at a time: changing the
 *  password or SESSION_SECRET ends all of them. */
export async function issueToken(env, nowMs = Date.now()) {
  const expires = Math.floor(nowMs / 1000) + SESSION_SECONDS
  return { token: `${expires}.${await hmac(sessionKey(env), `session:${expires}`)}`, expires }
}

export async function tokenValid(env, token, nowMs = Date.now()) {
  if (!passwordConfigured(env) || typeof token !== 'string') return false
  const m = token.match(/^(\d{1,12})\.([0-9a-f]{64})$/)
  if (!m || Number(m[1]) * 1000 <= nowMs) return false
  return sameString(await hmac(sessionKey(env), `session:${m[1]}`), m[2])
}

const hex = (bytes) =>
  [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('')

/** A claim made at or before this moment has lapsed: after three weeks the
 *  gift should have arrived, so the item reads as unclaimed and can be claimed
 *  again. Timestamps are ISO strings, which sort as text. */
export function claimCutoff(nowMs = Date.now()) {
  return new Date(nowMs - CLAIM_SECONDS * 1000).toISOString()
}

/** A fresh key that undoes one claim, handed only to the browser that made it. */
export function newClaimKey() {
  return hex(crypto.getRandomValues(new Uint8Array(32)))
}

/** What the database keeps of a claim key: its hash, so reading the table does
 *  not let anyone undo a claim. null for anything that is not a key. */
export async function claimKeyHash(key) {
  if (typeof key !== 'string' || !/^[0-9a-f]{64}$/.test(key)) return null
  return hex(await crypto.subtle.digest('SHA-256', enc.encode(key)))
}

export function bearer(request) {
  return (request.headers.get('Authorization') || '').match(/^Bearer (.+)$/)?.[1] ?? null
}

/**
 * Validate an item from a request body. With `partial`, only the fields that
 * are present are checked and returned (a PATCH), and `bought` is accepted, as
 * is `claimed: false` (the owner clearing a visitor's "I bought this").
 * Returns { value } or { error }.
 */
export function cleanItem(body, { partial = false } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'invalid item' }
  const value = {}
  const text = (key, max, required) => {
    if (body[key] === undefined) return partial || !required ? null : `${key} is required`
    if (typeof body[key] !== 'string') return `${key} must be text`
    const v = body[key].replace(/\r/g, '').trim()
    if (required && !v) return `${key} is required`
    if (v.length > max) return `${key} is too long (max ${max})`
    value[key] = v
    return null
  }
  const error = text('title', MAX_TITLE, true) ?? text('details', MAX_DETAILS, false)
  if (error) return { error }
  // The field links replaced. A page old enough to send it must hear that its
  // link was not saved, not be told all is well.
  if (body.url !== undefined) return { error: 'this page is out of date: reload it and try again' }
  // The whole list is replaced at once. Only real https links are ever stored,
  // so the page can use them as hrefs.
  if (body.links !== undefined) {
    if (!Array.isArray(body.links)) return { error: 'links must be a list' }
    if (body.links.length > MAX_LINKS) return { error: `too many links (max ${MAX_LINKS})` }
    value.links = []
    for (const link of body.links) {
      if (!link || typeof link !== 'object' || typeof link.url !== 'string')
        return { error: 'every link needs a url' }
      if (link.label !== undefined && typeof link.label !== 'string')
        return { error: 'a link name must be text' }
      const label = (link.label ?? '').replace(/\s+/g, ' ').trim()
      if (label.length > MAX_LINK_LABEL)
        return { error: `a link name is too long (max ${MAX_LINK_LABEL})` }
      if (link.url.length > MAX_URL) return { error: `a link is too long (max ${MAX_URL})` }
      let parsed
      try {
        parsed = new URL(link.url.trim())
      } catch {
        return { error: 'a link is not a valid address' }
      }
      if (parsed.protocol !== 'https:') return { error: 'links must start with https://' }
      if (parsed.href.length > MAX_URL) return { error: `a link is too long (max ${MAX_URL})` }
      value.links.push({ label, url: parsed.href })
    }
  }
  // The two ends of the price travel together: sending either one sets both,
  // so a PATCH can never leave half of an old range behind.
  if (body.priceMin !== undefined || body.priceMax !== undefined) {
    const ends = [body.priceMin ?? null, body.priceMax ?? null]
    for (const n of ends) {
      if (n !== null && !(Number.isInteger(n) && n >= 0 && n <= MAX_PRICE))
        return { error: `a price must be a whole number of dollars, 0 to ${MAX_PRICE}` }
    }
    // One end alone is a single price.
    const [min, max] = [ends[0] ?? ends[1], ends[1] ?? ends[0]]
    if (min !== null && min > max) return { error: 'the low price is above the high price' }
    value.priceMin = min
    value.priceMax = max
  }
  if (partial && body.bought !== undefined) {
    if (typeof body.bought !== 'boolean') return { error: 'bought must be true or false' }
    value.bought = body.bought
  }
  // Setting the flag is the visitor's route (POST /items/:id/claim), which
  // hands out the undo key. Here the owner can only clear it.
  if (partial && body.claimed !== undefined) {
    if (body.claimed !== false) return { error: 'claimed can only be cleared here' }
    value.claimed = false
  }
  if (partial && !Object.keys(value).length) return { error: 'nothing to change' }
  return { value }
}

/** The stored JSON list, or [] if it is somehow not one: a bad row must not
 *  take the whole list down. */
function storedLinks(text) {
  try {
    const list = JSON.parse(text ?? '[]')
    return Array.isArray(list)
      ? list
          .filter((l) => l && typeof l.url === 'string' && l.url.startsWith('https://'))
          .map((l) => ({ label: typeof l.label === 'string' ? l.label : '', url: l.url }))
      : []
  } catch {
    return []
  }
}

/** A database row as the page sees it. */
export function publicItem(row, nowMs = Date.now()) {
  return {
    id: row.id,
    title: row.title,
    details: row.details,
    links: storedLinks(row.links),
    bought: row.bought_at != null,
    claimed: row.claimed_at != null && row.claimed_at > claimCutoff(nowMs),
    priceMin: row.price_min ?? null,
    priceMax: row.price_max ?? null,
  }
}
