// The gift registry: the worker (worker/gifts/) run end to end against a real
// SQLite database built from its own schema.sql, and the wiring between the
// worker's config and site/gifts.html.
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { runInNewContext } from 'node:vm'
import { fileURLToPath } from 'node:url'
import { STAMPED, stamp } from '../scripts/stamp-assets.mjs'
import handler from '../worker/gifts/gifts.mjs'
import {
  CLAIM_SECONDS,
  cleanItem,
  issueToken,
  SESSION_SECONDS,
  tokenValid,
} from '../worker/gifts/gifts-lib.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const ORIGIN = 'https://emporium.example'
const PASSWORD = 'correct horse battery'
const read = (...parts) => readFileSync(join(ROOT, ...parts), 'utf8')

/** The slice of the D1 API the worker uses, over node's built-in SQLite. */
function fakeD1() {
  const db = new DatabaseSync(':memory:')
  db.exec(read('worker', 'gifts', 'schema.sql'))
  const statement = (sql, args) => ({
    bind: (...next) => statement(sql, next),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async () => db.prepare(sql).get(...args) ?? null,
  })
  return { prepare: (sql) => statement(sql, []), raw: db }
}

let env
beforeEach(() => {
  env = {
    ALLOWED_ORIGIN: `${ORIGIN},http://localhost:8000`,
    ADMIN_PASSWORD: PASSWORD,
    SESSION_SECRET: 's'.repeat(64),
    DB: fakeD1(),
    LOGIN_LIMITER: { limit: async () => ({ success: true }) },
    CLAIM_LIMITER: { limit: async () => ({ success: true }) },
  }
})

