# Layover & Route Explorer — Hackathon Pitch

## One-Line Pitch
**Turn free hours between stops into a timed Delhi Metro outing — start from one station (even with no destination in mind), animate your real route, optionally track live distance to your stop, and always make it back in time.**

## The Airport Layover Story (Problem Statement)
A traveler lands at Delhi (`IGI Airport` / `Delhi Aerocity` / `Terminal 1-IGI Airport`) with a 3–6 hour layover. They know their **starting station** and **how much free time they have**, not which final stop to pick or how much time walking, transfers, and the return trip actually take.

Existing map apps assume you already know your exact destination. Tourists either waste their layover at the terminal or risk cutting their return time too close.

## How the App Solves It (Pitch → Feature Alignment)

| Pitch Promise | Working Feature in Prototype |
| --- | --- |
| Start with only your start stop (no final stop needed) | **Trip Planner** lets you pick a start station, leave destination empty, leave stops empty, and click **Plan trip →**. **Find a metro route** also supports **To station: `No final stop yet (auto-suggest)`**. |
| Optional station/stop selection if you pick a destination | Choosing a destination never forces manual stop picking — **Plan trip →** automatically fills fitting stops along that corridor within your time budget and walk limit. |
| Guaranteed return to start within your free time | Round-trip Dijkstra routing + visit/walk durations + **10-minute contingency buffer** + explicit **head-back reminder** (15 min before return departure). |
| See the real metro journey before moving | **Route-based animated metro visualizer** built from real `(lat, lng)` coordinates, official DMRC line colors, dashed interchange walks, Play/Pause/Replay/Prev/Next, scrubber, `1×`/`2×`/`4×` speeds, and clickable stop pills — focused on the metro route only. |
| Jump straight to any stop from discovery | **Go to Stop →** buttons on Explore cards, route-place rows, intermediate stations, and itinerary steps jump to the animated route and sync the optional distance-tracker target automatically. |
| Privacy-first optional proximity tracking | Collapsed **Live GPS & Arrival Alerts** tracker (off by default) uses `navigator.geolocation.watchPosition` **only after you open it and press Start live GPS** — never used on page load, never sets your trip stations, and never draws a dot on the route map. Fires browser + in-app alerts at `200 m` / `500 m` / `1 km` / `2 km` while keeping all location data strictly on device. |

## 90-Second Hackathon Demo Flow
1. **Start at the airport** — Select **IGI Airport**, leave destination empty, leave manual stops empty, pick `4 hours`, and click **Plan trip →**. Show the generated round-trip itinerary returning to `IGI Airport` with buffer time included.
2. **No final stop metro lookup** — In **Find a metro route**, set **From station** to `IGI Airport`, leave **To station** on `No final stop yet (auto-suggest)`, and click **Find route →**. Show the auto-suggested destination and live animated multi-line SVG journey (**Airport Express → Yellow → Violet**).
3. **Go to Stop →** — In **Explore nearby places**, click **Go to Stop →** on `Red Fort` (or any card) to jump straight to the animated metro route and auto-target `Red Fort` in the optional distance tracker.
4. **Optional distance tracker** — Expand **Optional: live distance tracker**, point out **Start live GPS**, configurable alert distance, **Enable alerts**, **Head-back reminder**, and the on-device privacy note.

## Tech Stack
- **Backend**: Dart + Serverpod HTTP web server (`bin/main.dart`, `lib/server.dart`, `lib/src/api.dart`, `lib/src/core.dart`, compiled fallback in `lib/src/bundled_files.dart`)
- **Frontend**: Vanilla HTML/CSS/ES module JS (`web/app/`) with zero build step and zero runtime CDN dependencies
- **Standalone Demo**: Static `demo/` folder (`demo/shim.js`) mirroring `core.dart` & `api.dart` for offline or static-host demos with zero backend setup
- **Data**: 262-station connected Delhi NCR GTFS snapshot (`data/network.json`) + 70 curated venues across 10 categories (`data/places.json`)
- **Optional Integrations**: Google Routes API (`googleRoutesApiKey`) & Maps Embed (`googleEmbedApiKey`) via Serverpod Cloud secrets

## Honest Limitations (Disclosure for Judges)
- Static DMRC GTFS snapshot (feed expiration `2025-12-31`); ride times, walking distances (straight-line × `1.35` at `4 km/h`), and interchange penalties are estimates and exclude live delays or waiting times.
- Places and visit durations are curated samples (70 venues); verify opening hours, step-free access, and ticket timings before travelling.
- Live device GPS in browsers requires **HTTPS** (e.g., the deployed Serverpod Cloud URL) or `localhost`.
