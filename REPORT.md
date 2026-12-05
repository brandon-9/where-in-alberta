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
  - **How it's drawn**: everything is painted into **one canvas** under the SVG map: the paper, the
    cut-out shadow, the tints and the marks.
    - During a pinch or zoom animation the canvas is only moved with a CSS transform, so there is no
      per-frame drawing.
    - It is repainted once the view has been still for about 220 ms, and only if it is visibly
      stretched (more than about 10%) or an edge could show.
    - Repaints use up to 2× pixel density and at most 4 MP. Marks keep a constant on-screen size and
      are anchored to the map, so they stay crisp at any zoom and don't slide.
  - **Background only**: it sits under the grid, lakes, roads, dots, zones, pins and labels, and has
    no pointer events. `?terrain=0` turns it off for A/B checks.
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
  - **Dots**: all 690 places, one SVG path per difficulty tier. Each place is a zero-length
    round-capped stroke with a non-scaling width, so every dot in a tier is identical and keeps its
    screen size at any zoom.
    - The answer is just another point in its tier's path. It has no element, order, animation or
      hit area of its own.
    - Sizes: cities and big towns 6 px, towns 3.8 px, villages and prominent hamlets 3 px, other
      hamlets and summer villages 2.4 px.
    - Tier 1 shows at all zoom levels, tier 2 from 1.8×, tier 3 from 3× and tier 4 from 5×.
  - **Taps and speed**: both layers have `pointer-events: none`, so taps pass straight to the map and
    the pin lands exactly where you tap; a full round played by taps passes. Zooming in and out with
    4× CPU throttling at DPR 3 held 16.7 ms per frame (median and 95th percentile).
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
cd /Users/mac-mini/orca/workspaces/pin-alberta/first-playable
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
  - /Users/mac-mini/orca/workspaces/pin-alberta/first-playable/screenshots/2x-start-320x568.png
  - /Users/mac-mini/orca/workspaces/pin-alberta/first-playable/screenshots/2x-start-390x844.png
  - /Users/mac-mini/orca/workspaces/pin-alberta/first-playable/screenshots/2x-start-430x932.png
  - /Users/mac-mini/orca/workspaces/pin-alberta/first-playable/screenshots/2x-start-844x390.png
- Highway reveal:
  - /Users/mac-mini/orca/workspaces/pin-alberta/first-playable/screenshots/2x-reveal-highway-320x568.png
  - /Users/mac-mini/orca/workspaces/pin-alberta/first-playable/screenshots/2x-reveal-highway-390x844.png
  - /Users/mac-mini/orca/workspaces/pin-alberta/first-playable/screenshots/2x-reveal-highway-430x932.png
  - /Users/mac-mini/orca/workspaces/pin-alberta/first-playable/screenshots/2x-reveal-highway-844x390.png (landscape)

## Plain prairie

The Grassland natural region is no longer painted: no golden tint and no grass marks, so the
prairie is the plain cream paper of the map.
- Alpine / Subalpine peaks, Foothills and Boreal spruce, Parkland (aspen and tufts) and the Shield
  stipple are unchanged.
- The Grassland edge is now simply where the Parkland / Foothills / Montane fills stop, so there is
  no second edge to go wrong.

Screenshots (390 px):
- /Users/mac-mini/orca/workspaces/pin-alberta/first-playable/screenshots/02-question-place-390.png (whole province)
- /Users/mac-mini/orca/workspaces/pin-alberta/first-playable/screenshots/18-question-zoomed-southeast-prairie-390.png (south-east prairie)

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
- Placement runs only once the view has been still for 200 ms, never per frame. It takes 2–12 ms at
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
  - /Users/mac-mini/orca/workspaces/pin-alberta/first-playable/screenshots/20-labels-lake-question-province-390.png
  - /Users/mac-mini/orca/workspaces/pin-alberta/first-playable/screenshots/21-labels-lake-question-zoomed-390.png (4×, near Pigeon Lake)
- Highway question:
  - /Users/mac-mini/orca/workspaces/pin-alberta/first-playable/screenshots/22-labels-highway-question-province-390.png
  - /Users/mac-mini/orca/workspaces/pin-alberta/first-playable/screenshots/23-labels-highway-question-zoomed-390.png (3×, Calgary to Lethbridge)
- Highway reveal with labels: /Users/mac-mini/orca/workspaces/pin-alberta/first-playable/screenshots/24-labels-highway-reveal-390.png

## Screenshots

**390 px wide (phone):**

- /Users/mac-mini/orca/workspaces/pin-alberta/first-playable/screenshots/01-start-390.png (start screen: new name, roads)
- /Users/mac-mini/orca/workspaces/pin-alberta/first-playable/screenshots/02-question-place-390.png (place question, whole province: roads, lakes, city dots)
- /Users/mac-mini/orca/workspaces/pin-alberta/first-playable/screenshots/03-pin-dropped-390.png
- /Users/mac-mini/orca/workspaces/pin-alberta/first-playable/screenshots/04-correct-reveal-calmar-390.png (place reveal: framing and context labels)
- /Users/mac-mini/orca/workspaces/pin-alberta/first-playable/screenshots/05-wrong-highway-reveal-390.png (wrong highway, 616, with explanation)
- /Users/mac-mini/orca/workspaces/pin-alberta/first-playable/screenshots/06-wrong-core-highway-390.png (wrong highway, 43)
- /Users/mac-mini/orca/workspaces/pin-alberta/first-playable/screenshots/07-lake-reveal-390.png (lake reveal: framing and context labels)
- /Users/mac-mini/orca/workspaces/pin-alberta/first-playable/screenshots/08-question-highway-390.png (highway question with roads; the answer is not distinguishable)
- /Users/mac-mini/orca/workspaces/pin-alberta/first-playable/screenshots/11-round-summary-390.png
- /Users/mac-mini/orca/workspaces/pin-alberta/first-playable/screenshots/15-question-place-zoomed-edmonton-390.png (place question zoomed in near Edmonton: all dot tiers, lakes, roads)
- /Users/mac-mini/orca/workspaces/pin-alberta/first-playable/screenshots/16-question-lake-390.png (lake question: the answer lake looks like every other lake)
- /Users/mac-mini/orca/workspaces/pin-alberta/first-playable/screenshots/17-question-zoomed-banff-390.png (zoomed into the Rockies near Banff)
- /Users/mac-mini/orca/workspaces/pin-alberta/first-playable/screenshots/18-question-zoomed-southeast-prairie-390.png (south-east prairie: plain paper, Cypress Hills montane tint)
- /Users/mac-mini/orca/workspaces/pin-alberta/first-playable/screenshots/12-zone-picker-central-390.png (zone picker)
- /Users/mac-mini/orca/workspaces/pin-alberta/first-playable/screenshots/13-zone-question-central-390.png (zone-filtered question; zoomed in, so the 500–986 roads show)
- /Users/mac-mini/orca/workspaces/pin-alberta/first-playable/screenshots/14-zone-rockies-highway-reveal-390.png

**Desktop (1440 × 900):**

- /Users/mac-mini/orca/workspaces/pin-alberta/first-playable/screenshots/09-desktop-start.png
- /Users/mac-mini/orca/workspaces/pin-alberta/first-playable/screenshots/19-desktop-question-place.png (desktop place question with the landscape)
- /Users/mac-mini/orca/workspaces/pin-alberta/first-playable/screenshots/10-desktop-highway-reveal.png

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
  2x-reveal-highway-430x932.png). Left for the zoom-performance rework of map.ts.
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
