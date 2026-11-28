/* Dolphin Nav — search, routing (OSRM or Google), energy model, charging stops, live drive. */
'use strict';
(function () {
  var $ = DN.$, esc = DN.esc, ok = DN.ok, fmt = DN.fmt, map = DN.map, S = function () { return DN.S; };

  // =====================================================================
  // Energy model
  // =====================================================================
  var WH = [[20, 120], [40, 110], [60, 112], [80, 128], [90, 140], [100, 155], [110, 172], [120, 192]];
  /** Wh/km at a steady speed (km/h). Linear between table points, extrapolated above 120. */
  var whPerKm = DN.whPerKm = function (v) {
    if (!ok(v) || v <= WH[0][0]) return WH[0][1];
    for (var i = 1; i < WH.length; i++) {
      if (v <= WH[i][0]) {
        var a = WH[i - 1], b = WH[i];
        return a[1] + (b[1] - a[1]) * (v - a[0]) / (b[0] - a[0]);
      }
    }
    return 192 + (v - 120) * 2.0;
  };

  /** Median actual/model over the last 10 logged trips, clamped 0.7–1.5 (needs ≥ 3 trips). */
  DN.calib = function () {
    var s = S(), rows = [];
    (DN.trips || []).slice().reverse().forEach(function (t) {
      if (rows.length >= 10) return;
      if (!(t.kwh > 0.3 && t.distKm >= 3 && t.driveMin > 3)) return;
      var v = ok(t.avgSpeed) ? t.avgSpeed : t.distKm / (t.driveMin / 60);
      var model = t.distKm * whPerKm(v) / 1000 + s.acKw * t.driveMin / 60;
      if (model > 0) rows.push(t.kwh / model);
    });
    if (rows.length < 3) return { factor: 1, n: rows.length };
    rows.sort(function (a, b) { return a - b; });
    var m = rows.length % 2 ? rows[(rows.length - 1) / 2] : (rows[rows.length / 2 - 1] + rows[rows.length / 2]) / 2;
    return { factor: DN.clamp(m, 0.7, 1.5), raw: m, n: rows.length };
  };

  /** Adds per-point cumulative km / min / kWh to a normalised route. */
  function profile(R) {
    var s = S(), k = DN.calib().factor * (Number(s.style) || 1), n = R.pts.length;
    var cumKm = [0], cumMin = [0], cumKwh = [0];
    for (var i = 0; i < n - 1; i++) {
      var g = R.seg[i], km = g.km, min = g.min, smin = g.smin || g.min;
      var v = smin > 0 ? km / (smin / 60) : 50;
      var kwh = (km * whPerKm(DN.clamp(v, 5, 140)) / 1000 + s.acKw * min / 60) * k;
      cumKm.push(cumKm[i] + km); cumMin.push(cumMin[i] + min); cumKwh.push(cumKwh[i] + kwh);
    }
    return { pts: R.pts, cumKm: cumKm, cumMin: cumMin, cumKwh: cumKwh, legEnds: R.legEnds, provider: R.provider,
      steps: R.steps || [], maxspd: R.seg.map(function (g) { return g.maxspeed || 0; }),
      totKm: cumKm[n - 1], totMin: cumMin[n - 1], totKwh: cumKwh[n - 1] };
  }

  DN.chargeMinutes = function (a, b, c) { return chargeMinutes(a, b, c); };
  /** DC average ≈ 0.75 × peak below 80 %, 0.35 × peak above. AC flat at min(charger, 7 kW). */
  function chargeMinutes(from, to, ch) {
    if (!(to > from)) return 0;
    var cap = S().capacity;
    if (!ch.dc) return (to - from) / 100 * cap / Math.min(ch.kw || 7, 7) * 60;
    var peak = Math.min(ch.kw || 50, S().dcKw || 60);
    var lo = Math.max(0, Math.min(to, 80) - from) / 100 * cap, hi = Math.max(0, to - Math.max(from, 80)) / 100 * cap;
    return (lo / (0.75 * peak) + hi / (0.35 * peak)) * 60;
  }

  /** Charge target at a stop: energy to destination + reserve + 5, capped at maxCharge (or 90 if that saves a stop). */
  function targetFor(needPct, arrive) {
    var s = S(), want = needPct + Number(s.reserve) + 5, cap = Number(s.maxCharge) || 80;
    var t = want <= cap ? want : (want <= 90 ? want : cap);
    return Math.min(100, Math.ceil(Math.max(t, arrive)));
  }

  /** Simulates SOC along a profile with stops at the leg ends; fills stop.arrive/target/min/cost. */
  function simulate(P, startSoc, stops) {
    var cap = S().capacity, soc = [startSoc], cur = startSoc, legEnd = P.legEnds, k = 0;
    for (var i = 1; i < P.pts.length; i++) {
      cur -= (P.cumKwh[i] - P.cumKwh[i - 1]) / cap * 100;
      if (k < stops.length && i === legEnd[k]) {
        var st = stops[k];
        st.arrive = cur;
        st.km = P.cumKm[i];
        st.target = targetFor((P.totKwh - P.cumKwh[i]) / cap * 100, cur);
        st.min = chargeMinutes(cur, st.target, st);
        st.kwh = Math.max(0, st.target - cur) / 100 * cap;
        st.cost = st.kwh * (st.dc ? S().priceDc : S().priceHome);
        cur = Math.max(cur, st.target);
        k++;
      }
      soc.push(cur);
    }
    P.soc = soc;
    return soc[soc.length - 1];
  }

  // =====================================================================
  // Providers
  // =====================================================================
  // Google usage counting and the monthly caps live in core.js (DN.gCount / DN.useGoogle)
  function gCount(kind) { DN.gCount(kind); }
  function useGoogle(kind) { return DN.useGoogle(kind); }

  function decodePolyline(str) {
    var i = 0, lat = 0, lng = 0, out = [];
    while (i < str.length) {
      var b, shift = 0, res = 0;
      do { b = str.charCodeAt(i++) - 63; res |= (b & 31) << shift; shift += 5; } while (b >= 32);
      lat += (res & 1) ? ~(res >> 1) : (res >> 1);
      shift = 0; res = 0;
      do { b = str.charCodeAt(i++) - 63; res |= (b & 31) << shift; shift += 5; } while (b >= 32);
      lng += (res & 1) ? ~(res >> 1) : (res >> 1);
      out.push([lat / 1e5, lng / 1e5]);
    }
    return out;
  }

  /** OSRM → {pts, seg:[{km,min,smin}], legEnds:[pointIndex], provider} */
  function osrmRoute(wps) {
    var coords = wps.map(function (p) { return p[1].toFixed(6) + ',' + p[0].toFixed(6); }).join(';');
    var url = 'https://router.project-osrm.org/route/v1/driving/' + coords +
      '?overview=full&geometries=geojson&annotations=distance,duration&steps=true';   // OSRM has no maxspeed annotation (that's Mapbox)
    return DN.fetchJson(url, {}, 25000).then(function (j) {
      if (j.code !== 'Ok' || !j.routes || !j.routes.length) throw new Error('No route found (' + (j.code || '?') + ')');
      var r = j.routes[0];
      var pts = r.geometry.coordinates.map(function (c) { return [c[1], c[0]]; });
      var dist = [], dur = [], mx = [], legEnds = [], acc = 0;
      r.legs.forEach(function (lg) {
        var a = lg.annotation || {};
        dist = dist.concat(a.distance || []); dur = dur.concat(a.duration || []);
        (a.distance || []).forEach(function (x, i) {
          var m = a.maxspeed && a.maxspeed[i];
          mx.push(m && m.speed ? (m.unit === 'mph' ? Math.round(m.speed * 1.609) : m.speed) : 0);
        });
        acc += (a.distance || []).length; legEnds.push(acc);
      });
      var seg = [];
      if (dist.length === pts.length - 1) {
        for (var i = 0; i < dist.length; i++) seg.push({ km: dist[i] / 1000, min: dur[i] / 60, maxspeed: mx[i] || 0 });
      } else { // fall back: spread the total duration by distance
        var tot = 0, d = [];
        for (var k = 0; k < pts.length - 1; k++) { d.push(DN.hav(pts[k], pts[k + 1])); tot += d[k]; }
        for (var m = 0; m < d.length; m++) seg.push({ km: d[m], min: r.duration / 60 * d[m] / Math.max(tot, 1e-6) });
        legEnds = legEndsByNearest(pts, wps);
      }
      legEnds[legEnds.length - 1] = pts.length - 1;
      return { pts: pts, seg: seg, legEnds: legEnds, provider: 'OSRM · no live traffic', steps: osrmSteps(r, pts) };
    });
  }

  /** Index of the route point nearest to p, searching forward from `from`. */
  function nearestFwd(pts, p, from) {
    var best = from, bd = 1e18, c = Math.cos(p[0] * Math.PI / 180);
    for (var i = from; i < pts.length; i++) {
      var dy = pts[i][0] - p[0], dx = (pts[i][1] - p[1]) * c, d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = i; }
      if (d > bd * 400 && d > 4e-4 && i - best > 400) break;   // far past the best match
    }
    return best;
  }
  DN.nearestFwd = nearestFwd;

  /** OSRM steps → [{idx, type, mod, name, ref, exit, lanes:[{ind,valid}], cls, leg, final}] */
  function osrmSteps(r, pts) {
    var out = [], from = 0, nLegs = r.legs.length;
    r.legs.forEach(function (lg, li) {
      (lg.steps || []).forEach(function (st) {
        var m = st.maneuver || {};
        if (!m.location) return;
        var idx = nearestFwd(pts, [m.location[1], m.location[0]], from); from = idx;
        var it = (st.intersections || [])[0] || {};
        out.push({ idx: idx, type: m.type, mod: m.modifier || '', name: st.name || '', ref: st.ref || '', exit: m.exit,
          lanes: (it.lanes || []).map(function (l) { return { ind: l.indications || [], valid: !!l.valid }; }),
          cls: it.classes || [], leg: li, final: m.type === 'arrive' && li === nLegs - 1 });
      });
    });
    return out;
  }

  function legEndsByNearest(pts, wps) {
    var out = [], from = 0;
    for (var w = 1; w < wps.length; w++) {
      var best = from, bd = 1e9;
      for (var i = from; i < pts.length; i++) { var d = DN.hav(pts[i], wps[w]); if (d < bd) { bd = d; best = i; } }
      out.push(best); from = best;
    }
    return out;
  }

  var GMAN = { TURN_LEFT: ['turn', 'left'], TURN_RIGHT: ['turn', 'right'], TURN_SLIGHT_LEFT: ['turn', 'slight left'],
    TURN_SLIGHT_RIGHT: ['turn', 'slight right'], TURN_SHARP_LEFT: ['turn', 'sharp left'], TURN_SHARP_RIGHT: ['turn', 'sharp right'],
    UTURN_LEFT: ['turn', 'uturn'], UTURN_RIGHT: ['turn', 'uturn'], STRAIGHT: ['continue', 'straight'], RAMP_LEFT: ['off ramp', 'slight left'],
    RAMP_RIGHT: ['off ramp', 'slight right'], MERGE: ['merge', 'straight'], FORK_LEFT: ['fork', 'slight left'], FORK_RIGHT: ['fork', 'slight right'],
    ROUNDABOUT_LEFT: ['roundabout', 'left'], ROUNDABOUT_RIGHT: ['roundabout', 'right'], FERRY: ['notification', 'straight'] };

  /** Google Routes API (traffic-aware). Per-step static durations drive the energy model, traffic durations the ETA. */
  function googleRoute(wps) {
    var ll = function (p) { return { location: { latLng: { latitude: p[0], longitude: p[1] } } }; };
    var body = { origin: ll(wps[0]), destination: ll(wps[wps.length - 1]), intermediates: wps.slice(1, -1).map(ll),
      travelMode: 'DRIVE', routingPreference: 'TRAFFIC_AWARE', languageCode: S().voiceLang === 'th' ? 'th' : 'en', units: 'METRIC' };
    gCount('route');
    return DN.fetchJson('https://routes.googleapis.com/directions/v2:computeRoutes', {
      method: 'POST', body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': S().gKey,
        'X-Goog-FieldMask': 'routes.legs.duration,routes.legs.staticDuration,routes.legs.steps.distanceMeters,' +
          'routes.legs.steps.staticDuration,routes.legs.steps.polyline.encodedPolyline,routes.legs.steps.navigationInstruction' }
    }, 25000).then(function (j) {
      if (!j.routes || !j.routes.length) throw new Error('Google: no route');
      var pts = [], seg = [], legEnds = [], steps = [], nLegs = j.routes[0].legs.length;
      j.routes[0].legs.forEach(function (lg, li) {
        var traffic = parseFloat(lg.duration) / Math.max(1, parseFloat(lg.staticDuration || lg.duration));
        (lg.steps || []).forEach(function (st) {
          var p = decodePolyline((st.polyline && st.polyline.encodedPolyline) || '');
          if (p.length < 2) return;
          if (!pts.length) pts.push(p[0]);          // each step starts where the previous one ended
          var ni = st.navigationInstruction || {}, gm = GMAN[ni.maneuver] || ['continue', 'straight'];
          if (ni.maneuver && ni.maneuver !== 'DEPART' && ni.maneuver !== 'NAME_CHANGE')
            steps.push({ idx: pts.length - 1, type: gm[0], mod: gm[1], name: '', text: ni.instructions || '', lanes: [], cls: [], leg: li });
          var prev = pts[pts.length - 1], d = [], tot = 0;
          for (var j = 1; j < p.length; j++) { var x = DN.hav(prev, p[j]); d.push(x); tot += x; prev = p[j]; pts.push(p[j]); }
          var km = (st.distanceMeters || 0) / 1000, smin = parseFloat(st.staticDuration || '0') / 60;
          d.forEach(function (x) {
            var f = tot > 0 ? x / tot : 1 / d.length;
            seg.push({ km: km ? km * f : x, smin: smin * f, min: smin * f * traffic });
          });
        });
        legEnds.push(pts.length - 1);
        steps.push({ idx: pts.length - 1, type: 'arrive', mod: '', name: '', lanes: [], cls: [], leg: li, final: li === nLegs - 1 });
      });
      if (pts.length < 2) throw new Error('Google: empty route');
      return { pts: pts, seg: seg, legEnds: legEnds, provider: 'Google · live traffic', steps: steps };
    });
  }

  function route(wps) {
    if (useGoogle('route')) {
      return googleRoute(wps).catch(function (e) {
        console.warn(e); DN.toast('Google routing failed — using OSRM (' + String(e.message).slice(0, 60) + ')');
        return osrmRoute(wps);
      });
    }
    return osrmRoute(wps);
  }
  DN.route = route;

  // ---------------- search ----------------
  function placeFromPhoton(f) {
    var p = f.properties || {}, c = f.geometry.coordinates;
    var line1 = p.name || [p.street, p.housenumber].filter(Boolean).join(' ') || p.city || 'Place';
    var addr = [p.name ? [p.street, p.housenumber].filter(Boolean).join(' ') : '', p.district, p.city, p.state]
      .filter(function (x, i, a) { return x && a.indexOf(x) === i && x !== line1; }).join(', ');
    return { name: line1, addr: addr, lat: c[1], lng: c[0], kind: p.osm_value || '' };
  }
  function photonSearch(q, near) {
    var url = 'https://photon.komoot.io/api/?q=' + encodeURIComponent(q) + '&limit=8';
    if (near) url += '&lat=' + near[0].toFixed(5) + '&lon=' + near[1].toFixed(5);
    return DN.fetchJson(url, {}, 12000).then(function (j) { return (j.features || []).map(placeFromPhoton); });
  }
  function googleSearch(q, near) {
    var body = { textQuery: q, maxResultCount: 8, languageCode: S().voiceLang === 'th' ? 'th' : 'en' };
    gCount('search');
    if (near) body.locationBias = { circle: { center: { latitude: near[0], longitude: near[1] }, radius: 50000 } };
    return DN.fetchJson('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST', body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': S().gKey,
        'X-Goog-FieldMask': 'places.displayName,places.formattedAddress,places.location' }
    }, 12000).then(function (j) {
      return (j.places || []).map(function (p) {
        return { name: (p.displayName && p.displayName.text) || p.formattedAddress, addr: p.formattedAddress || '',
          lat: p.location.latitude, lng: p.location.longitude };
      });
    });
  }
  function search(q) {
    var near = DN.carLL || [map.getCenter().lat, map.getCenter().lng];
    var m = q.match(/^\s*(-?\d{1,2}\.\d+)\s*[, ]\s*(-?\d{1,3}\.\d+)\s*$/);
    if (m) return Promise.resolve([{ name: 'Coordinates', addr: m[1] + ', ' + m[2], lat: +m[1], lng: +m[2] }]);
    if (useGoogle('search')) {
      return googleSearch(q, near).catch(function (e) {
        console.warn(e); DN.toast('Google search failed — using Photon');
        return photonSearch(q, near);
      });
    }
    return photonSearch(q, near);
  }
  function reverse(ll) {
    return DN.fetchJson('https://photon.komoot.io/reverse?lat=' + ll.lat.toFixed(6) + '&lon=' + ll.lng.toFixed(6), {}, 8000)
      .then(function (j) { return j.features && j.features.length ? placeFromPhoton(j.features[0]) : null; })
      .catch(function () { return null; });
  }

  // recents / favourites
  function key(p) { return p.lat.toFixed(4) + ',' + p.lng.toFixed(4); }
  function favs() { return DN.ls.get('favs', []); }
  function isFav(p) { return favs().some(function (f) { return key(f) === key(p); }); }
  function toggleFav(p) {
    var a = favs(), k = key(p), had = a.some(function (f) { return key(f) === k; });
    a = a.filter(function (f) { return key(f) !== k; });
    if (!had) a.unshift({ name: p.name, addr: p.addr, lat: p.lat, lng: p.lng });
    DN.ls.set('favs', a.slice(0, 30));
    return !had;
  }
  function addRecent(p) {
    var a = DN.ls.get('recents', []).filter(function (f) { return key(f) !== key(p); });
    a.unshift({ name: p.name, addr: p.addr, lat: p.lat, lng: p.lng });
    DN.ls.set('recents', a.slice(0, 12));
  }

  // ---------------- search UI ----------------
  var qEl = $('#q'), resEl = $('#results'), seq = 0;
  function distTxt(p) { return DN.carLL ? fmt(DN.hav(DN.carLL, [p.lat, p.lng]), 0) + ' km' : ''; }
  function renderPlaces(list, title) {
    if (!list.length) { resEl.innerHTML = title ? '' : '<div class="muted small" style="padding:0.5rem">No results</div>'; return; }
    resEl.innerHTML = (title ? '<h4>' + title + '</h4>' : '') + list.map(function (p, i) {
      return '<div class="item" data-i="' + i + '"><div class="ic">' + (isFav(p) ? '★' : '📍') + '</div>' +
        '<div class="grow"><div class="t1">' + esc(p.name) + '</div><div class="t2">' + esc([distTxt(p), p.addr].filter(Boolean).join(' · ')) + '</div></div>' +
        '<button class="star' + (isFav(p) ? ' on' : '') + '" data-star="' + i + '">' + (isFav(p) ? '★' : '☆') + '</button></div>';
    }).join('');
    DN.$$('.item', resEl).forEach(function (el) {
      el.addEventListener('click', function (e) {
        var st = e.target.getAttribute('data-star');
        if (st != null) { e.stopPropagation(); toggleFav(list[+st]); renderPlaces(list, title); return; }
        var p = list[+el.getAttribute('data-i')];
        qEl.blur(); setDest(p);
      });
    });
  }
  function showSuggestions() {
    var f = favs(), r = DN.ls.get('recents', []).filter(function (x) { return !isFav(x); });
    var list = f.concat(r).slice(0, 12);
    if (!list.length) { resEl.innerHTML = '<div class="muted small" style="padding:0.3rem 0.5rem">Search a place, paste "lat, lng", or long-press the map.</div>'; return; }
    renderPlaces(list, f.length ? 'Favourites & recent' : 'Recent');
  }
  var doSearch = DN.debounce(function () {
    var q = qEl.value.trim(), my = ++seq;
    if (q.length < (useGoogle('search') ? 3 : 2)) { showSuggestions(); return; }
    resEl.innerHTML = '<div class="muted" style="padding:0.5rem"><span class="spinner"></span>Searching…</div>';
    search(q).then(function (list) { if (my === seq) renderPlaces(list); }, function (e) {
      if (my === seq) resEl.innerHTML = '<div class="warnbox">Search failed — check the internet connection. (' + esc(e.message) + ')</div>';
    });
  }, 380);
  var doSearchSlow = DN.debounce(function () { doSearch(); }, 500);   // Google bills per call: wait for a pause in typing
  qEl.addEventListener('input', function () { $('#qclear').classList.toggle('hidden', !qEl.value); if (useGoogle('search')) doSearchSlow(); else doSearch(); });
  qEl.addEventListener('keydown', function (e) { if (e.keyCode === 13) { qEl.blur(); doSearch(); } });
  qEl.addEventListener('focus', function () { if (!qEl.value) showSuggestions(); DN.follow(false); });
  $('#qclear').addEventListener('click', function () { qEl.value = ''; $('#qclear').classList.add('hidden'); showSuggestions(); qEl.focus(); });

  DN.onLongPress = function (ll) {
    var p = { name: 'Dropped pin', addr: ll.lat.toFixed(5) + ', ' + ll.lng.toFixed(5), lat: ll.lat, lng: ll.lng };
    DN.showTab('route');
    setDest(p);
    reverse(ll).then(function (r) {
      if (r && DN.dest && DN.dest.lat === p.lat) { DN.dest.name = r.name; DN.dest.addr = r.addr; renderPlan(); }
    });
  };

  // =====================================================================
  // Chargers (Overpass)
  // =====================================================================
  var OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
  function overpass(q) {
    var i = 0;
    function attempt() {
      return DN.fetchJson(OVERPASS[i], { method: 'POST', body: 'data=' + encodeURIComponent(q),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }, 30000)
        .catch(function (e) { if (++i < OVERPASS.length) return attempt(); throw e; });
    }
    return attempt();
  }
  function kwOf(v) {
    var best = 0;
    String(v).split(/[;,]/).forEach(function (x) {
      var m = x.match(/([\d.]+)\s*(k?W)?/i);
      if (!m) return;
      var n = parseFloat(m[1]);
      if (m[2] && m[2].toLowerCase() === 'w' || n > 1000) n /= 1000;
      if (n > best && n < 1000) best = n;
    });
    return best;
  }
  function parseCharger(el) {
    var t = el.tags || {}, lat = el.lat != null ? el.lat : (el.center && el.center.lat), lng = el.lon != null ? el.lon : (el.center && el.center.lon);
    if (lat == null) return null;
    var kw = 0;
    // a socket exists when its count tag (e.g. socket:type2_combo=2) is present and not "no"/"0";
    // only if the count tag is missing does an :output tag alone count as evidence of the socket
    function sock(names) {
      return names.some(function (n) {
        var v = t['socket:' + n];
        if (v !== undefined) return v !== 'no' && v !== '0';
        return t['socket:' + n + ':output'] !== undefined;
      });
    }
    Object.keys(t).forEach(function (k) { if (/output$/.test(k) || k === 'maxpower') kw = Math.max(kw, kwOf(t[k])); });
    var ccs = sock(['type2_combo', 'ccs', 'type2_cable_combo']), type2 = sock(['type2', 'type2_cable']), chademo = sock(['chademo']);
    // the kW for a CCS2 charger is its CCS2 output when tagged (an AC socket's output shouldn't count)
    if (ccs) { var ck = kwOf(t['socket:type2_combo:output'] || t['socket:ccs:output'] || ''); if (ck) kw = ck; }
    else {   // no CCS socket: ignore CCS output tags when working out the power
      kw = 0;
      Object.keys(t).forEach(function (k) { if ((/output$/.test(k) || k === 'maxpower') && !/type2_combo|ccs/.test(k)) kw = Math.max(kw, kwOf(t[k])); });
    }
    var dc = ccs || (!type2 && !chademo && kw >= 30);
    var sockets = [ccs ? 'CCS2' : '', type2 ? 'Type 2' : '', chademo ? 'CHAdeMO' : ''].filter(Boolean).join(' · ') || 'sockets unknown';
    return { id: el.type + el.id, lat: lat, lng: lng, dc: dc, kw: kw || (dc ? 0 : 7), kwKnown: kw > 0, sockets: sockets,
      name: t.name || t.brand || t.operator || t.network || 'Charging station',
      operator: t.operator || t.network || t.brand || '', capacity: t.capacity || '', hours: t.opening_hours || '' };
  }
  function chargersAround(pts, radius) {
    var coords = pts.map(function (p) { return p[0].toFixed(5) + ',' + p[1].toFixed(5); }).join(',');
    var q = '[out:json][timeout:30];nwr["amenity"="charging_station"](around:' + radius + ',' + coords + ');out center tags;';
    return overpass(q).then(function (j) {
      var seen = {};
      return (j.elements || []).map(parseCharger).filter(function (c) { if (!c || seen[c.id]) return false; seen[c.id] = 1; return true; });
    });
  }
  // ---------------- Google EV chargers (Places API (New): live connector availability where Google has it) ----------------
  var GCONN = { EV_CONNECTOR_TYPE_CCS_COMBO_2: 'CCS2', EV_CONNECTOR_TYPE_CCS_COMBO_1: 'CCS1', EV_CONNECTOR_TYPE_CHADEMO: 'CHAdeMO',
    EV_CONNECTOR_TYPE_TYPE_2: 'Type 2', EV_CONNECTOR_TYPE_J1772: 'J1772', EV_CONNECTOR_TYPE_GB_T: 'GB/T', EV_CONNECTOR_TYPE_TESLA: 'Tesla',
    EV_CONNECTOR_TYPE_UNSPECIFIED_WALL_OUTLET: 'Wall outlet', EV_CONNECTOR_TYPE_OTHER: 'Other' };
  var GFIELDS = 'places.id,places.displayName,places.location,places.formattedAddress,places.evChargeOptions,places.businessStatus';
  function encodePolyline(pts) {
    var out = '', pLat = 0, pLng = 0;
    function enc(v) { v = v < 0 ? ~(v << 1) : (v << 1); var s2 = ''; while (v >= 0x20) { s2 += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; } return s2 + String.fromCharCode(v + 63); }
    pts.forEach(function (p) {
      var la = Math.round(p[0] * 1e5), ln = Math.round(p[1] * 1e5);
      out += enc(la - pLat) + enc(ln - pLng); pLat = la; pLng = ln;
    });
    return out;
  }
  DN.encodePolyline = encodePolyline;
  function gCharger(p) {
    var ev = p.evChargeOptions || {}, ag = ev.connectorAggregation || [];
    var ccs = ag.filter(function (a) { return a.type === 'EV_CONNECTOR_TYPE_CCS_COMBO_2'; });
    var pool = ccs.length ? ccs : ag;
    var kw = pool.reduce(function (m, a) { return Math.max(m, a.maxChargeRateKw || 0); }, 0);
    var hasAvail = ccs.some(function (a) { return a.availableCount != null; });
    return { id: 'g' + p.id, lat: p.location.latitude, lng: p.location.longitude, dc: ccs.length > 0 || kw >= 30, kw: kw || 7, kwKnown: kw > 0,
      sockets: ag.map(function (a) { return (GCONN[a.type] || 'Other') + (a.count ? ' ×' + a.count : ''); }).join(' · ') || 'sockets unknown',
      name: (p.displayName && p.displayName.text) || 'Charging station', operator: String(p.formattedAddress || '').split(',')[0],
      capacity: ev.connectorCount || '', hours: p.businessStatus && p.businessStatus !== 'OPERATIONAL' ? p.businessStatus.toLowerCase().replace(/_/g, ' ') : '',
      avail: hasAvail ? ccs.reduce(function (n, a) { return n + (a.availableCount || 0); }, 0) : null,
      total: ccs.reduce(function (n, a) { return n + (a.count || 0); }, 0), src: 'Google' };
  }
  function gPost(path, body) {
    gCount('chargers');
    return DN.fetchJson('https://places.googleapis.com/v1/places:' + path, { method: 'POST', body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': S().gKey, 'X-Goog-FieldMask': GFIELDS } }, 20000)
      .then(function (j) { return (j.places || []).filter(function (p) { return p.location; }).map(gCharger); });
  }
  function googleChargersAlong(P) {
    return gPost('searchText', { textQuery: 'EV charging station', includedType: 'electric_vehicle_charging_station', pageSize: 20,
      evOptions: { connectorTypes: ['EV_CONNECTOR_TYPE_CCS_COMBO_2'] },
      searchAlongRouteParameters: { polyline: { encodedPolyline: encodePolyline(samplePts(P, 1)) } } });
  }
  function googleChargersNear(c) {
    return gPost('searchNearby', { includedTypes: ['electric_vehicle_charging_station'], maxResultCount: 20,
      locationRestriction: { circle: { center: { latitude: c[0], longitude: c[1] }, radius: 15000 } } });
  }
  /** Google first (it has live availability); OpenStreetMap fills in what Google didn't return. */
  function merged(gp, op) {
    var gErr = null, oErr = null;
    return Promise.all([gp.catch(function (e) { gErr = e; return []; }), op.catch(function (e) { oErr = e; return []; })]).then(function (r) {
      if (gErr) DN.toast('Google chargers: ' + gErr.message.slice(0, 100) + ' — using OpenStreetMap', 6000);
      if (!r[0].length && !r[1].length && (gErr || oErr)) throw (oErr || gErr);
      var out = r[0].slice();
      r[1].forEach(function (o) { if (!out.some(function (g) { return DN.hav([g.lat, g.lng], [o.lat, o.lng]) < 0.12; })) out.push(o); });
      return out;
    });
  }
  function chargersOnRoute(P) {
    return merged(useGoogle('chargers') ? googleChargersAlong(P) : Promise.resolve([]), chargersAround(samplePts(P, 3), 1500));
  }
  DN.chargersNear = function (c) { return chargersNear(c); };
  function chargersNear(c) {
    return merged(useGoogle('chargers') ? googleChargersNear(c) : Promise.resolve([]), chargersAround([c], 15000));
  }
  function availTxt(c) {
    return c.avail != null && c.total ? (c.avail ? '🟢 ' : '🔴 ') + c.avail + ' of ' + c.total + ' CCS2 free now' : '';
  }

  /** Route points every ~3 km. */
  function samplePts(P, everyKm) {
    var out = [P.pts[0]], last = 0;
    for (var i = 1; i < P.pts.length; i++) if (P.cumKm[i] - last >= everyKm) { out.push(P.pts[i]); last = P.cumKm[i]; }
    out.push(P.pts[P.pts.length - 1]);
    return out;
  }
  /** Nearest route point for each charger (km off route + index). */
  function snap(P, chargers) {
    chargers.forEach(function (c) {
      var best = 0, bd = 1e9, lat0 = Math.cos(c.lat * Math.PI / 180);
      for (var i = 0; i < P.pts.length; i++) {
        var dy = P.pts[i][0] - c.lat, dx = (P.pts[i][1] - c.lng) * lat0, d = dy * dy + dx * dx;
        if (d < bd) { bd = d; best = i; }
      }
      c.idx = best; c.off = Math.sqrt(bd) * 111.2;
    });
    return chargers;
  }

  /** Greedy: from the current point, the last reachable (≥ arriveMin) DC charger; repeat up to 4 stops. */
  function chooseStops(P, chargers, startSoc) {
    var s = S(), cap = s.capacity, n = P.pts.length, stops = [], warn = '';
    var curIdx = 0, curSoc = startSoc;
    var cands = chargers.filter(function (c) { return c.off <= 2; });
    for (var k = 0; k < 4; k++) {
      var arrDest = curSoc - (P.totKwh - P.cumKwh[curIdx]) / cap * 100;
      if (arrDest >= s.reserve) break;
      var reach = cands.filter(function (c) {
        if (c.idx <= curIdx || P.cumKm[c.idx] - P.cumKm[curIdx] < 5 || c.idx >= n - 2) return false;
        c.arr = curSoc - ((P.cumKwh[c.idx] - P.cumKwh[curIdx]) + c.off * 2 * 0.13) / cap * 100;
        return c.arr >= s.arriveMin;
      });
      var dc = reach.filter(function (c) { return c.dc; });
      var pool = dc.length ? dc : reach;
      if (!pool.length) { warn = 'No charger reachable with ≥ ' + s.arriveMin + '% left. Charge before leaving or add a stop by hand.'; break; }
      var far = Math.max.apply(null, pool.map(function (c) { return P.cumKm[c.idx]; }));
      // among chargers within 10 km of the furthest reachable one, take the most powerful
      var pick = pool.filter(function (c) { return P.cumKm[c.idx] >= far - 10; })
        .sort(function (a, b) { return (b.kw || 40) - (a.kw || 40) || b.idx - a.idx; })[0];
      if (!dc.length) warn = 'No DC fast charger in range — using an AC charger (slow).';
      var target = targetFor((P.totKwh - P.cumKwh[pick.idx]) / cap * 100, pick.arr);
      stops.push(pick);
      curIdx = pick.idx; curSoc = target;
    }
    var finalArr = curSoc - (P.totKwh - P.cumKwh[curIdx]) / cap * 100;
    if (!warn && finalArr < s.reserve) warn = 'Even with ' + stops.length + ' stops you arrive below your reserve.';
    return { stops: stops, warn: warn };
  }

  // =====================================================================
  // Plan state + drawing
  // =====================================================================
  var layers = DN.L.layerGroup().addTo(map), chgLayer = DN.L.layerGroup().addTo(map), nearLayer = DN.L.layerGroup().addTo(map);
  DN.dest = null; DN.plan = null;
  var manualStops = [], planSeq = 0, routeChargers = null;

  function setDest(p) {
    DN.dest = p; manualStops = []; routeChargers = null;
    addRecent(p);
    qEl.value = ''; $('#qclear').classList.add('hidden'); resEl.innerHTML = '';
    DN.backStack.push(clearPlan);
    plan();
  }
  DN.setDest = setDest;

  DN.clearPlan = function () { DN.backStack = DN.backStack.filter(function (f) { return f !== clearPlan; }); clearPlan(); };
  function clearPlan() {
    DN.dest = null; DN.plan = null; manualStops = []; routeChargers = null;
    layers.clearLayers(); chgLayer.clearLayers();
    $('#plan').innerHTML = ''; DN.live = null;
    if (DN.onPlanCleared) DN.onPlanCleared();
    showSuggestions();
  }

  function startPoint() {
    if (DN.carLL) return DN.carLL;
    var c = map.getCenter();
    DN.toast('No GPS fix yet — planning from the map centre');
    return [c.lat, c.lng];
  }

  /** opts.from: start point; opts.fixed: stops to keep (after an automatic re-route). */
  function plan(opts) {
    opts = opts || {};
    var dest = DN.dest; if (!dest) return Promise.resolve();
    var my = ++planSeq, from = opts.from || startPoint(), soc = DN.socNow().soc;
    var fixed = opts.fixed || manualStops;
    var D = [dest.lat, dest.lng];
    // a start thousands of km away is almost always a wrong GPS position (e.g. the emulator's default in California)
    var away = DN.hav(from, D);
    if (away > 1500 && !opts.farOk) {
      $('#plan').innerHTML = '<div class="card"><div class="warnbox">Your current position is ' + Math.round(away).toLocaleString() + ' km from <b>' +
        esc(dest.name) + '</b> (' + from[0].toFixed(3) + ', ' + from[1].toFixed(3) + '). Is the GPS position right? ' +
        'In the Android emulator, set it under ⋯ → Location.</div><div class="btns"><button class="btn" id="p-far">Plan anyway</button>' +
        '<button class="btn" id="p-clear">Clear</button></div></div>';
      $('#p-far').onclick = function () { plan(Object.assign({}, opts, { farOk: true })); };
      $('#p-clear').onclick = clearPlan;
      return Promise.resolve();
    }
    $('#plan').innerHTML = '<div class="card"><span class="spinner"></span>Planning route to <b>' + esc(dest.name) + '</b>…</div>';
    var warn = '';
    var p = route([from].concat(fixed.map(function (c) { return [c.lat, c.lng]; }), [D])).then(function (R) {
      if (my !== planSeq) return null;
      var P = profile(R);
      var stops = fixed.slice();
      if (fixed.length) return { P: P, stops: stops };
      var arr = soc - P.totKwh / S().capacity * 100;
      if (arr >= S().reserve) return { P: P, stops: [] };
      $('#plan').innerHTML = '<div class="card"><span class="spinner"></span>Arrival ≈ ' + Math.round(arr) + '% — finding chargers on the route…</div>';
      return chargersOnRoute(P).then(function (list) {
        routeChargers = snap(P, list);
        var pick = chooseStops(P, routeChargers, soc);
        warn = pick.warn;
        if (!pick.stops.length) return { P: P, stops: [] };
        return route([from].concat(pick.stops.map(function (c) { return [c.lat, c.lng]; }), [D])).then(function (R2) {
          return { P: profile(R2), stops: pick.stops.map(function (c) { return Object.assign({}, c); }) };
        });
      }, function (e) {
        warn = 'Could not load chargers (' + e.message + ').';
        return { P: P, stops: [] };
      });
    });
    return p.then(function (res) {
      if (!res || my !== planSeq) return;
      var arrive = simulate(res.P, soc, res.stops);
      DN.plan = { id: my, P: res.P, stops: res.stops, startSoc: soc, socSrc: DN.socNow().src, arrive: arrive, warn: warn,
        manual: manualStops.length > 0, from: from, made: Date.now() };
      live.reset();
      if (routeChargers) snap(res.P, routeChargers);
      draw(!opts.quiet);
      renderPlan();
      if (DN.onPlan) DN.onPlan(opts.quiet);
    }, function (e) {
      if (my !== planSeq) return;
      $('#plan').innerHTML = '<div class="card"><div class="warnbox">Routing failed: ' + esc(e.message) + '</div>' +
        '<div class="btns"><button class="btn primary" id="p-retry">Retry</button><button class="btn" id="p-clear">Clear</button></div></div>';
      $('#p-retry').onclick = function () { plan(opts); };
      $('#p-clear').onclick = clearPlan;
    });
  }
  DN.replan = plan;

  function socBand(s) { return s >= 40 ? 0 : s >= 20 ? 1 : s >= 10 ? 2 : 3; }
  var BAND_COL = ['#34d07b', '#f3c341', '#ff9b3d', '#ff5a5f'];

  function draw(fit) {
    var pl = DN.plan, P = pl.P;
    layers.clearLayers(); chgLayer.clearLayers();
    DN.L.polyline(P.pts, { color: '#000', weight: 11, opacity: 0.45, interactive: false }).addTo(layers);
    // colour the line by predicted SOC
    var start = 0, band = socBand(P.soc[0]);
    for (var i = 1; i < P.pts.length; i++) {
      var b = socBand(P.soc[i]);
      if (b !== band || i === P.pts.length - 1) {
        DN.L.polyline(P.pts.slice(start, i + 1), { color: BAND_COL[band], weight: 6.5, opacity: 0.95, interactive: false }).addTo(layers);
        start = i; band = b;
      }
    }
    DN.L.marker([DN.dest.lat, DN.dest.lng], { icon: DN.L.divIcon({ className: '', html: '<div class="pin"></div>', iconSize: [22, 22], iconAnchor: [11, 22] }) })
      .addTo(layers);
    // all chargers found along the route (small), chosen stops (big, labelled)
    var stopIds = {}; pl.stops.forEach(function (s) { stopIds[s.id] = 1; });
    (routeChargers || []).forEach(function (c) { if (!stopIds[c.id] && c.off <= 2) chargerMarker(c, false).addTo(chgLayer); });
    pl.stops.forEach(function (s, i) { chargerMarker(s, true, i).addTo(chgLayer); });
    if (fit) { DN.follow(false); map.fitBounds(DN.L.latLngBounds(P.pts), DN.fitOpts()); }
  }

  function chargerMarker(c, isStop, i) {
    var size = isStop ? 34 : 26;
    var html = '<div class="chg ' + (c.dc ? 'dc ' : '') + (isStop ? 'stopm' : '') + '">' + (isStop ? (i + 1) : '⚡') + '</div>' +
      (isStop ? '<span class="chg-label">' + Math.round(c.arrive) + '→' + c.target + '%</span>' : '');
    var m = DN.L.marker([c.lat, c.lng], { icon: DN.L.divIcon({ className: '', html: html, iconSize: [size, size], iconAnchor: [size / 2, size / 2] }),
      zIndexOffset: isStop ? 500 : 0 });
    m.bindPopup(function () { return chargerPopup(c); }, { autoPanPaddingTopLeft: [DN.$('#panel').offsetWidth + 20, 20] });
    return m;
  }

  function chargerPopup(c) {
    var el = document.createElement('div');
    var isStop = DN.plan && DN.plan.stops.some(function (s) { return s.id === c.id; });
    var dist = DN.carLL ? fmt(DN.hav(DN.carLL, [c.lat, c.lng]), 1) + ' km away' : '';
    el.innerHTML = '<b>' + esc(c.name) + '</b><div class="muted small">' + esc([c.operator, c.hours].filter(Boolean).join(' · ')) + '</div>' +
      '<div style="margin-top:0.4rem">' + (c.dc ? '⚡ DC ' : 'AC ') + (c.kwKnown ? Math.round(c.kw) + ' kW' : 'power unknown') +
      ' · ' + esc(c.sockets) + (c.capacity ? ' · ' + esc(c.capacity) + ' bays' : '') + '</div>' +
      (availTxt(c) ? '<div>' + availTxt(c) + '</div>' : '') +
      '<div class="muted small">Source: ' + (c.src || 'OpenStreetMap') + '</div>' +
      '<div class="muted small">' + [dist, ok(c.off) && DN.plan ? fmt(c.off, 1) + ' km off route' : ''].filter(Boolean).join(' · ') + '</div>' +
      (isStop && ok(c.arrive) ? '<div style="margin-top:0.3rem">Arrive ' + Math.round(c.arrive) + '% → charge to ' + c.target + '% · ~' + Math.round(c.min) + ' min</div>' : '') +
      '<div class="btns">' + (DN.dest ? '<button class="btn primary" data-a="stop">' + (isStop ? 'Remove stop' : 'Add as stop') + '</button>' : '') +
      '<button class="btn" data-a="go">Go here</button></div>';
    el.addEventListener('click', function (e) {
      var a = e.target.getAttribute('data-a'); if (!a) return;
      map.closePopup();
      if (a === 'go') { setDest({ name: c.name, addr: (c.dc ? 'DC ' : 'AC ') + (c.kwKnown ? Math.round(c.kw) + ' kW' : ''), lat: c.lat, lng: c.lng }); return; }
      var cur = DN.plan ? DN.plan.stops.slice() : [];
      if (isStop) cur = cur.filter(function (s) { return s.id !== c.id; });
      else {
        cur.push(c);
        if (DN.plan) snap(DN.plan.P, cur);
        cur.sort(function (a2, b2) { return a2.idx - b2.idx; });
      }
      manualStops = cur.map(function (s) { var o = Object.assign({}, s); delete o.arrive; delete o.target; return o; });
      plan();
    });
    return el;
  }

  // ---------------- plan panel ----------------
  function spark(P, stops) {
    var w = 320, h = 70, n = P.pts.length, step = Math.max(1, Math.floor(n / 160)), pts = [];
    for (var i = 0; i < n; i += step) pts.push([P.cumKm[i], P.soc[i]]);
    pts.push([P.cumKm[n - 1], P.soc[n - 1]]);
    var maxS = Math.max(100, Math.max.apply(null, pts.map(function (p) { return p[1]; })));
    var x = function (km) { return km / Math.max(P.totKm, 0.01) * w; }, y = function (s) { return h - 4 - DN.clamp(s, 0, maxS) / maxS * (h - 10); };
    var line = pts.map(function (p, i) { return (i ? 'L' : 'M') + x(p[0]).toFixed(1) + ' ' + y(p[1]).toFixed(1); }).join(' ');
    var res = S().reserve;
    // stop markers as short vertical ticks (circles would stretch: the SVG scales non-uniformly)
    var marks = stops.map(function (s) { var X = x(s.km).toFixed(1); return '<line x1="' + X + '" x2="' + X + '" y1="' + (y(s.target) - 5).toFixed(1) + '" y2="' + (y(s.target) + 5).toFixed(1) + '" stroke="var(--warn)" stroke-width="4" stroke-linecap="round" vector-effect="non-scaling-stroke"/>'; }).join('');
    return '<svg class="spark" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none">' +
      '<line x1="0" x2="' + w + '" y1="' + y(res) + '" y2="' + y(res) + '" stroke="var(--orange)" stroke-dasharray="4 4" stroke-width="1" vector-effect="non-scaling-stroke"/>' +
      '<path d="' + line + ' L' + w + ' ' + h + ' L0 ' + h + ' Z" fill="var(--accent)" opacity="0.12"/>' +
      '<path d="' + line + '" fill="none" stroke="var(--accent)" stroke-width="2" vector-effect="non-scaling-stroke"/>' + marks + '</svg>' +
      '<div class="row between small muted"><span>0 km</span><span>battery % along the route · dashed = reserve ' + res + '%</span><span>' + fmt(P.totKm, 0) + ' km</span></div>';
  }

  function renderPlan() {
    var pl = DN.plan, d = DN.dest, el = $('#plan');
    if (!d) { el.innerHTML = ''; return; }
    if (!pl) return;
    var P = pl.P, chMin = pl.stops.reduce(function (s, x) { return s + (x.min || 0); }, 0);
    var chCost = pl.stops.reduce(function (s, x) { return s + (x.cost || 0); }, 0);
    var tripCost = P.totKwh * S().priceHome;
    var socInput = pl.socSrc === 'manual'
      ? '<div class="row" style="margin-top:0.5rem"><span class="grow small muted">No car data — battery now (%)</span>' +
        '<input id="p-soc" type="number" min="1" max="100" style="width:6rem" value="' + Math.round(pl.startSoc) + '"></div>' : '';
    var html = '<div class="card plan-head">' +
      '<div class="row"><div class="grow"><div class="dest">' + esc(d.name) + '</div><div class="small muted">' + esc(d.addr || '') + '</div></div>' +
      '<button class="star item' + (isFav(d) ? ' on' : '') + '" id="p-fav" style="font-size:1.5rem;width:3rem;border:0">' + (isFav(d) ? '★' : '☆') + '</button></div>' +
      '<div class="row" style="margin-top:0.6rem"><div class="grow"><div class="small muted">Arrive with</div>' +
      '<div class="arrive ' + DN.socClass(pl.arrive) + '">' + Math.round(pl.arrive) + '%</div></div>' +
      '<div style="text-align:right" class="small muted">Leave with ' + Math.round(pl.startSoc) + '% (' + pl.socSrc + ')<br>' +
      fmt(P.totKwh, 1) + ' kWh · ' + fmt(P.totKwh / P.totKm * 100, 1) + ' kWh/100km</div></div>' +
      '<div class="kpis"><div class="kpi"><div class="v num">' + fmt(P.totKm, 0) + '</div><div class="l">km</div></div>' +
      '<div class="kpi"><div class="v num">' + DN.fmtDur(P.totMin) + '</div><div class="l">driving</div></div>' +
      '<div class="kpi"><div class="v num">' + (pl.stops.length ? DN.fmtDur(chMin) : '—') + '</div><div class="l">charging</div></div></div>' +
      spark(P, pl.stops) + socInput +
      (pl.warn ? '<div class="warnbox">' + esc(pl.warn) + '</div>' : '') +
      (pl.arrive < S().reserve && !pl.warn ? '<div class="warnbox">Arrival is below your ' + S().reserve + '% reserve.</div>' : '') +
      '<div class="btns"><button class="btn primary" id="p-start">▶ Start</button>' +
      '<button class="btn" id="p-chg">' + (routeChargers ? 'Chargers ✓' : 'Chargers on route') + '</button>' +
      '<button class="btn" id="p-clear">Clear</button></div>' +
      '<div class="small muted" style="margin-top:0.5rem"><a href="#" id="p-nav" style="color:var(--accent)">Open in Google Maps</a> · Route: ' + esc(P.provider) + ' · model ×' + DN.calib().factor.toFixed(2) +
      ' (calibrated) × style ' + Number(S().style).toFixed(2) + ' · ≈ ฿' + fmt(tripCost, 0) + ' at home rate</div></div>';
    if (pl.stops.length) {
      html += '<div class="card"><div class="row between"><h3>Charging stops</h3>' +
        (pl.manual ? '<button class="btn" id="p-auto">Auto stops</button>' : '<span class="small muted">auto · tap a ⚡ on the map to change</span>') + '</div>' +
        pl.stops.map(function (s, i) {
          return '<div class="stop" data-i="' + i + '"><div class="bolt' + (s.dc ? '' : ' ac') + '">' + (i + 1) + '</div><div class="grow">' +
            '<div><b>' + esc(s.name) + '</b></div><div class="small muted">km ' + fmt(s.km, 0) + ' · ' + (s.dc ? 'DC ' : 'AC ') +
            (s.kwKnown ? Math.round(s.kw) + ' kW' : '? kW') + ' · ' + esc(s.sockets) + (availTxt(s) ? ' · ' + availTxt(s) : '') + '</div>' +
            '<div>Arrive <b class="' + DN.socClass(s.arrive) + '">' + Math.round(s.arrive) + '%</b> → charge to <b>' + s.target + '%</b> · ~' +
            Math.round(s.min) + ' min · ≈ ฿' + fmt(s.cost, 0) + '</div></div></div>';
        }).join('') +
        '<div class="small muted" style="margin-top:0.4rem">Total charging ≈ ' + DN.fmtDur(chMin) + ' · ≈ ฿' + fmt(chCost, 0) + ' at ฿' + S().priceDc + '/kWh</div></div>';
    }
    el.innerHTML = html;
    $('#p-fav').onclick = function () { toggleFav(d); renderPlan(); };
    $('#p-clear').onclick = function () { DN.backStack = DN.backStack.filter(function (f) { return f !== clearPlan; }); clearPlan(); };
    $('#p-nav').onclick = function (e) { e.preventDefault(); navigateNext(); };
    $('#p-start').onclick = function () { if (DN.startDrive) DN.startDrive(); };
    $('#p-chg').onclick = function () {
      if (routeChargers) { map.fitBounds(DN.L.latLngBounds(P.pts), DN.fitOpts()); return; }
      this.innerHTML = '<span class="spinner"></span>Loading';
      chargersOnRoute(P).then(function (list) {
        routeChargers = snap(P, list); draw(false); renderPlan();
        DN.toast(list.length + ' chargers within 1.5 km of the route');
      }, function (e) { DN.toast('Could not load chargers: ' + e.message); renderPlan(); });
    };
    var au = $('#p-auto'); if (au) au.onclick = function () { manualStops = []; plan(); };
    var si = $('#p-soc');
    if (si) si.onchange = function () { var v = DN.clamp(+si.value || 80, 1, 100); DN.save({ manualSoc: v }); plan(); };
    DN.$$('.stop', el).forEach(function (row) {
      row.onclick = function () { var s = pl.stops[+row.getAttribute('data-i')]; map.setView([s.lat, s.lng], 15); };
    });
  }

  DN.navigateNext = function () { navigateNext(); };
  function navigateNext() {
    var pl = DN.plan, t = live.state();
    var next = pl.stops.filter(function (s, i) { return t.leg <= i; })[0];
    var target = next || DN.dest;
    DN.B.openNav(target.lat, target.lng, target.name);
  }

  // =====================================================================
  // Live drive: project GPS onto the route
  // =====================================================================
  var live = (function () {
    var st = { idx: 0, leg: 0, off: 0, offCount: 0, lastReroute: 0, ticks: 0, arrived: false };
    function reset() { st.idx = 0; st.leg = 0; st.off = 0; st.offCount = 0; st.ticks = 0; st.arrived = false; }
    function project(P, ll) {
      var n = P.pts.length, lo = 0, hi = n - 1;
      if (st.ticks++ % 30 !== 0) { lo = Math.max(0, st.idx - 60); hi = Math.min(n - 1, st.idx + 600); }
      var lat0 = Math.cos(ll[0] * Math.PI / 180), best = st.idx, bd = 1e18, bf = 0;
      for (var i = lo; i < hi; i++) {
        var ax = P.pts[i][1] * lat0, ay = P.pts[i][0], bx = P.pts[i + 1][1] * lat0, by = P.pts[i + 1][0];
        var px = ll[1] * lat0, py = ll[0], dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
        var f = L2 > 0 ? DN.clamp(((px - ax) * dx + (py - ay) * dy) / L2, 0, 1) : 0;
        var qx = ax + f * dx - px, qy = ay + f * dy - py, d = qx * qx + qy * qy;
        if (d < bd) { bd = d; best = i; bf = f; }
      }
      st.idx = best; st.off = Math.sqrt(bd) * 111.2;
      var legs = P.legEnds; st.leg = 0;
      while (st.leg < legs.length - 1 && best >= legs[st.leg]) st.leg++;
      return { idx: best, f: bf };
    }
    return { reset: reset, project: project, state: function () { return st; } };
  })();

  /** Live progress along the plan → DN.live (rendered by drive.js / guide.js). */
  DN.hooks.tel.push(function (t) {
    var pl = DN.plan;
    if (!pl || !ok(t.lat)) { DN.live = null; return; }
    var P = pl.P, cap = S().capacity, pr = live.project(P, [t.lat, t.lng]), i = pr.idx;
    var f = pr.f, n = P.pts.length;
    var at = function (arr) { return i < n - 1 ? arr[i] + (arr[i + 1] - arr[i]) * f : arr[n - 1]; };
    var kmDone = at(P.cumKm), remKm = P.totKm - kmDone;
    var st = live.state();
    // live arrival: real SOC now, then the plan's energy for what is left (charging at stops still ahead)
    var soc = DN.socNow().soc, cur = soc, e0 = at(P.cumKwh), remMin = P.totMin - at(P.cumMin), chMin = 0;
    pl.stops.forEach(function (s, k) {
      if (k < st.leg) return;
      var e = P.cumKwh[P.legEnds[k]];
      cur -= (e - e0) / cap * 100; e0 = e;
      var tgt = Math.max(cur, s.target); chMin += chargeMinutes(cur, tgt, s); cur = tgt;
    });
    cur -= (P.totKwh - e0) / cap * 100;
    var moving = (t.speed || 0) > 3 || !!t.moving;
    DN.live = { idx: i, f: f, kmDone: kmDone, remKm: remKm, remMin: remMin + chMin, chMin: chMin,
      eta: Date.now() + (remMin + chMin) * 60e3, arrive: cur, delta: soc - at(P.soc), leg: st.leg, off: st.off,
      nextStop: pl.stops[st.leg] || null, nextStopKm: pl.stops[st.leg] ? P.cumKm[P.legEnds[st.leg]] - kmDone : NaN,
      maxspeed: P.maxspd[Math.min(i, P.maxspd.length - 1)] || 0, moving: moving };

    // automatic re-route: > 300 m off the line for 3 fixes, at most once a minute
    if (st.off > 0.3 && moving) st.offCount++; else st.offCount = 0;
    if (st.offCount >= 3 && Date.now() - st.lastReroute > 60000) {
      st.lastReroute = Date.now(); st.offCount = 0;
      var keep = pl.stops.slice(st.leg).map(function (s) { var o = Object.assign({}, s); delete o.arrive; delete o.target; return o; });
      DN.toast('Off route — re-routing…');
      if (DN.say) DN.say(S().voiceLang === 'th' ? 'กำลังคำนวณเส้นทางใหม่' : 'Rerouting');
      plan({ from: [t.lat, t.lng], fixed: keep, quiet: true });
    }
    if (remKm < 0.15 && !st.arrived) { st.arrived = true; DN.toast('🏁 You have arrived at ' + DN.dest.name + ' with ' + Math.round(soc) + '%'); }
  });

  // =====================================================================
  // Chargers near me
  // =====================================================================
  var nearOn = false;
  $('#f-chargers').addEventListener('click', function () {
    if (nearOn) { nearOn = false; nearLayer.clearLayers(); $('#nearby').innerHTML = ''; this.classList.remove('on'); return; }
    var btn = this, c = DN.carLL || [map.getCenter().lat, map.getCenter().lng];
    btn.classList.add('on'); nearOn = true;
    DN.showTab('route');
    $('#nearby').innerHTML = '<div class="card"><span class="spinner"></span>Looking for chargers within 15 km…</div>';
    chargersNear(c).then(function (list) {
      if (!nearOn) return;
      list.forEach(function (x) { x.d = DN.hav(c, [x.lat, x.lng]); });
      list.sort(function (a, b) { return (b.dc - a.dc) || a.d - b.d; });
      nearLayer.clearLayers();
      list.forEach(function (x) { chargerMarker(x, false).addTo(nearLayer); });
      var top = list.slice(0, 25);
      $('#nearby').innerHTML = '<div class="card"><div class="row between"><h3>Chargers near me</h3><span class="small muted">' + list.length + ' found · DC first</span></div>' +
        (top.length ? top.map(function (x, i) {
          return '<div class="item" data-i="' + i + '"><div class="ic">' + (x.dc ? '⚡' : '🔌') + '</div><div class="grow"><div class="t1">' + esc(x.name) + '</div>' +
            '<div class="t2">' + fmt(x.d, 1) + ' km · ' + (x.dc ? 'DC ' : 'AC ') + (x.kwKnown ? Math.round(x.kw) + ' kW' : '') + ' · ' + esc(x.sockets) +
            (availTxt(x) ? ' · ' + availTxt(x) : '') + '</div></div></div>';
        }).join('') : '<div class="muted">None in OpenStreetMap within 15 km.</div>') + '</div>';
      DN.$$('#nearby .item').forEach(function (row) {
        row.onclick = function () { var x = top[+row.getAttribute('data-i')]; DN.follow(false); map.setView([x.lat, x.lng], 16); };
      });
      if (list.length) { DN.follow(false); map.fitBounds(DN.L.latLngBounds(list.slice(0, 12).map(function (x) { return [x.lat, x.lng]; }).concat([c])), DN.fitOpts()); }
    }, function (e) {
      $('#nearby').innerHTML = '<div class="card"><div class="warnbox">Could not load chargers: ' + esc(e.message) + '</div></div>';
    });
  });

  // re-render the plan when settings change (capacity, reserve, …)
  DN.onSettingsChanged = function () { if (DN.dest && DN.plan) plan({ quiet: true, fixed: DN.plan.manual ? manualStops : undefined }); };
  showSuggestions();
})();
