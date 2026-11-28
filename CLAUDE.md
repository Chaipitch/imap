# Dolphin Nav — personal EV app for a BYD Dolphin (Thailand)

Android app that runs on the car's DiLink 3 head unit (Android 10, 1920×720 landscape screen).
It's for personal use only: it gets sideloaded, it isn't published.

## What the owner wants
1. **Tesla-style map**: a full-screen dark map. Search a destination and see the route, the battery % on arrival and charging stops drawn on the route.
2. **Charging suggestions**: if arrival % < reserve, pick chargers along the route and say how much to charge and roughly how long it takes.
3. **Trip log + consumption summary**: trips are detected automatically. For each trip: km, battery % used, kWh, kWh/100km, cost in ฿, avg/max speed. Also weekly/monthly totals and a per-trip chart.
4. **Reads the car's own data** (battery %, range, odometer, consumption).
5. **Phone tracking** through a Telegram bot: trip summaries, low-battery alerts, live location while driving, and /status /where /trips /today /week /month /live /stop.
6. **Tesla-style launcher**: the map is the home view, with a bottom dock (clock + battery, pinned apps, app drawer, ⌂ = stock BYD launcher).
   The app also registers as an optional HOME activity; the user picks it via the Home button or Android's "Default home app" screen.
7. **Services**: free OpenStreetMap stack by default (Photon search, OSRM routing, Overpass chargers). Map tiles: CARTO basemaps now need a
   (free, non-commercial) key — Settings `cartoKey`, appended as `?key=`, must have no website restriction (file:// has no Referer);
   without a key the map uses tile.openstreetmap.org, darkened with a CSS filter in dark mode (`body.osm-tiles`). The owner has a Google
   API key and wants Google wherever it exists: **the map**, which must **behave like the Google Maps app on iOS**: `gmap.js`
   is a second map backend — a *vector* `google.maps.Map` (Map ID from Settings `gMapId`, else `DEMO_MAP_ID`; `colorScheme`
   DARK/LIGHT, re-created on a day/night switch = one more map load; gestureHandling greedy, heading + tilt interaction on) that
   implements the Leaflet subset the app uses (setView/fitBounds/getCenter/getZoom/on, layerGroup, polyline, marker+divIcon+bindPopup
   → AdvancedMarkerElement + InfoWindow, circle, circleMarker, latLngBounds). Modules must use `DN.L.*` (never `L.*`) and `DN.map`.
   core.js picks the backend at start-up (`DN.gmapActive`); a Google failure stores the reason in sessionStorage `dnNoGmap` and
   reloads with Leaflet + OSM/CARTO tiles. Camera: smooth glide (~30 fps) to targets; `centerWithOffset` turns the panel offset with
   the heading. While driving + following: heading-up and 45° tilt (Settings `mapHeadingUp`, `mapTilt`); parked: as the user left it.
   One finger drag = stop following; two fingers / wheel / +- = keep following with the user's zoom/angle (`DN.manualCam`,
   `DN.manualZoom`) until Re-center ➤. Compass fab (#f-compass): north-up / toggle heading-up while driving. Test: `tools/gmap_test.js`
   (fake google.maps). The underlay + GoogleMutant approaches were tried and abandoned (blank map / no rotation).
   Map labels follow voiceLang (fixed at script load); billed per map load (counted as `maps`, cap 9,000). `gm_authFailure` / load
   errors (the exact *MapError name is captured from the console) are shown in Settings (last Google error + "Retry Google now").
   The Map Tiles API was tried first and returned 403 ACCESS_DENIED for the owner's key (likely needs Google allowlisting) — don't
   go back to it. Also Google: **search** (Places Text Search), **routes** (Routes API, traffic-aware) and **chargers**
   (Places searchText with searchAlongRouteParameters + evOptions CCS2 / searchNearby; field evChargeOptions gives live availableCount —
   it bills at the "Enterprise + Atmosphere" tier, price unverified). Google chargers are merged with Overpass (dupes < 120 m dropped).
   Each Google kind falls back to the free service on error. Monthly caps in `DN.G_LIMITS` (core.js): map loads 9,000, search/route 4,500
   (free 5,000), chargers 900. The 3D road view, speed limits and road name stay on OpenStreetMap/Photon (Google has
   no lane geometry for apps; its speed limits are for asset-tracking customers only). The energy/arrival-% model is always our own.
8. **Tesla-like drive screen** (drive mode: automatic when moving, or ▶ Start), modelled on the owner's reference photo:
   full-height left pane (30vw) = big speed, gear row (if mapped), speed limit, range + battery, then (default, Settings `leftPanel`
   = 'info') **info cards** in two columns (`dpinfo.js`): next direction · battery at destination (vs plan, ETA, km/time left, next
   charging stop) · consumption (this trip kWh/100km, km, kWh, ฿, avg of last 10 trips, route plan) · 3 chargers nearby (Google +
   OSM, refreshed every 5 km / 10 min, tap = go there) · now playing (full width, only while music plays / 2 min after pause).
   `leftPanel` = 'road' shows the **3D road view** instead, with the music card as an overlay at its bottom (the 3D camera lifts the
   picture so the car stays visible). In info mode the map's nav card shows only turn + buttons (no duplicate arrival numbers). Over the map: one navigation card = turn (arrow, distance, street, lane arrows, "then")
   + km left · time left · arrival time · arrival % (vs plan) + next charging stop + End trip / voice / Overview / Google Maps; with no
   route it's a "Where to?" button. Current road name at the bottom of the map. Dock is always dark. Map + road view default to 'auto'
   (light 06:00–18:30, dark otherwise). Keep all of these when changing the layout.
   **3D road view** (`scene3d.js`, three.js r150 in assets/lib): OSM roads around the car (Overpass `way(around:450)` + traffic_signals,
   refreshed every 300 m / ≥ 12 s) drawn with lane counts, edge lines, lane dashes, double yellow centre line, kerbs, junction gaps,
   traffic-light poles (state unknown, lamps stay dark), the route ribbon in our lane (Thailand: left half of two-way roads), and our
   own generic hatchback model (colour setting) with blinking indicators. Plain road along the route until OSM data loads.
   Falls back to the 2D canvas view without WebGL. **Never draw other cars/objects**: BYD doesn't expose detected objects to apps.
9. **Voice guidance** via Android TextToSpeech, English or Thai (falls back to English if Thai isn't installed).
10. **Camera on turn signal**: a draggable/resizable in-app camera window (getUserMedia in the WebView, CAMERA permission) opens while
   the indicator is on. The indicator/gear methods are unknown, so Settings → Car signals has a reflection **scanner** (scan, switch the
   indicator on, scan again → changed values highlighted; L/R/G buttons save the spec). Spec format `Class#method` or `Class#method:INT`.

## Car facts
- Thai Dolphin variants: 44.9 kWh SR (imported 2023, 60 kW DC), 50.25 kWh SR (Thai-built 2024+, 60 kW DC), 60.48 kWh ER (80 kW DC). AC charging is 7 kW on all of them. The user picks the variant in Settings (default 50.25).
- Sideload: put the APK in a FAT32/exFAT USB folder named `Third Party Apps 66` (66 = Thailand). Enter password `BYD6125F` and tap the APK. Newer firmware may say "no whitelisted apps". The fallback is ADB over Wi-Fi (`adb connect 192.168.10.10:5555` after enabling it in TestTools). Source: github.com/wheregoes/byd-dolphin-hacking docs/sideloading-guide.md
- **Owner's car (tested 2026-11):** the USB folder + password work, but BOTH installers offered (Package installer, GPack) refuse
  EVERY sideloaded APK — ours, cut-down test builds (no HOME filter, no BYDAUTO permissions) and even Beetle ADB — with
  "This app is not compatible with the system, and may pose risks. Please install the app from the App Store". So it's a firmware
  check, not our manifest. The community guide (wheregoes/byd-dolphin-hacking, master branch) doesn't know this error; it says
  Thailand (66) allows all APKs. Remaining route: ADB — Settings > System > About → IMEI, last 6 digits → password generator at
  electro.app.br/usb → enter it on the head unit's hidden USB settings screen (guide gives no way to open it without the Electro
  app) → TestTools → "Wireless adb debug switch" → `adb connect 192.168.10.10:5555` → `adb install -r`. Turn wireless ADB off after.
- APK limits: minSdk ≤ 29, targetSdk ≤ 33, ARM64 (pure Java, so this is fine).
- Vehicle API, read by reflection in `CarData.java`: `android.hardware.bydauto.statistic.BYDAutoStatisticDevice`
  - getElecPercentageValue() — SOC %
  - getElecDrivingRangeValue() — range km
  - getTotalMileageValue() — odometer km
  - getLastElecConPHMValue() / getTotalElecConPHMValue() — kWh/100km
  - getTotalElecConValue() — cumulative kWh
  - `android.hardware.bydauto.speed.BYDAutoSpeedDevice.getCurrentSpeed()`
  - The instance comes from getInstance(Context) / getInstance() / self(). It's wrapped in `BydPermissionContext`, which auto-grants `BYDAUTO_*` permission checks. These names are **unverified on this exact car**. The Settings → Diagnostics screen must show the raw values so we can check them in the car.
  - If the API isn't available, fall back to GPS distance and battery % typed in by hand.

## Build (no Gradle, no Google Maven — it's blocked in the cloud sandbox)
Ubuntu packages: `aapt apksigner dalvik-exchange zipalign android-sdk-platform-23`. android.jar is API 23, so
APIs from 26 and later (NotificationChannel, startForegroundService) are called by reflection. targetSdk is 28 on purpose:
it avoids `foregroundServiceType`, which aapt with android-23 can't compile. On a normal machine with Android Studio/Gradle
you could switch to compileSdk 33, but keep targetSdk ≤ 33.
**No Java lambdas or method references**: android.jar 23 has no `java.lang.invoke`, so javac fails. Use anonymous classes.
Run `./build.sh`. It compiles with javac `-source 8 -target 8`, then dx, aapt, zipalign and apksigner (v1+v2), and writes `out/DolphinNav.apk`.
The keystore is `release.keystore`. It is created on the first build and gitignored. Back it up: updates must be signed with the same key.

## Status
Done (builds; UI tested in headless Chromium with mock data):
- `AndroidManifest.xml` (LAUNCHER + optional HOME intent filters)
- `CarData.java`: reflection bridge plus diagnostics
- `Store.java`: JSON files in filesDir (settings.json, trips.json, charges.json, current.json)
- `Trips.java`: trip maths (distance from odometer vs GPS, kWh from the car's meter or from Δbattery% × capacity, kWh/100km, cost) and Telegram summaries
- `Telegram.java`: Bot API client
- `TripService.java`: foreground service, 5 s loop, trip detection, charge detection, alerts, Telegram polling/commands/live location
- `MainActivity.java`: full-screen immersive WebView, keep screen on, location permission, starts TripService. JS bridge `window.Android`:
  telemetry, getSettings, saveSettings (merges keys so the service's tgChat survives), getTrips, getCharges, deleteTrip, deleteCharge,
  updateTrip, openNav, openUrl, telegramTest (async → `window.onTelegramTest(msg)`), diag, toast, apps(refresh) (icons as PNG data URLs),
  launch(pkg, cls), systemHome(), homeInfo(), openHomeSettings(), speak(text, lang), ttsInfo(), media(), mediaCmd(cmd),
  openMediaAccess(), signals(), scan(), testSpec(spec), cameras(), hasCamera(), requestCamera().
  Back → `window.onBack()`; Home press → `window.onHomePressed()`; turn signals/gear pushed every 250 ms on change → `window.onCarSignals(o)`
  (settings sigLeft/sigRight/sigOn/gearSpec). WebView getUserMedia is granted in onPermissionRequest after the CAMERA runtime permission.
- `Media.java` + `MediaListener.java`: now playing via MediaSessionManager (needs the user to grant Notification access), transport controls.
- `CarData.spec()` / `CarData.scan()`: configurable reads and the read-only reflection scan (only get*/is* methods are called).
- `BootReceiver.java`
- `res/mipmap-*/ic_launcher.png`, generated by `tools/make_icons.py`
- `assets/index.html`, `assets/app.css`, `assets/js/`:
  - `core.js`: helpers, bridge or browser mock (sample trips; `?sim=3000` drives along the planned route; `?gps=1` uses the computer's real location), settings, map, HUD, car marker, follow, long-press
  - `route.js`: search (Photon/Google, recents, favourites), routing (OSRM/Google), energy model + calibration, Overpass chargers,
    automatic charging stops, SOC-coloured route, add/remove stops, chargers near me, live drive strip, auto re-route
  - `trips.js`: week/month totals, kWh/100km chart, trip list/detail (path, edit battery %, delete), charges
  - `settings.js`: all settings, Telegram, Google key, launcher, diagnostics
  - `guide.js`: instruction text EN/TH, arrow + lane SVGs, turn card, voice prompts (far/near/now), speed limit (Overpass maxspeed near the car; OSRM has no maxspeed annotation — never send unknown OSRM params, it answers 400)
  - `drive.js`: drive mode, left-pane status, nav card trip section, road name, 2D canvas road view fallback
  - `scene3d.js`: the 3D road view (see 8 above)
  - `media.js`: now-playing card + dock mini player
  - `camera.js`: signal handling, draggable camera window, car-API scanner UI
  - `dpinfo.js`: the left-panel info cards (see 8)
  - `gmap.js`: Google Maps backend (see 7)
  - `dock.js`: dock, app drawer, start-up (load order: leaflet, gmap, core, route, trips, settings, guide, drive, three.min.js, scene3d, media, camera, dpinfo, dock)
  - The WebView may be old (Chrome ~70s): avoid `?.`, `??`, Array.flat, Object.fromEntries, CSS flex `gap`, `min()`/`clamp()` without a fallback.
- `tools/ui_test.js`: `node tools/ui_test.js` → screenshots in out/ui with stubbed tiles/Photon/OSRM/Overpass (the sandbox blocks those hosts).

To check in the car:
- Settings → Diagnostics: are the BYD API names right on this firmware?
- Whether DiLink keeps Dolphin Nav as the default Home screen.
- Settings → Car signals → Scan: find the indicator and gear methods; Settings → Camera → Find cameras: does the car share its cameras?
- Thai TTS voice installed? Notification access for music.
- The CORS-free fetches from file:// (setAllowUniversalAccessFromFileURLs) against the real Photon/OSRM/Overpass/Google.
