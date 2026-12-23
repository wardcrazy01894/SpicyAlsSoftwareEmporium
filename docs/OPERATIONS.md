# Operations

## Live site

- **URL:** https://spicyalssoftwareemporium.com/
- **Host:** GitHub Pages, deployed by `.github/workflows/deploy.yml` (Actions
  build type). Every push to `main` uploads `site/` as-is and publishes it;
  there is no build step. `workflow_dispatch` re-deploys by hand.
- **Cost:** $0. The home page has no backend; the moving parts are the two
  workers below (Cloudflare Workers free plan): bug reports, and the gift
  registry with its D1 database.

Pages was enabled once through the API (the workflow's token cannot create a
Pages site on a new repo):

```bash
gh api -X POST repos/wardcrazy01894/SpicyAlsSoftwareEmporium/pages -f build_type=workflow
```

**Rollback:** revert the offending commit through a PR; the merge redeploys.

## Custom domain

The site is built to move. Every local URL is relative (a test enforces it), so
nothing depends on the `/SpicyAlsSoftwareEmporium/` path. The absolute site URL
appears in exactly three tags in `site/index.html` — `canonical`, `og:url` and
`og:image` — and a test fails if they disagree with each other or with
`site/CNAME`, so a half-done cutover cannot merge.

The site moved to `spicyalssoftwareemporium.com` this way on 2026-11-23. To
switch to `example.com` (apex) — same recipe as CampusPinShowdown and
WhereHePlay:

1. **DNS** at the registrar (Cloudflare: set every record to _DNS only_, not
   proxied, or the certificate cannot be issued):

   | Type  | Name  | Value                                                                      |
   | ----- | ----- | -------------------------------------------------------------------------- |
   | A     | `@`   | `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153` |
   | CNAME | `www` | `wardcrazy01894.github.io`                                                 |

2. **One PR** in this repo. `bash scripts/set-domain.sh example.com` makes
   every edit below (and is safe to re-run):
   - add `site/CNAME` containing the bare domain on one line (`example.com`);
   - replace `https://wardcrazy01894.github.io/SpicyAlsSoftwareEmporium/` with
     `https://example.com/` in the three tags in `site/index.html`;
   - update the URL at the top of `README.md` and in §Live site above.

   `npm test` confirms the three tags and `CNAME` agree.

3. **Tell Pages**, straight after the PR merges — until this runs, the share
   tags point at a domain Pages is not serving yet (with the Actions build type
   the `CNAME` file alone does not set the domain):

   ```bash
   gh api -X PUT repos/wardcrazy01894/SpicyAlsSoftwareEmporium/pages -f cname=example.com
   ```

4. Wait for the certificate (minutes to an hour), then enforce HTTPS:

   ```bash
   gh api -X PUT repos/wardcrazy01894/SpicyAlsSoftwareEmporium/pages -F https_enforced=true
   ```

5. Check `https://example.com/` loads, and that the old github.io address
   redirects to it (GitHub does this automatically, and likewise sends `www` to
   the apex).

6. Update the repo's homepage: `gh repo edit --homepage https://example.com/`.

7. Redeploy both workers: `npm run bug:deploy && npm run gifts:deploy`. The
   script rewrote the site origin in `worker/wrangler.toml` and
   `worker/gifts/wrangler.toml`, and until they are redeployed the bug worker
   refuses reports from the new domain (the form then offers the GitHub link)
   and the gift list fails to load there.

### Redirect domains

`spicyals.com` and `spicyalsemporium.com` (and their `www`) send every request
to the same path on `https://spicyalssoftwareemporium.com/`. GitHub Pages serves
one custom domain per site, so the extra names redirect rather than serve a
second copy. Each is set up in the Cloudflare dashboard, not in this repo:

- **DNS:** `A @ 192.0.2.1` and `A www 192.0.2.1`, both **Proxied**. The address
  is a placeholder that is never contacted; the record only has to exist and be
  proxied for the rule below to run. (The main domain is the opposite: _DNS
  only_.)
