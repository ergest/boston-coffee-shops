# Boston Coffee Shops

A directory of coffee shops around Greater Boston — name, location, opening hours, WiFi and
outdoor-seating tags — as a static site with no build step, reusing the
[boston-events](https://github.com/ergest/boston-events) architecture. Shop data comes from
OpenStreetMap through the Overpass API: two kinds of queries per refresh, no API keys.

Chains (Starbucks, Dunkin', Caffè Nero, …) and boba spots are filtered out at fetch time;
specialty shops like Tatte and Blue Bottle stay.

## How it works

```mermaid
flowchart LR
  O[(OpenStreetMap<br/>via Overpass)] --> F[fetch<br/>cafés + per-city membership]
  F --> M[export<br/>gate · curated merge]
  C[(curated.json<br/>hand notes)] --> M
  M --> A[(app/data)]
  A --> H[app/index.html<br/>GitHub Pages]
```

| Step | What it does |
|---|---|
| `fetch` | One Overpass query for every `amenity=cafe` inside the bounding box, then one small per-city membership query (`out ids`, polygon math server-side) so each shop gets a city. Drops chains, boba and disused entries; dedupes node/building pairs. Writes `work/shops.json`. |
| `export` | Merges `data/curated.json` (hand notes, removals, gap fills), computes Google Maps links, runs the gate, writes `app/data/shops.json` and `app/data/shops.js` (`window.SHOPS_DATA`, so the app works from `file://` too). |
| `gaps` | Lists the data gaps in the published data: shops missing hours, a city or a website, plus shops not yet triaged. With `--fetch`, also fetches the websites of shops missing hours into `work/pages/` (one request a second). |
| `check` | Re-verifies the evidence behind curated gap fills: refetches each evidence page and asserts every quoted substring still appears in the page text. Reports stale entries; edits nothing. |
| gate | Refuses to publish if the shop count fell by more than half since the last good export (a broken endpoint or query change), and warns when a configured city empties out — `app/data` keeps the last good data. |

The app is a single HTML file: search, city multi-select, Open-now / WiFi / Outdoor-seating
chips, sort, and a Leaflet map toggle (OpenStreetMap tiles). Filters live in the URL hash, so
views are bookmarkable. "Open now" parses the OSM `opening_hours` strings client-side; shops
whose hours can't be parsed show "—".

Coffee shops don't change fast, so there is no scheduler: refresh by hand when you like, and
commit the result.

## Run it

Requires Node 18+ (uses global `fetch`). From the repository root:

```sh
node scripts/refresh.mjs            # fetch + export, removes work/ afterwards
node scripts/refresh.mjs --keep     # keep work/ for debugging
node scripts/refresh.mjs --force    # publish even if the gate complains
node scripts/refresh.mjs --fetch-only
node scripts/gaps.mjs --fetch       # list data gaps and fetch candidate pages
node scripts/discover-websites.mjs  # find websites for shops missing one (Firecrawl credits)
node scripts/check.mjs              # re-verify curated gap-fill evidence
open app/index.html                 # or serve the repo and visit /app/
```

A refresh takes about a minute (one café query plus ~15 small city queries). If
overpass-api.de is having a moment, the script retries with backoff; a per-city failure only
costs that city's boundary match (those shops fall back to their `addr:city` tag).

To use your own Overpass instance:

```sh
OVERPASS=https://my-overpass.example/api/interpreter node scripts/refresh.mjs
```

Note: overpass-api.de bans generic user agents, so the script sends a descriptive one — keep
it that way if you point it at other instances.

## Configure

`data/config.json`:

- `cities`: cities that get priority in city assignment (others found in the data still appear).
- `bbox`: `[south, west, north, east]` — the Greater Boston box.
- `overpass`: endpoints tried in order.
- `hideChains`: brands/names dropped at fetch time (matched loosely, accents and case aside).
- `excludeCuisines`: cuisine tags dropped (default: `bubble_tea` — boba is not coffee).
- `neighborhoodsToCity`: folds `addr:city` neighborhood names (Allston, Newtonville, …) into
  their city when the boundary match misses.

## Data quality

Coffee shops don't change fast, so the data is curated in place rather than re-scraped often.

**Filling gaps** follows the boston-events rule: a gap (missing hours, WiFi, outdoor seating)
is filled only from a fetched page, and every saved value is backed by a quote that appears
verbatim in that page's text. Run `node scripts/gaps.mjs --fetch` to list the gaps and fetch
the candidate pages, fill what the pages support, and record it in `data/curated.json` with an
`evidence` block. `node scripts/check.mjs` re-verifies those quotes against the live pages
later, so a site redesign shows up as a stale entry instead of silently wrong data. Shops
whose pages don't state something (most don't state WiFi) keep the gap.

**Website discovery** (`scripts/discover-websites.mjs`) searches for the sites of shops that
have none — 2 Firecrawl credits per shop, resumable. A site is only recorded when the fetched
page proves it is the shop's own: the page text carries the shop's name plus its city, street
or postcode, and the page title or domain carries a name token (blocks listicles that merely
mention the shop). Directories, review sites and delivery apps are on a skip list; whatever
is found lands in `work/websites.json` for review before anything is merged into
curated.json with evidence.

**Triage decisions are recorded once.** Every shop reviewed gets an entry in
`data/curated.json`, so no question is asked twice — new shops show up under "Not yet triaged"
in the gaps report, everything already reviewed stays put.

```json
{
  "a1b2c3d4e5": { "note": "Known for their cold brew; outlet by the window." },
  "f6bfb9f8e7": { "hide": true, "reason": "chain" },
  "7b0d6c0583": {
    "hours": "Mo-Fr 07:00-20:00; Sa-Su 08:00-20:00",
    "evidence": { "url": "https://www.bonspecialtycoffee.com/", "quotes": ["Monday to Friday 7 AM to 8 PM"] }
  },
  "8e0d1718e6": { "website": "" }
}
```

- `note` shows in the shop's expanded row; `name` overrides the shop name.
- `hide: true` removes the shop from the site without touching the fetch; `reason` records why.
- `hours`, `wifi`, `outdoor` override the fetched values — fills carry `evidence` (see check.mjs).
- `"website": ""` clears a dead or social-media-only link.
- `reviewed: true` records "looked at this, it's a real shop" — nothing else.

Curated answers survive every refresh — the fetch never writes to this file.

## License

MIT; see [LICENSE]. Shop data comes from [OpenStreetMap](https://www.openstreetmap.org/)
contributors under the [ODbL](https://www.openstreetmap.org/copyright); each shop links back
to its OSM element. Map tiles © OpenStreetMap contributors.
