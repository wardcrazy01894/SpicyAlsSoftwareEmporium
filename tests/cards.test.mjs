// The link-preview card check (scripts/check-cards.mjs), offline: the rules it
// applies to a page, and that it reads this hub's own game cards. The live
// fetch is `npm run check:cards`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  cardProblems,
  checkPage,
  imageKind,
  ownUrl,
  playLinks,
  pngSize,
  robotsBlocks,
  run,
} from '../scripts/check-cards.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const hub = readFileSync(join(ROOT, 'site', 'index.html'), 'utf8')

const GOOD = `<head>
  <meta property="og:title" content="A game" />
  <meta property="og:description" content="It is a game." />
  <meta
    property="og:image"
    content="https://example.com/og-image.png"
  />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:image" content="https://example.com/og-image.png" />
</head>`

test('a page with the image, the text and the large card passes', () => {
  assert.deepEqual(cardProblems(GOOD), { problems: [], image: 'https://example.com/og-image.png' })
})

test('the page that started this (text tags, small card, no image) fails on both counts', () => {
  const bare = `<meta property="og:title" content="A game" />
    <meta property="og:description" content="It is a game." />
    <meta name="twitter:card" content="summary" />`
  const { problems, image } = cardProblems(bare)
  assert.equal(image, undefined)
  assert.equal(problems.length, 2)
  assert.match(problems[0], /twitter:card is "summary"/)
  assert.match(problems[1], /og:image is missing/)
})

test('a page with no tags at all reports each missing piece', () => {
  assert.equal(cardProblems('<title>x</title>').problems.length, 4)
})

test('tags inside a comment do not count', () => {
  const { problems } = cardProblems(
    GOOD.replace(/<meta\s+property="og:image"[^>]*>/, '<!-- $& -->'),
  )
  assert.ok(problems.some((p) => /og:image is missing/.test(p)))
})

test('a relative or http image URL is refused', () => {
  for (const url of ['/og-image.png', 'http://example.com/og-image.png']) {
    const { problems, image } = cardProblems(GOOD.replace('https://example.com/og-image.png', url))
    assert.equal(image, undefined)
    assert.ok(
      problems.some((p) => /absolute https/.test(p)),
      url,
    )
  }
})

test('og:image spelled name= instead of property= is not found', () => {
  const { problems } = cardProblems(GOOD.replace('property="og:image"', 'name="og:image"'))
  assert.ok(problems.some((p) => /og:image is missing/.test(p)))
})

test('a twitter:image that disagrees with og:image is reported', () => {
  const html = GOOD.replace(
    'name="twitter:image" content="https://example.com/og-image.png"',
    'name="twitter:image" content="https://example.com/other.png"',
  )
  assert.ok(cardProblems(html).problems.some((p) => /differs from og:image/.test(p)))
})

test('image bytes are recognised, and an HTML page served in their place is not', () => {
  assert.equal(imageKind(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'png')
  assert.equal(imageKind(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0])), 'jpeg')
  assert.equal(imageKind(new TextEncoder().encode('<!doctype html><html>')), undefined)
  assert.equal(imageKind(new Uint8Array()), undefined)
})