const call = async (method, path, { body, token, origin = ORIGIN, headers = {} } = {}) => {
  const res = await handler.fetch(
    new Request(`https://worker.example${path}`, {
      method,
      headers: {
        ...(origin ? { Origin: origin } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        'CF-Connecting-IP': '203.0.113.7',
        ...headers,
      },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    }),
    env,
  )
  return { status: res.status, headers: res.headers, data: await res.json().catch(() => null) }
}
const signIn = async () =>
  (await call('POST', '/login', { body: { password: PASSWORD } })).data.token
const titles = (res) => res.data.items.map((i) => i.title)

test('worker: answers the CORS preflight, and refuses foreign origins and unknown routes', async () => {
  const pre = await call('OPTIONS', '/items')
  assert.equal(pre.status, 204)
  assert.equal(pre.headers.get('Access-Control-Allow-Origin'), ORIGIN)
  assert.match(pre.headers.get('Access-Control-Allow-Methods'), /PATCH/)
  assert.match(pre.headers.get('Access-Control-Allow-Headers'), /Authorization/)
  assert.equal((await call('GET', '/items', { origin: 'https://evil.example' })).status, 403)
  // A valid session does not excuse a foreign origin; no Origin at all (curl,
  // a same-origin navigation) is allowed, and the session is what guards writes.
  const token = await signIn()
  const foreign = { token, origin: 'https://evil.example', body: { title: 'x' } }
  assert.equal((await call('POST', '/items', foreign)).status, 403)
  assert.equal((await call('GET', '/items', { origin: null })).status, 200)
  assert.equal((await call('POST', '/items', { origin: null, body: { title: 'x' } })).status, 401)
  for (const [method, path] of [
    ['GET', '/'],
    ['GET', '/login'],
    ['PUT', '/items'],
    ['PATCH', '/items'],
    ['DELETE', '/items/abc'],
    ['DELETE', '/items/0'],
    ['GET', '/items/1/claim'],
    ['PATCH', '/items/1/claim'],
    ['POST', '/items/0/claim'],
    ['POST', '/items/1/claim/x'],
    ['PATCH', '/item'],
    ['POST', '/claim'],
  ]) {
    assert.equal((await call(method, path)).status, 404, `${method} ${path}`)
  }
})

test('worker: signing in needs the password, and is rate limited per IP', async () => {
  assert.equal((await call('POST', '/login', { body: { password: 'nope' } })).status, 401)
  assert.equal((await call('POST', '/login', { body: {} })).status, 401)
  assert.equal((await call('POST', '/login', { body: { password: ['x'] } })).status, 401)
  assert.equal((await call('POST', '/login', { body: '{ not json' })).status, 400)

  const ok = await call('POST', '/login', { body: { password: PASSWORD } })
  assert.equal(ok.status, 200)
  assert.match(ok.data.token, /^\d+\.[0-9a-f]{64}$/)
  assert.equal(ok.headers.get('Cache-Control'), 'no-store')

  const keys = []
  env.LOGIN_LIMITER = {
    limit: async ({ key }) => {
      keys.push(key)
      return { success: false }
    },
  }
  // Even the right password is refused once the limit is hit.
  assert.equal((await call('POST', '/login', { body: { password: PASSWORD } })).status, 429)
  assert.deepEqual(keys, ['203.0.113.7'])
})

test('worker: sign-in fails closed without a limiter or with a weak or missing password', async () => {
  const attempt = () => call('POST', '/login', { body: { password: env.ADMIN_PASSWORD ?? '' } })
  env.LOGIN_LIMITER = undefined
  assert.equal((await attempt()).status, 503)
  env.LOGIN_LIMITER = { limit: async () => ({ success: true }) }
  env.ADMIN_PASSWORD = 'short'
  assert.equal((await attempt()).status, 503)
  env.ADMIN_PASSWORD = undefined
  assert.equal((await attempt()).status, 503)
  env.ADMIN_PASSWORD = PASSWORD
  for (const secret of [undefined, 'too-short']) {
    env.SESSION_SECRET = secret
    assert.equal((await attempt()).status, 503, `session secret ${secret}`)
  }
  env.ADMIN_PASSWORD = undefined
  // And with no password configured, no token can be valid either.
  assert.equal(await tokenValid(env, `9999999999.${'0'.repeat(64)}`), false)
})

test('worker: nothing can be added, changed or removed without a valid session', async () => {
  const token = await signIn()
  const { data } = await call('POST', '/items', { token, body: { title: 'Tennis balls' } })
  const path = `/items/${data.item.id}`

  const expired = (await issueToken(env, Date.now() - (SESSION_SECONDS + 60) * 1000)).token
  const otherPassword = (await issueToken({ ...env, ADMIN_PASSWORD: 'a different password' })).token
  // Knowing the password is not enough to mint a session: the key is random.
  const otherSecret = (await issueToken({ ...env, SESSION_SECRET: 'x'.repeat(64) })).token
  const forged = `${token.split('.')[0]}.${'0'.repeat(64)}`
  // A later expiry glued onto a real signature.
  const stretched = `${Number(token.split('.')[0]) + 1}.${token.split('.')[1]}`

  for (const bad of [
    undefined,
    'garbage',
    expired,
    otherPassword,
    otherSecret,
    forged,
    stretched,
  ]) {
    const label = `token ${bad}`
    assert.equal(
      (await call('POST', '/items', { token: bad, body: { title: 'x' } })).status,
      401,
      label,
    )
    assert.equal(
      (await call('PATCH', path, { token: bad, body: { bought: true } })).status,
      401,
      label,
    )
    assert.equal((await call('DELETE', path, { token: bad })).status, 401, label)
    // A bad session is told so on the public read too, so the page can drop it.
    assert.equal((await call('GET', '/items', { token: bad })).status, bad ? 401 : 200, label)
  }
  assert.deepEqual(titles(await call('GET', '/items')), ['Tennis balls'], 'the item is untouched')
})

test('worker: an added item appears for everyone, newest first, with its details', async () => {
  const token = await signIn()
  const add = await call('POST', '/items', {
    token,
    body: { title: '  Tennis balls ', details: 'Wilson US Open Extra Duty' },
  })
  assert.equal(add.status, 201)
  await call('POST', '/items', {
    token,
    body: {
      title: 'Sneakers',
      details: 'Size 8.\nBlack, minimal logos, white bottoms.',
      links: [
        { label: '  Example   pair ', url: 'https://shoes.example/pair' },
        { url: 'https://shoes.example/other' },
      ],
    },
  })
  const pub = await call('GET', '/items')
  assert.equal(pub.data.admin, false)
  assert.deepEqual(pub.data.items, [
    {
      id: 2,
      title: 'Sneakers',
      details: 'Size 8.\nBlack, minimal logos, white bottoms.',
      links: [
        { label: 'Example pair', url: 'https://shoes.example/pair' },
        { label: '', url: 'https://shoes.example/other' },
      ],
      bought: false,
      claimed: false,
      priceMin: null,
      priceMax: null,
    },
    {
      id: 1,
      title: 'Tennis balls',
      details: 'Wilson US Open Extra Duty',
      links: [],
      bought: false,
      claimed: false,
      priceMin: null,
      priceMax: null,
    },
  ])
})

test('worker: a bought item leaves the public list but stays in the database', async () => {
  const token = await signIn()
  await call('POST', '/items', { token, body: { title: 'Tennis balls' } })
  await call('POST', '/items', { token, body: { title: 'Sneakers' } })

  const bought = await call('PATCH', '/items/1', { token, body: { bought: true } })
  assert.equal(bought.status, 200)
  assert.equal(bought.data.item.bought, true)

  assert.deepEqual(titles(await call('GET', '/items')), ['Sneakers'])
  const mine = await call('GET', '/items', { token })
  assert.equal(mine.data.admin, true)
  assert.deepEqual(
    mine.data.items.map((i) => [i.title, i.bought]),
    [
      ['Sneakers', false],
      ['Tennis balls', true],
    ],
  )
  const kept = env.DB.raw.prepare('SELECT title, bought_at FROM items WHERE id = 1').get()
  assert.equal(kept.title, 'Tennis balls')
  assert.match(kept.bought_at, /^\d{4}-\d\d-\d\dT/)

  // Putting it back makes it public again.
  await call('PATCH', '/items/1', { token, body: { bought: false } })
  assert.deepEqual(titles(await call('GET', '/items')), ['Sneakers', 'Tennis balls'])
})

test('worker: editing changes only the fields sent; deleting removes the row', async () => {
  const token = await signIn()
  await call('POST', '/items', {
    token,
    body: { title: 'Sneakers', details: 'Size 8', links: [{ url: 'https://shoes.example/' }] },
  })
  const edit = await call('PATCH', '/items/1', { token, body: { details: 'Size 8, black' } })
  assert.deepEqual(edit.data.item, {
    id: 1,
    title: 'Sneakers',
    details: 'Size 8, black',
    links: [{ label: '', url: 'https://shoes.example/' }],
    bought: false,
    claimed: false,
    priceMin: null,
    priceMax: null,
  })
  // The list is replaced whole: sending one link drops the rest, [] clears it.
  const relink = async (links) =>
    (await call('PATCH', '/items/1', { token, body: { links } })).data.item.links
  assert.deepEqual(await relink([{ label: 'New', url: 'https://new.example/a' }]), [
    { label: 'New', url: 'https://new.example/a' },
  ])
  assert.deepEqual(await relink([]), [])
  assert.equal((await call('PATCH', '/items/99', { token, body: { title: 'x' } })).status, 404)
  assert.equal((await call('DELETE', '/items/99', { token })).status, 404)
  assert.equal((await call('DELETE', '/items/1', { token })).status, 200)
  assert.deepEqual(titles(await call('GET', '/items', { token })), [])
})

test('worker: rejects bad items and oversized bodies, and stores nothing', async () => {
  const token = await signIn()
  const add = (body, headers) => call('POST', '/items', { token, body, headers })
  for (const body of [
    {},
    { title: '   ' },
    { title: 7 },
    { title: 'x'.repeat(81) },
    { title: 'ok', details: 'x'.repeat(1001) },
    { title: 'ok', links: [{ url: 'javascript:alert(1)' }] },
    { title: 'ok', links: [{ url: 'http://insecure.example/' }] },
    { title: 'ok', links: [{ url: 'not a link' }] },
    { title: 'ok', links: [{ label: 'no address' }] },
    { title: 'ok', links: [{ label: 7, url: 'https://x.example/' }] },
    { title: 'ok', links: [{ label: 'x'.repeat(41), url: 'https://x.example/' }] },
    { title: 'ok', links: [{ url: `https://x.example/${'p'.repeat(500)}` }] },
    { title: 'ok', links: ['https://x.example/'] },
    { title: 'ok', links: 'https://x.example/' },
    { title: 'ok', links: Array.from({ length: 6 }, () => ({ url: 'https://x.example/' })) },
    ['title'],
    '{ not json',
  ]) {
    assert.equal((await add(body)).status, 400, JSON.stringify(body))
  }
  assert.equal((await add({ title: 'ok' }, { 'Content-Length': '999999' })).status, 413)
  assert.equal((await add({ title: 'ok', details: 'x'.repeat(11_000) })).status, 413)
  // A page from before named links still sends `url`: refuse it out loud
  // rather than save the item without its link.
  const stale = await add({ title: 'ok', url: 'https://x.example/' })
  assert.equal(stale.status, 400)
  assert.match(stale.data.error, /out of date/)
  // The limits themselves are allowed: five links, a 40-character name, and a
  // body of five long non-ASCII links (each é is stored as six characters).
  const full = await add({
    title: 'ok',
    links: Array.from({ length: 5 }, (_, i) => ({
      label: 'x'.repeat(40),
      url: `https://x.example/${i}/${'é'.repeat(70)}`,
    })),
  })
  assert.equal(full.status, 201)
  assert.equal(full.data.item.links.length, 5)
  await call('DELETE', `/items/${full.data.item.id}`, { token })
  await add({ title: 'Real one' })
  for (const body of [
    {},
    { bought: 'yes' },
    { claimed: true },
    { claimed: 'no' },
    { title: '' },
    { links: [{ url: 'ftp://x.example' }] },
  ]) {
    const res = await call('PATCH', '/items/1', { token, body })
    assert.equal(res.status, 400, JSON.stringify(body))
  }
  assert.deepEqual(titles(await call('GET', '/items')), ['Real one'])
})

test('worker: a database failure is a logged 500 that leaks no secret', async () => {
  const token = await signIn()
  const logged = []
  const realError = console.error
  console.error = (...args) => logged.push(JSON.stringify(args))
  try {
    env.DB = {
      prepare: () => {
        throw new Error('D1_DOWN')
      },
    }
    const res = await call('GET', '/items', { token })
    assert.equal(res.status, 500)
    assert.deepEqual(res.data, { error: 'server error' })
    env.DB = undefined
    assert.equal((await call('GET', '/items')).status, 503)
  } finally {
    console.error = realError
  }
  assert.match(logged.join('\n'), /D1_DOWN/)
  assert.doesNotMatch(logged.join('\n'), new RegExp(`${PASSWORD}|${token}`))
})

test('worker: anyone can flag an item as bought; it stays listed and only its maker or the owner can undo that', async () => {
  const token = await signIn()
  await call('POST', '/items', { token, body: { title: 'Tennis balls', details: 'Wilson' } })
  await call('POST', '/items', { token, body: { title: 'Sneakers' } })
  const before = (await call('GET', '/items')).data.items[1]

  const claim = await call('POST', '/items/1/claim')
  assert.equal(claim.status, 200)
  assert.match(claim.data.undo, /^[0-9a-f]{64}$/)
  // Nothing else about the item moves, and it is still on everyone's list.
  assert.deepEqual(claim.data.item, { ...before, claimed: true })
  const listed = (await call('GET', '/items')).data.items
  assert.deepEqual(
    listed.map((i) => [i.title, i.claimed, i.bought]),
    [
      ['Sneakers', false, false],
      ['Tennis balls', true, false],
    ],
  )
  // The undo key never rides along with the list, and is not stored as is.
  assert.doesNotMatch(JSON.stringify(listed), /claim_key|claimKey|undo/)
  const stored = env.DB.raw.prepare('SELECT claim_key FROM items WHERE id = 1').get().claim_key
  assert.match(stored, /^[0-9a-f]{64}$/)
  assert.notEqual(stored, claim.data.undo)
  // Its hash is no key either.
  assert.equal((await call('DELETE', '/items/1/claim', { body: { undo: stored } })).status, 403)

  // A second buyer is told, and gets no key to the first one's claim.
  const second = await call('POST', '/items/1/claim')
  assert.equal(second.status, 409)
  assert.equal(second.data.undo, undefined)

  // Undoing takes the key from that claim, for that item.
  const other = await call('POST', '/items/2/claim')
  for (const undo of [undefined, 7, 'nope', '0'.repeat(64), other.data.undo]) {
    const res = await call('DELETE', '/items/1/claim', { body: { undo } })
    assert.equal(res.status, 403, `undo ${undo}`)
  }
  assert.equal((await call('DELETE', '/items/1/claim', { body: '{ not json' })).status, 400)
  assert.equal((await call('GET', '/items')).data.items[1].claimed, true)
  const undone = await call('DELETE', '/items/1/claim', { body: { undo: claim.data.undo } })
  assert.equal(undone.status, 200)
  assert.equal(undone.data.item.claimed, false)
  // A spent key does not work on the next person's claim, even one made in
  // the same millisecond.
  await call('POST', '/items/1/claim')
  const replay = await call('DELETE', '/items/1/claim', { body: { undo: claim.data.undo } })
  assert.equal(replay.status, 403)

  // The owner clears a claim without any key; a visitor cannot use that route.
  assert.equal((await call('PATCH', '/items/1', { body: { claimed: false } })).status, 401)
  const cleared = await call('PATCH', '/items/1', { token, body: { claimed: false } })
  assert.equal(cleared.data.item.claimed, false)
  assert.equal(env.DB.raw.prepare('SELECT claim_key FROM items WHERE id = 1').get().claim_key, null)

  // A claim is not a purchase: only the owner takes an item off the list.
  assert.equal((await call('PATCH', '/items/2', { body: { bought: true } })).status, 401)
  assert.deepEqual(titles(await call('GET', '/items')), ['Sneakers', 'Tennis balls'])
  // Once bought, an item is as good as gone to visitors, its old key included.
  await call('PATCH', '/items/2', { token, body: { bought: true } })
  assert.equal((await call('POST', '/items/2/claim')).status, 404)
  const late = await call('DELETE', '/items/2/claim', { body: { undo: other.data.undo } })
  assert.equal(late.status, 403)
  assert.equal((await call('POST', '/items/99/claim')).status, 404)
  // Put back on the list, it starts unclaimed.
  const back = await call('PATCH', '/items/2', { token, body: { bought: false } })
  assert.equal(back.data.item.claimed, false)
})

test('worker: a claim lapses after three weeks, and the item can be claimed afresh', async () => {
  const token = await signIn()
  await call('POST', '/items', { token, body: { title: 'Tennis balls' } })
  const first = await call('POST', '/items/1/claim')
  const age = (days) =>
    env.DB.raw
      .prepare('UPDATE items SET claimed_at = ? WHERE id = 1')
      .run(new Date(Date.now() - days * 86_400_000).toISOString())
  const claimed = async (opts) => (await call('GET', '/items', opts)).data.items[0].claimed

  age(20.9)
  assert.equal(await claimed(), true, 'still standing just inside three weeks')
  assert.equal((await call('POST', '/items/1/claim')).status, 409)

  age(21.1)
  // Lapsed for visitors and the owner alike, with the item still on the list.
  assert.equal(await claimed(), false)
  assert.equal(await claimed({ token }), false)
  const again = await call('POST', '/items/1/claim')
  assert.equal(again.status, 200)
  assert.equal(again.data.item.claimed, true)
  // The new claim is the new buyer's: the lapsed one's key no longer undoes it.
  const stale = await call('DELETE', '/items/1/claim', { body: { undo: first.data.undo } })
  assert.equal(stale.status, 403)
  assert.equal(await claimed(), true)
  assert.equal(CLAIM_SECONDS, 21 * 24 * 60 * 60)
})

test('worker: claims are rate limited per IP, fail closed, and reject foreign origins and bad sessions', async () => {
  const token = await signIn()
  await call('POST', '/items', { token, body: { title: 'Tennis balls' } })
  const claimed = () => env.DB.raw.prepare('SELECT claimed_at FROM items').get().claimed_at
  const both = async (status, opts, label) => {
    assert.equal((await call('POST', '/items/1/claim', opts)).status, status, label)
    const undo = { ...opts, body: { undo: '0'.repeat(64) } }
    assert.equal((await call('DELETE', '/items/1/claim', undo)).status, status, label)
  }
  await both(403, { origin: 'https://evil.example' }, 'foreign origin')
  // A presented session must be good here too.
  await both(401, { token: 'garbage' }, 'bad session')

  const keys = []
  env.CLAIM_LIMITER = {
    limit: async ({ key }) => {
      keys.push(key)
      return { success: false }
    },
  }
  await both(429, {}, 'over the limit')
  assert.deepEqual(keys, ['203.0.113.7', '203.0.113.7'])

  env.CLAIM_LIMITER = undefined
  await both(503, {}, 'no limiter')
  env.CLAIM_LIMITER = { limit: async () => ({ success: true }) }
  assert.equal(claimed(), null, 'nothing was claimed along the way')
  // With everything back in place the same call goes through.
  assert.equal((await call('POST', '/items/1/claim')).status, 200)
})

test('gifts page: "I bought this" asks first, warns whoever opens a claimed item, and keeps its undo key', () => {
  assert.match(js, /button\('🤫 I bought this', function \(\) \{\s*claim\(item\)/)
  assert.match(js, /window\.confirm\(\s*'Mark "'/)
  assert.match(js, /Someone has already bought this one/)
  // A closed row gives nothing away: the summary gets no badge or text, and
  // every style for a claimed item applies only once it is open.
  const summaryCode = js
    .split("var summary = el('summary')")[1]
    .split('details.appendChild(summary)')[0]
  assert.doesNotMatch(summaryCode, /claimed|bought|taken/i)
  const css = read('site', 'styles.css')
  const claimedRules = [...css.matchAll(/^([^{}\n]*\.gift-is-claimed[^{}\n]*) \{/gm)].map(
    (m) => m[1],
  )
  assert.ok(claimedRules.length > 0)
  for (const selector of claimedRules) assert.match(selector, /details\[open\]/, selector)
  assert.doesNotMatch(css, /\.gift-taken/)
  // Opened, nobody should miss it: a banner at the top, above the links.
  assert.match(js, /el\('strong', 'gift-claimed-head', mine \? [^:]+ : '🛑 Already bought'\)/)
  assert.match(css, /^\.gift-claimed \{/m)
  assert.match(
    js,
    /if \(item\.claimed && !item\.bought\) \{[^}]*?var note = el\('div', 'gift-claimed'\)/,
  )
  // Visitor calls leave the owner's session out; the undo key stays in this browser.
  assert.match(js, /api\('POST', '\/items\/' \+ item\.id \+ '\/claim', null, true\)/)
  assert.match(js, /if \(token && !asVisitor\) headers\.Authorization/)
  assert.match(js, /claims\[item\.id\] = data\.undo/)
  assert.match(js, /\{ undo: claims\[item\.id\] \}, true\)/)
  // Only the owner's tools offer to clear someone else's claim.
  assert.match(js, /change\(item, \{ claimed: false \}\)/)
  assert.match(page, /tap “I bought this”/)
})

test('lib: cleanItem trims, normalises the link and ignores fields it does not know', () => {
  assert.deepEqual(
    cleanItem({
      title: ' a ',
      details: 'b\r\nc',
      links: [{ url: ' https://x.example ', evil: 2 }],
      evil: 1,
    }),
    {
      value: { title: 'a', details: 'b\nc', links: [{ label: '', url: 'https://x.example/' }] },
    },
  )
  // `bought` is only settable through a change, never on creation.
  assert.deepEqual(cleanItem({ title: 'a', bought: true }), { value: { title: 'a' } })
  assert.deepEqual(cleanItem({ bought: true }, { partial: true }), { value: { bought: true } })
})

test('worker: a price is a range in whole dollars, set and cleared as a pair', async () => {
  const token = await signIn()
  const price = (res) => [res.data.item.priceMin, res.data.item.priceMax]
  const add = (body) => call('POST', '/items', { token, body: { title: 'x', ...body } })
  assert.deepEqual(price(await add({ priceMin: 40, priceMax: 120 })), [40, 120])
  // One end alone is a single price, whichever box it was typed in.
  assert.deepEqual(price(await add({ priceMin: 25 })), [25, 25])
  assert.deepEqual(price(await add({ priceMax: 25 })), [25, 25])
  assert.deepEqual(price(await add({ priceMin: 0, priceMax: 0 })), [0, 0])
  assert.deepEqual(price(await add({ priceMin: null, priceMax: null })), [null, null])
  for (const bad of [
    { priceMin: 120, priceMax: 40 },
    { priceMin: -1 },
    { priceMin: 9.99 },
    { priceMin: '40' },
    { priceMax: 1_000_001 },
  ]) {
    assert.equal((await add(bad)).status, 400, JSON.stringify(bad))
  }
  const patch = (body) => call('PATCH', '/items/1', { token, body })
  // Narrowing to one end replaces the whole range rather than leaving 40..10.
  assert.deepEqual(price(await patch({ priceMax: 10 })), [10, 10])
  assert.deepEqual(price(await patch({ title: 'renamed' })), [10, 10], 'untouched by other edits')
  assert.deepEqual(price(await patch({ priceMin: null, priceMax: null })), [null, null])
  assert.equal((await patch({ priceMin: 5, priceMax: 1 })).status, 400)
  // Visitors get the prices too.
  const pub = (await call('GET', '/items')).data.items
  assert.deepEqual(
    pub.map((i) => [i.priceMin, i.priceMax]),
    [
      [null, null],
      [0, 0],
      [25, 25],
      [25, 25],
      [null, null],
    ],
  )
})

test('migrations: the first registry, migrated, has the same columns as schema.sql and keeps its data', () => {
  const columns = (db) =>
    db
      .prepare('PRAGMA table_info(items)')
      .all()
      .map((c) => `${c.name} ${c.type}`)
      .sort()
  const old = new DatabaseSync(':memory:')
  // The table exactly as the first deploy created it.
  old.exec(`CREATE TABLE items (
    id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '', url TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL, bought_at TEXT)`)
  old.exec("INSERT INTO items (title, created_at) VALUES ('kept', 'then')")
  old.exec(
    "INSERT INTO items (title, url, created_at) VALUES ('linked', 'https://shop.example/x', 'then')",
  )
  old.exec(read('worker', 'gifts', 'migrate-001-price.sql'))
  old.exec(read('worker', 'gifts', 'migrate-002-links.sql'))
  old.exec(read('worker', 'gifts', 'migrate-003-claims.sql'))
  assert.deepEqual(columns(old), columns(env.DB.raw))
  assert.deepEqual(
    old
      .prepare('SELECT title, price_min, price_max, links FROM items ORDER BY id')
      .all()
      .map((r) => ({ ...r })),
    [
      { title: 'kept', price_min: null, price_max: null, links: '[]' },
      // The old single link survives as the item's one unnamed link.
      {
        title: 'linked',
        price_min: null,
        price_max: null,
        links: '[{"label":"","url":"https://shop.example/x"}]',
      },
    ],
  )
})

test("worker: a damaged links value hides that item's links, not the whole list", async () => {
  const token = await signIn()
  await call('POST', '/items', { token, body: { title: 'a' } })
  await call('POST', '/items', { token, body: { title: 'b' } })
  env.DB.raw.exec("UPDATE items SET links = 'not json' WHERE id = 1")
  env.DB.raw.exec(
    `UPDATE items SET links = '[{"url":"javascript:alert(1)"},{"url":"https://ok.example/"}]' WHERE id = 2`,
  )
  const pub = await call('GET', '/items')
  assert.equal(pub.status, 200)
  assert.deepEqual(
    pub.data.items.map((i) => i.links),
    [[{ label: '', url: 'https://ok.example/' }], []],
  )
})

test('gifts-links.js: reads one link per line with an optional name, and round-trips', () => {
  const ctx = {}
  runInNewContext(read('site', 'gifts-links.js'), ctx)
  const { parse, format, label, safe } = ctx.GiftLinks
  const plain = (v) => JSON.parse(JSON.stringify(v))
  const typed = [
    'Example pair https://shoes.example/pair',
    '',
    '  https://shoes.example/other  ',
    'Amazon list: https://amazon.example/list?id=1&x=2',
    'The exact one - https://shop.example/a-b',
  ].join('\n')
  const { links } = parse(typed)
  assert.deepEqual(plain(links), [
    { label: 'Example pair', url: 'https://shoes.example/pair' },
    { label: '', url: 'https://shoes.example/other' },
    { label: 'Amazon list', url: 'https://amazon.example/list?id=1&x=2' },
    { label: 'The exact one', url: 'https://shop.example/a-b' },
  ])
  assert.deepEqual(plain(parse('')), { links: [] })
  const one = (line) => plain(parse(line).links)
  // Windows line endings, an upper-case scheme, and punctuation that belongs
  // to the sentence rather than the address.
  assert.deepEqual(one('A https://a.example/x\r\nB https://b.example/y\r\n'), [
    { label: 'A', url: 'https://a.example/x' },
    { label: 'B', url: 'https://b.example/y' },
  ])
  assert.deepEqual(one('Shop HTTPS://a.example/x'), [{ label: 'Shop', url: 'HTTPS://a.example/x' }])
  assert.deepEqual(one('Shop (https://a.example/x).'), [
    { label: 'Shop', url: 'https://a.example/x' },
  ])
  assert.deepEqual(one('https://wiki.example/Ball_(sport)'), [
    { label: '', url: 'https://wiki.example/Ball_(sport)' },
  ])
  // A name that is only separators is no name; one that mentions https keeps it.
  assert.deepEqual(one('- | https://a.example/x'), [{ label: '', url: 'https://a.example/x' }])
  assert.deepEqual(one('see https://old.example or https://a.example/x'), [
    { label: 'see https://old.example or', url: 'https://a.example/x' },
  ])
  assert.deepEqual(plain(parse(format(links)).links), plain(links), 'edit form round-trip')
  for (const bad of [
    'just words',
    'http://insecure.example/',
    'https://a.example/ trailing words',
  ]) {
    assert.match(parse(bad).error, /https:\/\//, bad)
  }
  assert.equal(label({ label: 'Example pair', url: 'x' }), 'Example pair')
  assert.equal(label({ label: '', url: 'x' }), 'See it')
  assert.deepEqual(
    plain(safe([{ url: 'javascript:alert(1)' }, { url: 'https://ok.example/' }, null])),
    [{ url: 'https://ok.example/' }],
  )
  assert.deepEqual(plain(safe(undefined)), [], 'an older worker that sends no links')
})

test('gifts page: each script tag carries the hash of its file (run `npm run stamp`)', () => {
  // Pages caches every file for ten minutes. Without the stamp a browser can
  // pair the new page with an old script, which once dropped edits silently.
  for (const file of STAMPED) {
    assert.ok(
      page.includes(`<script src="${file}?v=${stamp(file)}" defer></script>`),
      `${file} changed: run \`npm run stamp\` and commit site/gifts.html`,
    )
  }
})

test('gifts page: links are typed one per line, and their helpers load before gifts.js', () => {
  assert.ok(page.indexOf('src="gifts-links.js?') > 0)
  assert.ok(page.indexOf('src="gifts-links.js?') < page.indexOf('src="gifts.js?'))
  assert.match(page, /<textarea\s[^>]*id="gift-links"[^>]*aria-describedby="gift-links-note"/)
  assert.match(js, /GiftLinks\.safe\(item\.links\)/)
  // The link's text is set as text (el() uses textContent), never as HTML.
  assert.match(js, /el\('a', 'key', GiftLinks\.label\(l\) \+ ' ↗'\)/)
  assert.match(js, /if \(text\) node\.textContent = text/)
  // An older cached page paired with this script says "reload" instead of crashing.
  assert.match(js, /if \(!GiftPrice \|\| !GiftLinks \|\| !sortSelect\) \{/)
  assert.match(js, /link\.rel = 'noopener'/)
})

test('gifts-price.js: shows a price or a range, and sorts by the right end of it', () => {
  const ctx = {}
  runInNewContext(read('site', 'gifts-price.js'), ctx)
  const { text, sort } = ctx.GiftPrice
  const item = (title, priceMin = null, priceMax = priceMin) => ({ title, priceMin, priceMax })
  assert.equal(text(item('a')), '')
  assert.equal(text(item('a', 25)), '$25')
  assert.equal(text(item('a', 40, 120)), '$40–$120')
  assert.equal(text(item('a', 1200, 2500)), '$1,200–$2,500')
  assert.equal(text(item('a', 0)), '$0')

  // Newest first, as the worker sends them.
  const items = [
    item('none-1'),
    item('wide', 20, 500),
    item('cheap', 10),
    item('mid', 50, 60),
    item('none-2'),
    item('cheap-twin', 10),
  ]
  const order = (mode) => Array.from(sort(items, mode), (i) => i.title)
  assert.deepEqual(
    order('new'),
    items.map((i) => i.title),
  )
  // Low to high goes by the bottom of each range; unpriced last; ties keep their order.
  assert.deepEqual(order('low'), ['cheap', 'cheap-twin', 'wide', 'mid', 'none-1', 'none-2'])
  // High to low goes by the top of each range, so the wide one leads.
  assert.deepEqual(order('high'), ['wide', 'mid', 'cheap', 'cheap-twin', 'none-1', 'none-2'])
  assert.equal(items[0].title, 'none-1', 'the original array is not reordered')

  // The sort menu is offered only when there is something to choose between.
  const { sortable, parse, boxes } = ctx.GiftPrice
  assert.equal(sortable([]), false)
  assert.equal(sortable([item('a', 5)]), false, 'one item')
  assert.equal(sortable([item('a'), item('b')]), false, 'no prices')
  assert.equal(sortable([item('a'), item('b', 0)]), true, 'a $0 price still counts')

  // The form: an empty box is no price, and an item round-trips through it.
  assert.equal(parse(''), null)
  assert.equal(parse('  '), null)
  assert.equal(parse('40'), 40)
  assert.equal(parse('0'), 0)
  const roundTrip = (it) => {
    const b = boxes(it)
    return [b.min, b.max, parse(b.min), parse(b.max)]
  }
  assert.deepEqual(roundTrip(item('a')), ['', '', null, null])
  assert.deepEqual(roundTrip(item('a', 25)), ['25', '', 25, null], 'a single price: one box')
  assert.deepEqual(roundTrip(item('a', 0)), ['0', '', 0, null])
  assert.deepEqual(roundTrip(item('a', 40, 120)), ['40', '120', 40, 120])
})

test('gifts page: loads the price helpers before gifts.js, and offers the three sort orders', () => {
  assert.ok(page.indexOf('src="gifts-price.js?') < page.indexOf('src="gifts.js?'))
  assert.ok(page.indexOf('src="gifts-price.js?') > 0)
  const options = [...page.matchAll(/<option value="([a-z]+)">/g)].map((m) => m[1])
  // The first option is what a visitor gets: cheapest first.
  assert.deepEqual(options, ['low', 'high', 'new'])
  assert.match(page, /<label class="gift-sort" data-gift-sort-wrap hidden>/)
  assert.match(js, /fill\(list, GiftPrice\.sort\(wanted, mode\)\)/)
  assert.match(js, /fill\(boughtList, GiftPrice\.sort\(bought, mode\)\)/)
  // Both price boxes say "price" and point at the note that explains them.
  for (const id of ['gift-price-min', 'gift-price-max']) {
    assert.match(page, new RegExp(`<label for="${id}">Price `))
    assert.match(page, new RegExp(`id="${id}"[^>]*aria-describedby="gift-price-note"`))
  }
  assert.match(page, /<p class="bug-note" id="gift-price-note">/)
})

test('seed.sql: starts an empty registry with the two examples, and never runs twice', async () => {
  const seed = read('worker', 'gifts', 'seed.sql')
  env.DB.raw.exec(seed)
  env.DB.raw.exec(seed)
  const pub = await call('GET', '/items')
  assert.deepEqual(titles(pub), ['Sneakers', 'Tennis Balls'])
  assert.equal(pub.data.items[1].details, 'Wilson US Open Extra Duty')
  assert.match(pub.data.items[0].details, /^Size 8\./)
  // Once everything is bought the table is not "empty": the seed stays out.
  const token = await signIn()
  await call('PATCH', '/items/1', { token, body: { bought: true } })
  await call('PATCH', '/items/2', { token, body: { bought: true } })
  env.DB.raw.exec(seed)
  assert.deepEqual(titles(await call('GET', '/items')), [])
})

// ---- the pages <-> worker wiring ----
const index = read('site', 'index.html')
const page = read('site', 'gifts.html')
const js = read('site', 'gifts.js')
const wrangler = read('worker', 'gifts', 'wrangler.toml')
const tomlValue = (key) => wrangler.match(new RegExp(`^${key} = "([^"]*)"$`, 'm'))?.[1]
const tags = (name) => page.match(new RegExp(`<${name}\\b[^>]*>`, 'g')) ?? []
const attr = (tag, name) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1]

test('home page: the nav links to the registry as "🎁 Get me a gift"', () => {
  const nav = index.split('<nav')[1].split('</nav>')[0]
  assert.match(nav, /<a href="gifts\.html">🎁 Get me a gift<\/a>/)
  assert.ok(existsSync(join(ROOT, 'site', 'gifts.html')))
})

test('gifts page: local URLs are relative and exist, external ones are https and noopener', () => {
  const urls = [
    ...tags('a').map((t) => attr(t, 'href')),
    ...tags('link').map((t) => attr(t, 'href')),
    ...tags('script').map((t) => attr(t, 'src')),
  ].filter(Boolean)
  assert.ok(urls.includes('styles.css') && urls.includes('./'))
  for (const u of urls) {
    if (/^[a-z]+:/.test(u)) {
      assert.match(u, /^https:\/\//, u)
      continue
    }
    assert.ok(!u.startsWith('/'), `root-relative URL: ${u}`)
    const file = u.split(/[?#]/)[0]
    if (file !== './') assert.ok(existsSync(join(ROOT, 'site', file)), `missing file: site/${u}`)
  }
  for (const t of tags('a')) {
    assert.ok(attr(t, 'href'), `unreadable href: ${t}`)
    if (attr(t, 'target') === '_blank') assert.match(attr(t, 'rel') ?? '', /\bnoopener\b/, t)
  }
  // The site URL lives only in index.html, so this page survives a domain move untouched.
  assert.doesNotMatch(page, /rel="canonical"|property="og:/)
  assert.match(page, /<meta name="robots" content="noindex" \/>/)
})

test('gifts page: names the worker endpoint, and says so when JavaScript is off', () => {
  const section = tags('section').find((t) => /\sdata-gifts[\s>]/.test(t))
  assert.ok(section, 'no <section data-gifts>')
  const endpoint = attr(section, 'data-gifts-endpoint')
  assert.notEqual(endpoint, undefined, 'data-gifts-endpoint attribute is missing')
  if (endpoint) {
    assert.match(
      endpoint,
      new RegExp(`^https://${tomlValue('name')}\\.[a-z0-9-]+\\.workers\\.dev$`),
    )
  }
  assert.match(page, /data-gift-status>\s*The list is loaded with JavaScript/)
  // Owner tools ship hidden; gifts.js reveals them only with a session.
  assert.match(page, /<section id="admin"[^>]*\sdata-gift-admin hidden>/)
})

test('gifts page: the Venmo block is hidden until a plausible handle is set', () => {
  const venmo = tags('section').find((t) => /\sdata-venmo=/.test(t))
  assert.ok(venmo, 'no <section data-venmo>')
  assert.match(venmo, /\shidden>$/, 'ships hidden, so an unset handle shows nothing')
  assert.match(attr(venmo, 'data-venmo'), /^[A-Za-z0-9_-]{0,30}$/, 'the handle, without the @')
  assert.match(js, /'https:\/\/venmo\.com\/u\/' \+ handle/)
})

test('gifts page: the footer ends with the house line', () => {
  const footer = page.split('<footer')[1]?.split('</footer>')[0] ?? ''
  const last = [...footer.matchAll(/<p>([\s\S]*?)<\/p>/g)].at(-1)?.[1] ?? ''
  assert.equal(last.replace(/<[^>]+>/g, '').trim(), 'A Spicy Al Software Solution')
})

test('gifts.js: list text is never written as HTML', () => {
  assert.doesNotMatch(js, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/)
})

test("gifts worker config: the live site's origin is allowed, the database and limiter are bound", () => {
  const canonical = index.match(/<link rel="canonical" href="([^"]+)"/)?.[1]
  const origins = tomlValue('ALLOWED_ORIGIN').split(',')
  assert.ok(origins.includes(new URL(canonical).origin), `${canonical} not in ALLOWED_ORIGIN`)
  assert.ok(!origins.includes('*'), 'ALLOWED_ORIGIN must not be a wildcard')
  assert.match(wrangler, /^\[\[d1_databases\]\]\nbinding = "DB"$/m)
  assert.match(wrangler, /^\[\[ratelimits\]\]\nname = "LOGIN_LIMITER"$/m)
  assert.match(wrangler, /^\[\[ratelimits\]\]\nname = "CLAIM_LIMITER"$/m)
  // Rate-limit namespaces are account-wide: sharing one would pool the bug
  // worker's reports with password attempts, or claims with either.
  const ns = (toml) => [...toml.matchAll(/^namespace_id = "(\d+)"$/gm)].map((m) => m[1])
  const all = [...ns(wrangler), ...ns(read('worker', 'wrangler.toml'))]
  assert.equal(all.length, 3)
  assert.equal(new Set(all).size, all.length, `shared rate-limit namespace: ${all}`)
})
