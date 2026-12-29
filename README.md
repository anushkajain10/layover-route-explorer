# Layover Web App

A Delhi Metro outing planner with a responsive web interface and a Dart Serverpod backend.

## Run in VS Code

Install Dart 3.12.2 or newer and the Dart extension for VS Code. Open this folder in VS Code, then run these commands in the terminal (or double-click `run-local.bat` on Windows).

~~~powershell
dart pub get
dart bin/main.dart
~~~

Open http://localhost:8082/ in your browser. Keep the terminal running while using the app.

### Run the standalone static demo (no Dart server required)

The `demo/` folder contains a self-contained browser version powered by `demo/shim.js`, mirroring the Serverpod routing and trip-planning logic (`262` connected stations, `300 s` transfer penalty, walk bridges, auto-fill, and full round-trip itineraries). Serve it over HTTP from any static host or local server:

~~~powershell
python -m http.server 8090 --directory demo
~~~

Open http://localhost:8090/ in your browser. (Google Routes live walking durations and Maps Embed require the Serverpod backend.)

After editing files in `data/` or `web/app/`, run `dart tool/embed_assets.dart` and commit the generated `lib/src/bundled_files.dart` (and copy updated assets into `demo/` if you use the static demo). The server uses this compiled copy if the source files are unavailable in the deployed environment.

## Features

- **Airport & layover-first planning** — Start with just a starting metro station (e.g. `IGI Airport`, `Delhi Aerocity`, or any of the 262 stops). Final destination and manual stops are both optional: the planner auto-suggests a reachable corridor, fits curated places into your time budget, and returns you to your start station with a 10-minute contingency buffer.
- **Go to Stop** — One click from Explore cards, route-place rows, intermediate stations, or itinerary timeline steps jumps straight to the metro route, animates the real journey, and sets the optional distance-tracker target.
- **Route-based animated metro visualizer** — Plots real station coordinates with official DMRC line colors, dashed interchange walks, pulsing train marker, Play/Pause/Replay/Prev/Next controls, scrubber slider, `1×`/`2×`/`4×` speed toggle, and clickable stop chips. Metro route results stay focused on the route itself without cluttering nearby tourist listings.
- **Optional live GPS distance tracker** — Collapsed by default under **Metro routes**. Location is never read on page load, never used to auto-set trip or route stations, and never drawn on the route map. Only after you expand the tracker and press **Start live GPS** does it use browser Geolocation (`watchPosition`) to compute live Haversine distance, bearing, walk ETA, and deduplicated arrival alerts (`200 m`, `500 m`, `1 km`, `2 km`), plus an optional 15-minute head-back reminder. Location stays strictly on your device and is not saved.
- **Plan between stations** — Choose two metro stops in the route finder, then send that pair into the trip planner to add timed visits along the corridor and plan your return.
- **Full connected network** — 262 Delhi NCR stations in a single connected graph (including Rapid Metro and Noida Aqua walk interchanges) and 70 curated places across 10 categories.
- **Saved plans & Google Maps links** — Local browser persistence plus optional Google Routes and Maps Embed integration on the Serverpod backend.

See [PITCH.md](PITCH.md) for the hackathon idea pitch, problem-to-feature mapping, and demo flow.

## Project structure

~~~text
bin/main.dart         Server entry point
lib/server.dart       Server and web route setup
lib/src/              API, routing/planning logic, and bundled assets
web/app/              HTML, CSS, JavaScript and SVG
demo/                 Standalone static browser demo (shim.js mirrors core.dart)
data/                 Metro network (262 stations) and curated places (70)
config/               Development and production settings
test/core_test.dart   Core smoke tests
tool/embed_assets.dart Regenerates lib/src/bundled_files.dart
design/               Desktop layout SVG reference
run-local.bat         Windows quick-start script for the Serverpod app
scloud.yaml           Serverpod Cloud project link
PITCH.md              Hackathon pitch & feature alignment guide
~~~

## Test

~~~powershell
dart test/core_test.dart
~~~

## Serverpod Cloud

This source is linked to the Serverpod Cloud project layover-delhi-8f31c2 in the account used for deployment. Its public web address is https://layover-delhi-8f31c2.serverpod.space/ . Check the Cloud console for current deployment status.

To deploy changes, install and sign in to the official Serverpod CLI, then run the following from this folder.

~~~powershell
serverpod cloud deploy
~~~

To deploy to your own Cloud project, create one in the console and run `serverpod cloud project link YOUR_PROJECT_ID` from this folder. Update the public hosts in config/production.yaml to match your project before deploying. Cloud hosting may incur charges after the trial. Review billing in your account.

## Google Maps

Google Maps links work without an API key. To enable live walking durations, configure the Serverpod secret googleRoutesApiKey. To display an embedded map, configure a separate restricted browser key as googleEmbedApiKey. Redeploy after setting secrets. Restrict keys to their APIs and configure quotas. Never commit passwords or API keys.

## Data and limitations

The network uses a static Delhi Open Transit Data DMRC GTFS snapshot cleaned by https://github.com/ethanc8/delhi-gtfs . The feed stated an expiration of 2025-12-31, so newer stations may be missing. Ride times and interchange penalties are estimates. Waiting times and disruptions are excluded. Places and visit durations are curated examples, with limited coverage. Verify current services, access and opening hours before travelling.

## GitHub

Create your repository and upload the contents of this folder, including .gitignore, .scloudignore and .vscode. Keep config/passwords.yaml and API keys out of the repository. The repository root should contain pubspec.yaml.


## Planning a day out

1. Choose the starting metro station, date, start time and available time.
2. Select interests and an estimated walking limit. Use “Suggest a starting station” for areas with matching places.
3. Explore near the starting station or optionally choose another station as the area to visit.
4. Use Auto-fill available time to recommend a route and visits, or select up to 24 places manually. The estimate includes metro rides, walking, visits, the return journey and a 10-minute buffer.
5. Select “Plan selected stops” for the timed walks, visits, metro legs and return to the starting station. The planner reports when selected stops exceed the time budget.

Recommendations use curated places, interest matches, approximate station distance and visit time. Walking limits use straight-line distance with an estimated multiplier. Step-free access and opening hours are unverified. The optional Google Routes integration supplies walking times when configured.

## Places and sources

Edit data/places.json to expand the curated catalogue. Each place has tags, station IDs, coordinates and a suggested visit duration. The server assigns a primary category from the tags.

The catalogue includes cafés, theatres, play spaces and arcades, shopping markets and malls alongside parks, heritage and food. Venue cards include source links where available. Recommendations use interest matches, distance and estimated time. They do not use live ratings or availability. Check theatre schedules, play-space age rules and venue opening hours before visiting.

Food and attraction examples draw on [Delhi Tourism](https://delhitourism.gov.in/itinerary/metro_itinerary.html), including [Sunder Nursery](https://www.delhitourism.gov.in/entertainment/sunder_nursery.html), [Lotus Temple](https://www.delhitourism.gov.in/tourist_place/bahai_temple.html), and [Dilli Haat](https://www.delhitourism.gov.in/tourist_place/dilli_haat_INA.html). Coordinates and visit durations are approximate.