- **Rules → Redirect Rules:** one rule, _All incoming requests_, dynamic
  expression `concat("https://spicyalssoftwareemporium.com", http.request.uri.path)`,
  301, preserve query string.

To add another redirect domain, repeat both steps on it. To make a different
domain the main one, run the cutover above for it and point the old main
domain's rule at the new one.

## Bug reports

The footer's **🐛 Report a bug** link opens a form that posts to a Cloudflare
Worker, `emporium-bug` (`worker/`), which files a GitHub issue in this repo
labelled `bug` + `from-app`. The reporter needs no GitHub account, and the
token never reaches the browser. Same design as the games' bug buttons (the
worker is a port of CampusPinShowdown's `cps-bug`).

- **Request:** `POST { message, context: { url, userAgent } }` → `{ ok, url }`.
- **Where the page finds it:** the `data-bug-endpoint` attribute on the
  `<dialog>` in `site/index.html`. There is no build step, so the URL is
  written there rather than injected.
- **Fallbacks:** without JavaScript the link opens a blank GitHub issue. With
  the attribute empty the form opens a prefilled GitHub issue. If the worker
  errors or is unreachable the form says so and offers the prefilled issue.
- **Hardening:** fails closed (503) without its rate-limit binding; 5 reports
  per IP per 60 s; 20 KB body cap plus per-field caps; `defang()` neutralises
  @mentions, code fences, Markdown links and images, raw HTML and `#123`
  cross-references; the reported URL is kept only if it is from our own origin.
  The Origin allowlist (`ALLOWED_ORIGIN`) stops other websites posting through
  a visitor's browser, but a script can leave the header out, so the rate limit
  is the only cap on a determined sender. If spam ever shows up, port Turnstile
  from CampusPinShowdown's `cps-bug`.

### Deploy the worker

Not automatic: merging to `main` publishes the page, never the worker. Needs a
Cloudflare login once (`npx wrangler@4 login`).

1. Create a **fine-grained personal access token** on the `wardcrazy01894`
   account: Settings → Developer settings → Fine-grained tokens. Repository
   access: _Only select repositories_ → `SpicyAlsSoftwareEmporium`. Permissions:
   **Issues: Read and write** (Metadata: Read-only comes with it). Nothing else.
2. `npm run bug:secret` and paste the token when prompted.
3. `npm run bug:deploy`. It prints the worker's URL, which should be
   `https://emporium-bug.wardcrazy01894.workers.dev`. If it differs, put the
   printed URL in `data-bug-endpoint` (a test checks its shape).
4. Send a report from the live site and check the issue appears.

Redeploy (step 3) after any change under `worker/`. When the token expires,
repeat steps 1 and 2; no redeploy is needed. Until then reports fail with a 502
and the form falls back to the GitHub link.

**Try it locally:** put `GH_TOKEN=...` in `worker/.dev.vars` (gitignored), run
`npm run bug:dev` (port 8789) and `npm run dev`, and point `data-bug-endpoint`
at `http://localhost:8789` without committing that. `http://localhost:8000` is
already an allowed origin.

**Diagnose a failure:** `npx wrangler@4 tail -c worker/wrangler.toml` shows the
worker's log, which records GitHub's status and error body (never the token).
403 from the worker is an origin not in `ALLOWED_ORIGIN`; 429 is the rate limit.

## Gift registry

`site/gifts.html` ("🎁 Get me a gift" in the nav) is Al's wish list. The items
live in a Cloudflare D1 database behind a second worker, `emporium-gifts`
(`worker/gifts/`). Anyone can read the list; only the owner can change it,
apart from one flag any visitor can set: "I bought this".

