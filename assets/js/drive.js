/* Dolphin Nav — drive screen: left pane (status, road view, music), turn card + trip card over the map.
   The road view is drawn from map data only (route shape, lane counts, next turn). It never shows other traffic:
   the car's sensors don't share detected objects with apps, and invented cars would be misleading. */
'use strict';
(function () {
  var $ = DN.$, esc = DN.esc, ok = DN.ok, fmt = DN.fmt, map = DN.map, S = function () { return DN.S; };
  DN.driveOn = false;
  var manualOff = false, movingTicks = 0, stillSince = Date.now();

  // ---------------- mode ----------------
  function exitDrive() { setDrive(false); manualOff = true; }
  function setDrive(on) {
    if (on === DN.driveOn) return;
    DN.driveOn = on;
    document.body.classList.toggle('drive', on);
    DN.backStack = DN.backStack.filter(function (f) { return f !== exitDrive; });
    if (on) { DN.backStack.push(exitDrive); DN.follow(true); resize(); }
    else if (map.isGoogle && DN.isFollowing()) map.setCamera({ heading: 0, tilt: 0 });   // parked: flat and north-up again
    if (DN.updateCompass) DN.updateCompass();
    setTimeout(function () { map.invalidateSize(); if (DN.carLL && DN.isFollowing()) DN.centerOn(DN.carLL); }, 50);
    renderTrip();
  }
  DN.setDrive = setDrive;
  DN.startDrive = function () { manualOff = false; setDrive(true); if (DN.announceStart) DN.announceStart(); };
  $('#dp-exit').onclick = exitDrive;
  $('#f-drive').onclick = function () { if (DN.driveOn) exitDrive(); else { manualOff = false; setDrive(true); } };

  // car sits in the lower part of the visible map while driving, to show more road ahead
  var baseOffset = DN.viewOffset;
  DN.viewOffset = function () {
    if (!DN.driveOn) return baseOffset();
    var pane = $('#drivepane'), portrait = innerHeight > innerWidth, mh = map.getSize().y;
    // the visible map is beside (landscape) or below (portrait) the pane; the car sits in its lower part to show the road ahead
    return portrait ? [0, pane.offsetHeight / 2 + (mh - pane.offsetHeight) * 0.18] : [pane.offsetWidth / 2, mh * 0.2];
  };
  var baseFit = DN.fitOpts;
  DN.fitOpts = function () {
    if (!DN.driveOn) return baseFit();
    var pane = $('#drivepane'), portrait = innerHeight > innerWidth;
    var nav = $('#navcard');
    return portrait ? { paddingTopLeft: [30, pane.offsetHeight + nav.offsetHeight + 30], paddingBottomRight: [70, 40] }
      : { paddingTopLeft: [pane.offsetWidth + nav.offsetWidth + 40, 30], paddingBottomRight: [80, 50] };
  };

  // ---------------- status strip ----------------
  function gearLetter() {
    var raw = DN.sig && DN.sig.gearRaw, m = String(S().gearMap || '');
    if (!ok(raw) || !m) return null;
    var out = null;
    m.split(/[,;]/).forEach(function (p) { var kv = p.split('='); if (kv.length === 2 && Number(kv[0]) === raw) out = kv[1].trim().toUpperCase(); });
    return out;
  }
  function renderStatus(t) {
    var g = gearLetter(), ge = $('#dp-gear');
    ge.classList.toggle('hidden', !g);
    if (g) ge.innerHTML = ['P', 'R', 'N', 'D'].map(function (x) { return '<span class="' + (x === g ? 'on' : '') + '">' + x + '</span>'; }).join('');
    var sp = ok(t.speed) ? Math.round(t.speed) : 0;
    $('#dp-speed').textContent = sp;
    var lim = DN.speedLimit ? DN.speedLimit() : 0, le = $('#dp-limit');
    le.classList.toggle('hidden', !lim);
    if (lim) { le.firstChild.textContent = lim; le.classList.toggle('over', sp > lim + 5); }
    var s = DN.socNow();
    $('#dp-soc').textContent = Math.round(s.soc);
    $('#dp-soc').className = 'num ' + DN.socClass(s.soc);
    var bar = $('#dp-batbar'); bar.style.width = DN.clamp(s.soc, 0, 100) + '%'; bar.style.background = DN.socColor(s.soc);
    var range = ok(t.rangeKm) ? t.rangeKm : s.soc / 100 * S().capacity / DN.consNow() * 100;
    $('#dp-range').textContent = Math.round(range) + ' km';
    renderRoadName(t);
  }

  // ---------------- current road name (bottom of the map) ----------------
  var rn = { name: '', at: 0, ll: null, busy: false };
  function renderRoadName(t) {
    var el = $('#roadname'), pl = DN.plan, lv = DN.live, name = '';
    if (pl && lv && pl.P.steps) {
      // the street we're on = the name of the last manoeuvre we've passed
      pl.P.steps.forEach(function (st) { if (st.idx <= lv.idx && (st.name || st.ref)) name = st.name || st.ref; });
    }
    if (!name && ok(t.lat) && !rn.busy && (!rn.ll || (DN.hav(rn.ll, [t.lat, t.lng]) > 0.2 && Date.now() - rn.at > 30000))) {
      rn.busy = true; rn.ll = [t.lat, t.lng]; rn.at = Date.now();
      DN.fetchJson('https://photon.komoot.io/reverse?lat=' + t.lat.toFixed(5) + '&lon=' + t.lng.toFixed(5), {}, 8000).then(function (j) {
        var p = j.features && j.features[0] && j.features[0].properties;
        rn.name = p ? (p.street || p.name || '') + (p.district || p.city ? ' · ' + (p.district || p.city) : '') : '';
        rn.busy = false;
      }, function () { rn.busy = false; });
    }
    name = name || rn.name;
    el.textContent = name;
    el.classList.toggle('hidden', !name);
  }

  // ---------------- trip card ----------------
  function renderTrip() {
    var el = $('#tripcard'), card = $('#navcard'), pl = DN.plan, lv = DN.live;
    card.classList.toggle('hidden', !DN.driveOn);
    if (!DN.driveOn) return;
    var html;
    if (pl && lv) {
      var dcls = lv.delta >= 0 ? 'soc-good' : lv.delta > -5 ? 'soc-warn' : 'soc-bad';
      html = '<div class="trc-row">' +
        '<div><b class="num">' + fmt(lv.remKm, lv.remKm < 10 ? 1 : 0) + ' km</b><span>left</span></div>' +
        '<div><b class="num">' + DN.fmtDur(lv.remMin) + '</b><span>' + (lv.chMin > 1 ? 'incl. ' + Math.round(lv.chMin) + ' min charging' : 'to go') + '</span></div>' +
        '<div><b class="num">' + DN.clock(lv.eta) + '</b><span>arrival</span></div>' +
        '<div><b class="num ' + DN.socClass(lv.arrive) + '">' + Math.round(lv.arrive) + '%</b><span class="' + dcls + '">' +
        (lv.delta >= 0 ? '+' : '') + fmt(lv.delta, 1) + ' vs plan</span></div></div>' +
        '<div class="trc-dest">📍 ' + esc(DN.dest.name) + (lv.nextStop ? ' · ⚡ ' + esc(lv.nextStop.name) + ' in ' + fmt(lv.nextStopKm, 0) + ' km, charge to ' + lv.nextStop.target + '%' : '') + '</div>' +
        '<div class="btns"><button class="btn danger" data-a="end">End trip</button><button class="btn" data-a="voice" title="Voice">' + (S().voiceOn ? '🔊' : '🔇') + '</button>' +
        '<button class="btn" data-a="over">Overview</button><button class="btn" data-a="gmaps">Google Maps</button></div>';
    } else {
      var trip = (DN.t || {}).trip;
      html = '<button class="where" data-a="search">🔍<b>Where to?</b></button>' +
        '<div class="trc-dest">' + (trip && ok(trip.km) ? 'Trip ' + trip.km.toFixed(1) + ' km · ' : '') + fmt(DN.consNow(), 1) + ' kWh/100km recently</div>';
    }
    if (el._html !== html) { el._html = html; el.innerHTML = html; }
  }
  $('#tripcard').addEventListener('click', function (e) {
    var t = e.target; while (t && t !== this && !t.getAttribute('data-a')) t = t.parentNode;
    var a = t && t.getAttribute ? t.getAttribute('data-a') : null; if (!a) return;
    if (a === 'end') { DN.clearPlan(); renderTrip(); }
    if (a === 'voice') { DN.save({ voiceOn: !S().voiceOn }); renderTrip(); }
    if (a === 'over' && DN.plan) { DN.follow(false); map.fitBounds(DN.L.latLngBounds(DN.plan.P.pts), DN.fitOpts()); }
    if (a === 'gmaps') DN.navigateNext();
    if (a === 'search') { exitDrive(); DN.showTab('route'); setTimeout(function () { $('#q').focus(); }, 300); }
  });

  // ---------------- automatic drive mode ----------------
  DN.hooks.tel.push(function (t) {
    var moving = (t.speed || 0) > 8;
    movingTicks = moving ? movingTicks + 1 : 0;
    if (moving || (t.speed || 0) > 2) stillSince = Date.now();
    if (S().autoDrive && !manualOff && !DN.driveOn && movingTicks >= 3) setDrive(true);
    if (Date.now() - stillSince > 180000) { manualOff = false; if (DN.driveOn && !(DN.plan && DN.live && DN.live.remKm > 0.3)) setDrive(false); }
    if (DN.driveOn) { renderStatus(t); renderTrip(); }
    if (DN.driveOn && DN.isFollowing() && DN.carLL && !DN.manualZoom) {   // auto zoom by speed, unless the user zoomed
      var z = (t.speed || 0) > 90 ? 15 : (t.speed || 0) > 50 ? 16 : 17;
      if (Math.abs(DN.zoomNow() - z) > 0.05 && !map._animatingZoom) DN.centerOn(DN.carLL, z);
    }
  });
  DN.onPlan = function (quiet) { renderTrip(); if (!quiet && DN.driveOn && DN.announceStart) DN.announceStart(); };
  DN.onPlanCleared = function () { renderTrip(); };

  // =====================================================================
  // Road view (canvas, pseudo-3D)
  // =====================================================================
  var cv = $('#road'), ctx = cv.getContext('2d'), W = 0, H = 0, dpr = 1;
  function resize() {
    var r = cv.parentNode.getBoundingClientRect();
    dpr = window.devicePixelRatio || 1;
    W = Math.max(10, r.width); H = Math.max(10, r.height);
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    cv.style.width = W + 'px'; cv.style.height = H + 'px';
  }
  window.addEventListener('resize', function () { if (DN.driveOn) resize(); });

  var LANE = 3.5, CAMH = 5.5, CAMBACK = 20, AHEAD = 170;   // virtual camera 5.5 m up, 20 m behind the car
  var travelled = 0, lastFrame = 0, laneX = 0, heading0 = 0;

  /** Route points ahead of the car in car coordinates: x = metres to the right, d = metres ahead. */
  function aheadPoints() {
    var pl = DN.plan, lv = DN.live, t = DN.t || {};
    if (!pl || !lv) return null;
    var P = pl.P, i = lv.idx, n = P.pts.length;
    var lat0 = P.pts[i][0], c = Math.cos(lat0 * Math.PI / 180) * 111320, m = 110540;
    var j = Math.min(n - 1, i + 1);
    // heading of the route here (more stable than GPS heading)
    var k = i; while (k < n - 1 && (P.cumKm[k] - P.cumKm[i]) < 0.015) k++;
    var hx = (P.pts[k][1] - P.pts[i][1]) * c, hy = (P.pts[k][0] - P.pts[i][0]) * m, hl = Math.sqrt(hx * hx + hy * hy) || 1;
    var fx = hx / hl, fy = hy / hl;          // forward unit vector (east, north)
    var px = (P.pts[i][1] + (P.pts[j][1] - P.pts[i][1]) * lv.f), py = (P.pts[i][0] + (P.pts[j][0] - P.pts[i][0]) * lv.f);
    var out = [{ x: 0, d: -3 }, { x: 0, d: 0 }], last = { x: 0, d: 0 }, acc = 0;
    for (var q = i + 1; q < n && acc < AHEAD + 40; q++) {
      var ex = (P.pts[q][1] - px) * c, ny = (P.pts[q][0] - py) * m;
      var d = ex * fx + ny * fy, x = ex * fy - ny * fx;
      acc += Math.sqrt((x - last.x) * (x - last.x) + (d - last.d) * (d - last.d));
      last = { x: x, d: d };
      out.push(last);
    }
    void t;
    return out;
  }

  /** Resample a polyline every `step` metres of length (for smooth edges). */
  function resample(pts, step, maxLen) {
    var out = [pts[0]], acc = 0;
    for (var i = 1; i < pts.length; i++) {
      var a = pts[i - 1], b = pts[i], seg = Math.hypot(b.x - a.x, b.d - a.d);
      if (!seg) continue;
      var t = (step - acc) / seg;
      while (t <= 1) { out.push({ x: a.x + (b.x - a.x) * t, d: a.d + (b.d - a.d) * t }); t += step / seg; }
      acc = (acc + seg) % step;
      if (out.length * step > maxLen) break;
    }
    return out;
  }
  function straightLine(len) { var o = []; for (var d = -3; d <= len; d += 4) o.push({ x: 0, d: d }); return o; }

  function proj(x, d) {
    var z = Math.max(0.6, d + CAMBACK), hor = H * 0.16, f = (H - hor) * (CAMBACK - 2.5) / CAMH;
    return [W / 2 + (x - laneX) * f / z, hor + f * CAMH / z];
  }
  /** Offset a centreline sideways by `off` metres (using local normals). */
  function offsetLine(line, off) {
    return line.map(function (p, i) {
      var a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)];
      var dx = b.x - a.x, dd = b.d - a.d, l = Math.hypot(dx, dd) || 1;
      return { x: p.x + off * dd / l, d: p.d - off * dx / l };
    });
  }
  function band(line, left, right, fill) {
    var L1 = offsetLine(line, left), R1 = offsetLine(line, right);
    ctx.beginPath();
    L1.forEach(function (p, i) { var s = proj(p.x, p.d); if (i) ctx.lineTo(s[0], s[1]); else ctx.moveTo(s[0], s[1]); });
    for (var i = R1.length - 1; i >= 0; i--) { var s = proj(R1[i].x, R1[i].d); ctx.lineTo(s[0], s[1]); }
    ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
  }
  function stroke(line, off, col, width, dash, phase) {
    var pts = offsetLine(line, off);
    ctx.strokeStyle = col; ctx.lineCap = 'butt';
    if (!dash) {
      ctx.beginPath();
      pts.forEach(function (p, i) { var s = proj(p.x, p.d); if (i) ctx.lineTo(s[0], s[1]); else ctx.moveTo(s[0], s[1]); });
      ctx.lineWidth = width; ctx.stroke(); return;
    }
    // dashes 3 m long every 9 m, scrolling with distance travelled; width shrinks with distance
    var acc = 0;
    for (var i = 1; i < pts.length; i++) {
      var a = pts[i - 1], b = pts[i], seg = Math.hypot(b.x - a.x, b.d - a.d);
      var pos = (acc - phase % 9 + 900) % 9;
      if (pos < 3) {
        var s1 = proj(a.x, a.d), s2 = proj(b.x, b.d);
        ctx.beginPath(); ctx.moveTo(s1[0], s1[1]); ctx.lineTo(s2[0], s2[1]);
        ctx.lineWidth = Math.max(1, width * 22 / (a.d + CAMBACK)); ctx.stroke();
      }
      acc += seg;
    }
  }

  function laneInfo() {
    var nx = DN.next, t = DN.t || {};
    var n = (t.speed || 0) > 85 ? 3 : 2, want = null;
    if (nx && nx.step.lanes && nx.step.lanes.length && nx.dist < 1.2) {
      n = nx.step.lanes.length;
      var valid = []; nx.step.lanes.forEach(function (l, i) { if (l.valid) valid.push(i); });
      if (valid.length) want = valid;
    }
    n = DN.clamp(n, 1, 6);
    return { n: n, want: want };
  }

  DN.laneInfo = function () { return laneInfo(); };
  var myLane = 0;
  function draw(now) {
    var dt = lastFrame ? Math.min(0.2, (now - lastFrame) / 1000) : 0; lastFrame = now;
    var t = DN.t || {}, speed = ok(t.speed) ? t.speed : 0, dark = !document.body.classList.contains('light');
    travelled += speed / 3.6 * dt;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var hor = H * 0.16;
    var sky = ctx.createLinearGradient(0, 0, 0, hor);
    sky.addColorStop(0, dark ? '#0b1016' : '#cfdbe8'); sky.addColorStop(1, dark ? '#1b2530' : '#eef3f8');
    ctx.fillStyle = sky; ctx.fillRect(0, 0, W, hor + 1);
    var gr = ctx.createLinearGradient(0, hor, 0, H);
    gr.addColorStop(0, dark ? '#161d25' : '#e3e8ee'); gr.addColorStop(1, dark ? '#10151b' : '#d5dce4');
    ctx.fillStyle = gr; ctx.fillRect(0, hor, W, H - hor);

    var li = laneInfo();
    // pick our lane: middle-left by default (Thailand drives on the left), a valid lane near a turn
    var target = li.n <= 2 ? 0 : Math.floor((li.n - 1) / 2);
    if (li.want) { target = li.want.reduce(function (b, x) { return Math.abs(x - myLane) < Math.abs(b - myLane) ? x : b; }, li.want[0]); }
    myLane = DN.clamp(target, 0, li.n - 1);
    var leftLanes = myLane, rightLanes = li.n - 1 - myLane;
    var road = dark ? '#2b3440' : '#b8c2cd', edge = dark ? '#c9d2dc' : '#ffffff', dash = dark ? '#aeb8c4' : '#ffffff';

    var pts = aheadPoints(), nx = DN.next;
    var routeLine = pts && pts.length > 1 ? resample(pts, 3, AHEAD + 30) : null;
    var main = routeLine || straightLine(AHEAD);
    var side = null, turnD = null;
    var cut = 0;
    if (routeLine && nx && nx.dist < 0.17) {
      // walk along the route (not straight ahead) to the junction: routeLine starts 3 m behind the car
      var along = -3;
      while (cut < routeLine.length - 1 && along < nx.dist * 1000) { along += Math.hypot(routeLine[cut + 1].x - routeLine[cut].x, routeLine[cut + 1].d - routeLine[cut].d); cut++; }
    }
    // at the junction itself (or with too few points before it) just follow the route line
    if (routeLine && nx && nx.dist < 0.17 && nx.dist > 0.01 && cut >= 3 && /left|right|uturn|round/.test(nx.kind) && !/slight/.test(nx.kind)) {
      turnD = nx.dist * 1000;
      // main road keeps going straight past the junction; the route leaves along the side road
      // `cut` is the first point past the corner: the straight-on direction comes from the two points before it
      var j = Math.max(1, cut - 2), base = routeLine.slice(0, j + 1), lp = routeLine[j], pp = routeLine[j - 1];
      var ux = lp.x - pp.x, ud = lp.d - pp.d, ul = Math.hypot(ux, ud) || 1;
      main = base.concat([]);
      for (var e = 3; e < AHEAD - turnD + 20; e += 3) main.push({ x: lp.x + ux / ul * e, d: lp.d + ud / ul * e });
      side = routeLine.slice(j);
    }
    // smooth lane change animation
    laneX += (0 - laneX) * Math.min(1, dt * 3);

    // road surface
    band(main, -LANE * (leftLanes + 0.5) - 0.4, LANE * (rightLanes + 0.5) + 0.4, road);
    // edges and lane dashes
    stroke(main, -LANE * (leftLanes + 0.5), edge, 2.5);
    stroke(main, LANE * (rightLanes + 0.5), edge, 2.5);
    for (var k = -leftLanes; k < rightLanes; k++) stroke(main, LANE * (k + 0.5), dash, 3, true, travelled);
    // side road on top, so its mouth cuts through the main road's edge line
    if (side && side.length > 1) {
      var sideOut = side.slice(Math.min(side.length - 2, Math.ceil(LANE * (rightLanes + leftLanes + 1) / 3)));
      band(side, -6, 6, road);
      stroke(sideOut, -6, edge, 2.5); stroke(sideOut, 6, edge, 2.5); stroke(sideOut, 0, dash, 3, true, travelled);
    }
    // route ribbon
    if (routeLine) {
      ctx.globalAlpha = 0.55;
      band(routeLine.filter(function (p) { return p.d > 2; }), -1.2, 1.2, dark ? '#3ea6ff' : '#0a7fdc');
      ctx.globalAlpha = 1;
    }
    // turn arrow painted on the road before the junction
    if (turnD && turnD > 14) drawRoadArrow(main, Math.max(5, turnD - 28), nx.kind, dark);
    drawCar(dark);
    drawSignals(dark, now);
  }

  function drawRoadArrow(line, d, kind, dark) {
    var p = null; for (var i = 0; i < line.length; i++) if (line[i].d >= d) { p = line[i]; break; }
    if (!p) return;
    var right = /right/.test(kind) && kind !== 'uturn', s = right ? 1 : -1;
    // painted arrow ~9 m long: shaft, then a bend toward the turn
    var poly;
    if (s < 0) poly = [[0.35, 0], [0.35, 6], [-1.6, 6], [-1.6, 5], [-2.8, 7], [-1.6, 9], [-1.6, 8], [-0.35, 8], [-0.35, 0]];
    else poly = [[-0.35, 0], [-0.35, 8], [1.6, 8], [1.6, 9], [2.8, 7], [1.6, 5], [1.6, 6], [0.35, 6], [0.35, 0]];
    poly = poly.map(function (q) { return proj(p.x + q[0], p.d + q[1]); });
    ctx.beginPath(); poly.forEach(function (q, i) { if (i) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]); }); ctx.closePath();
    ctx.fillStyle = dark ? 'rgba(255,255,255,0.75)' : 'rgba(255,255,255,0.95)'; ctx.fill();
  }

  /** A generic hatchback seen from behind (not a model of any real car). */
  function drawCar(dark) {
    var b = proj(-0.95, 0.2), r = proj(0.95, 0.2), w = r[0] - b[0], y = b[1], h = w * 0.62;
    var x = b[0];
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath(); ctx.ellipse(x + w / 2, y + h * 0.02, w * 0.62, h * 0.16, 0, 0, Math.PI * 2); ctx.fill();
    // body
    var body = ctx.createLinearGradient(0, y - h, 0, y);
    body.addColorStop(0, dark ? '#e9eef3' : '#ffffff'); body.addColorStop(1, dark ? '#9aa6b2' : '#c9d1da');
    ctx.fillStyle = body;
    roundRect(x, y - h * 0.62, w, h * 0.58, w * 0.12); ctx.fill();
    // cabin / rear window
    ctx.fillStyle = dark ? '#d5dce3' : '#eef2f6';
    ctx.beginPath();
    ctx.moveTo(x + w * 0.1, y - h * 0.6); ctx.lineTo(x + w * 0.2, y - h * 0.98); ctx.lineTo(x + w * 0.8, y - h * 0.98); ctx.lineTo(x + w * 0.9, y - h * 0.6);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#26313d';
    ctx.beginPath();
    ctx.moveTo(x + w * 0.18, y - h * 0.64); ctx.lineTo(x + w * 0.25, y - h * 0.92); ctx.lineTo(x + w * 0.75, y - h * 0.92); ctx.lineTo(x + w * 0.82, y - h * 0.64);
    ctx.closePath(); ctx.fill();
    // light bar + wheels
    ctx.fillStyle = '#d8313c'; roundRect(x + w * 0.06, y - h * 0.5, w * 0.88, h * 0.07, h * 0.03); ctx.fill();
    ctx.fillStyle = '#1b2026';
    roundRect(x + w * 0.04, y - h * 0.1, w * 0.17, h * 0.12, h * 0.03); ctx.fill();
    roundRect(x + w * 0.79, y - h * 0.1, w * 0.17, h * 0.12, h * 0.03); ctx.fill();
    ctx.restore();
    DN._carBox = { x: x, y: y, w: w, h: h };
  }
  function roundRect(x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h); ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r); ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
  }
  function drawSignals(dark, now) {
    var sg = DN.sigActive ? DN.sigActive() : null, c = DN._carBox;
    if (!sg || !c) return;
    var on = Math.floor(now / 400) % 2 === 0;
    if (!on) return;
    ctx.fillStyle = '#ffb020';
    var y = c.y - c.h * 0.47, s = c.h * 0.16;
    if (sg === 'left') { roundRect(c.x + c.w * 0.04, y - s / 2, c.w * 0.18, s, s / 3); ctx.fill(); chev(c.x - c.w * 0.35, c.y - c.h * 0.4, -1, c.w); }
    if (sg === 'right') { roundRect(c.x + c.w * 0.78, y - s / 2, c.w * 0.18, s, s / 3); ctx.fill(); chev(c.x + c.w * 1.35, c.y - c.h * 0.4, 1, c.w); }
  }
  function chev(x, y, dir, w) {
    var s = w * 0.12;
    ctx.beginPath();
    for (var i = 0; i < 2; i++) {
      var ox = x + dir * i * s * 1.1;
      ctx.moveTo(ox - dir * s * 0.5, y - s); ctx.lineTo(ox + dir * s * 0.5, y); ctx.lineTo(ox - dir * s * 0.5, y + s);
    }
    ctx.strokeStyle = '#ffb020'; ctx.lineWidth = s * 0.45; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke();
  }

  var lastDraw = 0;
  function loop(now) {
    requestAnimationFrame(loop);
    if (!DN.driveOn || document.hidden || now - lastDraw < 33) return;
    lastDraw = now;
    // the 3D scene (scene3d.js) takes over when WebGL works; this 2D drawing is the fallback
    if (S().leftPanel !== 'road') return;   // info cards instead of the road view: nothing to draw
    if (DN.scene3d && DN.scene3d.ready) { try { DN.scene3d.frame(now); } catch (e) { console.error(e); DN.scene3d.fail(e); } return; }
    if (!W) resize();
    try { draw(now); } catch (e) { console.error(e); }
  }
  requestAnimationFrame(loop);
  void heading0;
})();
