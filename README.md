<div align="center">

# 🌶️ Spicy Al's Software Emporium

**Fine homemade games, served spicy.**

One page that points at every game Spicy Al has made, plus the other projects.

### ▶ [spicyalssoftwareemporium.com](https://spicyalssoftwareemporium.com/)

[![CI](https://github.com/wardcrazy01894/SpicyAlsSoftwareEmporium/actions/workflows/ci.yml/badge.svg)](https://github.com/wardcrazy01894/SpicyAlsSoftwareEmporium/actions/workflows/ci.yml)
[![deploy](https://github.com/wardcrazy01894/SpicyAlsSoftwareEmporium/actions/workflows/deploy.yml/badge.svg)](https://github.com/wardcrazy01894/SpicyAlsSoftwareEmporium/actions/workflows/deploy.yml)
![no build step](https://img.shields.io/badge/build_step-none-e0431c)
![runtime dependencies](https://img.shields.io/badge/runtime_dependencies-0-22b3a6)

[![Spicy Al's Software Emporium](site/og-image.png)](https://spicyalssoftwareemporium.com/)

</div>

## 🎮 The games

Six games you can play right now in your browser, about sports, maps and music,
all free with no ads. Five have a new puzzle every day.

|                                                                                                                              | Game                                                                                                                                                                                              | What it is                                                                                                                                                            |
| :--------------------------------------------------------------------------------------------------------------------------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
|             [<img src="site/covers/campuspin-showdown.jpg" width="220" alt="">](https://campuspinshowdown.com/)              | **[CampusPin Showdown](https://campuspinshowdown.com/)**<br>Geography · daily<br>[source](https://github.com/wardcrazy01894/CampusPinShowdown)                                                    | Where is Texas Tech? Drop a pin on a satellite map of the USA for five schools a day, then find out which college town you were actually looking for.                 |
|                    [<img src="site/covers/whereheplay.jpg" width="220" alt="">](https://whereheplay.com/)                    | **[WhereHePlay](https://whereheplay.com/)**<br>Sports trivia · daily<br>[source](https://github.com/wardcrazy01894/WhereHePlay)                                                                   | You get a photo of an NFL or NBA player. Name the college he played for. Tom Brady is a gimme; the backup tight end is not. Fewer hints, more points.                 |
|              [<img src="site/covers/spicy-music-trivia.jpg" width="220" alt="">](https://spicymusictrivia.com/)              | **[SpicyMusicTrivia](https://spicymusictrivia.com/)**<br>Music trivia · daily<br>[source](https://github.com/wardcrazy01894/SpicyMusicTrivia)                                                     | Name the album from its track list, the artist from a pixelated cover, the song from a two-second clip, and finish the lyric. Then ask DJ OAF whether two songs mash. |
|                  [<img src="site/covers/know-your-city.jpg" width="220" alt="">](https://knowyourcity.gg/)                   | **[Know Your City](https://knowyourcity.gg/)**<br>Geography · daily<br>[source](https://github.com/wardcrazy01894/KnowYourCity)                                                                   | Pick a city and get five local spots a day: landmarks, bars, restaurants. Drop a pin on the satellite map and see how well you really know your town.                 |
| [<img src="site/covers/your-school-all-stars.jpg" width="220" alt="">](https://wardcrazy01894.github.io/YourSchoolAllStars/) | **[YourSchoolAllStars](https://wardcrazy01894.github.io/YourSchoolAllStars/)**<br>Sports draft · daily<br>[source](https://github.com/wardcrazy01894/YourSchoolAllStars)                          | Spin a four-year window of your school's history and draft one player per round into an all-time lineup. Build it well enough and you go 40–0.                        |
|  [<img src="site/covers/spicy-betting-simulator.jpg" width="220" alt="">](https://spicybetting.wardcrazy01894.workers.dev/)  | **[Spicy Betting Simulator](https://spicybetting.wardcrazy01894.workers.dev/)**<br>Sportsbook, minus the money · invite only<br>[source](https://github.com/wardcrazy01894/SpicyBettingSimulator) | Real lines, real odds, fake money. Start with $1,000, bet this week's games at the prices the books are posting, and let the leaderboard settle the argument.         |

## 🧰 The second shelf

|     | Project                                                                                                                                                     | What it does                                                                                                                         |
| :-: | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| 🎲  | **[Random YouTube](https://wardcrazy01894.github.io/RandomYoutubeLinkGenerator/)** · [source](https://github.com/wardcrazy01894/RandomYoutubeLinkGenerator) | One button, one genuinely random YouTube video. A uniform draw, so it is mostly home videos with a few dozen views.                  |
| ⛳  | **[TeeTimeBooker](https://spicyteetimebooker.com)** · [source](https://github.com/wardcrazy01894/TeeTimeBooker)                                             | Pick your courses and time windows, and a bot books the tee time for the whole group the second the slots drop. Invite only.         |
| 🏷️  | **[SpicyDiscountSearcher](https://github.com/wardcrazy01894/SpicyDiscountSearcher)**                                                                        | A Chrome and Brave extension that races corporate discount codes against each other to find the cheapest rental car or hotel rate.   |
| 🏀  | **[82And0](https://github.com/wardcrazy01894/82And0)**                                                                                                      | Spin automation and analysis for 82-0.com: chasing the perfect 82–0 season, and the maybe-impossible 0–82.                           |
| 🔎  | **[LocalBusinessScanner](https://github.com/wardcrazy01894/LocalBusinessScanner)**                                                                          | Scans local businesses for web design leads: checks whether each one has a website and scores how good it is.                        |
| 🎧  | **[SpotifyLocalMigrator](https://github.com/wardcrazy01894/SpotifyLocalMigrator)**                                                                          | Rebuilds decade-old "local files" playlists as real streaming playlists, with strict matching and every mismatch flagged for review. |

## 🏗️ How it's built

A plain static site: no framework and no build step. `site/` is uploaded to
GitHub Pages exactly as it is, and the page is complete without JavaScript.

```
site/
  index.html    the page — every game and project is a block of HTML here
  gifts.html    "🎁 Get me a gift": Al's wish list, plus the owner's sign-in
  styles.css    design tokens (light + dark) and layout
  app.js        theme toggle, "Surprise me", "played today" badges, bug-report form
  gifts.js      loads the wish list; "I bought this" for visitors; add / mark bought / edit / delete once signed in
  gifts-price.js   price-range text and sorting for the wish list
  gifts-links.js   the owner's "name + address" link lines, parsed and formatted
  covers/       960×600 JPEG card covers (16:10)
  og-image.png  1200×630 share image
  favicon.svg
worker/         emporium-bug: a Cloudflare Worker that turns a bug report into a GitHub issue
worker/gifts/   emporium-gifts: a Cloudflare Worker + D1 database behind the wish list
tests/          structural guards and the worker's tests (node --test, no dependencies)
scripts/        protect-main.sh (repo settings), set-domain.sh (domain cutover)
docs/OPERATIONS.md   deploy, custom-domain cutover, bug reports, gift registry, repo settings
```

Two things have a backend, each a Cloudflare Worker deployed by hand:

- The **🐛 Report a bug** link posts to `emporium-bug`, which files an issue
  here; without JavaScript, or if the worker is down, it hands over to GitHub's
  own issue form. [`docs/OPERATIONS.md`](docs/OPERATIONS.md#bug-reports).
- The **🎁 Get me a gift** page reads Al's wish list from `emporium-gifts`.
  Items can carry a price or a price range and be sorted by it.
  Anyone can read it; only Al, signed in with a password, can add items, edit
  them, or mark them bought (which hides them but keeps the record). A visitor
  can flag an item "I bought this": it stays on the list looking the same, and for
  three weeks whoever opens it is told, unmissably, that it's taken.
  [`docs/OPERATIONS.md`](docs/OPERATIONS.md#gift-registry).

## 🚀 Run it

```bash
npm install     # prettier + html-validate, dev only
npm run dev     # http://localhost:8000
```

Before opening a PR — this is exactly what CI gates on:

```bash
npm run lint && npm run format:check && npm test
```

## ➕ Add a game

1. Copy one `<article class="game-card">` block in `site/index.html` and edit
   the links, text and chips. `--c` is the card's accent colour; `data-slug`
   must be unique; keep `data-daily` only if the game has a new puzzle every day
   (it drives the "played today" badge and the tally).
2. Add a 960×600 cover to `site/covers/`. The existing ones are headless-Chrome
   screenshots of the live sites:

   ```bash
   "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new \
     --hide-scrollbars --window-size=960,600 --virtual-time-budget=15000 \
     --screenshot=shot.png https://example.com/
   sips -s format jpeg -s formatOptions 82 shot.png --out site/covers/<slug>.jpg
   ```

3. **Check that its link shows a card when posted.** The game's own page
   needs `og:title`, `og:description`, an absolute https `og:image`
   (1200×630) and `twitter:card` = `summary_large_image`; X shows no card at
   all without the image. Run it against the live site before adding it here:

   ```bash
   npm run check:cards -- https://example.com/
   ```

   With no arguments it checks every game card's play link plus this site.
   CI runs that on every PR as **share cards (live)**; it reads the live
   sites, so it is not a required check, but a red one means a game's links
   are going out bare. Each game repo has an `npm run og-image` that renders
   the image, and a test of its own that pins the tags.

4. Update the count in the hero text and the "5 with a new puzzle every day"
   note (a test checks the second one against the cards).
5. Add its row to the games table in this README.

Other projects are `<li class="project">` rows in the same file.

## 🌐 Deploys and the domain

Every merge to `main` publishes automatically. The site uses only relative
URLs, so moving to a custom domain is one command plus some DNS:

```bash
bash scripts/set-domain.sh example.com
```

The full cutover is in [`docs/OPERATIONS.md`](docs/OPERATIONS.md#custom-domain).

---

<div align="center">

A Spicy Al Software Solution

</div>
