// The link-preview card check (scripts/check-cards.mjs), offline: the rules it
// applies to a page, and that it reads this hub's own game cards. The live
// fetch is `npm run check:cards`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { cardProblems, imageKind, playLinks } from '../scripts/check-cards.mjs'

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