- **What visitors see:** each unbought item as a title with its price, if it
  has one; tapping it opens the details and up to five links, each a button with its
  own name. Once any item
  has a price, a _Sort by_ menu offers price low to high (the default, by the
  bottom of each range), price high to low (by the top) and newest first;
  unpriced items go last in the price orders.
- **"I bought this":** an opened item offers the button to everyone. It asks
  first, then sets `claimed_at` and nothing else: the item **stays on the
  list** and its row looks exactly the same, so a glance down the list
  spoils nothing. Opening it shows a red _Already bought_ banner above the
  details and links, with the title struck through. A claim
  **lapses after three weeks** (`CLAIM_SECONDS` in `gifts-lib.mjs`): the item
  then reads as unclaimed again and can be claimed afresh. The browser that claimed it keeps an undo key in
  `localStorage` and shows _Undo_ instead; nobody else can take the claim
  back. A claim never takes an item off the list: only the owner's _Mark as
  bought_ does that. The owner sees the same banner on opening an item (only
  that spoils the surprise) and, signed in, gets _Clear "already bought"_
  for a claim made by mistake or mischief. Putting a bought item back on the
  list clears its claim too.
- **Links** are typed one per line in the owner's form. A name in front of the
  address (`Example pair https://…`) becomes the button's text; without one it
  says "See it".
- **Prices** are whole dollars and optional: a range (`$40–$120`), a single
  price (fill in one box), or none. Bought items are never sent to them.
- **Owner sign-in:** the footer's _Owner sign-in_ asks for the admin password.
  The worker answers with a session token (30 days) that the browser keeps in
  `localStorage`. Signed in, the page adds a form to add items, _Mark as
  bought_ / _Edit_ / _Delete_ on each item, and an _Already bought_ list where
  an item can be put back. _Delete_ removes the row for good; _Mark as bought_
  only sets `bought_at`.
- **No code change to update the list.** Adding, editing, buying and deleting
  all happen on the page and are live at once: no PR, no deploy. The repo holds
  only the table's shape and the one-time starter items.
- **API:** `GET /items` (public; with a session, bought items too),
  `POST /login`, `POST /items`, `PATCH /items/:id`, `DELETE /items/:id`, and
  for visitors `POST /items/:id/claim` (answers with the undo key) and
  `DELETE /items/:id/claim` (takes `{ undo }`).
- **Where the page finds it:** the `data-gifts-endpoint` attribute in
  `site/gifts.html`.
- **Venmo:** the `data-venmo` attribute in `site/gifts.html` holds the Venmo
  username without the `@`. While it is empty the Venmo block stays hidden.
- **Without JavaScript** the page says the list needs it. This is the one page
  where that is unavoidable: the list is live data.
- **Hardening:** every write needs the session, except the claim flag. A
  visitor can set that one timestamp on a listed, unclaimed item and clear it
  again with the key their own claim returned (random per claim; the
  database keeps only its hash). Both calls share a limit of 10 per IP per
  60 s and fail closed (503) without the `CLAIM_LIMITER` binding.
  The worst a stranger can do is flag items as bought, which the owner
  clears. Sessions are signed with a
  random `SESSION_SECRET` mixed with the password, so a leaked token cannot be
  used to guess the password. **Sign out only forgets the session on that
  device**: the token itself stays valid until its 30 days are up. To end every
  session at once, change the password (`npm run gifts:secret`) or the key
  (`npm run gifts:session-secret`).
  `/login` allows 5 tries per IP per 60 s and fails closed (503) without its
  rate-limit binding, with a password under 12 characters, or without the
  session key. That limit is per
  IP, so the password's length is the real defence: use a long passphrase.
  Item text is only ever written to the page as text, and a link is stored
  only if it is `https`. The public read is not rate limited.

### Deploy the gifts worker

Not automatic, like the bug worker. Needs a Cloudflare login once
(`npx wrangler@4 login`).

1. `npm run gifts:db:create`. It prints a `database_id`: put it in
   `worker/gifts/wrangler.toml` and commit that. (Done on 2026-11-30; only
   needed again when starting over on another Cloudflare account.)
