// Checks that every game on the hub shows a link-preview card when its link is
// posted on X, iMessage, Slack or Discord. X draws no card at all for a page
// without an image, which is how two games' links went out bare on 2026-12-23.
//
//   npm run check:cards            every game card's play link, plus this site
//   npm run check:cards -- <url>…  just these pages (a game not listed yet)
//
// It fetches the live pages the way a crawler does (no JavaScript, a crawler's
// User-Agent), so it needs the network and says nothing about unmerged work.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const SITE = join(dirname(fileURLToPath(import.meta.url)), '..', 'site')
const UA = 'Twitterbot/1.0'
const MAX_IMAGE_BYTES = 5_000_000 // X's limit for a card image

const tagsOf = (html, name) => html.match(new RegExp(`<${name}\\b[^>]*>`, 'g')) ?? []
const attr = (tag, name) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1]

/** The play link of every game card in the hub page, in page order. */
export function playLinks(hubHtml) {
  return hubHtml
    .split(/<article\b/)
    .slice(1)
    .map((chunk) => chunk.split('</article>')[0])
    .map((body) =>
      tagsOf(body, 'a')
        .filter((t) => /\bkey-go\b/.test(attr(t, 'class') ?? ''))
        .map((t) => attr(t, 'href')),
    )
    .flat()
    .filter(Boolean)
}

/**
 * What stops `html` (the page as served, before any script runs) from showing
 * a large card. Returns the problems, and the image URL when there is one.
 */
export function cardProblems(html) {
  // A tag inside a comment is not a tag.
  const live = html.replace(/<!--[\s\S]*?-->/g, '')
  const metas = tagsOf(live, 'meta')
  // Open Graph is property="og:…"; X's own tags are name="twitter:…".
  const og = (key) =>
    metas.map((t) => attr(t, 'property') === key && attr(t, 'content')).find(Boolean)
  const tw = (key) => metas.map((t) => attr(t, 'name') === key && attr(t, 'content')).find(Boolean)

  const problems = []
  const card = tw('twitter:card')
  if (card !== 'summary_large_image') {
    problems.push(`twitter:card is ${card ? `"${card}"` : 'missing'}, want "summary_large_image"`)
  }
  if (!og('og:title')) problems.push('og:title is missing')
  if (!og('og:description')) problems.push('og:description is missing')
  // X falls back to og:image; a twitter:image that disagrees is a mistake.
  const image = og('og:image')
  const twImage = tw('twitter:image')
  if (!image) problems.push('og:image is missing: X shows no card without an image')
  else if (!/^https:\/\//.test(image))
    problems.push(`og:image must be an absolute https URL: ${image}`)
  if (image && twImage && twImage !== image) {
    problems.push(`twitter:image (${twImage}) differs from og:image (${image})`)
  }
  return { problems, image: image && /^https:\/\//.test(image) ? image : undefined }
}

/** 'png' | 'jpeg' | 'gif' | 'webp' from the first bytes, else undefined. */
export function imageKind(bytes) {
  const hex = Buffer.from(bytes.slice(0, 12)).toString('hex')
  if (hex.startsWith('89504e470d0a1a0a')) return 'png'
  if (hex.startsWith('ffd8ff')) return 'jpeg'
  if (hex.startsWith('47494638')) return 'gif'
  if (hex.startsWith('52494646') && hex.slice(16, 24) === '57454250') return 'webp'
  return undefined
}

async function get(url) {
  return fetch(url, {
    headers: { 'user-agent': UA },
    redirect: 'follow',
    signal: AbortSignal.timeout(30_000),
  })
}

/** Every problem with the page at `url`, fetched live. */
export async function checkPage(url) {
  let res
  try {
    res = await get(url)
  } catch (err) {
    return [`could not fetch the page: ${err.message}`]
  }
  if (!res.ok) return [`page answered ${res.status}`]
  const { problems, image } = cardProblems(await res.text())
  if (!image) return problems
  try {
    const img = await get(image)
    if (!img.ok) return [...problems, `image answered ${img.status}: ${image}`]
    const bytes = new Uint8Array(await img.arrayBuffer())
    // A site that answers unknown paths with its HTML page says 200 here too,
    // so read the bytes, not just the status.
    if (!imageKind(bytes)) problems.push(`image URL does not serve an image: ${image}`)
    if (bytes.length > MAX_IMAGE_BYTES)
      problems.push(`image is ${bytes.length} bytes, over X's 5 MB`)
  } catch (err) {
    problems.push(`could not fetch the image: ${err.message}`)
  }
  return problems
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const hub = readFileSync(join(SITE, 'index.html'), 'utf8')
  const own = hub.match(/<link rel="canonical" href="([^"]+)"/)?.[1]
  const given = process.argv.slice(2)
  const pages = given.length ? given : [...new Set([...playLinks(hub), own].filter(Boolean))]
  let bad = 0
  for (const url of pages) {
    const problems = await checkPage(url)
    if (problems.length) bad += 1
    console.log(`${problems.length ? 'FAIL' : 'ok  '}  ${url}`)
    for (const p of problems) console.log(`        ${p}`)
  }
  if (bad) {
    console.error(`\n${bad} of ${pages.length} pages would show no card, or a broken one.`)
    process.exit(1)
  }
  console.log(`\nAll ${pages.length} pages have a card.`)
}
