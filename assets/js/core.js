/* Dolphin Nav — core: helpers, Android bridge (or browser mock), settings, map, HUD, car marker.
   Plain ES2017 for older Android WebViews: no ?. / ?? / Array.flat / Object.fromEntries. */
'use strict';
var DN = window.DN = { hooks: { tel: [], tab: [] } };

(function () {
  // ---------------- helpers ----------------
  var $ = DN.$ = function (s, r) { return (r || document).querySelector(s); };
  DN.$$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  DN.esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var ok = DN.ok = function (v) { return typeof v === 'number' && isFinite(v); };
  DN.fmt = function (v, d) { return ok(v) ? v.toFixed(d || 0) : '–'; };
  DN.clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };
  DN.hav = function (a, b) { // [lat,lng] → km
    var R = 6371, r = Math.PI / 180, dLa = (b[0] - a[0]) * r, dLo = (b[1] - a[1]) * r;
    var x = Math.sin(dLa / 2) * Math.sin(dLa / 2) + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLo / 2) * Math.sin(dLo / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
  };
  DN.debounce = function (fn, ms) {
    var t; return function () { var a = arguments, me = this; clearTimeout(t); t = setTimeout(function () { fn.apply(me, a); }, ms); };
  };
  DN.ls = {
    get: function (k, def) { try { var v = localStorage.getItem('dn.' + k); return v == null ? def : JSON.parse(v); } catch (e) { return def; } },
    set: function (k, v) { try { localStorage.setItem('dn.' + k, JSON.stringify(v)); } catch (e) { } }
  };
  DN.fmtDur = function (min) {
    if (!ok(min)) return '–';
    min = Math.round(min);
    if (min < 60) return min + ' min';
    var h = Math.floor(min / 60), m = min % 60;
    return h + ' h ' + (m < 10 ? '0' : '') + m;
  };
  DN.clock = function (ms) {
    var d = new Date(ms); var m = d.getMinutes();
    return d.getHours() + ':' + (m < 10 ? '0' : '') + m;
  };
  DN.socClass = function (s) { return !ok(s) ? '' : s >= 40 ? 'soc-good' : s >= 20 ? 'soc-warn' : s >= 10 ? 'soc-orange' : 'soc-bad'; };
  DN.socColor = function (s) { return s >= 40 ? '#34d07b' : s >= 20 ? '#f3c341' : s >= 10 ? '#ff9b3d' : '#ff5a5f'; };

  var toastT;
  DN.toast = function (msg, ms) {
    var t = $('#toast'); t.textContent = msg; t.classList.remove('hidden'); t.style.opacity = 1;
    clearTimeout(toastT);
    toastT = setTimeout(function () { t.style.opacity = 0; setTimeout(function () { t.classList.add('hidden'); }, 300); }, ms || 3200);
  };

  /** fetch → JSON with a timeout. opts.body / opts.headers / opts.method as for fetch. */
  DN.fetchJson = function (url, opts, timeoutMs) {
    opts = opts || {};
    var ctl = window.AbortController ? new AbortController() : null;
    if (ctl) opts.signal = ctl.signal;
    var ms = timeoutMs || 20000, timedOut = false;
    var timer = setTimeout(function () { timedOut = true; if (ctl) ctl.abort(); }, ms);
    var host = String(url).split('/')[2] || url;
    return fetch(url, opts).then(function (r) {
      clearTimeout(timer);
      if (!r.ok) return r.text().then(function (t) {
        // Google errors: {"error":{"code","message","status","details":[{"reason":"SERVICE_DISABLED",...}]}} — keep the useful parts
        var msg = t.slice(0, 160);
        try {
          var e = JSON.parse(t).error;
          if (e) {
            var reasons = (e.details || []).map(function (d) { return d.reason; }).filter(Boolean);
            msg = (e.status || '') + (reasons.length ? ' / ' + reasons.join(', ') : '') + ': ' + (e.message || '');
          }
        } catch (x) { }
        var err = new Error('HTTP ' + r.status + ' from ' + host + ': ' + msg);
        if (/googleapis\.com/.test(host)) { DN.lastGoogleError = { at: Date.now(), host: host, text: t.slice(0, 1500) }; DN.ls.set('lastGoogleError', DN.lastGoogleError); }
        throw err;
      });
      return r.json();
    }, function (e) {
      clearTimeout(timer);
      if (timedOut) throw new Error('no answer from ' + host + ' within ' + Math.round(ms / 1000) + ' s (slow or no internet)');
      throw new Error((e && e.message ? e.message : String(e)) + ' (' + host + ')');
    });
  };

  // ---------------- bridge (Android or mock) ----------------
  function parse(s, def) { try { return s ? JSON.parse(s) : def; } catch (e) { return def; } }
  var A = window.Android;
  DN.isMock = !A;
  if (A) {
    DN.B = {
      telemetry: function () { return parse(A.telemetry(), {}); },
      getSettings: function () { return parse(A.getSettings(), {}); },
      saveSettings: function (o) { return A.saveSettings(JSON.stringify(o)); },
      getTrips: function () { return parse(A.getTrips(), []); },
      getCharges: function () { return parse(A.getCharges(), []); },
      deleteTrip: function (id) { return A.deleteTrip(String(id)); },
      deleteCharge: function (id) { return A.deleteCharge ? A.deleteCharge(String(id)) : false; },
      updateTrip: function (id, p) { return A.updateTrip(String(id), JSON.stringify(p)); },
      openNav: function (lat, lng, label) { A.openNav(lat, lng, label || ''); },
      openUrl: function (u) { A.openUrl(u); },
      telegramTest: function () { A.telegramTest(); },
      diag: function () { return parse(A.diag(), {}); },
      toast: function (m) { A.toast(m); },
      apps: function (refresh) { return A.apps ? parse(A.apps(!!refresh), []) : []; },
      launch: function (pkg, cls) { return A.launch ? A.launch(pkg, cls || '') : false; },
      systemHome: function () { return A.systemHome ? A.systemHome() : false; },
      homeInfo: function () { return A.homeInfo ? parse(A.homeInfo(), {}) : {}; },
      openHomeSettings: function () { if (A.openHomeSettings) A.openHomeSettings(); },
      speak: function (t, l) { return A.speak ? A.speak(t, l) : false; },
      ttsInfo: function () { return A.ttsInfo ? parse(A.ttsInfo(), {}) : {}; },
      media: function () { return A.media ? parse(A.media(), {}) : {}; },
      mediaCmd: function (c) { if (A.mediaCmd) A.mediaCmd(c); },
      openMediaAccess: function () { if (A.openMediaAccess) A.openMediaAccess(); },
      signals: function () { return A.signals ? parse(A.signals(), {}) : {}; },
      scan: function () { return A.scan ? parse(A.scan(), { classes: [] }) : { classes: [] }; },
      testSpec: function (s) { return A.testSpec ? A.testSpec(s) : 'n/a'; },
      cameras: function () { return A.cameras ? parse(A.cameras(), []) : []; },
      hasCamera: function () { return A.hasCamera ? A.hasCamera() : false; },
      requestCamera: function () { if (A.requestCamera) A.requestCamera(); }
    };
  } else {
    DN.B = makeMock();
  }

  function makeMock() {
    var params = new URLSearchParams(location.search);
    var simSpeed = Number(params.get('sim') || 0); // effective km/h along the planned route, e.g. ?sim=3000
    // ?gps=1: use this computer's real location (browser permission prompt) instead of the fixed Bangkok spot
    var realPos = null;
    if (params.get('gps') && navigator.geolocation) {
      navigator.geolocation.watchPosition(function (p) { realPos = p.coords; realPos.at = Date.now(); },
        function (e) { DN.toast('Location not available (' + e.message + ') — using Bangkok'); }, { enableHighAccuracy: true, maximumAge: 5000 });
    }
    var home = [13.7466, 100.5393];
    var t0 = Date.now();
    function rnd(seed) { return function () { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; }; }

    function sampleTrips() {
      var r = rnd(42), out = [], now = Date.now(), soc = 92, odo = 18250;
      for (var i = 34; i >= 0; i--) {
        var start = now - i * 26 * 3600e3 - Math.floor(r() * 5) * 3600e3 - 3 * 3600e3;
        var km = i % 7 === 3 ? 140 + r() * 80 : 6 + r() * 38;
        var avg = km > 100 ? 78 + r() * 18 : 24 + r() * 20;
        var cons = (km > 100 ? 14.5 : 12) + r() * 3.5;
        var kwh = km * cons / 100, dsoc = kwh / 50.25 * 100;
        if (soc - dsoc < 15) soc = 80 + r() * 15;
        var path = [], p = home.slice(), heading = r() * 6.28;
        var n = Math.max(8, Math.round(km / 1.2));
        for (var k = 0; k < n; k++) {
          heading += (r() - 0.5) * 0.7;
          var step = km / n / 111;
          p = [p[0] + Math.cos(heading) * step, p[1] + Math.sin(heading) * step];
          path.push([Math.round(p[0] * 1e5) / 1e5, Math.round(p[1] * 1e5) / 1e5]);
        }
        var driveMin = km / avg * 60;
        var t = {
          id: String(start), start: start, end: start + driveMin * 60e3 * 1.08, gpsKm: km, startSoc: Math.round(soc),
          endSoc: Math.round(soc - dsoc), startOdo: odo, endOdo: odo + Math.round(km), maxSpeed: Math.round(avg * 1.6),
          driveMin: Math.round(driveMin * 10) / 10, durMin: Math.round(driveMin * 1.08 * 10) / 10, path: path,
          startLat: home[0], startLng: home[1], endLat: p[0], endLng: p[1]
        };
        soc -= dsoc; odo += Math.round(km);
        recompute(t);
        out.push(t);
      }
      return out;
    }
    function recompute(t) { // mirrors Trips.recompute in Java (simplified)
      var s = mockSettings(), cap = s.capacity || 50.25, price = s.priceHome || 4.5;
      var odo = t.endOdo - t.startOdo, gps = t.gpsKm, dist = (ok(odo) && Math.abs(odo - gps) >= 1.5) ? odo : gps;
      t.distKm = Math.round(dist * 10) / 10;
      var kwh = Math.max(0, t.startSoc - t.endSoc) * cap / 100;
      t.kwh = Math.round(kwh * 100) / 100; t.kwhSource = 'battery %';
      t.cons = dist >= 0.5 ? Math.round(kwh / dist * 1000) / 10 : undefined;
      t.cost = Math.round(kwh * price);
      t.avgSpeed = t.driveMin > 0.5 ? Math.round(dist / (t.driveMin / 60) * 10) / 10 : undefined;
    }
    function mockSettings() { return DN.ls.get('mock.settings', {}); }
    var trips = DN.ls.get('mock.trips', null);
    if (!trips || !trips.length) { trips = sampleTrips(); DN.ls.set('mock.trips', trips); }
    var charges = DN.ls.get('mock.charges', null);
    if (!charges) {
      charges = [];
      for (var i = 1; i < trips.length; i++) {
        if (trips[i].startSoc - trips[i - 1].endSoc >= 2) {
          charges.push({ id: 'c' + trips[i].start, from: trips[i - 1].end, to: trips[i].start - 3600e3,
            startSoc: trips[i - 1].endSoc, endSoc: trips[i].startSoc,
            kwh: Math.round((trips[i].startSoc - trips[i - 1].endSoc) * 50.25) / 100, lat: home[0], lng: home[1] });
        }
      }
      DN.ls.set('mock.charges', charges);
    }

    var mockMedia = { i: 0, pos: 42000, at: 0, playing: true }, mockScans = 0;
    var MOCK_SONGS = [['Night Drive', 'Coastline Radio', 214000], ['Monsoon Lights', 'Bangkok Echo', 187000], ['Open Road', 'The Volt Lines', 241000]];
    function mockArt(i) {
      var cols = [['#3ea6ff', '#7b5cff'], ['#ff7a59', '#ffb020'], ['#34d07b', '#0a7fdc']][i % 3];
      return 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="' + cols[0] + '"/><stop offset="1" stop-color="' + cols[1] + '"/></linearGradient></defs><rect width="10" height="10" fill="url(#g)"/><circle cx="5" cy="5" r="2.2" fill="rgba(255,255,255,0.35)"/></svg>');
    }
    var lastSim = null;
    function simTelemetry() {
      var o = { carApi: true, soc: 62, rangeKm: 251, odoKm: 19730, recentCons: 13.4, avgCons: 13.9, elecKwh: 2741,
        lat: home[0], lng: home[1], acc: 6, gpsAge: 1, heading: 35, speed: 0, carSpeed: 0, moving: false, charging: false,
        logger: true, t: Date.now() };
      if (realPos) {
        o.lat = realPos.latitude; o.lng = realPos.longitude; o.acc = Math.round(realPos.accuracy || 20);
        if (ok(realPos.speed) && realPos.speed !== null) o.speed = o.carSpeed = Math.round(realPos.speed * 3.6);
        if (ok(realPos.heading) && realPos.heading !== null) o.heading = Math.round(realPos.heading);
        o.moving = o.speed > 4;
      }
      var plan = DN.plan;
      if (simSpeed && plan && plan.P) {
        var P = plan.P, n = P.pts.length;
        var km = (Date.now() - t0) / 3600e3 * simSpeed;
        if (!lastSim || lastSim.planId !== plan.id) lastSim = { planId: plan.id, t0: Date.now(), soc: plan.startSoc };
        km = (Date.now() - lastSim.t0) / 3600e3 * simSpeed;
        var i = 0; while (i < n - 1 && P.cumKm[i + 1] < km) i++;
        var p = P.pts[i], q = P.pts[Math.min(n - 1, i + 1)];
        var f = i < n - 1 ? (km - P.cumKm[i]) / Math.max(1e-6, P.cumKm[i + 1] - P.cumKm[i]) : 0;
        f = DN.clamp(f, 0, 1);
        o.lat = p[0] + (q[0] - p[0]) * f; o.lng = p[1] + (q[1] - p[1]) * f;
        o.heading = Math.round((Math.atan2(q[1] - p[1], q[0] - p[0]) * 180 / Math.PI + 360) % 360);
        o.speed = o.carSpeed = i < n - 1 ? 92 : 0; o.moving = i < n - 1;
        o.soc = Math.round((P.soc[i] - 1.5) * 10) / 10;   // a little worse than planned
        o.rangeKm = Math.round(o.soc / 100 * 50.25 / 0.134);
        o.trip = { start: lastSim.t0, km: Math.round(km * 10) / 10, startSoc: plan.startSoc };
      }
      return o;
    }

    var apps = [
      { pkg: 'com.spotify.music', label: 'Spotify' }, { pkg: 'com.google.android.youtube', label: 'YouTube' },
      { pkg: 'com.google.android.apps.maps', label: 'Maps' }, { pkg: 'com.waze', label: 'Waze' },
      { pkg: 'com.byd.settings', label: 'Settings' }, { pkg: 'com.byd.radio', label: 'Radio' },
      { pkg: 'com.joox', label: 'JOOX' }, { pkg: 'com.line', label: 'LINE' }, { pkg: 'com.byd.camera', label: 'Camera' },
      { pkg: 'com.byd.phone', label: 'Phone' }, { pkg: 'com.byd.ac', label: 'Climate' }, { pkg: 'com.byd.energy', label: 'Energy' }
    ];

    return {
      telemetry: simTelemetry,
      getSettings: mockSettings,
      saveSettings: function (p) { var s = mockSettings(); for (var k in p) s[k] = p[k]; DN.ls.set('mock.settings', s); return true; },
      getTrips: function () { return DN.ls.get('mock.trips', []); },
      getCharges: function () { return DN.ls.get('mock.charges', []); },
      deleteTrip: function (id) { DN.ls.set('mock.trips', DN.ls.get('mock.trips', []).filter(function (t) { return t.id !== id; })); return true; },
      deleteCharge: function (id) { DN.ls.set('mock.charges', DN.ls.get('mock.charges', []).filter(function (t) { return t.id !== id; })); return true; },
      updateTrip: function (id, p) {
        var a = DN.ls.get('mock.trips', []);
        a.forEach(function (t) { if (t.id === id) { for (var k in p) t[k] = p[k]; recompute(t); } });
        DN.ls.set('mock.trips', a); return true;
      },
      openNav: function (lat, lng, label) { DN.toast('Would open navigation to ' + (label || '') + ' ' + lat.toFixed(4) + ',' + lng.toFixed(4)); },
      openUrl: function (u) { window.open(u, '_blank'); },
      telegramTest: function () { setTimeout(function () { window.onTelegramTest('Mock: on the car this sends a test message.'); }, 400); },
      diag: function () {
        return { android: 'browser mock', model: navigator.userAgent.slice(0, 60), firmware: '', serviceRunning: false, locationPermission: true,
          values: [{ name: 'BYDAutoStatisticDevice.getElecPercentageValue', value: 62 },
            { name: 'BYDAutoStatisticDevice.getTotalMileageValue', value: 19730 },
            { name: 'BYDAutoStatisticDevice.getEVMileageValue', error: 'NoSuchMethodException' },
            { name: 'BYDAutoSpeedDevice.getCurrentSpeed', value: 0 }], telemetry: simTelemetry() };
      },
      toast: function (m) { DN.toast(m); },
      apps: function () { return apps; },
      launch: function (pkg) { DN.toast('Would open ' + pkg); return true; },
      systemHome: function () { DN.toast('Would open the BYD home screen'); return true; },
      homeInfo: function () { return { isDefault: false, other: 'BYD Launcher', otherPkg: 'com.byd.launcher' }; },
      openHomeSettings: function () { DN.toast('Would open Android "Default home app" settings'); },
      speak: function (t, l) {
        try { if (window.speechSynthesis && window.SpeechSynthesisUtterance) { var u = new SpeechSynthesisUtterance(t); u.lang = l === 'th' ? 'th-TH' : 'en-US'; speechSynthesis.cancel(); speechSynthesis.speak(u); } } catch (e) { }
        console.log('[voice]', t); return true;
      },
      ttsInfo: function () { return { ready: true, th: true, en: true, engine: 'browser' }; },
      media: function () {
        if (!mockMedia.at) mockMedia.at = Date.now();
        var pos = mockMedia.pos + (mockMedia.playing ? Date.now() - mockMedia.at : 0);
        var song = MOCK_SONGS[mockMedia.i % MOCK_SONGS.length];
        if (pos > song[2]) { mockMedia.i++; mockMedia.pos = 0; mockMedia.at = Date.now(); pos = 0; song = MOCK_SONGS[mockMedia.i % MOCK_SONGS.length]; }
        return { access: true, title: song[0], artist: song[1], dur: song[2], pos: pos, playing: mockMedia.playing, app: 'Spotify', pkg: 'com.spotify.music', art: mockArt(mockMedia.i) };
      },
      mediaCmd: function (c) {
        var pos = mockMedia.pos + (mockMedia.playing ? Date.now() - mockMedia.at : 0);
        if (c === 'toggle') { mockMedia.pos = pos; mockMedia.at = Date.now(); mockMedia.playing = !mockMedia.playing; }
        if (c === 'next') { mockMedia.i++; mockMedia.pos = 0; mockMedia.at = Date.now(); }
        if (c === 'prev') { mockMedia.i = Math.max(0, mockMedia.i - 1); mockMedia.pos = 0; mockMedia.at = Date.now(); }
      },
      openMediaAccess: function () { DN.toast('Would open Android "Notification access" settings'); },
      signals: function () { return {}; },
      scan: function () {
        mockScans++;
        var light = [{ m: 'getHeadLightStatus', v: 0 }, { m: 'getLeftTurnLightStatus', v: mockScans > 1 ? 1 : 0 }, { m: 'getRightTurnLightStatus', v: 0 }, { m: 'getHazardLightStatus', v: 0 }];
        return { classes: [
          { name: 'android.hardware.bydauto.statistic.BYDAutoStatisticDevice', found: true, values: [{ m: 'getElecPercentageValue', v: 62 }, { m: 'getTotalMileageValue', v: 19730 }], intMethods: [], constants: {} },
          { name: 'android.hardware.bydauto.light.BYDAutoLightDevice', found: true, values: light, intMethods: ['getLightStatus'], constants: { LIGHT_LEFT_TURN: 3, LIGHT_RIGHT_TURN: 4 } },
          { name: 'android.hardware.bydauto.gearbox.BYDAutoGearboxDevice', found: true, values: [{ m: 'getGearboxAutoModeType', v: 1 }], intMethods: [], constants: {} },
          { name: 'android.hardware.bydauto.radar.BYDAutoRadarDevice', found: false }] };
      },
      testSpec: function (s) { return /Left/.test(s) ? '0.0' : 'error'; },
      cameras: function () { return [{ id: '0', facing: 'back', size: '1280x720' }]; },
      hasCamera: function () { return true; },
      requestCamera: function () { DN.toast('Would ask for camera permission'); }
    };
  }

  // ---------------- settings ----------------
  DN.VARIANTS = {
    '44.9': { name: 'Dolphin SR 44.9 kWh (2023 import)', capacity: 44.9, dcKw: 60 },
    '50.25': { name: 'Dolphin SR 50.25 kWh (Thai-built 2024+)', capacity: 50.25, dcKw: 60 },
    '60.48': { name: 'Dolphin ER 60.48 kWh', capacity: 60.48, dcKw: 80 },
    custom: { name: 'Custom', capacity: 50.25, dcKw: 60 }
  };
  DN.DEFAULTS = {
    variant: '50.25', capacity: 50.25, dcKw: 60, reserve: 15, arriveMin: 10, maxCharge: 80, acKw: 0.7, style: 1.0,
    priceHome: 4.5, priceDc: 7.5, chargeAlert: 80, manualSoc: 80,
    tgToken: '', tgChat: '', cartoKey: '', tgLive: true, tgTrips: true, tgAlerts: true,
    mapStyle: 'auto', gKey: '', gSearch: true, gRoute: true, gTiles: true, gChargers: true, dockApps: [],
    voiceOn: true, voiceLang: 'en', autoDrive: true, sceneStyle: 'auto', leftPanel: 'info', carColor: 'blue',
    camOnSignal: true, camLeft: '', camRight: '', sigLeft: '', sigRight: '', sigOn: 1, gearSpec: '', gearMap: ''
  };
  DN.loadSettings = function () {
    var s = DN.B.getSettings() || {}, out = {};
    for (var k in DN.DEFAULTS) out[k] = DN.DEFAULTS[k];
    for (var j in s) out[j] = s[j];
    DN.S = out;
    return out;
  };
  DN.save = function (patch) {
    for (var k in patch) DN.S[k] = patch[k];
    DN.B.saveSettings(patch);
  };
  DN.loadSettings();

  DN.loadData = function () {
    DN.trips = (DN.B.getTrips() || []).slice().sort(function (a, b) { return a.start - b.start; });
    DN.charges = (DN.B.getCharges() || []).slice().sort(function (a, b) { return a.to - b.to; });
  };
  DN.loadData();

  // ---------------- map ----------------
  var map = DN.map = L.map('map', { zoomControl: false, attributionControl: true, worldCopyJump: true, tapTolerance: 20 })
    .setView([13.7466, 100.5393], 13);
  var tiles = null;
  /** 'auto' = light by day (06:00–18:30), dark at night. */
  DN.effectiveStyle = function (style) {
    style = style || DN.S.mapStyle;
    if (style !== 'auto') return style === 'light' ? 'light' : 'dark';
    var d = new Date(), m = d.getHours() * 60 + d.getMinutes();
    return m >= 360 && m < 1110 ? 'light' : 'dark';
  };
  var shownStyle = null;
  // ---------------- Google usage counter (shared by map tiles, search, routes, chargers) ----------------
  // Monthly caps a bit under Google's free amounts; above them the app switches to the free services.
  DN.G_LIMITS = { search: 4500, route: 4500, chargers: 900, maps: 9000 };
  function gMonth() { var d = new Date(); return d.getFullYear() + '-' + (d.getMonth() + 1); }
  var gMem = null;
  DN.gUsage = function () {
    if (!gMem) gMem = DN.ls.get('gUsage', {});
    if (gMem.month !== gMonth()) gMem = { month: gMonth(), search: 0, route: 0, chargers: 0, maps: 0 };
    return gMem;
  };
  var gDirty = false;
  DN.gCount = function (kind, n) {
    var u = DN.gUsage(); u[kind] = (u[kind] || 0) + (n || 1);
    if (kind === 'tiles') gDirty = true; else DN.ls.set('gUsage', u);   // tiles are counted often: saved every 10 s
  };
  setInterval(function () { if (gDirty) { gDirty = false; DN.ls.set('gUsage', DN.gUsage()); } }, 10000);
  DN.gKeyOk = function () { var k = String(DN.S.gKey || ''); return k.length > 20; };
  /** kind: search | route | chargers | maps — Google enabled for it and under this month's cap? */
  DN.useGoogle = function (kind) {
    var s = DN.S, flag = { search: s.gSearch, route: s.gRoute, chargers: s.gChargers, maps: s.gTiles }[kind];
    return DN.gKeyOk() && flag !== false && (DN.gUsage()[kind] || 0) < DN.G_LIMITS[kind];
  };

  // ---------------- Google map (Maps JavaScript API, drawn under the Leaflet map and kept in sync) ----------------
  // Billed per map load (each time the layer is created), not per tile. The Map Tiles API was tried first and
  // answered 403 ACCESS_DENIED for the owner's key, so it isn't used.
  var DARK_STYLE = [
    { elementType: 'geometry', stylers: [{ color: '#1b1f24' }] },
    { elementType: 'labels.text.fill', stylers: [{ color: '#8f9aa6' }] },
    { elementType: 'labels.text.stroke', stylers: [{ color: '#1b1f24' }] },
    { featureType: 'poi', stylers: [{ visibility: 'off' }] },
    { featureType: 'poi.park', elementType: 'geometry', stylers: [{ visibility: 'on' }, { color: '#1e2923' }] },
    { featureType: 'road', elementType: 'geometry.fill', stylers: [{ color: '#2e353e' }] },
    { featureType: 'road', elementType: 'geometry.stroke', stylers: [{ color: '#1f242a' }] },
    { featureType: 'road.highway', elementType: 'geometry.fill', stylers: [{ color: '#3c4652' }] },
    { featureType: 'road.highway', elementType: 'labels.text.fill', stylers: [{ color: '#b6bfc9' }] },
    { featureType: 'transit', stylers: [{ visibility: 'off' }] },
    { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#0f1b25' }] },
    { featureType: 'administrative', elementType: 'geometry', stylers: [{ color: '#2b3139' }] }
  ];
  var LIGHT_STYLE = [
    { featureType: 'poi.business', stylers: [{ visibility: 'off' }] },
    { featureType: 'transit', elementType: 'labels.icon', stylers: [{ visibility: 'off' }] }
  ];
  var gFail = false, gjs = null, gjsLang = null;
  function gFailWith(text) {
    gFail = true;
    DN.lastGoogleError = { at: Date.now(), host: 'maps.googleapis.com (Maps JavaScript API)', text: text };
    DN.ls.set('lastGoogleError', DN.lastGoogleError);
    DN.toast('Google map: ' + text.slice(0, 200) + ' — using OpenStreetMap', 9000);
    DN.refreshTiles();
  }
  /** Loads the Maps JavaScript API once (the label language is fixed when it loads; a language change applies after a restart). */
  function loadGoogleJs() {
    if (window.google && google.maps && google.maps.Map) return Promise.resolve();
    if (gjs) return gjs;
    gjsLang = DN.S.voiceLang === 'th' ? 'th' : 'en';
    gjs = new Promise(function (resolve, reject) {
      var done = false;
      window.__dnGmReady = function () { done = true; resolve(); };
      // Google prints the exact reason to the console ("Google Maps JavaScript API error: ApiNotActivatedMapError …"): keep it
      var mapErr = '', origErr = console.error;
      console.error = function () {
        var t = Array.prototype.join.call(arguments, ' ');
        var m = t.match(/([A-Za-z]+MapError)/);
        if (m && !mapErr) mapErr = m[1];
        return origErr.apply(console, arguments);
      };
      var HELP = { ApiNotActivatedMapError: 'Maps JavaScript API is not enabled in this project: Cloud Console → APIs & Services → Library → Maps JavaScript API → Enable.',
        ApiProjectMapError: 'the key or its project can\'t use Maps JavaScript API (not enabled, or billing not linked to this project).',
        BillingNotEnabledMapError: 'billing is not enabled for this project: Cloud Console → Billing → link a billing account.',
        InvalidKeyMapError: 'the key is not valid (typo, or it was rotated/deleted).',
        RefererNotAllowedMapError: 'the key has a website restriction: set Application restrictions to None.',
        ExpiredKeyMapError: 'the key has expired or was rotated — paste the new key.',
        DeletedApiProjectMapError: 'the key\'s project was deleted.' };
      // Google calls this when it refuses the key
      window.gm_authFailure = function () {
        setTimeout(function () {   // the console message usually arrives just after this call
          var why = mapErr ? mapErr + ': ' + (HELP[mapErr] || 'see developers.google.com/maps/documentation/javascript/error-messages') :
            'the key was refused for "Maps JavaScript API" (enable the API and allow the key to use it).';
          gFailWith(why);
        }, 400);
      };
      var sc = document.createElement('script');
      sc.src = 'https://maps.googleapis.com/maps/api/js?key=' + encodeURIComponent(DN.S.gKey) + '&v=weekly&language=' + gjsLang +
        '&region=TH&callback=__dnGmReady&loading=async';
      sc.async = true;
      sc.onerror = function () { reject(new Error('could not load maps.googleapis.com (no internet?)')); };
      document.head.appendChild(sc);
      setTimeout(function () { if (!done) reject(new Error('Google Maps did not load within 20 s')); }, 20000);
    });
    gjs.catch(function () { gjs = null; });
    return gjs;
  }
  function osmTiles() {
    // OpenStreetMap's own tiles (light personal use), darkened with a CSS filter at night
    return L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap contributors', crossOrigin: true });
  }
  function showTiles(layer, filterClass) {
    hideGoogle();
    if (tiles) map.removeLayer(tiles);
    tiles = layer.addTo(map);
    document.body.classList.toggle('osm-tiles', filterClass === 'osm');
    document.body.classList.toggle('gdark-filter', filterClass === 'gdark');
  }
  DN.tileProvider = function () { return shownProvider; };

  // The real Google map sits under the (transparent) Leaflet map and follows its centre and zoom. Leaflet keeps all
  // input and draws the route, chargers and car on top. One google.maps.Map is created per app start = one map load.
  var gmap = null, gmapDiv = null;
  function syncGoogle(e) {
    if (!gmap || !document.body.classList.contains('gmap')) return;
    var c = e && e.center ? e.center : map.getCenter(), z = e && e.zoom != null ? e.zoom : map.getZoom();
    gmap.setCenter({ lat: c.lat, lng: c.lng });
    if (gmap.getZoom() !== z) gmap.setZoom(z);
  }
  function showGoogle(light) {
    if (!gmapDiv) {
      gmapDiv = document.createElement('div'); gmapDiv.id = 'gmap';
      var m = document.getElementById('map'); m.parentNode.insertBefore(gmapDiv, m);
    }
    if (tiles) { map.removeLayer(tiles); tiles = null; }
    document.body.classList.remove('osm-tiles', 'gdark-filter');
    document.body.classList.add('gmap');
    var c = map.getCenter(), styles = light ? LIGHT_STYLE : DARK_STYLE;
    if (!gmap) {
      gmap = new google.maps.Map(gmapDiv, { center: { lat: c.lat, lng: c.lng }, zoom: map.getZoom(), disableDefaultUI: true,
        gestureHandling: 'none', keyboardShortcuts: false, clickableIcons: false, isFractionalZoomEnabled: true, styles: styles,
        backgroundColor: light ? '#e8eaed' : '#1b1f24' });
      DN.gCount('maps');
      map.on('move zoom zoomanim viewreset resize', syncGoogle);
    } else gmap.setOptions({ styles: styles });
    syncGoogle();
  }
  function hideGoogle() { document.body.classList.remove('gmap'); }
  var shownProvider = '';
  DN.setMapStyle = function (style) {
    var light = DN.effectiveStyle(style) === 'light';
    var key = String(DN.S.cartoKey || '').trim();
    if (/^AIza/.test(key)) {   // a Google key pasted into the CARTO field: it can't load CARTO tiles
      key = '';
      if (!DN._warnedCarto) { DN._warnedCarto = true; setTimeout(function () { DN.toast('The CARTO map key field holds a Google key — not needed there. Put Google keys in "Google API key".', 7000); }, 1500); }
    }
    var useG = !gFail && DN.useGoogle('maps');
    var sig = light + '|' + key + '|' + useG + '|' + DN.S.voiceLang;
    if (shownStyle === sig && tiles) return;
    shownStyle = sig;
    document.body.classList.toggle('light', light);
    if (useG) {
      loadGoogleJs().then(function () {
        if (shownStyle !== sig || gFail) return;
        try { showGoogle(light); shownProvider = 'google'; } catch (e) { gFailWith('Google map could not start: ' + e.message); }
      }, function (e) { gFailWith(e.message); });
      if (!tiles) { showTiles(osmTiles(), 'osm'); shownProvider = 'osm'; }   // something to look at while Google loads
      return;
    }
    if (key) {
      // CARTO basemaps need a (free) key; use one without website restrictions (the app has no web address to allow)
      showTiles(L.tileLayer('https://{s}.basemaps.cartocdn.com/' + (light ? 'light_all' : 'dark_all') + '/{z}/{x}/{y}{r}.png?key=' + encodeURIComponent(key), {
        subdomains: 'abcd', maxZoom: 20, attribution: '© OpenStreetMap © CARTO', crossOrigin: true }), '');
      shownProvider = 'carto';
    } else { showTiles(osmTiles(), 'osm'); shownProvider = 'osm'; }
  };
  DN.refreshTiles = function (retryGoogle) { if (retryGoogle) gFail = false; shownStyle = null; DN.setMapStyle(DN.S.mapStyle); };
  DN.setMapStyle(DN.S.mapStyle);
  setInterval(function () { DN.setMapStyle(DN.S.mapStyle); }, 60000);   // follows the clock in 'auto'
  map.attributionControl.setPrefix(false);

  /** Pixel offset of the visible map centre (the panel and HUD cover part of the map). */
  DN.viewOffset = function () {
    var panel = $('#panel'), portrait = innerHeight > innerWidth;
    if (panel.classList.contains('collapsed')) return [0, 0];
    return portrait ? [0, -panel.offsetHeight / 2] : [(panel.offsetWidth + 12) / 2, 0];
  };
  DN.fitOpts = function () {
    var panel = $('#panel'), portrait = innerHeight > innerWidth, hidden = panel.classList.contains('collapsed');
    var hud = $('#hud');
    if (portrait) return { paddingTopLeft: [30, hud.offsetHeight + 30], paddingBottomRight: [70, hidden ? 30 : panel.offsetHeight + 30] };
    return { paddingTopLeft: [hidden ? 30 : panel.offsetWidth + 40, 30], paddingBottomRight: [hud.offsetWidth + 30, 30] };
  };
  DN.centerOn = function (ll, zoom, anim) {
    var z = zoom || map.getZoom(), off = DN.viewOffset();
    var p = map.project(L.latLng(ll), z).subtract(L.point(off[0], off[1]));
    map.setView(map.unproject(p, z), z, { animate: anim !== false });
  };

  // long-press (touch) or right-click (desktop) on the map
  (function () {
    var timer = null, start = null, fired = 0;
    var el = map.getContainer();
    function cancel() { clearTimeout(timer); timer = null; }
    el.addEventListener('touchstart', function (e) {
      if (e.touches.length !== 1) return cancel();
      var t = e.touches[0]; start = [t.clientX, t.clientY];
      cancel();
      timer = setTimeout(function () {
        fired = Date.now();
        var r = el.getBoundingClientRect();
        var ll = map.containerPointToLatLng(L.point(start[0] - r.left, start[1] - r.top));
        if (DN.onLongPress) DN.onLongPress(ll);
      }, 650);
    }, { passive: true });
    el.addEventListener('touchmove', function (e) {
      var t = e.touches[0];
      if (start && (Math.abs(t.clientX - start[0]) > 12 || Math.abs(t.clientY - start[1]) > 12)) cancel();
    }, { passive: true });
    el.addEventListener('touchend', cancel, { passive: true });
    map.on('contextmenu', function (e) {
      if (Date.now() - fired < 1500) return;  // already handled by the touch timer
      if (DN.onLongPress) DN.onLongPress(e.latlng);
    });
  })();

  // ---------------- car marker + follow ----------------
  var carSvg = '<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="17" fill="rgba(62,166,255,0.18)"/>' +
    '<path d="M20 5 L31 33 L20 27 L9 33 Z" fill="#3ea6ff" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/></svg>';
  var carIcon = L.divIcon({ className: '', html: '<div class="car-icon" id="car-icon" style="width:44px;height:44px">' + carSvg + '</div>', iconSize: [44, 44], iconAnchor: [22, 22] });
  var car = null, accCircle = null, follow = true, lastHeading = 0;
  DN.follow = function (on) {
    follow = on;
    $('#f-follow').classList.toggle('on', on);
    if (on && DN.carLL) DN.centerOn(DN.carLL, Math.max(map.getZoom(), 15));
  };
  DN.isFollowing = function () { return follow; };
  map.on('dragstart', function () { if (follow) DN.follow(false); });

  function updateCar(t) {
    if (!ok(t.lat)) return;
    var ll = [t.lat, t.lng], first = !DN.carLL;
    DN.carLL = ll;
    if (!car) {
      car = L.marker(ll, { icon: carIcon, interactive: false, zIndexOffset: 1000, keyboard: false }).addTo(map);
      accCircle = L.circle(ll, { radius: t.acc || 20, color: '#3ea6ff', weight: 1, opacity: 0.4, fillOpacity: 0.06, interactive: false }).addTo(map);
    } else { car.setLatLng(ll); accCircle.setLatLng(ll).setRadius(t.acc || 20); }
    if (ok(t.heading) && (t.speed || 0) > 3) lastHeading = t.heading;
    var ic = document.getElementById('car-icon');
    if (ic) ic.style.transform = 'rotate(' + lastHeading + 'deg)';
    if (follow) DN.centerOn(ll, first ? 15 : map.getZoom(), !first);
  }

  // ---------------- HUD ----------------
  DN.socNow = function () {
    var t = DN.t || {};
    if (ok(t.soc)) return { soc: t.soc, src: 'car' };
    return { soc: Number(DN.S.manualSoc) || 80, src: 'manual' };
  };
  DN.consNow = function () {
    var t = DN.t || {};
    if (ok(t.recentCons)) return t.recentCons;
    var a = (DN.trips || []).filter(function (x) { return ok(x.cons) && x.distKm >= 3; }).slice(-10);
    if (!a.length) return 13.5;
    return a.reduce(function (s, x) { return s + x.cons; }, 0) / a.length;
  };
  function hud(t) {
    var s = DN.socNow(), cap = DN.S.capacity;
    $('#h-soc').textContent = Math.round(s.soc);
    $('#h-soc').className = 'pct num ' + DN.socClass(s.soc);
    var bar = $('#h-bar'); bar.style.width = DN.clamp(s.soc, 0, 100) + '%'; bar.style.background = DN.socColor(s.soc);
    var range = ok(t.rangeKm) ? t.rangeKm : s.soc / 100 * cap / DN.consNow() * 100;
    $('#h-range').textContent = Math.round(range);
    $('#h-speed').textContent = ok(t.speed) ? Math.round(t.speed) : 0;
    $('#h-cons').textContent = DN.fmt(DN.consNow(), 1);
    $('#h-trip').textContent = t.trip && ok(t.trip.km) ? t.trip.km.toFixed(1) : '--';
    var src = [];
    src.push(s.src === 'car' ? 'Car data ✓' : 'Battery: manual ' + Math.round(s.soc) + '%');
    if (!ok(t.lat)) src.push('no GPS'); else if (t.gpsAge > 30) src.push('GPS stale');
    if (t.charging) src.push('⚡ charging');
    if (t.tg) src.push(t.tg);
    $('#h-src').textContent = src.join(' · ');
  }

  // ---------------- telemetry loop ----------------
  function tick() {
    var t;
    try { t = DN.B.telemetry() || {}; } catch (e) { t = {}; }
    DN.t = t;
    try { hud(t); updateCar(t); } catch (e) { console.error(e); }
    DN.hooks.tel.forEach(function (fn) { try { fn(t); } catch (e) { console.error(e); } });
  }
  DN.startLoop = function () { tick(); setInterval(tick, 1000); };

  // ---------------- panel, tabs, back ----------------
  DN.backStack = [];
  window.onBack = function () {
    var fn = DN.backStack.pop();
    if (fn) { fn(); return true; }
    if (DN.tab !== 'route') { DN.showTab('route'); return true; }
    return false;
  };
  DN.showTab = function (name) {
    DN.tab = name;
    DN.$$('.tabs [data-tab]').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-tab') === name); });
    ['route', 'trips', 'settings'].forEach(function (n) { $('#tab-' + n).classList.toggle('hidden', n !== name); });
    DN.setPanel(true);
    DN.hooks.tab.forEach(function (fn) { fn(name); });
  };
  DN.setPanel = function (open) {
    $('#panel').classList.toggle('collapsed', !open);
    $('#reopen').classList.toggle('hidden', open);
    document.body.classList.toggle('panel-hidden', !open);
    if (DN.isFollowing() && DN.carLL) setTimeout(function () { DN.centerOn(DN.carLL); }, 260);
  };
  DN.$$('.tabs [data-tab]').forEach(function (b) {
    b.addEventListener('click', function () { DN.showTab(b.getAttribute('data-tab')); });
  });
  $('#collapse').addEventListener('click', function () { DN.setPanel(false); });
  $('#reopen').addEventListener('click', function () { DN.setPanel(true); });

  $('#f-follow').addEventListener('click', function () { DN.follow(!DN.isFollowing()); });
  $('#f-zin').addEventListener('click', function () { map.zoomIn(); });
  $('#f-zout').addEventListener('click', function () { map.zoomOut(); });
  $('#f-style').addEventListener('click', function () {
    var s = DN.effectiveStyle() === 'light' ? 'dark' : 'light';
    DN.save({ mapStyle: s }); DN.setMapStyle(s);
    DN.toast(s === 'light' ? 'Light map (Settings → Map style → Auto to follow day/night)' : 'Dark map (Settings → Map style → Auto to follow day/night)');
  });

  window.onAppResume = function () { DN.loadSettings(); DN.loadData(); DN.hooks.tab.forEach(function (fn) { fn(DN.tab); }); };
  window.onHomePressed = function () {
    DN.backStack.length = 0; DN.showTab('route');
    var d = $('#drawer'); if (d) d.classList.add('hidden');
    DN.follow(true);
  };

  if (DN.isMock) {
    var b = document.createElement('div'); b.id = 'mockbadge';
    var qp = new URLSearchParams(location.search);
    b.textContent = 'Browser preview · mock car data' + (qp.get('sim') ? ' · simulated drive' : '') + (qp.get('gps') ? ' · your real location' : '');
    document.body.appendChild(b);
  }
  DN.tab = 'route';
})();
