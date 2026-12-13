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
| `export` | Merges `data/curated.json` (hand notes, removals), computes Google Maps links, runs the gate, writes `app/data/shops.json` and `app/data/shops.js` (`window.SHOPS_DATA`, so the app works from `file://` too). |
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
node scripts/refresh.mjs --keep     # keep work/shops.json for debugging
node scripts/refresh.mjs --force    # publish even if the gate complains
node scripts/refresh.mjs --fetch-only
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

## Curating

`data/curated.json` is keyed by shop id (see `app/data/shops.json`):

```json
{
  "a1b2c3d4e5": { "note": "Known for their cold brew; outlet by the window.", "hide": false }
}
```

`note` shows up in the shop's expanded row; `hide: true` removes the shop from the site
without touching the fetch. Curated answers survive every refresh — the fetch never writes to
this file.

## License

MIT; see [LICENSE]. Shop data comes from [OpenStreetMap](https://www.openstreetmap.org/)
contributors under the [ODbL](https://www.openstreetmap.org/copyright); each shop links back
to its OSM element. Map tiles © OpenStreetMap contributors.