test('every game card on the hub is in the check, by its play link', () => {
  const links = playLinks(hub)
  assert.equal(links.length, hub.split(/<article\b/).length - 1)
  for (const u of links) assert.match(u, /^https:\/\//)
  assert.equal(new Set(links).size, links.length)
})

test('the hub passes its own check', () => {
  assert.deepEqual(cardProblems(hub).problems, [])
})

test('npm run check:cards runs the script, and CI runs it', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  assert.equal(pkg.scripts['check:cards'], 'node scripts/check-cards.mjs')
  const ci = readFileSync(join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8')
  assert.match(ci, /npm run check:cards/)
})

test('a ">" inside a quoted value does not cut the tag short', () => {
  const html = GOOD.replace('content="It is a game."', 'content="A 40->0 run."')
  assert.deepEqual(cardProblems(html).problems, [])
})

test("the hub's own address is found, so the hub is in the live check", () => {
  assert.match(ownUrl(hub) ?? '', /^https:\/\/.+\/$/)
})

// --- robots.txt -------------------------------------------------------------

test('robots.txt: a blanket or wildcard Disallow blocks, an empty one does not', () => {
  assert.equal(robotsBlocks('User-agent: *\nAllow: /', '/og-image.png'), false)
  assert.equal(robotsBlocks('User-agent: *\nDisallow:', '/og-image.png'), false)
  assert.equal(robotsBlocks('User-agent: *\nDisallow: /', '/'), true)
  assert.equal(robotsBlocks('User-agent: *\nDisallow: /*.png$', '/og-image.png'), true)
  assert.equal(robotsBlocks('User-agent: *\nDisallow: /og-image.png$', '/og-image.png'), true)
  assert.equal(robotsBlocks('User-agent: *\nDisallow:\nDisallow: /', '/'), true)
  assert.equal(robotsBlocks('', '/'), false)
})

test("robots.txt: Twitterbot's own group wins, and another bot's block is not ours", () => {
  const other = 'User-agent: GPTBot\nDisallow: /\n\nUser-agent: *\nAllow: /'
  assert.equal(robotsBlocks(other, '/'), false)
  const ours = 'User-agent: *\nAllow: /\n\nUser-agent: Twitterbot\nDisallow: /og-image.png'
  assert.equal(robotsBlocks(ours, '/og-image.png'), true)
  assert.equal(robotsBlocks(ours, '/'), false)
  const allowed = 'User-agent: *\nDisallow: /\n\nUser-agent: Twitterbot\nAllow: /'
  assert.equal(robotsBlocks(allowed, '/'), false)
  assert.equal(
    robotsBlocks('User-agent: *\nDisallow: /\nAllow: /og-image.png', '/og-image.png'),
    false,
  )
})

// --- the live check, against a stubbed network -------------------------------

const PAGE = 'https://example.com/'
const IMAGE = 'https://example.com/og-image.png'
/** A PNG header announcing width×height, padded to `length` bytes. */
function png(width = 1200, height = 630, length = 64) {
  const bytes = new Uint8Array(length)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
  const view = new DataView(bytes.buffer)
  view.setUint32(16, width)
  view.setUint32(20, height)
  return bytes
}
const reply = (body, type, status = 200) =>
  new Response(body, { status, headers: { 'content-type': type } })
/** A fetch that serves `routes` (url → () => Response) and 404s the rest. */
const net = (routes) => async (url) => routes[url]?.() ?? reply('nope', 'text/plain', 404)
const site = (extra = {}) =>
  net({
    [PAGE]: () => reply(GOOD, 'text/html'),
    [IMAGE]: () => reply(png(), 'image/png'),
    ...extra,
  })

test('pngSize reads the header', () => {
  assert.deepEqual(pngSize(png(1200, 630)), { width: 1200, height: 630 })
  assert.equal(pngSize(new TextEncoder().encode('<!doctype html>')), undefined)
})

test('live: a good page with a good image has no problems', async () => {
  assert.deepEqual(await checkPage(PAGE, site()), [])
})

test('live: a page that does not answer 200 fails', async () => {
  assert.deepEqual(await checkPage(PAGE, net({})), ['page answered 404'])
})

test('live: a network error is a problem, not a crash', async () => {
  const down = async () => {
    throw new Error('ENOTFOUND')
  }
  assert.match((await checkPage(PAGE, down))[0], /could not fetch the page: ENOTFOUND/)
})

test('live: a missing image fails', async () => {
  const problems = await checkPage(PAGE, net({ [PAGE]: () => reply(GOOD, 'text/html') }))
  assert.deepEqual(problems, [`image answered 404: ${IMAGE}`])
})

test('live: the site answering the image URL with its HTML page (200) fails twice over', async () => {
  const problems = await checkPage(PAGE, site({ [IMAGE]: () => reply(GOOD, 'text/html') }))
  assert.equal(problems.length, 2)
  assert.match(problems[0], /served as "text\/html"/)
  assert.match(problems[1], /does not serve an image/)
})

test('live: real image bytes under the wrong content type fail', async () => {
  const problems = await checkPage(PAGE, site({ [IMAGE]: () => reply(png(), 'text/html') }))
  assert.equal(problems.length, 1)
  assert.match(problems[0], /served as "text\/html"/)
})

test('live: an image over 5 MB fails', async () => {
  const big = site({ [IMAGE]: () => reply(png(1200, 630, 5_000_001), 'image/png') })
  assert.match((await checkPage(PAGE, big))[0], /over X's 5 MB/)
})

test('live: an image too small for the large card fails', async () => {
  const tiny = site({ [IMAGE]: () => reply(png(64, 64), 'image/png') })
  assert.match((await checkPage(PAGE, tiny))[0], /64×64, under 300×157/)
})

test('live: a robots.txt that shuts Twitterbot out of the image fails', async () => {
  const robots = 'User-agent: Twitterbot\nDisallow: /og-image.png'
  const blocked = site({ 'https://example.com/robots.txt': () => reply(robots, 'text/plain') })
  assert.deepEqual(await checkPage(PAGE, blocked), [
    `robots.txt forbids Twitterbot from the image: ${IMAGE}`,
  ])
})

test('live: an HTML page answering /robots.txt is not read as rules', async () => {
  const spa = site({
    'https://example.com/robots.txt': () => reply('<p>Disallow: /</p>\nDisallow: /', 'text/html'),
  })
  assert.deepEqual(await checkPage(PAGE, spa), [])
})

test('run counts the failing pages and names each problem', async () => {
  const lines = []
  const bad = await run([PAGE, 'https://example.com/gone'], site(), (l) => lines.push(l))
  assert.equal(bad, 1)
  assert.equal(lines[0], `ok    ${PAGE}`)
  assert.equal(lines[1], 'FAIL  https://example.com/gone')
  assert.match(lines[2], /page answered 404/)
})

test('the command exits 1 when a page fails, so CI goes red', () => {
  const script = readFileSync(join(ROOT, 'scripts', 'check-cards.mjs'), 'utf8')
  assert.match(script, /if \(bad\) \{[\s\S]*?process\.exit\(1\)/)
})