2. `npm run gifts:schema` creates the table (safe to re-run), then
   `npm run gifts:seed` adds two starter items (Tennis Balls, Sneakers) to
   edit. The seed does nothing once the table holds any row.
3. `npm run gifts:secret` and type the admin password (12+ characters), then
   `npm run gifts:session-secret`, which generates the session key and stores
   it without showing it.
4. `npm run gifts:deploy`. It prints the worker's URL, which should be
   `https://emporium-gifts.wardcrazy01894.workers.dev`. If it differs, put the
   printed URL in `data-gifts-endpoint` (a test checks its shape).
5. Open the live page, sign in, add an item.

Redeploy (step 4) after any change under `worker/gifts/`. A schema change goes
in `worker/gifts/schema.sql` (for a fresh database) **and** in a new
`worker/gifts/migrate-NNN-*.sql` for the live one, run once and before the
deploy: `npm run gifts:migrate -- --file worker/gifts/migrate-NNN-*.sql`.
A migration is not re-runnable and has no undo script: if one goes wrong,
`wrangler d1 time-travel restore` puts the database back to a moment before it
(D1 keeps 30 days). Between a migration that removes a column and the deploy
that follows it, the old worker's owner actions can fail, so run the two back
to back. Migrations so far: `migrate-001-price.sql` (price range),
`migrate-002-links.sql` (a list of named links instead of one `url`),
`migrate-003-claims.sql` (`claimed_at` and `claim_key`, a visitor's "I bought this"; it only
adds columns, so the worker before it keeps working).

**Try it locally:** put `ADMIN_PASSWORD=...` (12+ characters) and
`SESSION_SECRET=...` (32+ characters) in
`worker/gifts/.dev.vars` (gitignored), run `npm run gifts:schema:local` (and `npm run gifts:seed:local`) once,
then `npm run gifts:dev` (port 8790) and `npm run dev`, and point
`data-gifts-endpoint` at `http://localhost:8790` without committing that.

**Look at the data:**
`npx wrangler@4 d1 execute emporium-gifts --remote -c worker/gifts/wrangler.toml --command "SELECT * FROM items"`.
D1 keeps 30 days of point-in-time backups (`wrangler d1 time-travel`).

**Diagnose a failure:** `npx wrangler@4 tail -c worker/gifts/wrangler.toml`.
403 is an origin not in `ALLOWED_ORIGIN`; 401 an expired or missing session;
429 the login limit; 503 a missing binding, password or session key.

## Repo settings

`bash scripts/protect-main.sh` applies (and re-applies) everything below; it is
safe to re-run.

- `main` is PR-only. Required checks: **lint / format**, **test**, **secret
  scan**; strict (branch must be up to date), conversations resolved, linear
  history, rules apply to admins, no force-push or deletion.
- A fourth CI job, **share cards (live)**, is NOT required and must stay that
  way: it runs `npm run check:cards`, which fetches every game's live page and
  fails if a link to it would post without a preview card. A game site being
  down would otherwise block every PR here. Red means look, not "cannot merge".
- Required approvals are 0 on purpose: a solo maintainer cannot approve their
  own PR. CI plus an adversarial review is the gate.
- Squash merges only; branches delete on merge.
- Dependabot alerts and security fixes, secret scanning and push protection
  are on.

If a CI job is renamed, update the `contexts` list in `scripts/protect-main.sh`
in the same PR and re-run it — a required check that no longer reports blocks
every merge.

## Dependency updates

`.github/dependabot.yml` opens weekly PRs for npm (the two dev tools) and
GitHub Actions: minor and patch bumps grouped into one PR per ecosystem, each
major on its own. Workflow actions are pinned to commit SHAs with the version in
a trailing comment; Dependabot keeps both in step. Every Dependabot PR gets the
same CI and review as any other change.
