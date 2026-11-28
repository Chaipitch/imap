# Dolphin Nav — personal EV app for a BYD Dolphin (Thailand)

Android app that runs on the car's DiLink 3 head unit (Android 10, 1920×720 landscape screen).
It's for personal use only: it gets sideloaded, it isn't published.

## What the owner wants
1. **Tesla-style map**: a full-screen dark map. Search a destination and see the route, the battery % on arrival and charging stops drawn on the route.
2. **Charging suggestions**: if arrival % < reserve, pick chargers along the route and say how much to charge and roughly how long it takes.
3. **Trip log + consumption summary**: trips are detected automatically. For each trip: km, battery % used, kWh, kWh/100km, cost in ฿, avg/max speed. Also weekly/monthly totals and a per-trip chart.
4. **Reads the car's own data** (battery %, range, odometer, consumption).
5. **Phone tracking** through a Telegram bot: trip summaries, low-battery alerts, live location while driving, and /status /where /trips /today /week /month /live /stop.

## Car facts
- Thai Dolphin variants: 44.9 kWh SR (imported 2023, 60 kW DC), 50.25 kWh SR (Thai-built 2024+, 60 kW DC), 60.48 kWh ER (80 kW DC). AC charging is 7 kW on all of them. The user picks the variant in Settings (default 50.25).
- Sideload: put the APK in a FAT32/exFAT USB folder named `Third Party Apps 66` (66 = Thailand). Enter password `BYD6125F` and tap the APK. Newer firmware may say "no whitelisted apps". The fallback is ADB over Wi-Fi (`adb connect 192.168.10.10:5555` after enabling it in TestTools). Source: github.com/wheregoes/byd-dolphin-hacking docs/sideloading-guide.md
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
Run `./build.sh`. It compiles with javac `-source 8 -target 8`, then dx, aapt, zipalign and apksigner (v1+v2), and writes `out/DolphinNav.apk`.
The keystore is `release.keystore`. It is created on the first build and gitignored. Back it up: updates must be signed with the same key.

## Status
Done (compiles):
- `AndroidManifest.xml`
- `CarData.java`: reflection bridge plus diagnostics
- `Store.java`: JSON files in filesDir (settings.json, trips.json, charges.json, current.json)
- `Trips.java`: trip maths (distance from odometer vs GPS, kWh from the car's meter or from Δbattery% × capacity, kWh/100km, cost) and Telegram summaries
- `Telegram.java`: Bot API client
- `TripService.java`: foreground service with a 5 s loop. Trip starts at > 4 km/h or when the odometer increases. Trip ends after 5 min parked. On restart it resumes or closes the saved trip. It detects charging between trips (battery % higher than the last trip's end), sends the charge-target alert, and sends low-battery alerts at 20% and 10%. Telegram: polls every 15 s, pairs automatically with the first chat that sends /start, shares live location (8 h) during trips and handles the commands.
- `assets/lib/leaflet.{js,css}` (1.9.4)

TODO:
1. `MainActivity.java`: full-screen WebView loading `file:///android_asset/index.html`, keep the screen on, request location permission at runtime, start TripService.
   JS bridge `window.Android`: telemetry() → TripService.latest JSON · getSettings()/saveSettings(json) · getTrips() · getCharges() ·
   deleteTrip(id) · updateTrip(id, patchJson) (Store.updateById recomputes) · openNav(lat,lng,label) (tries google.navigation:, then geo:, then https maps URL) ·
   openUrl(url) · telegramTest() (TripService.testTelegram, run off the UI thread) · diag() (CarData.diag()) · toast(msg).
   Set the WebView user agent suffix to "DolphinNav/1.0" (Nominatim/OSM etiquette).
2. `BootReceiver.java`: call TripService.start(context) on BOOT_COMPLETED.
3. Launcher icons in `res/mipmap-*/ic_launcher.png` (generate with PIL: dolphin-blue disc with a bolt/pin).
4. `assets/index.html` + `app.js` + `app.css`: the UI (layout for 1920×720, also usable in portrait):
   - Map: Leaflet, CARTO dark tiles `https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png` (attribution "© OpenStreetMap © CARTO"), light toggle.
   - HUD: big battery %, range, speed, recent kWh/100km. Live car icon from GPS heading.
   - Search: Photon `https://photon.komoot.io/api/?q=&lat=&lon=&limit=8` biased to the current position. Long-press the map to set a destination. Recent/favourite places saved in localStorage.
   - Route: OSRM `https://router.project-osrm.org/route/v1/driving/{lng,lat;...}?overview=full&geometries=geojson&annotations=distance,duration`.
   - Energy model: speed-based Wh/km table (20→120, 40→110, 60→112, 80→128, 90→140, 100→155, 110→172, 120→192), plus A/C load (default 0.7 kW × hours), × a calibration factor (median actual/model over the last 10 logged trips, clamped 0.7–1.5) × a driving-style factor. Colour the route line by predicted SOC.
   - Chargers: Overpass `node["amenity"="charging_station"](around:1500,<route points every ~3 km>)` (POST to overpass-api.de, fallback overpass.kumi.systems). Prefer DC (socket:type2_combo / ccs, output). Choose the last reachable charger that keeps ≥ 10% on arrival. Target % = energy needed to destination + reserve + 5, capped at 80–90%. If more is needed, repeat (up to 4 stops). Time = DC average ≈ 0.75 × peak below 80%, 0.35 × peak above. Re-route through the stops. Tap a charger → "Add as stop". "Chargers near me" button.
   - Live drive: project GPS onto the route, show remaining km and live arrival % using the real SOC, compare with the plan, re-route automatically if > 300 m off route (at most once a minute). "Navigate" button → openNav.
   - Trips tab: week/month totals (km, kWh, kWh/100km, ฿), bar chart of the last 20 trips' kWh/100km, list → detail draws the path on the map, edit start/end battery %, delete. Charges list.
   - Settings: variant/capacity, reserve %, arrival minimum %, A/C kW, style factor, home ฿/kWh (4.5) and public DC ฿/kWh (7.5), charge alert %, Telegram token/chat/test + toggles (tgLive, tgTrips, tgAlerts), map style, Diagnostics.
   - If `window.Android` is missing (desktop browser), use mock telemetry and sample trips so the UI can be tested in a browser.
5. `build.sh` → sign → check with `aapt dump badging`. Test the UI in headless Chromium with the mock data.
