# Where in Alberta?: first playable report

The game is named **Where in Alberta?** (the owner's choice). The repository and folder keep the
name `pin-alberta`.

## What was built

A mobile-first browser game. The player gets a question ("Where is Calmar?", "Find Highway 616",
"Where is Pigeon Lake?") and drops a pin on a blank map of Alberta. The reveal then animates the
answer: the pin drops, the town gets a star ripple, the highway draws itself or the lake fades in.
It shows km off, a counting-up score and a mini locator map.

- **Reveal framing**:
  - The main map animates to frame both the player's pin and the answer with padding.
  - It never zooms closer than about **150 km across** (120 km for lakes), so there is always
    context.
- **Context labels**: 2–4 faint labels fade in after the answer.
  - Anything already revealed earlier in the round (a town, a highway, a lake) is labelled first.
  - Then come nearby bigger towns (cities, towns and the Jasper / Crowsnest Pass townsites), ranked
    by population^0.35 / (km + 10). For Calmar that gives Edmonton, Leduc and Spruce Grove. Devon
    ranks highly too but is under the player's pin in the bullseye screenshot.
  - Labels are only placed where they fit: each label tries right, left, above and below. It must
    not cover the answer, its label, the player's pin or the guess-to-answer line, and must stay
    inside the visible map.
  - They are small, grey and unboxed, so they read as background. They appear only after the
    answer is locked in, so they never give away the current question.
  - The answer label flips to the left of the answer when the player's pin would sit under it.
- **Road network**: always drawn, unlabelled, from the bundled highway data.
  - Core 1–216 routes are thin tan lines. The 500–986 routes are fainter still and appear only once
    zoomed in (zoom ≥ 1.8×), so the province view stays clean.
  - They sit under the zone overlay (dimmed zones dim their roads too) and under pins, the answer
    highlight and zone outlines.
  - They are just two SVG paths with `pointer-events: none` and non-scaling strokes, so taps and
    pinch-zoom are unaffected.
  - Every route in a class is drawn identically: no hover, highlight or per-route style, so a
    highway question's answer can't be picked out. The class difference does tell a player who has
    zoomed in that a 500–986 answer is among the fainter lines. The question's own oval marker
    already says that.
  - Road numbers appear only on reveal, with the existing shield or oval marker.
- **Landscape**: Alberta's natural regions, from the Government of Alberta's *Natural Regions and
  Subregions of Alberta* (OGL-Alberta), painted as soft tints with small marks:
  - snow-capped peaks in the Alpine and Subalpine subregions;
  - spruce plus a few peaks in the Montane;
  - denser spruce in the Foothills, scattered spruce in the Boreal forest;
  - aspen clumps and grass tufts in the Parkland;
  - the Grassland is deliberately **not** painted (owner's call): no tint and no marks, so the prairie
    is the plain cream paper of the map and its edge is simply where the Parkland tint stops;
  - granite stipple on the Canadian Shield.
  Details:
  - **How it's drawn**: since the zoom-freeze fixes (see "Zoom performance" below) the landscape is
    part of the single **base-map canvas** under the SVG (`src/basemap.ts`, painter in
    `src/landscape.ts`), together with the paper, shadow, grid, lakes, roads, dots, zones and edge.
    Marks keep a constant on-screen size and are anchored to the map, so they stay crisp at any zoom
    and don't slide.
  - **Background only**: no pointer events. `?terrain=0` turns the landscape off for A/B checks.
  - **Frame times** (`node scripts/perf-zoom.mjs`, production build, Chromium, 390×844 at DPR 3,
    **6× CPU throttle**, two zoom bursts each followed by a pause):

    | | Frames | Median | 95th percentile | Max | Long tasks | Terrain repaints |
    |---|---|---|---|---|---|---|
    | Terrain **on** | 211 | 16.7 ms | 16.8 ms | 49.9 ms | one of 59 ms | 8.7, 13.1, 9.5, 9.0 ms |
    | Terrain **off** | 215 | 16.7 ms | 16.7 ms | 16.8 ms | none | none |

    - My first version used SVG pattern fills that rescaled while zooming. A canvas that repainted
      at full density cost 100–150 ms per repaint at 6×. The current design brings repaints down to
      about 10 ms.
    - This is Chromium on a Mac with CPU throttling, not Safari on an iPhone.
  - **Bundle size**: the JS bundle went from 752.5 KB (203.5 KB gzipped) to 833.8 KB (226.9 KB
    gzipped), +81 KB raw and +23 KB gzipped. The landscape data is 19 KB of that gzipped.
  - **Hillshade**: skipped. Real elevation data would add size and a raster layer, so the peaks are
    illustrative, placed by subregion rather than at real summits.
- **Town dots and lakes**: always drawn, unlabelled, in every mode.
  - **Layer order**: land and survey grid, then lakes, roads, town dots, the zone overlay, and finally
    the game marks (trail, answer, pins, labels).
  - **Lakes**: all 59 bundled lakes in one soft-blue path with a single style. In lake mode the answer
    lake looks exactly like the others until the reveal draws its highlight on top, which is
    unchanged.
  - **Dots**: all 690 places, painted in the base-map canvas, one fill per difficulty tier in screen
    space, so every dot in a tier is identical and keeps its screen size at any zoom.
    - The answer is just another point in its tier. It has no element, order, animation or hit area
      of its own.
    - Sizes: cities and big towns 6 px, towns 3.8 px, villages and prominent hamlets 3 px, other
      hamlets and summer villages 2.4 px.
    - Tier 1 shows at all zoom levels, tier 2 from 1.8×, tier 3 from 3× and tier 4 from 5×.
  - **Taps**: nothing on the map is hit-testable except the `<svg>` itself, so the pin lands exactly
    where you tap; a full round played by taps passes.
  - **Give-away note**: as the owner asked, the dots mean a place question's answer is always one of
    the dots of its tier once you are zoomed in far enough. They show where towns are, not which
    one is the answer.

- **Categories**: three categories, playable alone or as a 10-question **Mix** (5 places,
  3 highways, 2 lakes).
  - Places: 690 cities, towns, villages, summer villages, hamlets, Métis settlements and the two
    urban service areas.
  - Highways: 82 routes, all core 1–216 routes of 15 km or more, plus 500–986 routes of 120 km or
    more.
  - Lakes: 59 lakes and reservoirs.
- **Difficulty**: Easy, Medium and Hard, using the place, highway and lake tiers described in
  DATA_SOURCES.md.
- **Regions**:
  - The player can practise All Alberta or one of six zones: Southern, Calgary area, Central,
    Edmonton area, Rockies & foothills and Northern.
  - Picking a zone filters all three categories and zooms the map to that zone with an animated
    transition. The rest of the province stays dimmed for context.
  - Zones are built from StatCan 2021 economic regions; the grouping is in DATA_SOURCES.md.
- **Highway explanations**:
  - A wrong highway answer opens a "How the numbers work" box. It explains the series (core 1–216
    shield vs 500–986 oval, Trans-Canada maple leaf, ring roads 201/216, 900s), the direction rule
    for that series, and that highway's own axis, ends and length.
  - The ends and length are computed from the data. Example: *Hwy 1 runs east–west, from the BC
    border to the Saskatchewan border, about 532 km in Alberta.*
- **Progress**:
  - Stored in `localStorage`: best score per mode/level/zone, streaks, items you keep missing (the
    round generator favours these) and settings.
  - Every storage call is wrapped, so the game runs on an in-memory store when storage is blocked.
- **Map controls**: pinch-zoom and pan (d3-zoom; a tap is anything under 8 px of movement), plus
  +/−/reset buttons. Enter locks in and advances on desktop. Sound and vibration are optional, and
  reduced-motion is respected.
- **Hosting**: no backend, no tiles, no API keys. `dist/` is a static site with relative paths.

## How to run

```sh
npm install
npm run dev          # http://localhost:5173
npm run build        # tsc --noEmit + vite build → dist/ (passes)
npm run preview      # serve dist/
npm run build:data   # rebuild src/data/*.json from the sources (needs network; Overpass can be slow)
npm run check:data   # spot-checks → scripts/spot-check.txt
npm run screenshots  # with dev server running
node scripts/qa-layout.mjs http://localhost:4173/ [--shots]   # responsive QA (needs `vite preview` on 4173)
LABELS=1 node scripts/perf-zoom.mjs http://localhost:4173/    # zoom frame times, city labels on vs off
```

URL hooks for demos: `?q=calmar`, `?q=hwy:43&pin=53.5,-112&reveal=1`, `?q=lake:pigeon lake`,
`?zone=central`, `?mode=places&level=2&play=1`, `?view=53.0,-113.9,4` (zoom the map),
`?summary=1&first=calmar` (jump to a finished round's summary), `?labels=0` / `?terrain=0` (A/B checks).

Verified in this session:

- `npm run build` passes.
- The production build loads under `vite preview` with no console errors and no failed requests.
- The screenshot script plays a whole round by tapping and reaches the summary without errors.

## Design direction: "prairie postcard"

- **Colours**: a deep teal "sky" background with the province as a cream paper card with a hard
  offset shadow. Canola yellow is the accent and coral is used for pins.
- **Type**: Bricolage Grotesque for display and DM Mono for numbers and labels.
- **Map**: Dominion Land Survey meridians (W4/W5/W6) are drawn as faint dashed lines, a quiet nod
  to how Albertans actually locate land.
- **Reveal**: route markers are our own drawings, a shield for core routes and an oval for
  secondary routes, so the player learns the visual language too.
- **Layout**: on phones everything sits in a bottom card for one-thumb play. On desktop (≥ 900 px)
  the card becomes a left panel and the map fills the rest.

**Name:** **Where in Alberta?** is used in the page title, the share and social meta tags, the
home-screen app name, the favicon title, the start screen and the docs.
- The start screen's big headline *is* the name, "Where in **Alberta**?", with the lede "We name a
  town, highway or lake. You drop the pin."
- The small corner tag above it reads "Alberta map quiz" rather than repeating the name.

## How highway answers work

Pin **any point on the route**. Distance is measured from the pin to the nearest point on the
highway line (great-circle distance). A pin within 12 km is a hit and full marks are given within
5 km; the score falls off smoothly after that. A whole highway is a line, not a point, so asking
for "the" location would be arbitrary. This rewards knowing the corridor.

## Data sources and licences (full detail in DATA_SOURCES.md)

| Data | Source | Licence |
|---|---|---|
| Places (points, generic types) | NRCan CGNDB, Alberta CSV | OGL–Canada |
| Municipal status and 2025 population | Alberta Municipal Affairs Population List 2025 | OGL–Alberta |
| Highways, lakes | OpenStreetMap via Overpass | ODbL 1.0 (attribution in-game) |
| Outline and zones | StatCan 2021 economic regions, from GeoDiscover Alberta census boundaries | OGL–Alberta |
| Landscape | Natural Regions and Subregions of Alberta (Government of Alberta) | OGL–Alberta |
| Check only | GeoNames CA.zip | CC BY 4.0 |

Nothing is hand-typed. `scripts/build-data.mjs` downloads, filters, clips and simplifies
everything, and writes `scripts/data-report.json`. The bundled data is about 620 KB raw (places
133 KB, highways 211 KB, lakes 247 KB, outline 12 KB, zones 16 KB).

## Spot-checks (full output in `scripts/spot-check.txt`)

### Places: CGNDB coordinates vs GeoNames

The maximum difference across the 24-place sample is 3.59 km (Fort McMurray, a large-area
centroid).

| Place | Type | Lat, lon (bundled) | Δ vs GeoNames | Zone |
|---|---|---|---|---|
| **Calmar** | town (CGNDB IAKIL, pop 2,183) | 53.2578, −113.8108 | 1.13 km | Edmonton area |
| **Pipestone** | hamlet (CGNDB IABLJ, 18-47-26-W4, County of Wetaskiwin) | 53.0536, −113.7947 | 0.00 km | Edmonton area |
| Calgary | city | 51.0458, −114.0575 | 2.00 km | Calgary area |
| Edmonton | city | 53.5344, −113.4903 | 2.26 km | Edmonton area |
| Drumheller | town | 51.4644, −112.7189 | 0.68 km | Central |
| Canmore | town | 51.0831, −115.3683 | 1.13 km | Rockies & foothills |
| Lac La Biche | hamlet | 54.7703, −111.9792 | 0.78 km | Northern |
| Sherwood Park | urban service area | 53.5339, −113.2903 | 2.67 km | Edmonton area |

Calmar and Pipestone are 22.7 km apart.

### Highways: distance from the bundled line to towns on the route (CGNDB points)

All 12 tested routes pass.

| Hwy | Length in AB | Distance to towns on the route | Distance to a town not on it |
|---|---|---|---|
| 1 | 532 km | Banff 1.3, Canmore 1.8, Calgary 2.3, Brooks 1.9, Medicine Hat 2.3 km | Edmonton 275 km |
| 2 | 1,257 km | Cardston 0.2, Fort Macleod 0.2, Airdrie 0.9, Red Deer 3.0, Leduc 1.1 km | Medicine Hat 197 km |
| 3 | 323 km | Fort Macleod 0.2, Lethbridge 0.8, Taber 0.3, Medicine Hat 2.2 km | Calgary 151 km |
| 16 | 645 km | Jasper 0.7, Hinton 0.7, Edson 0.1, Vegreville 2.1, Lloydminster 0.0 km | Calgary 281 km |
| 43 | 494 km | Whitecourt 0.5, Valleyview 0.3, Grande Prairie 6.4 km (bypass) | Red Deer 148 km |
| 63 | 458 km | Fort McMurray 0.3 km | Calgary 340 km |

Highways 9, 11, 28, 40, 201 and 216 also pass.

### Lakes: the CGNDB point for the name lies inside the OSM polygon

59 of 59 lakes pass, including:

- Pigeon Lake (96.8 km²)
- Sylvan Lake (42.2 km²)
- Lake Louise (0.8 km²)
- Moraine Lake (0.4 km²)
- Lac la Biche (233.4 km²)
- Lesser Slave Lake (1,145.5 km²)
- Lake Athabasca (2,131.7 km², Alberta part only)
- Cold Lake (249.9 km², Alberta part only)
- Glenmore Reservoir (point on the shore)

### Highway numbering rules, checked against the data

Computed from every 500–986 relation in OSM:

- **500/600 series**:
  - Number vs latitude Spearman correlation is **1.00**.
  - 145 of 153 routes run east–west.
  - The split between 500s and 600s is at about 52.3°N, near Red Deer.
- **700/800 series**:
  - Number vs longitude correlation is **0.997**.
  - 131 of 144 routes run north–south.
  - The split is roughly the Calgary–Red Deer–Edmonton line.
- **Core routes**: there is **no odd/even rule** (odd routes: 17 east–west / 10 north–south; even:
  17 / 13). The explanation says so instead of inventing one.

## Responsive review (owner item 35)

The owner plays on an iPhone 15 Plus (430 × 932, iOS Safari). Every screen and state was checked at
320×568, 360×740, 375×667, 390×844, 393×852, 414×896, 430×932 and 844×390 landscape, in Playwright
**WebKit** (closest to iOS Safari) and Chromium, at root text size 100%, plus 120% and 150% at 320,
390, 430 and 844 wide.

**Automated check: `scripts/qa-layout.mjs`** (output in `scripts/qa-layout.txt`). For each size,
text size, engine and screen state it fails on:
- horizontal page overflow;
- any button, tile, chip, card, HUD item, verdict, stat or recap row whose content is wider than its
  box (`scrollWidth > clientWidth`);
- cards, HUD or zoom controls sticking out of the viewport;
- tap targets under 44 × 44 px;
- the screen's main action (Start / Lock it in / Next / Play again) not fully on screen;
- the card running up under the HUD.

Notch phones get simulated safe-area insets: CSS `env()` can't be emulated, so the `--safe-*` vars
are set. The ten states are: start, start with the 5th "My misses" tile and a zone, place / highway
/ lake questions with the longest names (Village at Pigeon Lake, Spray Lakes Reservoir), pin
dropped, place / highway / lake reveals and the round summary.

**What it flagged before (baseline 371d03f): 320 of 320 checks failing.** The 42 px zoom buttons
alone fail every check, and the summary state had no QA hook then. The real findings are these:
- **Tiles:** the "What to play" grid was a fixed four columns. "🛣️ Highways" needs 71 px but got
  65–69 px at 360 and 375, and at 430 (the owner's phone) once the "My misses" tile appears. The
  tile text overflowed and was clipped.
- **Off-screen main action:**
  - Start round at 320×568 and in landscape (it ended at 583–603 px on a 568 px screen, or past
    390 px in landscape);
  - Next on the highway reveal at 320×568 and in landscape. The "How the numbers work" box pushed
    it off.
- **Card under the HUD:** the card ran up under the HUD at 390 and 393 wide with the zone + misses
  start screen.
- **Tap targets under 44 px:**
  - zoom buttons 42 × 42;
  - difficulty segments and zone chips 40 px tall;
  - "Sound on" and "Reset progress" 26–32 px tall;
  - the explanation's summary row 18–34 px tall.
- **Not a QA check, but also broken:**
  - every font size was in px, so the root text size (iOS Larger Text, browser zoom) was ignored;
  - no left/right safe-area insets;
  - the desktop side panel used `100vh`;
  - recap names were cut with an ellipsis;
  - the hint was clipped to 30 px;
  - the `.miss` chip style leaked into the recap rows;
  - there was no landscape layout.

**What I changed (CSS plus a `desktop()` media-query tweak and a QA hook in main.ts; no map code):**
- **Tiles:**
  - `repeat(auto-fit, minmax(min(100%, 8.5rem), 1fr))`, so 2 columns on phones and 1 at 320 px;
  - an odd last tile ("My misses") spans the row;
  - labels can wrap and never clip.
- **Units:** every font size is now in rem, and `text-size-adjust: 100%` is set.
- **Safe areas:** `--safe-t/b/l/r` from `env()` are used by the HUD, card and zoom controls.
- **Viewport height:** `dvh` (with a `vh` fallback) instead of `100vh`.
- **Sticky actions:** the main action (Start, Lock it in + hint, Next, Play again row) is sticky at
  the bottom of the scrolling card, so it is always on screen.
  - The highway explanation scrolls inside the card, under Next.
  - Whatever follows a sticky action gets extra top margin, so the action's paper mask never
    clips it.
- **Tap targets:** 44 px minimum for segments, chips, zoom buttons, the Sound / Reset links and
  the explanation summary.
- **Wrapping:** long names wrap instead of overflowing (questions, verdict, recap). The stats and
  numbers rows wrap at large text sizes.
- **Landscape phones** (`orientation: landscape` and height ≤ 520 px) use the side-panel layout:
  - the card sits on the left, 64 px from the top, clear of the HUD even at 150% text;
  - the map stays usable on the right;
  - headings are capped.

**Result now: `scripts/qa-layout.txt`: 320 checks, 0 failing**, in both engines, at every size and
text size, with no horizontal page scroll anywhere.

**Screenshots (WebKit, 2×):**
- Start screen:
  - screenshots/2x-start-320x568.png
  - screenshots/2x-start-390x844.png
  - screenshots/2x-start-430x932.png
  - screenshots/2x-start-844x390.png
- Highway reveal:
  - screenshots/2x-reveal-highway-320x568.png
  - screenshots/2x-reveal-highway-390x844.png
  - screenshots/2x-reveal-highway-430x932.png
  - screenshots/2x-reveal-highway-844x390.png (landscape)

## Plain prairie

The Grassland natural region is no longer painted: no golden tint and no grass marks, so the
prairie is the plain cream paper of the map.
- Alpine / Subalpine peaks, Foothills and Boreal spruce, Parkland (aspen and tufts) and the Shield
  stipple are unchanged.
- The Grassland edge is now simply where the Parkland / Foothills / Montane fills stop, so there is
  no second edge to go wrong.

Screenshots (390 px):
- screenshots/02-question-place-390.png (whole province)
- screenshots/18-question-zoomed-southeast-prairie-390.png (south-east prairie)

## City labels on lake and highway questions

**When they show:**
- Lake and highway questions label every city (the tier-1 places, whose dots are always shown) by
  name. From 1.8× zoom they also label the bigger towns (tier 2, the tier whose dots appear at
  1.8×).
- Place questions never show names. Mix and "My misses" rounds switch per question, fading in and
  out.
- The labels stay through a lake or highway reveal, and are off on the menu and the summary.
- Checked by playing a full mix round: on for every highway and lake ask and reveal, off for every
  town or city question.

**Placement (`src/labels.ts`):**
- Greedy collision avoidance in screen space, biggest places first. Each label tries the side it had
  before, then right / left / above / below its dot.
- It prefers sides that stay inside the province, and drops a label rather than show it cut off
  by the screen edge. It never overlaps another label (4 px gap) or a bigger place's dot.
- It also stays out of the HUD, the zoom buttons and the reveal's own space: the answer marker, its
  label, the player's pin and the guess→answer line.
- A big city may cover a small town's dot, and that town then goes unlabelled. That is why Edmonton
  and Calgary are always named even with their satellites around them.

**Style:**
- Small (11 / 10 px), ink-soft text with a paper halo.
- Drawn inside the SVG map just below the reveal layer, so pins, the answer highlight and reveal
  labels always sit on top.
- `pointer-events: none`, so taps go straight through to the map.

**Performance:**
- Placement runs 200 ms after a gesture or zoom transition ends (never while fingers are down),
  never per frame. It takes 2–12 ms at
  6× CPU throttle (about 0.3–2 ms unthrottled).
- Between placements the label group rides along with the zoomed map group (its transform cancels
  the placed view), so there is no JS per frame. If a pinch scales it beyond 0.8–1.25× it fades out
  until it is placed again.
- `perf-zoom.mjs` (Chromium, 390×844 @3×, 6× CPU throttle) on a lake question:

  | Labels | Median frame | p95 frame |
  |---|---|---|
  | On | 16.7 ms | 16.8 / 33.3 ms over two runs |
  | Off | 16.7 ms | 16.8 / 16.7 ms |

  1–3 frames over 50 ms either way.

**No giveaways:**
- A lake question hides any town whose name is contained in the lake's name: Cold Lake, Sylvan
  Lake, Chestermere, Athabasca (Lake Athabasca) and Slave Lake (Lesser Slave Lake).
- Bow Island is correctly *not* hidden for Island Lake.
- The reveal no longer adds its own faint nearby-town labels on lake and highway questions (the
  city labels already name them), and earlier place answers in the round are not named twice.

**Trade-off:** at province view on a phone not every city fits. The Edmonton- and Calgary-area
satellites (Spruce Grove, Sherwood Park, Beaumont, Chestermere, …) give way to Edmonton and Calgary
and appear as you zoom in. Collision-free labels took priority over "every city at every zoom".

**Screenshots (390 px):**
- Lake question:
  - screenshots/20-labels-lake-question-province-390.png
  - screenshots/21-labels-lake-question-zoomed-390.png (4×, near Pigeon Lake)
- Highway question:
  - screenshots/22-labels-highway-question-province-390.png
  - screenshots/23-labels-highway-question-zoomed-390.png (3×, Calgary to Lethbridge)
- Highway reveal with labels: screenshots/24-labels-highway-reveal-390.png

## Zoom performance: the zoom-freeze fixes (owner item 34)

The owner's symptom on an iPhone was "a few times it kinda freezes when zooming around". I applied
the fix plan from the perf review
(a separate review document, not in this repo) in order:

1. **`layout()` only re-projects when something changed.**
   - It returns early when the map box and insets are the same. That was every Next tap, round
     start, menu and summary.
   - The ResizeObserver now runs it once, on the next frame. `window.resize` → `syncInsets()` still
     calls it, but the second call is free.
2. **No hit-testing on map layers.** `.map-svg * { pointer-events: none }`; taps are handled on the
   `<svg>` itself from coordinates.
3. **Cheaper vector styling for what stays in SVG.**
   - Trail paths use `fill-opacity`/`stroke-opacity` instead of element `opacity`.
   - Fill-only paths have no `non-scaling-stroke`.
   - The old base-layer styles are gone with step 4.
4. **Static base map in one canvas (`src/basemap.ts`).**
   - **One canvas holds** the paper and its shadow, the natural-region landscape (`src/landscape.ts`
     is now only its painter), the graticule and DLS meridians, lakes, roads, town dots, the zone
     dims and edge, and the province edge. It is the same canvas the terrain used, so there is still
     only one.
   - **Projection:** once per `layout()`, cached as `Path2D`. A repaint is only `setTransform` plus
     fill/stroke. Line widths and dashes are divided by the zoom factor, so lines look as before
     without `vector-effect`.
   - **During a pinch, pan or zoom transition:** only a CSS transform. It is repainted on the next
     frame after the gesture or transition **ends** (d3-zoom `end` + 90 ms).
     - While fingers are down it is never repainted, except if the bitmap would be stretched past
       0.67–1.5× or an edge would show.
     - Paints never run synchronously in `layout()` or an input handler.
   - **Dots:** drawn in screen space, one fill per tier, so every dot of a tier looks identical.
     Roads stay translucent but are one stroke per class, so overlapping routes don't darken.
   - **What stays in SVG/DOM above the canvas:** the game marks (trail, answer highlight, connector,
     pins, reveal labels) and the city labels. City-label placement now also waits for the gesture
     to end.
   - **Backing store:** up to 3× pixel density, capped at 4 MP (iOS canvas memory). Measured repaint
     time is 0.4–2 ms of main thread.

**Measurements:** the review's own harness (`perf-artifacts/harness/run2.mjs`, same 12 scenarios,
including Next-then-pinch and deep zoom after a lake reveal).
- **Builds:** frozen production builds of **before = 3f823e3** (this branch with responsive, prairie
  and labels, before the fixes) and **after**.
- **Setup:** 390×844 at DPR 3, Chromium with 6× CPU throttle and WebKit on the Mac at 1×.
- The review's own baseline (00aba12) is shown alongside.

**Chromium, 6× CPU throttle**: raster per frame p50/p95 ms · raster ms per gesture-second; main-thread tasks > 50 ms (count, max ms)

| scenario | review baseline (00aba12) raster | before (3f823e3) raster | **after** raster | review long tasks | before long tasks | **after** long tasks |
|---|---|---|---|---|---|---|
| all-places | 0/19.9 · 302 | 0/16.2 · 241 | **0/0.1 · 1** | 0, 0 | 0, 0 | **58, 212.9** |
| zone-central | 0.1/29.5 · 410 | 0.1/22.1 · 354 | **0/0 · 1** | 0, 0 | 0, 0 | **54, 181.1** |
| highway | 0/18.9 · 293 | 0/17.2 · 272 | **0/0.4 · 8** | 0, 0 | 0, 0 | **58, 207.1** |
| lake | 0/18.5 · 294 | 0/16.4 · 252 | **0/0.4 · 8** | 0, 0 | 0, 0 | **60, 210.9** |
| menu | 10/16.8 · 246 | 4.8/12.5 · 111 | **0.1/0.2 · 0** | 0, 0 | 0, 0 | **62, 169.7** |
| wheel | 0/17.7 · 230 | 0/15.2 · 206 | **0/0.1 · 1** | 0, 0 | 1, 55.4 | **8, 212.4** |
| reveal-hw | 14/20.5 · 358 | 12.2/16.7 · 245 | **0.2/1.2 · 6** | 0, 0 | 2, 82.8 | **60, 208.8** |
| reveal-lake | 12/22.4 · 352 | 11.5/18.4 · 233 | **0.1/1 · 4** | 1, 82.2 | 1, 68 | **58, 230.1** |
| reveal-place | 14.9/18.9 · 313 | 11.8/18.3 · 227 | **0/0.1 · 1** | 0, 0 | 2, 83.2 | **58, 209** |
| after-reveal-hw | 17.1/25.6 · 424 | 14.1/19 · 263 | **0.7/1.2 · 10** | 0, 0 | 2, 57.7 | **58, 174.6** |
| after-reveal-lake | 17.1/32.1 · 538 | 21.3/38.8 · 394 | **0.3/3.1 · 11** | 10, 91.4 | 16, 82.6 | **60, 153.1** |
| next-pinch | 0.1/32.1 · 691 | 0/18.5 · 523 | **0/0.2 · 5** | 5, 100.9 | 10, 109.5 | **50, 188.5** |

**WebKit (Mac, 1×)**: render update p50/p95/max ms; rAF interval p95/max ms

| scenario | review baseline render | before render | **after** render | review rAF | before rAF | **after** rAF |
|---|---|---|---|---|---|---|
| all-places | 5/8/18 | 6/9/24 | **1/3/7** | 18/23 | 20/26 | **18/22** |
| zone-central | 5/9/19 | 6/10/28 | **1/4/6** | 19/29 | 20/32 | **18/21** |
| highway | 5/7/12 | 6/11/26 | **1/2/4** | 19/22 | 19/26 | **18/22** |
| lake | 5/7/13 | 6/11/25 | **1/3/6** | 19/23 | 20/25 | **19/22** |
| menu | 5/8/18 | 6/10/25 | **0/2/9** | 19/28 | 19/25 | **19/21** |
| wheel | 5/9/17 | 6/12/21 | **1/5/6** | 18/23 | 18/26 | **18/21** |
| reveal-hw | 5/8/19 | 7/11/27 | **1/3/10** | 19/29 | 20/34 | **19/32** |
| reveal-lake | 4/7/25 | 6/11/33 | **1/3/8** | 25/64 | 24/39 | **19/25** |
| reveal-place | 5/8/20 | 6/10/23 | **1/3/8** | 22/34 | 22/34 | **19/31** |
| after-reveal-hw | 5/7/10 | 7/12/23 | **1/3/7** | 20/52 | 20/27 | **19/22** |
| after-reveal-lake | 4/6/16 | 6/12/39 | **1/3/6** | 30/46 | 26/45 | **19/23** |
| next-pinch | 4/7/46 | 1/9/23 | **1/4/10** | 18/49 | 19/51 | **18/26** |

**How to read the Chromium long-task column:**
- "After" shows about 58 long tasks of 150–230 ms per headless run. They are almost entirely
  compositor `Commit`: headless Chromium has no GPU canvas, so it uploads each canvas repaint in
  software on the throttled main thread. That is the review's footnote ¹ for its fixC prototype.
  Mine has more because it also repaints mid-pinch past 1.5× stretch.
- The review therefore re-measured in full Chromium with a GPU canvas. Same here (`GPU=1`, 6×
  throttle):

| scenario | before: rAF p95/max · long tasks (max) · render update p50/p95/max | **after** |
|---|---|---|
| zone-central | 16.8/50 · 0 · 0.6/2/15.3 | **16.7/16.8 · 0 · 0.2/1.5/3.3** |
| lake | 16.7/116.6 · 0 · 0.8/2.4/16 | **16.8/16.8 · 0 · 0.4/2/5.8** |
| after-reveal-lake (deep zoom) | 16.8/66.7 · 16 (74 ms) · 0.5/2.6/70.1 | **16.7/16.8 · 0 · 0.2/2.3/4.2** |
| next-pinch | 16.8/83.3 · 8 (88 ms) · 1/5.1/29 | **16.7/16.8 · 0 · 0.2/2.4/13.3** |

Safari's 2D canvas is GPU-backed on iOS, so the WebKit table and this GPU run are the relevant
ones for the owner's phone.

**Targeted checks (review scripts):**
- **Deep zoom** (`deep.mjs`, Pigeon Lake reveal then pinches to 36.9×, 6×):
  - touch hit-testing: 1,452 ms total (max 71 ms) → **2 ms** (max 0.7 ms);
  - raster: 6,009 → **119 ms**.
- **`layout()` / resize** (`resize.mjs`):
  - a `resize` with an unchanged size: Chromium 6× 52–84 ms → **0–1.3 ms**; WebKit 25–35 ms →
    **0–1 ms**;
  - a real viewport change, to the next frame: WebKit 46–93 → **30–61 ms**;
  - headless Chromium at 6× is slower, 167–177 → 208–226 ms. The repaint after a real size change
    is software-rasterised there (see above).
- **Gesture rule** (CDP touch, Chromium): no repaint during a 600 ms pause with two fingers down.
  There were forced repaints only past 1.5× stretch, then one repaint 95 ms after `touchEnd`.
- **No regressions:**
  - the screenshots match the old SVG rendering (04 Calmar reveal is pixel-identical);
  - responsive QA subset: 120/120 pass;
  - a full mix round played by taps has no errors, and labels follow the question type.

**Trade-offs and what's left:**
- **Mid-gesture look:** while pinching, the base map is a scaled bitmap (slightly soft), and it
  sharpens about 0.1 s after the fingers lift. The town-dot tier and minor roads change at that
  repaint, not mid-pinch.
- **Zone overlay:** it no longer fades in over 0.6 s; it appears with the repaint.
- **Not applied** (outside the four steps I was asked for):
  - the review's step 5: low-zoom simplified lakes/roads, and capping zoom at 20×;
  - fix #6: fit the projection once, so a real viewport change wouldn't re-project;
  - `touch-action: none` on the whole app, against Safari page-zoom when a pinch starts on the
    card;
  - the idle `.tapdot` box-shadow animation;
  - the SVG `#lake-hatch` pattern used by the lake reveal.
- **Not tested on an iPhone.** The review's recommended device check still stands: Safari Web
  Inspector → Timelines, pinch after Next and after a lake reveal.

## Town dots and major cities (owner item 37)

> **Superseded in part by item 37b (below).** The footprints now come from OSM land use for all 128
> cities and towns, not from the census density proxy for the ten majors. The chunk is 177 KB
> (55 KB gzipped). The dot changes in this section still stand.

The owner found the town dots hard to tell from the tree, peak and stipple marks once the terrain
layer was in. They also asked for the biggest cities to look like real cities.

**Town dots (`src/basemap.ts`):**
- **New shape language:** a dark teal-ink core (`rgb(22, 63, 75)`) inside a cream halo. Nothing in
  the terrain is dark or ringed, so dots read as settlements on green forest, grey mountains, Shield
  stipple and plain prairie alike.
- **Size per tier** (core diameter + halo):

  | Tier | Shown from | Before | After |
  |---|---|---|---|
  | 1 (cities, towns 9,000+) | always | 6 px grey disc, 55% | **8 px ink ring with a cream centre** + 1.5 px halo |
  | 2 (towns) | 1.8× | 3.8 px, 50% | 6 px + 1.3 px halo, 90% ink |
  | 3 (villages) | 3× | 3 px, 45% | 4.2 px + 1.1 px halo, 78% ink |
  | 4 (hamlets) | 5× | 2.4 px, 40% | 3.4 px + 1 px halo, 70% ink |

- **Tree and peak marks** are a touch quieter (alpha 0.5 → 0.44). They are otherwise unchanged.
- **Rules kept:**
  - Every dot of a tier is identical. Each tier is three batched fills (all halos, all cores, then
    the city centres), still in the base canvas, once per settled view.
  - Dots stay non-interactive, and there is no new per-frame work.
- **City labels:** `labels.ts` `DOT_R` now uses the new outer radius (tier 1: 5.5 px, tier 2:
  4.3 px), so labels keep clear of the bigger dots (screenshot e-lake-labels-z4).
- **Reveals:** the canola answer marker and the coral pin still sit clearly on top (i-, j- and
  l-reveal screenshots).

**Major cities (`src/data/cities.json`, built by `npm run build:data -- --only=cities`):**
- **Rule:** 2025 Municipal Affairs population ≥ 50,000 gives Calgary, Edmonton, Lethbridge, Red Deer,
  Airdrie, St. Albert, Grande Prairie and Medicine Hat. That is a natural break: Medicine Hat 63k,
  then Spruce Grove 39k.
  - Plus Fort McMurray and Sherwood Park. Municipal Affairs doesn't count these urban service areas
    separately, so they have no population in the data and are included by name.
- **Footprint:** a warm "town block" tint over the landscape, painted under lakes, roads and dots.
  The tier-1 dot stays on top, so every tier-1 place still looks the same.
- **Arterials:** OSM trunk/primary/secondary roads, clipped to the footprints. They are thin and
  quieter than the highways, and appear from 3×.
- **Source substitution:** the footprint is **not** StatCan's population-centre file. Its download is
  behind a browser security check. It is a density proxy from the 2021 dissemination areas in the
  GeoDiscover census package (DAs under 1.5 km² inside each city's own boundary, closed with a
  500 m buffer). DATA_SOURCES.md has the method and its limits: industrial land and big parks show
  as gaps, and edges are blocky.
- **Giveaway trade-off (owner's call):** a footprint marks a place as one of the 10 biggest cities.
  On a "Where is Red Deer / Airdrie / Medicine Hat?" question, the candidates shrink from about 40
  identical tier-1 rings to 10 footprints, and from 2× up a footprint's size hints at which city it
  is. The answer still has no mark of its own: every city in the rule gets one.
- **Province view:** the footprints are physically only a few pixels there (Calgary is about 10 px),
  so the city ring carries it. Footprints read from about 2× (d-province-z2), and arterials from 3×.
- **Bundle:** the main chunk went from 841.3 KB to 843.8 KB (229.7 → 230.7 KB gzipped). The city
  layer is a separate chunk, `cities-*.js`, 206 KB (41.5 KB gzipped), loaded with a dynamic
  `import()` after start-up. The game works without it, and `?cities=0` turns it off.

**Checks (390 × 844):**
- `npm run build` passes.
- **`scripts/qa-layout.mjs`:** 320 checks, 0 failing (WebKit + Chromium, all sizes, 100/120/150 % text).
- **`scripts/perf-zoom.mjs`** at 6× CPU, before (ebc3e5a) and after, all in the same session.
  Each cell is median / p95 / max ms and the number of frames over 50 ms, for terrain on;
  terrain-off p95 is in brackets.

  | Build | Headless Chromium (software canvas), 3 runs | GPU canvas, 2 runs |
  |---|---|---|
  | before | 16.7 / 116.7–133.3 / 167–183 / 14 (66.7–83.4) | 16.7 / 16.7 / 16.8 / 0 |
  | after, `?cities=0` | 16.7 / 116.7 / 183 / 14 (83.3) | — |
  | after | 16.7 / 150.0 / 183 / 14 (100.0) | 16.7 / 16.7–16.8 / 16.8 / 0 |

  - **With a GPU canvas** (what Safari uses on iOS) nothing changes: every frame is at 16.7–16.8 ms.
    This run is a copy of the script that launches Chromium with
    `--use-angle=metal --enable-gpu --ignore-gpu-blocklist`.
  - **Headless Chromium** rasterises and uploads each canvas repaint in software on the throttled
    main thread (see the item 34 notes). There, the new dots alone are at noise level: `?cities=0`
    matches the before build. The city footprints and arterials add to those software repaint frames:
    p95 rises from 116.7 to 150 ms. The number of frames over 50 ms and the worst frame stay the
    same.
- **Repaint time** (`data-paint-ms`, GPU canvas, 6× CPU), zoomed on Edmonton at 8×, Calgary at 20×
  and Edmonton at 40×: median 0.1–0.2 ms, max 0.6–1.5 ms. Before: 0.1–0.2 / 1.3–1.7 ms.
- **Live site** (<https://brandon-9.github.io/where-in-alberta/>, current `main`, 390 × 844): one
  full 10-question mix round played by taps. 6 requests, no HTTP 404 (nothing ≥ 400, no failed
  requests), and no console or page errors.
- **New build from a Pages-style sub-path** (`dist/` served at `/where-in-alberta/`): one full mix
  round by taps, including Medicine Hat, Fort McMurray and Edmonton questions.
  - `assets/cities-*.js` loads with 200. There are 7 requests, none ≥ 400, and no console or page
    errors.
  - In that round, Fort McMurray's answer label ran under the zoom buttons. This is the known
    open point about northern reveal framing (below); this change doesn't affect it.

**Screenshots (390 px, `screenshots/item37/before/` and `after/`, same names):**
- Boreal forest: a-boreal-athabasca-z5, a-boreal-slavelake-z3
- Foothills: b-foothills-rmh-z5
- Rockies, Banff/Canmore: c-rockies-banff-z6
- Whole province: d-province, d-province-z2
- Lake question labels: e-lake-labels-province, e-lake-labels-z4
- Highway question labels: f-highway-labels-z3
- Shield: g-shield-z4
- Parkland: h-parkland-z5
- Reveals: i-reveal-calmar, j-reveal-reddeer, l-reveal-calgary (the answer is a footprint city)
- Cities: k-edmonton-z8, k-edmonton-z20, k-calgary-z8, k-calgary-z20, k-reddeer-z25,
  k-grandeprairie-z25
- Live site: `screenshots/item37/live/`; new build from the sub-path: `screenshots/item37/subpath/`

## Footprints for every city and town (owner item 37b)

All 128 tier-1 and tier-2 places now get a built-up footprint and arterials. The ten major cities
were redone the same way, so all footprints match. Details and sources are in DATA_SOURCES.md,
"Cities and towns: footprints and arterials".

- **Cutoff: the game's tiers, not a population line.** That is all 19 cities, all 105 towns, Crowsnest
  Pass, Jasper, Fort McMurray and Sherwood Park: 128 places.
  - Tier 1 (33 places) is the cities, the urban service areas and towns of 9,000+. Tier 2 (95) is
    every other town plus the two specialized municipalities, down to Rainbow Lake (495 people).
  - This goes further than "about 5,000+" (52 cities and towns, or 55 with Crowsnest Pass and the
    urban service areas) and further than 2,500+. A line
    inside tier 2 would make a footprint mean "one of the bigger tier-2 towns", the same giveaway
    item 37 had with the ten majors.
  - It is cheap: tier-2 footprints are 32 KB of the 173 KB file. On a "Where is Red Deer?" question
    every tier-1 ring now has a footprint, so the old "10 shapes among about 40 rings" hint is gone.
- **Footprint method:** OSM land use (residential, commercial, retail, industrial) plus residential
  streets buffered by 60 m.
  - Dissolved, then closed symmetrically (out 150 m, back in 150 m), so towns are their real size
    and not blobs.
  - Clipped to the 2021 municipal boundary, with specks and small holes removed.
  - It follows the real built-up edge, including industrial districts, which the census method left
    as gaps (east Calgary, south-east Edmonton). Small towns come out at 1–3 km², about 1 km² per
    1,000 people.
  - The ten majors use the same method now. Edmonton's edges, the river valley and the area inside
    the Anthony Henday are much closer to reality. Calgary grows from 425 to 493 km², because it now
    includes its industrial land.
- **Footprints appear with their tier's dots:** tier 1 always, tier 2 from 1.8×. Below about 5× a
  small town's footprint sits mostly under its dot, so towns look small, as they are.
- **Arterials:** trunk/primary/secondary inside each footprint. Tertiary is added in 74 small places
  where primary and secondary add up to under 3 km (there, primary is usually just the highway
  through).
  - They show from 3× in the ten majors (unchanged), from 8× in the other tier-1 places and from
    16× in tier-2 towns.
  - Same thin, quiet style as before, under the highways and dots.
- **Kept:** base canvas only, no per-frame work, lazy-loaded chunk, every dot of a tier identical.
  Labels on lake and highway questions stay readable (e-lake-labels-z4, f-highway-labels-z3).
  Reveals work, including when the answer is a footprint town (i-reveal-okotoks, i-reveal-camrose).
- **Painting changes (`basemap.ts`)**, all built once per layout, not per frame:
  - The urban layers are split into about 40 km grid cells, and a repaint draws only the cells on
    the canvas.
  - Each cell also has decimated copies, used below 3× and 8×. Calgary's outline has thousands of
    vertices but is only about 25 px wide at 1×.
  - Two paint levels (8× and 16×) were added to the freshness check, so crossing them repaints.
- **Overpass:** the 13 downloads came through with retries, before the coordinator's Geofabrik
  suggestion arrived. They are cached in `data-raw/`, so a rebuild needs no network, and two rebuilds
  gave byte-identical `cities.json`.

**Bundle (vs 2fbfca5):**
- The main chunk went from 843.8 to 845.8 KB (230.7 → 231.5 KB gzipped): the decoder and the
  cell / level-of-detail painting.
- The lazy `cities-*.js` chunk went from 206.2 KB to 177.4 KB, but from 41.5 to **55.1 KB gzipped**:
  12× the places for a third more bytes. Coordinates are now delta-encoded integers. Plain GeoJSON
  was 620 KB (131 KB gzipped).

**Checks (390 × 844):**
- `npm run build` passes.
- **`scripts/qa-layout.mjs`:** 320 checks, 0 failing.
- **`scripts/perf-zoom.mjs`** at 6× CPU. 2fbfca5 (built from `git archive` in the scratchpad) and
  this build ran alternately in one session. There are two zoom runs: the script's own run from the
  province view, and the same run started over Edmonton at 4× (`&view=53.53,-113.5,4`). Each cell is
  median / p95 / max ms and the number of frames over 50 ms, for terrain on; terrain-off p95 is in
  brackets.

  | Build | Software canvas, province zoom, 3 runs | Software canvas, Edmonton zoom, 3 runs | GPU canvas, both zooms |
  |---|---|---|---|
  | 2fbfca5 | 16.7 / 133.3–149.9 / 167–200 / 14 (83.4–100) | 16.7 / 116.6–116.7 / 150 / 14 (66.7–83.3) | 16.7 / 16.7–16.8 / 16.8 / 0 |
  | this build | 16.7 / 149.9 / 183–200 / 14 (100.0–100.1) | 16.7 / 133.3 / 150–167 / 14 (83.3–83.4) | 16.7 / 16.7–16.8 / 16.8 / 0 |

  - **GPU canvas** (what iOS Safari uses): no change. Every frame takes 16.7–16.8 ms, with none
    over 50 ms.
  - **Software canvas: a small regression.** The same 14 repaint frames go over 50 ms. Each one is
    up to one frame (16.7 ms) slower, so p95 rises by 0–17 ms.
  - Timing single repaint frames at fixed zooms (worst frame, median of 8, 2fbfca5 → this build):
    - over central Alberta: 1.5× 150 → 167 ms, 2.5× 183 → 200, 4× 150 → 150, 6× 133 → 133,
      10× 117 → 133;
    - over Edmonton at 20×: 117–133 → 133.
  - Before the grid cells and decimated copies, the same runs were 33–50 ms worse (province p95
    167–183 ms). With the city layer off (`?cities=0`), this build matches 2fbfca5.

**Screenshots (390 px, `screenshots/item37b/before/` = 2fbfca5 and `after/`, same names):**
- Okotoks / High River: m-okotoks-highriver-z10, m-okotoks-z25, m-highriver-z30
- Leduc / Beaumont / Nisku: n-leduc-beaumont-nisku-z10, n-leduc-beaumont-nisku-z20
  - Nisku is an industrial park in Leduc County, not a municipality, so it has no footprint (the
    blank between Leduc and Edmonton).
- Camrose: o-camrose-z8, o-camrose-z20
- Canmore (and Banff): p-canmore-z20, p-canmore-banff-z8
- Lloydminster: q-lloydminster-z8, q-lloydminster-z20 (Alberta side only; the map is clipped at the
  border)
- Edmonton and Calgary redone: r-edmonton-z8, r-edmonton-z20, r-calgary-z8, r-calgary-z20
- Sherwood Park / Fort Saskatchewan: s-sherwoodpark-fortsask-z10
- Province and regions: t-province, t-edmonton-region-z3, t-calgary-region-z5
- Small towns at depth: u-town-whitecourt-z30, u-town-threehills-z40
- after/ only:
  - reveals: i-reveal-okotoks, i-reveal-camrose, i-reveal-calmar, j-reveal-reddeer,
    l-reveal-calgary;
  - labels: e-lake-labels-z4, f-highway-labels-z3.

## Lettered highways: 2A, 1A, 16A, 22X … (owner item 40)

**Why 2A was missing.** `buildHighways` in `scripts/build-data.mjs` kept only route relations
whose ref was all digits (`/^\d+$/`). So 2A, and every other lettered route, was dropped before
any geometry was fetched. Highway 2 itself was fine.

**What changed**
- **Data.**
  - The build now also fetches the 26 lettered `CA:AB:*` route relations.
  - It adds Alberta ways with the same ref that are a built road class (motorway to tertiary).
    These cover pieces with no relation, such as 2A High River–Okotoks–Calgary.
  - Lettered lines are simplified in their own mapshaper pass, so the 81 numbered highways in
    `highways.json` are byte-identical to before.
  - Not included:
    - 3X and 4X: `highway=proposed` only;
    - 391A: a town street, `unclassified`.
- **Map.** The lettered core routes join the always-on core road network and are drawn in the
  same style as Highway 2. 834A is a secondary route, so it draws with the 500–986 roads.
- **Questions.**
  - 2A and 1A are Medium (tier 2). The other seven routes of 15 km or more are Hard (tier 3).
  - Routes under 15 km are drawn but never asked (`quiz: false`).
  - `?q=hwy:2a` works, and the shields fit "2A", "16A" and "22X" (ovals with 4+ characters use
    14 px text).
- **"How the numbers work".** The new lettered branch uses the Wikipedia *List of Alberta
  provincial highways*:
  - its "X series" section says X routes are "planned realignments or spurs of existing highways";
  - its table notes every 1A, 2A, 3A, 11A, 12A, 16A, 20A and 41A section as a former section of
    the parent highway, and 13A as former Highway 13.
  - Only those routes get "follows the old line of Highway N". 28A is noted as former Highway 37,
    so it does not.
  - The towns passed, the distance from the parent highway and the number of sections are
    computed from the OSM geometry. The distance is a median, so the text says "typically about N km from Highway N". For 2A that
    is about 3 km, though one stretch is 25 km away.
- **Docs.** DATA_SOURCES.md has a new "Lettered routes" section with sources and OSM gaps. The
  README highway line is updated.

**Lettered highways added** (km in Alberta; spot-check distances from `scripts/spot-check.txt`,
28 OK / 0 CHECK):

| Route | Level | km | Towns it passes (km from the line) |
|---|---|---|---|
| 2A | Medium | 306 (6 pieces) | High River 2.5, Okotoks 0.3, Crossfield 0.4, Carstairs 0.3, Olds 0.8, Bowden 0.2, Innisfail 1.1, Penhold 0.0, **Red Deer 0.1, Blackfalds 0.3, Lacombe 0.3, Ponoka 0.6, Wetaskiwin 0.9**, Millet 0.1, Leduc 1.6, Smith 0.1, Guy 9.6 (terminus "south of Guy"), High Prairie 14.2 (terminus "west of"), Grimshaw 0.4; far from Medicine Hat 236 and Lethbridge 125 |
| 1A | Medium | 153 | Lake Louise 0.4, Banff 5.7, Canmore 2.4, Exshaw 0.2, Cochrane 1.6, Calgary 4.8; far from Edmonton 267 |
| 16A | Hard | 56 | Evansburg 0.0, Entwistle 0.3, Stony Plain 1.6, Spruce Grove 1.4, Edmonton 10.6 (city-edge terminus), Vegreville 0.1 |
| 22X | Hard | 42 | Priddis 2.1, Indus 0.9, Carseland 7.9 (terminus) |
| 11A | Hard | 32 | Rocky Mountain House 0.3, Sylvan Lake 2.2, Red Deer 5.4 |
| 93A | Hard | 24 | Jasper 0.5 |
| 3A | Hard | 20 | Lundbreck 1.4, Monarch 0.2, Barnwell 0.0, Grassy Lake 0.1 |
| 28A | Hard | 18 | Bon Accord 5.9, Gibbons 0.4 |
| 41A | Hard | 15 | Medicine Hat 0.0, Dunmore 7.0 (terminus) |
| 13A | drawn only | 14 | Westerose 1.0, Ma-Me-O Beach 0.0, Camrose 2.4 |
| 12A | drawn only | 10 | Bentley 0.1, Gull Lake 0.1 |
| 64A | drawn only | 7 | Fairview 0.6 |
| 10X | drawn only | 5 | Rosedale 0.1 |
| 834A | drawn only | 4 | Tofield 0.4 |
| 1X | drawn only | 3 | Seebe 0.5, Exshaw 7.0 (terminus) |
| 20A | drawn only | 2 | Rimbey 0.3 |

**Gaps in OSM** (left as they are; nothing is drawn by hand):
- **2A Bowden–Innisfail.** OSM has no 2A between Bowden and Innisfail: the relation stops and
  starts again, and no way there has the ref. That stretch shows only Highway 2.
- **3A Coalhurst and 93A.** The short 3A piece at Coalhurst and part of 93A listed on Wikipedia
  are not in OSM.

**Checks**
- `npm run build` passes.
- **Bundle.** The main chunk is 870.20 KB (237.40 KB gzipped), up from 845.82 KB (231.51 KB).
  `highways.json` grows from 216 to 239 KB.
- **`scripts/qa-layout.mjs`:** 384 checks, 0 failing. Two new states: a lettered highway question
  (`hwy:22x`) and a 2A reveal with the explanation.
- **`scripts/perf-zoom.mjs`** at 6× CPU, province zoom. c668811 and this build ran alternately in
  one session.

  | Build | GPU canvas, 2 runs | Software canvas, terrain on, 4 runs (p95, frames > 50 ms) | Software canvas, terrain off |
  |---|---|---|---|
  | c668811 | 16.7 / 16.7–16.8 / 16.8, 0 over 50 ms | 133.3, 133.4, 150.0, 150.0; 14 | p95 100.0; 14 |
  | this build | 16.7 / 16.7–16.8 / 16.8, 0 over 50 ms | 150.0, 149.9, 149.9, 150.0; 14 | p95 100.0; 14 |

  - **GPU canvas** (what iOS Safari uses): no change.
  - **Software canvas:** the same 14 repaint frames go over 50 ms in both builds. The p95 moves in
    one-frame steps and overlaps between runs; the baseline also reached 150.0 in two of its four
    runs.

**Screenshots (390 px, `screenshots/item40/before/` = c668811 and `after/`, same names):**
- a-2a-wetaskiwin-reddeer-z5: Wetaskiwin to Red Deer at 5×, with 2A beside Highway 2. In the
  before shot only Highway 2 is drawn.
- a-2a-ponoka-lacombe-z9: Ponoka–Lacombe at 9×. a-2a-labels-hwq-z5: the same stretch on a highway
  question, with town labels.
- b-2a-question: the "Highway 2A" question with its shield.
- c-2a-reveal-wrong: a wrong pin on 2A, with the lettered-route explanation.
- d-16a-reveal and d-22x-question: the 3-character shields and the Hard routes.
- e-province: the whole province. f-1a-bow-valley-z5: 1A in the Bow Valley.

## Play a friend: same 10 questions from a 6-character code

**What it does.** "👥 Play a friend" on the menu opens a screen with two halves:
- **Make a code** uses the menu's mode, difficulty and region ("My misses" becomes Mix, since it is
  personal) and shows a code such as `RDC-F6E` to read out.
- **Got a code?** takes what the friend typed. Case, spaces and dashes don't matter, and O reads
  as 0, I and L as 1. A good code shows its settings ("✓ Places · Medium · Calgary area").
- Both players tap Start together. The top bar and the results card show the code. Results say
  "Same 10 as your friend … compare totals", and the main button becomes "New challenge".
- `?c=CODE` opens the screen with the code filled in; `?challenge=CODE` starts it (QA hook).

**How it works without a server** (`src/challenge.ts`)
- The code is 30 bits in Crockford base32: mode (2), level (2), region (3), seed (17) and 6 check
  bits, scrambled by a reversible multiply so codes don't share a prefix.
- The check bits hash the code with a signature of the question data (ids, tiers, zones, quiz
  flag, zone list). A typo, or a friend on an older version of the game, is refused (about 63 in 64)
  with "check it with your friend; if it matches, refresh both games" instead of quietly giving
  each player different questions.
- Challenge rounds ignore personal progress (equal odds for everyone). Each question is picked by
  ranking the pool on hash(seed, id), not the JSON order, with `makeRound`'s fallback chain for
  small regions. `pool`, `inLevel`, `zoneFallback` and `MIX_PLAN` carry a note: changing them
  means bumping `ALGO`.

**Trade-offs**
- Scores aren't exchanged: players compare totals out loud.
- Joining a code replaces the joiner's saved mode, difficulty and region, so the map frames the
  same region on both phones.
- Challenge rounds count toward personal bests and the misses list like any round.

**Checks**
- In the page: 1,575 codes across every mode × level × region round-trip, always give 10
  different questions, and are identical on rebuild. No two codes gave the same round; one-letter
  typos were refused about 99% of the time.
- Two phones in Playwright: one fresh, one with 40 games of history and different saved settings.
  Both got the same 10 questions in the same order, and both ended on the code's settings.
- Layout QA (Chromium only, `PW_CHANNEL=chrome`; WebKit wasn't installed): 240 checks, 0 failing.
  This included three new states: the friend screen with a code made, a refused code, and a
  challenge question with the code in the top bar.

## Screenshots

**390 px wide (phone):**

- screenshots/01-start-390.png (start screen: new name, roads)
- screenshots/02-question-place-390.png (place question, whole province: roads, lakes, city dots)
- screenshots/03-pin-dropped-390.png
- screenshots/04-correct-reveal-calmar-390.png (place reveal: framing and context labels)
- screenshots/05-wrong-highway-reveal-390.png (wrong highway, 616, with explanation)
- screenshots/06-wrong-core-highway-390.png (wrong highway, 43)
- screenshots/07-lake-reveal-390.png (lake reveal: framing and context labels)
- screenshots/08-question-highway-390.png (highway question with roads; the answer is not distinguishable)
- screenshots/11-round-summary-390.png
- screenshots/15-question-place-zoomed-edmonton-390.png (place question zoomed in near Edmonton: all dot tiers, lakes, roads)
- screenshots/16-question-lake-390.png (lake question: the answer lake looks like every other lake)
- screenshots/17-question-zoomed-banff-390.png (zoomed into the Rockies near Banff)
- screenshots/18-question-zoomed-southeast-prairie-390.png (south-east prairie: plain paper, Cypress Hills montane tint)
- screenshots/12-zone-picker-central-390.png (zone picker)
- screenshots/13-zone-question-central-390.png (zone-filtered question; zoomed in, so the 500–986 roads show)
- screenshots/14-zone-rockies-highway-reveal-390.png

**Desktop (1440 × 900):**

- screenshots/09-desktop-start.png
- screenshots/19-desktop-question-place.png (desktop place question with the landscape)
- screenshots/10-desktop-highway-reveal.png

## Uncertainties and open points

- **Pipestone**:
  - The game's Pipestone is the official CGNDB **hamlet** near Calmar.
  - CGNDB also has a **Pipestone Creek locality** near Wembley/Grande Prairie, which is not in the
    game.
  - I confirmed hamlet status from CGNDB only; I found no separate machine-readable official
    Alberta hamlet list.
- **Fort McMurray / Sherwood Park**: the label "urban service area" is my choice. CGNDB types them
  Hamlet and Urban Community.
- **Dissolved villages**: six dissolved villages (Ferintosh, Galahad, Halkirk, Hythe, Sangudo and
  Strome) are kept as "former village". The Summer Village of Birch Cove has no CGNDB point, so it
  is missing.
- **Zone edges follow StatCan**: Census Division 13 (Whitecourt, Barrhead, Westlock, Athabasca, Lac
  Ste. Anne) is in StatCan's northern economic region, so it counts as "Northern" rather than
  "Edmonton area". Calgary area and Edmonton area have only 2–3 lakes each, so their rounds top up
  from other categories in the zone.
- **900-series marker**: drawn as a shield because OSM tags 901, 947, 956 and 986 as primary
  routes. I did not confirm the signage from an official source.
- **Endpoint wording**: the endpoint phrases are generated from the nearest town (tier 1–3) or the
  border. A few read as loose but correct:
  - Hwy 2 "to Peace River" is its northernmost point; the route then swings west and south to end at Grande Prairie.
  - Hwy 11 "from 70 km southwest of Nordegg" is Saskatchewan River Crossing, which is not a
    place in the game.
- **Reveal framing on notch phones**: the map's top inset now follows the HUD including the notch,
  but the reveal's own framing (`fitBounds` + minimum span in map.ts) can still put a northern
  answer's label close to the progress counter on a 430 × 932 notch phone (see
  2x-reveal-highway-430x932.png). Still open: the zoom-performance work did not change the reveal framing.
- **Not tested on a real phone**: pinch-zoom and pan were only exercised in Playwright's mobile
  emulation.
- **Rebuilding data**: OpenStreetMap's Overpass servers were often at capacity. The build script
  retries with backoff, but a fresh `--fresh` build can take a long time. The bundled JSON is
  committed, so the game itself never needs this.
- **Licensing if published**: highways and lakes are OSM-derived (ODbL). The in-game credits line
  carries attribution. If the data files are redistributed separately, they stay under ODbL
  (share-alike).
- **Bundle size**: the bundle is one 748 KB JS file (202 KB gzipped), because the data JSON is
  imported. It could be split into lazily fetched JSON later.
