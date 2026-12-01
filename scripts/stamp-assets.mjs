// Stamps site/gifts.html's script tags with a short hash of each script
// (gifts.js?v=1a2b3c4d), so a browser can never pair a new page with an old
// cached script. There is no build step: run this after changing one of the
// scripts and commit the result. `npm test` fails if a stamp is stale.
//
//   npm run stamp
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const SITE = join(dirname(fileURLToPath(import.meta.url)), '..', 'site')
export const STAMPED = ['gifts-price.js', 'gifts-links.js', 'gifts.js']
export const stamp = (file) =>
  createHash('sha256')
    .update(readFileSync(join(SITE, file)))
    .digest('hex')
    .slice(0, 8)

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const page = join(SITE, 'gifts.html')
  let html = readFileSync(page, 'utf8')
  for (const file of STAMPED) {
    const tag = new RegExp(`src="${file.replace('.', '\\.')}(\\?v=[0-9a-f]*)?"`)
    if (!tag.test(html)) throw new Error(`no <script src="${file}"> in gifts.html`)
    html = html.replace(tag, `src="${file}?v=${stamp(file)}"`)
  }
  writeFileSync(page, html)
}
