/* Dolphin Nav — 3D road scene for the drive view (three.js r150, WebGL).
   Everything drawn comes from real data: OpenStreetMap roads, lane counts and traffic-signal positions around the car
   (Overpass), the planned route, and the car's own GPS/speed/indicators. No other vehicles are drawn — the car doesn't
   share what its sensors detect, and invented traffic would be misleading. Falls back to the 2D view without WebGL. */
'use strict';
(function () {
  var $ = DN.$, ok = DN.ok, S = function () { return DN.S; };
  var host = $('.dp-road');
  if (!window.THREE || !host) return;

  var cv = document.createElement('canvas');
  cv.id = 'road3d';
  cv.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;display:none';
  host.appendChild(cv);
  var renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: true, powerPreference: 'low-power' });
  } catch (e) { console.warn('No WebGL — using the 2D road view', e); return; }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  // ---------------- theme ----------------
  var THEMES = {
    light: { sky: 0xe6e9ec, ground: 0xc9ced4, walk: 0xdadee2, road: 0xf1f3f5, mark: 0x9aa2ab, yellow: 0xd9a93a, route: 0x2f8cff, pole: 0x8d959e },
    dark: { sky: 0x0e1318, ground: 0x12171d, walk: 0x1a2129, road: 0x2a323c, mark: 0x9aa5b1, yellow: 0xc9a23a, route: 0x3ea6ff, pole: 0x56606b }
  };
  function themeName() { var s = S().sceneStyle || 'auto'; return s === 'auto' ? DN.effectiveStyle() : s; }
  var theme = THEMES[themeName()];

  var scene = new THREE.Scene();
  var camera = new THREE.PerspectiveCamera(52, 1, 0.5, 700);
  var hemi = new THREE.HemisphereLight(0xffffff, 0xc9ced4, 0.9);
  scene.add(hemi);
  var sun = new THREE.DirectionalLight(0xffffff, 0.55);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  var sc = sun.shadow.camera; sc.left = -14; sc.right = 14; sc.top = 14; sc.bottom = -14; sc.near = 1; sc.far = 120;
  scene.add(sun); scene.add(sun.target);

  var mats = {};
  /** layer > 0 pulls flat road layers toward the camera so they don't flicker against each other. */
  function mat(name, color, layer) {
    if (!mats[name]) {
      var o = { color: color };
      if (layer) { o.polygonOffset = true; o.polygonOffsetFactor = -layer; o.polygonOffsetUnits = -layer; }
      mats[name] = new THREE.MeshLambertMaterial(o);
    }
    return mats[name];
  }
  var ground = new THREE.Mesh(new THREE.PlaneGeometry(3000, 3000), new THREE.MeshLambertMaterial({ color: theme.ground }));
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true;
  scene.add(ground);
  var roadsGroup = new THREE.Group(), routeGroup = new THREE.Group(), signalsGroup = new THREE.Group();
  scene.add(roadsGroup); scene.add(routeGroup); scene.add(signalsGroup);

  function applyTheme() {
    var n = themeName(); theme = THEMES[n];
    scene.background = new THREE.Color(theme.sky);
    scene.fog = new THREE.Fog(theme.sky, 90, 330);
    ground.material.color.setHex(theme.ground);
    hemi.groundColor.setHex(n === 'light' ? 0xc9ced4 : 0x0b0f14);
    hemi.intensity = n === 'light' ? 0.72 : 0.55;
    sun.intensity = n === 'light' ? 0.42 : 0.35;
    Object.keys(mats).forEach(function (k) { mats[k].dispose(); delete mats[k]; });
    rebuildRoads(); rebuildRoute(); rebuildSignals();
  }

  // ---------------- local coordinates (metres; x = east, z = south) ----------------
  var origin = null;
  function toXZ(lat, lng) {
    return [(lng - origin[1]) * Math.cos(origin[0] * Math.PI / 180) * 111320, -(lat - origin[0]) * 110540];
  }

  /** Flat ribbon along a polyline, from `left` to `right` metres off the centre line (left = negative). */
  function ribbon(pts, left, right, y, pos, idx) {
    if (pts.length < 2) return;
    var base = pos.length / 3;
    for (var i = 0; i < pts.length; i++) {
      var a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      var dx = b[0] - a[0], dz = b[1] - a[1], l = Math.sqrt(dx * dx + dz * dz) || 1;
      var nx = -dz / l, nz = dx / l;   // right-hand normal (x = east, z = south)
      pos.push(pts[i][0] - nx * left, y, pts[i][1] - nz * left, pts[i][0] - nx * right, y, pts[i][1] - nz * right);
      if (i) { var k = base + (i - 1) * 2; idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); }   // counter-clockwise seen from above
    }
  }
  /** Dashed (or solid if dash = 0) line of quads, skipping stretches inside junctions. */
  function lineQuads(pts, off, width, dash, gap, y, pos, idx, skip) {
    var segs = [], acc = 0;
    var line = offsetPts(pts, off);
    for (var i = 1; i < line.length; i++) {
      var a = line[i - 1], b = line[i], dx = b[0] - a[0], dz = b[1] - a[1], L = Math.sqrt(dx * dx + dz * dz);
      if (!L) continue;
      var t = 0;
      while (t < L) {
        var period = dash ? dash + gap : 1e9, ph = (acc + t) % period, on = !dash || ph < dash;
        var step = dash ? (on ? dash - ph : period - ph) : L - t;
        step = Math.min(step, L - t);
        if (on && step > 0.05) {
          var p0 = [a[0] + dx * t / L, a[1] + dz * t / L], p1 = [a[0] + dx * (t + step) / L, a[1] + dz * (t + step) / L];
          var mid = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2];
          if (!skip || !skip(mid)) segs.push([p0, p1]);
        }
        t += Math.max(step, 0.05);
      }
      acc += L;
    }
    segs.forEach(function (sg) { ribbon(sg, -width / 2, width / 2, y, pos, idx); });
  }
  function offsetPts(pts, off) {
    if (!off) return pts;
    return pts.map(function (p, i) {
      var a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      var dx = b[0] - a[0], dz = b[1] - a[1], l = Math.sqrt(dx * dx + dz * dz) || 1;
      return [p[0] - dz / l * off, p[1] + dx / l * off];   // + = right of travel direction
    });
  }
  function meshFrom(pos, idx, material, shadow) {
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    var m = new THREE.Mesh(g, material);
    m.receiveShadow = !!shadow;
    return m;
  }
  function clearGroup(g) {
    while (g.children.length) {
      var c = g.children.pop();
      c.traverse(function (o) { if (o.geometry) o.geometry.dispose(); });
    }
  }

  // ---------------- OSM roads ----------------
  var PER_DIR = { motorway: 3, trunk: 2, primary: 2, secondary: 1, tertiary: 1, unclassified: 1, residential: 1, living_street: 1, service: 1 };
  var ways = {}, signals = {}, junctions = [], fetchState = { at: 0, center: null, busy: false, failAt: 0 };

  function wayInfo(w) {
    var t = w.tags || {}, hw = (t.highway || '').replace('_link', ''), link = /_link$/.test(t.highway || '');
    var oneway = t.oneway === 'yes' || t.oneway === '1' || t.junction === 'roundabout' || (hw === 'motorway' && t.oneway !== 'no');
    var per = link ? 1 : (PER_DIR[hw] || 1);
    var lanes = parseInt(t.lanes, 10) || (oneway ? per : per * 2);
    var lw = hw === 'service' || hw === 'living_street' ? 2.8 : 3.3;
    return { lanes: DN.clamp(lanes, 1, 10), oneway: oneway, laneW: lw, width: DN.clamp(lanes, 1, 10) * lw, hw: hw };
  }

  /** One line under the road view saying where the road data stands. */
  function note(txt) { var n = host.querySelector('.dp-note'); if (n && n.textContent !== txt) n.textContent = txt; }
  function fetchRoads(lat, lng) {
    if (!Object.keys(ways).length) note('Loading road data…');
    fetchState.busy = true; fetchState.at = Date.now(); fetchState.center = [lat, lng];
    var c = '(around:450,' + lat.toFixed(5) + ',' + lng.toFixed(5) + ')';
    var q = '[out:json][timeout:20];(way' + c + '["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service)(_link)?$"];' +
      'node' + c + '["highway"="traffic_signals"];);out body geom;';
    var urls = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'], i = 0;
    function attempt() {
      return DN.fetchJson(urls[i], { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }, 25000)
        .catch(function (e) { if (++i < urls.length) return attempt(); throw e; });
    }
    attempt().then(function (j) {
      fetchState.busy = false;
      var changed = false;
      (j.elements || []).forEach(function (el) {
        if (el.type === 'way' && el.geometry && !ways[el.id]) { ways[el.id] = { id: el.id, tags: el.tags || {}, nodes: el.nodes || [], geom: el.geometry, info: wayInfo(el) }; changed = true; }
        if (el.type === 'node' && el.tags && el.tags.highway === 'traffic_signals' && !signals[el.id]) { signals[el.id] = { lat: el.lat, lng: el.lon }; changed = true; }
      });
      // forget what is far behind us
      Object.keys(ways).forEach(function (id) {
        var g = ways[id].geom, mid = g[Math.floor(g.length / 2)];
        if (DN.hav([mid.lat, mid.lon], [lat, lng]) > 1.5) { delete ways[id]; changed = true; }
      });
      Object.keys(signals).forEach(function (id) { if (DN.hav([signals[id].lat, signals[id].lng], [lat, lng]) > 1.5) { delete signals[id]; changed = true; } });
      if (changed) { findJunctions(); rebuildRoads(); rebuildSignals(); }
      note(Object.keys(ways).length ? 'Roads from OpenStreetMap · other traffic not shown' : 'No mapped roads here');
    }, function (e) {
      fetchState.busy = false; fetchState.failAt = Date.now(); console.warn('road data', e);
      note('No road data (offline?) — retrying in 30 s');
    });
  }

  /** All roads to draw: OSM ways, or (until they load / when offline) a plain road along the planned route. */
  var pseudo = null, pseudoKey = '';
  function allWays() {
    var ids = Object.keys(ways);
    if (ids.length) return ids.map(function (id) { return ways[id]; });
    var pl = DN.plan;
    if (!pl || !origin) return [];
    var key = pl.id + ':' + origin.join(',');
    if (key !== pseudoKey) {
      pseudoKey = key;
      var geom = pl.P.pts.filter(function (p) { var xz = toXZ(p[0], p[1]); return Math.abs(xz[0]) < 2500 && Math.abs(xz[1]) < 2500; })
        .map(function (p) { return { lat: p[0], lon: p[1] }; });
      pseudo = geom.length > 1 ? { id: 'route', tags: { highway: 'primary' }, nodes: [], geom: geom, info: wayInfo({ tags: { highway: 'primary' } }) } : null;
    }
    return pseudo ? [pseudo] : [];
  }

  function findJunctions() {
    var count = {}, where = {};
    Object.keys(ways).forEach(function (id) {
      var w = ways[id];
      w.nodes.forEach(function (n, i) { count[n] = (count[n] || 0) + 1; if (w.geom[i]) where[n] = w.geom[i]; });
    });
    junctions = Object.keys(count).filter(function (n) { return count[n] > 1 && where[n]; }).map(function (n) { return where[n]; });
  }

  function rebuildRoads() {
    clearGroup(roadsGroup);
    if (!origin) return;
    var walk = { p: [], i: [] }, road = { p: [], i: [] }, mark = { p: [], i: [] }, yel = { p: [], i: [] };
    var jxz = junctions.map(function (g) { return toXZ(g.lat, g.lon); });
    var list = allWays();
    // wider roads last so they cover narrower ones at junctions
    list.sort(function (a, b) { return a.info.width - b.info.width; });
    list.forEach(function (w) {
      var inf = w.info, pts = w.geom.map(function (g) { return toXZ(g.lat, g.lon); });
      var half = inf.width / 2;
      ribbon(pts, -half - 1.6, half + 1.6, 0.004, walk.p, walk.i);
      ribbon(pts, -half, half, 0.01 + inf.width * 0.0002, road.p, road.i);
      if (inf.hw === 'service' || inf.hw === 'living_street') return;
      var skip = function (m) {
        for (var k = 0; k < jxz.length; k++) { var dx = jxz[k][0] - m[0], dz = jxz[k][1] - m[1]; if (dx * dx + dz * dz < (half + 5) * (half + 5)) return true; }
        return false;
      };
      // edge lines
      lineQuads(pts, -half + 0.3, 0.15, 0, 0, 0.03, mark.p, mark.i, skip);
      lineQuads(pts, half - 0.3, 0.15, 0, 0, 0.03, mark.p, mark.i, skip);
      if (inf.oneway) {
        for (var k = 1; k < inf.lanes; k++) lineQuads(pts, -half + k * inf.laneW, 0.15, 3, 6, 0.03, mark.p, mark.i, skip);
      } else {
        var perDir = Math.floor(inf.lanes / 2);
        if (inf.lanes >= 2) { lineQuads(pts, -0.12, 0.12, 0, 0, 0.031, yel.p, yel.i, skip); lineQuads(pts, 0.12, 0.12, 0, 0, 0.031, yel.p, yel.i, skip); }
        for (var j = 1; j < perDir; j++) {
          lineQuads(pts, -j * inf.laneW, 0.15, 3, 6, 0.03, mark.p, mark.i, skip);
          lineQuads(pts, j * inf.laneW, 0.15, 3, 6, 0.03, mark.p, mark.i, skip);
        }
      }
    });
    if (walk.p.length) roadsGroup.add(meshFrom(walk.p, walk.i, mat('walk', theme.walk, 1), true));
    if (road.p.length) roadsGroup.add(meshFrom(road.p, road.i, mat('road', theme.road, 2), true));
    if (mark.p.length) roadsGroup.add(meshFrom(mark.p, mark.i, mat('mark', theme.mark, 4)));
    if (yel.p.length) roadsGroup.add(meshFrom(yel.p, yel.i, mat('yellow', theme.yellow, 4)));
  }

  // ---------------- traffic signals (positions from OSM; their colour isn't known) ----------------
  function nearestWayDir(xz) {
    var best = null, bd = 1e18;
    allWays().forEach(function (w) {
      var pts = w.geom.map(function (g) { return toXZ(g.lat, g.lon); });
      for (var i = 0; i < pts.length - 1; i++) {
        var mx = (pts[i][0] + pts[i + 1][0]) / 2 - xz[0], mz = (pts[i][1] + pts[i + 1][1]) / 2 - xz[1], d = mx * mx + mz * mz;
        if (d < bd) { bd = d; best = { w: w, a: pts[i], b: pts[i + 1] }; }
      }
    });
    return best;
  }
  function rebuildSignals() {
    clearGroup(signalsGroup);
    if (!origin) return;
    var poleM = mat('pole', theme.pole), boxM = mat('sigbox', 0x2b3138), lampM = mat('lamp', 0x5a6068);
    Object.keys(signals).forEach(function (id) {
      var s = signals[id], xz = toXZ(s.lat, s.lng), nw = nearestWayDir(xz);
      var dx = 1, dz = 0, half = 4;
      if (nw) { dx = nw.b[0] - nw.a[0]; dz = nw.b[1] - nw.a[1]; var l = Math.sqrt(dx * dx + dz * dz) || 1; dx /= l; dz /= l; half = nw.w.info.width / 2; }
      var g = new THREE.Group();
      // left of the way direction is (dz, -dx); right is (-dz, dx). Pole on the left kerb (Thailand drives on the left).
      var px = xz[0] + dz * (half + 1.4), pz = xz[1] - dx * (half + 1.4), rx = -dz, rz = dx;
      var pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 5.6, 8), poleM);
      pole.position.set(px, 2.8, pz); pole.castShadow = true; g.add(pole);
      var reach = Math.min(half + 0.6, 6);
      var arm = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, reach), poleM);
      arm.position.set(px + rx * reach / 2, 5.4, pz + rz * reach / 2);
      arm.lookAt(px + rx * 20, 5.4, pz + rz * 20);
      g.add(arm);
      var head = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.25, 0.4), boxM);
      head.position.set(px + rx * reach, 4.85, pz + rz * reach); head.castShadow = true; g.add(head);
      for (var k = 0; k < 3; k++) {
        // lamps face traffic coming along the way (their colour isn't known, so they stay dark)
        var lamp = new THREE.Mesh(new THREE.CircleGeometry(0.13, 12), lampM);
        lamp.position.set(head.position.x - dx * 0.21, 5.25 - k * 0.38, head.position.z - dz * 0.21);
        lamp.lookAt(lamp.position.x - dx, lamp.position.y, lamp.position.z - dz);
        g.add(lamp);
      }
      signalsGroup.add(g);
    });
  }

  // ---------------- planned route ----------------
  var routeKey = '', routeOff = 0;
  function rebuildRoute() {
    clearGroup(routeGroup);
    routeKey = '';
    var pl = DN.plan;
    if (!pl || !origin) return;
    var pts = pl.P.pts.map(function (p) { return toXZ(p[0], p[1]); });
    // keep only the part within ~2 km of the origin (the rest is rebuilt when we re-centre)
    pts = pts.filter(function (p) { return Math.abs(p[0]) < 2500 && Math.abs(p[1]) < 2500; });
    if (pts.length < 2) return;
    var pos = [], idx = [];
    ribbon(offsetPts(pts, routeOff), -1.3, 1.3, 0.045, pos, idx);
    var m = meshFrom(pos, idx, new THREE.MeshBasicMaterial({ color: theme.route, transparent: true, opacity: 0.55, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 }));
    routeGroup.add(m);
    routeKey = pl.id + ':' + routeOff.toFixed(1);
  }

  // ---------------- our car (a generic compact hatchback, not a model of any real car) ----------------
  var CAR_COLORS = { blue: 0x2b7fd8, red: 0xc8202e, white: 0xf2f4f6, grey: 0x8a939c, pink: 0xe58fa3, green: 0x6fb08a };
  function carColor() { return CAR_COLORS[S().carColor] || CAR_COLORS.blue; }
  var car = new THREE.Group(), blinkers = { left: [], right: [] };
  (function buildCar() {
    var paint = new THREE.MeshStandardMaterial({ color: carColor(), metalness: 0.3, roughness: 0.4 });
    var glass = new THREE.MeshStandardMaterial({ color: 0x26323e, metalness: 0.3, roughness: 0.12 });
    var black = new THREE.MeshLambertMaterial({ color: 0x15191e });
    function profile(points) { var s = new THREE.Shape(); s.moveTo(points[0][0], points[0][1]); for (var i = 1; i < points.length; i++) s.lineTo(points[i][0], points[i][1]); return s; }
    // side profile: x = length (rear 0 → front 4.1), y = height
    var bodyShape = profile([[0.05, 0.26], [0, 0.62], [0.04, 0.9], [0.22, 1.02], [0.5, 1.05], [3.0, 1.0], [3.55, 0.92], [3.95, 0.8],
      [4.08, 0.66], [4.1, 0.45], [4.04, 0.26]]);
    var body = new THREE.Mesh(new THREE.ExtrudeGeometry(bodyShape, { depth: 1.62, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.08, bevelSegments: 2 }), paint);
    var cabinShape = profile([[0.28, 1.0], [0.45, 1.33], [0.7, 1.5], [1.4, 1.56], [2.25, 1.53], [2.6, 1.36], [3.05, 1.02]]);
    var cabin = new THREE.Mesh(new THREE.ExtrudeGeometry(cabinShape, { depth: 1.36, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.05, bevelSegments: 2 }), glass);
    cabin.position.z = 0.13;
    var roofShape = profile([[0.66, 1.48], [2.3, 1.53], [2.25, 1.58], [0.7, 1.56]]);
    var roof = new THREE.Mesh(new THREE.ExtrudeGeometry(roofShape, { depth: 1.46, bevelEnabled: false }), paint);
    roof.position.z = 0.08;
    var shell = new THREE.Group();
    [body, cabin, roof].forEach(function (m) { m.castShadow = true; shell.add(m); });
    // wheels
    [[0.75, 0], [0.75, 1.62], [3.35, 0], [3.35, 1.62]].forEach(function (w) {
      var wh = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.24, 18), black);
      wh.rotation.x = Math.PI / 2; wh.position.set(w[0], 0.34, w[1] + (w[1] ? 0.06 : -0.06)); wh.castShadow = true; shell.add(wh);
    });
    // light bar at the back, lamps at the front
    var red = new THREE.MeshBasicMaterial({ color: 0xd8313c });
    var bar = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.07, 1.5), red); bar.position.set(-0.07, 0.86, 0.81); shell.add(bar);
    var white = new THREE.MeshBasicMaterial({ color: 0xf3f6fa });
    [0.25, 1.37].forEach(function (z) { var l = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.08, 0.32), white); l.position.set(4.13, 0.66, z); shell.add(l); });
    // indicators: rear and front corners (left = +z side of the shape, because the car faces +x before rotation)
    var amberOff = new THREE.MeshBasicMaterial({ color: 0x6b5a3a });
    // the shell faces +x with y up, so its right side is +z and its left side is -z
    [[-0.07, 0.02, 'left'], [-0.07, 1.6, 'right'], [4.1, 0.07, 'left'], [4.1, 1.55, 'right']].forEach(function (b) {
      var m = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.09, 0.2), amberOff.clone());
      m.position.set(b[0], 0.86, b[1]); shell.add(m); blinkers[b[2]].push(m);
    });
    // centre the car on its own origin, facing -z (forward)
    shell.position.set(-2.05, 0, -0.81);
    var pivot = new THREE.Group(); pivot.add(shell); pivot.rotation.y = Math.PI / 2;
    car.add(pivot);
    car.userData.paint = paint;
  })();
  scene.add(car);

  // ---------------- pose: GPS / route snapping + dead reckoning ----------------
  var pose = { x: 0, z: 0, h: 0, init: false }, fix = null, lastT = null;
  function routeHeading(P, i) {
    var n = P.pts.length, k = i; while (k < n - 1 && (P.cumKm[k] - P.cumKm[i]) < 0.012) k++;
    if (k === i) return null;
    var a = toXZ(P.pts[i][0], P.pts[i][1]), b = toXZ(P.pts[k][0], P.pts[k][1]);
    return Math.atan2(b[0] - a[0], -(b[1] - a[1]));   // 0 = north, clockwise
  }
  /** The car's lane: left half of a two-way road (Thailand), or the chosen lane on a one-way road. */
  function laneOffset(xz) {
    var nw = nearestWayDir(xz);
    if (!nw) return 0;
    var inf = nw.w.info;
    var li = DN.laneInfo ? DN.laneInfo() : { n: 1 };
    if (inf.oneway) {
      var lane = DN.clamp(li.want ? li.want[0] : Math.floor((inf.lanes - 1) / 2), 0, inf.lanes - 1);
      return (lane - (inf.lanes - 1) / 2) * inf.laneW;
    }
    // two-way road: our lanes are the left half. Outer (slow) lane on 1–2 lanes per direction, second lane on wider roads.
    var perDir = Math.max(1, Math.floor(inf.lanes / 2)), k = perDir >= 3 ? 1 : perDir - 1;
    return -(k + 0.5) * inf.laneW;
  }
  function updateFix(t) {
    if (!ok(t.lat)) return;
    if (!origin || DN.hav(origin, [t.lat, t.lng]) > 2) {
      origin = [t.lat, t.lng];
      pose.init = false;
      rebuildRoads(); rebuildSignals(); rebuildRoute();
    }
    var lat = t.lat, lng = t.lng, h = ok(t.heading) && (t.speed || 0) > 3 ? t.heading * Math.PI / 180 : (fix ? fix.h : 0);
    var lv = DN.live, pl = DN.plan;
    if (pl && lv && lv.off < 0.04) {
      var P = pl.P, i = lv.idx, j = Math.min(P.pts.length - 1, i + 1);
      lat = P.pts[i][0] + (P.pts[j][0] - P.pts[i][0]) * lv.f; lng = P.pts[i][1] + (P.pts[j][1] - P.pts[i][1]) * lv.f;
      var rh = routeHeading(P, i); if (rh != null) h = rh;
    }
    var xz = toXZ(lat, lng);
    fix = { x: xz[0], z: xz[1], h: h, v: (t.speed || 0) / 3.6, at: performance.now() };
    if (!pose.init) { pose.x = fix.x; pose.z = fix.z; pose.h = fix.h; pose.init = true; }
    // road data around us
    var far = !fetchState.center || DN.hav(fetchState.center, [t.lat, t.lng]) > 0.3;
    if (far && !fetchState.busy && Date.now() - fetchState.at > 12000 && Date.now() - fetchState.failAt > 30000) fetchRoads(t.lat, t.lng);
  }
  DN.hooks.tel.push(function (t) { if (DN.driveOn) updateFix(t); });

  function angLerp(a, b, f) { var d = ((b - a + Math.PI * 3) % (Math.PI * 2)) - Math.PI; return a + d * f; }

  // ---------------- frame ----------------
  var size = { w: 0, h: 0 };
  function resize() {
    var r = host.getBoundingClientRect();
    if (r.width === size.w && r.height === size.h) return;
    size = { w: r.width, h: r.height };
    renderer.setSize(r.width, r.height, false);
    camera.aspect = r.width / Math.max(1, r.height); camera.updateProjectionMatrix();
  }
  var lastTheme = themeName();
  function frame(now) {
    cv.style.display = 'block';
    $('#road').style.display = 'none';
    resize();
    if (themeName() !== lastTheme) { lastTheme = themeName(); applyTheme(); }
    if (car.userData.paint.color.getHex() !== carColor()) car.userData.paint.color.setHex(carColor());
    var dt = lastT ? Math.min(0.2, (now - lastT) / 1000) : 0; lastT = now;
    if (fix) {
      // dead reckoning between 1 s fixes, then ease toward the prediction
      var age = (now - fix.at) / 1000, px = fix.x + Math.sin(fix.h) * fix.v * Math.min(age, 2), pz = fix.z - Math.cos(fix.h) * fix.v * Math.min(age, 2);
      var f = Math.min(1, dt * 4);
      pose.x += (px - pose.x) * f; pose.z += (pz - pose.z) * f; pose.h = angLerp(pose.h, fix.h, Math.min(1, dt * 3));
    }
    // lane offset (and the route ribbon follows it)
    var off = laneOffset([pose.x, pose.z]);
    if (Math.abs(off - routeOff) > 0.4) { routeOff = off; rebuildRoute(); }
    var pl = DN.plan;
    if ((pl ? pl.id + ':' + routeOff.toFixed(1) : '') !== routeKey) {
      rebuildRoute();
      if (!Object.keys(ways).length) rebuildRoads();   // the plain road follows the new route
    }
    var fx = Math.sin(pose.h), fz = -Math.cos(pose.h);       // forward
    var rx = -fz, rz = fx;                                     // right
    var cx = pose.x + rx * routeOff, cz = pose.z + rz * routeOff;
    car.position.set(cx, 0, cz);
    car.rotation.y = -pose.h;
    // blinkers
    var side = DN.sigActive ? DN.sigActive() : null, on = Math.floor(now / 400) % 2 === 0;
    ['left', 'right'].forEach(function (s) { blinkers[s].forEach(function (m) { m.material.color.setHex(side === s && on ? 0xffb020 : 0x6b5a3a); }); });
    // chase camera
    camera.position.set(cx - fx * 11, 9, cz - fz * 11);
    camera.lookAt(cx + fx * 13, 0, cz + fz * 13);
    sun.position.set(cx - 20, 40, cz + 12); sun.target.position.set(cx, 0, cz);
    ground.position.set(cx, 0, cz);
    // keep the car visible above the music overlay: shift the picture up by part of the overlay's height
    var np = $('#np'), lift = np && !np.classList.contains('hidden') ? (np.offsetHeight + 12) * 0.6 : 0;
    if (camera.userData.lift !== lift || camera.userData.w !== size.w || camera.userData.h !== size.h) {
      camera.userData.lift = lift; camera.userData.w = size.w; camera.userData.h = size.h;
      if (lift) camera.setViewOffset(size.w, size.h, 0, lift, size.w, size.h); else camera.clearViewOffset();
    }
    renderer.render(scene, camera);
  }

  // ---------------- lifecycle ----------------
  DN.scene3d = {
    ready: true,
    frame: frame,
    fail: function () { this.ready = false; cv.style.display = 'none'; $('#road').style.display = ''; },
    debug: function () { return { ways: Object.keys(ways).length, signals: Object.keys(signals).length, junctions: junctions.length, origin: origin, pose: pose }; }
  };
  cv.addEventListener('webglcontextlost', function (e) { e.preventDefault(); DN.scene3d.fail(); });
  applyTheme();
})();
