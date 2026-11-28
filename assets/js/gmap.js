/* Dolphin Nav — Google Maps backend that behaves like the Google Maps app: a vector google.maps.Map (pinch zoom,
   two-finger rotate + tilt), smooth camera, heading-up following. It implements the small subset of Leaflet's API the
   rest of the app uses (map.setView/fitBounds/getCenter…, layerGroup, polyline, marker + divIcon + popup, circle,
   circleMarker, latLngBounds), so route.js / trips.js / drive.js work unchanged. core.js picks this or Leaflet.
   Plain ES5-style code for older WebViews. */
'use strict';
(function () {
  var GL = window.GL = { isGoogle: true };
  var gm = null;          // google.maps once loaded
  var zSeq = 1;           // draw order = creation order, like Leaflet

  function LL(a) {
    if (!a) return a;
    if (Array.isArray(a)) return { lat: +a[0], lng: +a[1] };
    if (typeof a.lat === 'function') return { lat: a.lat(), lng: a.lng() };
    return { lat: +a.lat, lng: +(a.lng != null ? a.lng : a.lon) };
  }
  GL.latLng = function (a, b) { return b != null ? { lat: +a, lng: +b } : LL(a); };
  GL.point = function (x, y) { return { x: x, y: y }; };

  // ---------------- bounds ----------------
  function Bounds(pts) { this.s = 90; this.n = -90; this.w = 180; this.e = -180; var me = this; (pts || []).forEach(function (p) { me.extend(p); }); }
  Bounds.prototype.extend = function (p) {
    p = LL(p); this.s = Math.min(this.s, p.lat); this.n = Math.max(this.n, p.lat);
    this.w = Math.min(this.w, p.lng); this.e = Math.max(this.e, p.lng); return this;
  };
  Bounds.prototype.isValid = function () { return this.n >= this.s; };
  GL.latLngBounds = function (pts) { return new Bounds(pts); };

  // ---------------- layers (each can attach to / detach from the current google map) ----------------
  function Layer() { }
  Layer.prototype.addTo = function (t) { t._addLayer(this); return this; };
  Layer.prototype.remove = function () { if (this._owner) this._owner._removeLayer(this); return this; };

  function Group() { this._layers = []; this._g = null; }
  Group.prototype = Object.create(Layer.prototype);
  Group.prototype._addLayer = function (l) { this._layers.push(l); l._owner = this; if (this._g) l._attach(this._g); };
  Group.prototype._removeLayer = function (l) { var i = this._layers.indexOf(l); if (i >= 0) this._layers.splice(i, 1); l._detach(); l._owner = null; };
  Group.prototype.clearLayers = function () { this._layers.forEach(function (l) { l._detach(); l._owner = null; }); this._layers = []; return this; };
  Group.prototype._attach = function (g) { this._g = g; this._layers.forEach(function (l) { l._attach(g); }); };
  Group.prototype._detach = function () { this._g = null; this._layers.forEach(function (l) { l._detach(); }); };
  GL.layerGroup = function () { return new Group(); };

  function Polyline(pts, o) { this._pts = pts.map(LL); this._o = o || {}; this._z = zSeq++; }
  Polyline.prototype = Object.create(Layer.prototype);
  Polyline.prototype._attach = function (g) {
    this._detach();
    var o = this._o;
    this._p = new gm.Polyline({ path: this._pts, strokeColor: o.color || '#3ea6ff', strokeOpacity: o.opacity != null ? o.opacity : 1,
      strokeWeight: o.weight || 4, clickable: false, zIndex: this._z, map: g });
  };
  Polyline.prototype._detach = function () { if (this._p) { this._p.setMap(null); this._p = null; } };
  GL.polyline = function (pts, o) { return new Polyline(pts, o); };

  function Circle(ll, o) { this._ll = LL(ll); this._o = o || {}; }
  Circle.prototype = Object.create(Layer.prototype);
  Circle.prototype._attach = function (g) {
    this._detach();
    var o = this._o;
    this._c = new gm.Circle({ center: this._ll, radius: o.radius || 10, strokeColor: o.color || '#3ea6ff', strokeOpacity: o.opacity != null ? o.opacity : 0.5,
      strokeWeight: o.weight != null ? o.weight : 1, fillColor: o.fillColor || o.color || '#3ea6ff', fillOpacity: o.fillOpacity != null ? o.fillOpacity : 0.1,
      clickable: false, map: g });
  };
  Circle.prototype._detach = function () { if (this._c) { this._c.setMap(null); this._c = null; } };
  Circle.prototype.setLatLng = function (ll) { this._ll = LL(ll); if (this._c) this._c.setCenter(this._ll); return this; };
  Circle.prototype.setRadius = function (r) { this._o.radius = r; if (this._c) this._c.setRadius(r); return this; };
  GL.circle = function (ll, o) { return new Circle(ll, o); };

  // markers: Leaflet divIcon html → an AdvancedMarkerElement whose content is that html, shifted so iconAnchor sits on the point
  GL.divIcon = function (o) { return o; };
  function Marker(ll, o) { this._ll = LL(ll); this._o = o || {}; this._z = (this._o.zIndexOffset || 0) + zSeq++; }
  Marker.prototype = Object.create(Layer.prototype);
  Marker.prototype._content = function () {
    var ic = this._o.icon || { html: '<div class="pin"></div>', iconSize: [22, 22], iconAnchor: [11, 22] };
    var w = ic.iconSize ? ic.iconSize[0] : 24, h = ic.iconSize ? ic.iconSize[1] : 24, a = ic.iconAnchor || [w / 2, h / 2];
    var el = document.createElement('div');
    el.className = ic.className || '';
    el.style.cssText = 'position:relative;width:' + w + 'px;height:' + h + 'px;transform:translate(' + (w / 2 - a[0]) + 'px,' + (h - a[1]) + 'px)';
    el.innerHTML = ic.html || '';
    return el;
  };
  Marker.prototype._attach = function (g) {
    this._detach();
    var me = this, clickable = this._o.interactive !== false && !!this._popup;
    this._m = new gm.marker.AdvancedMarkerElement({ position: this._ll, content: this._content(), zIndex: this._z, map: g, gmpClickable: clickable });
    if (clickable) this._m.addListener('click', function () { GL._openPopup(me); });
  };
  Marker.prototype._detach = function () { if (this._m) { this._m.map = null; this._m = null; } };
  Marker.prototype.setLatLng = function (ll) { this._ll = LL(ll); if (this._m) this._m.position = this._ll; return this; };
  Marker.prototype.getLatLng = function () { return this._ll; };
  Marker.prototype.bindPopup = function (fn) { this._popup = fn; if (this._m && this._m.map) { var g = this._m.map; this._attach(g); } return this; };
  GL.marker = function (ll, o) { return new Marker(ll, o); };
  GL.circleMarker = function (ll, o) {
    o = o || {};
    var r = o.radius || 6, d = r * 2 + (o.weight || 0) * 2;
    var html = '<div style="width:' + d + 'px;height:' + d + 'px;border-radius:50%;box-sizing:border-box;background:' + (o.fillColor || '#3ea6ff') +
      ';border:' + (o.weight || 0) + 'px solid ' + (o.color || '#fff') + ';opacity:' + (o.fillOpacity != null ? o.fillOpacity : 1) + '"></div>';
    return new Marker(ll, { icon: { html: html, iconSize: [d, d], iconAnchor: [d / 2, d / 2] }, interactive: false });
  };

  // ---------------- the map ----------------
  function GMap(div, opts) {
    this._div = typeof div === 'string' ? document.getElementById(div) : div;
    this._o = opts || {};
    this._layers = []; this._ev = {};
    this.cam = { center: { lat: 13.7466, lng: 100.5393 }, zoom: 13, heading: 0, tilt: 0 };
    this._target = null; this._g = null;
    this.attributionControl = { setPrefix: function () { }, addAttribution: function () { } };
    this._watchGestures();
  }
  GMap.prototype.isGoogle = true;
  GMap.prototype.on = function (names, fn) { var me = this; names.split(/\s+/).forEach(function (n) { (me._ev[n] = me._ev[n] || []).push(fn); }); return this; };
  GMap.prototype.fire = function (n, e) { (this._ev[n] || []).forEach(function (f) { try { f(e || {}); } catch (x) { console.error(x); } }); };
  GMap.prototype._addLayer = function (l) { this._layers.push(l); l._owner = this; if (this._g) l._attach(this._g); };
  GMap.prototype._removeLayer = function (l) { var i = this._layers.indexOf(l); if (i >= 0) this._layers.splice(i, 1); l._detach(); l._owner = null; };
  GMap.prototype.removeLayer = function (l) { this._removeLayer(l); return this; };
  GMap.prototype.getContainer = function () { return this._div; };
  GMap.prototype.getSize = function () { return { x: this._div.clientWidth, y: this._div.clientHeight }; };
  GMap.prototype.invalidateSize = function () { return this; };
  GMap.prototype.getCenter = function () { return this.cam.center; };
  GMap.prototype.getZoom = function () { return Math.round(this.cam.zoom); };
  GMap.prototype.getHeading = function () { return this.cam.heading; };
  GMap.prototype.getTilt = function () { return this.cam.tilt; };

  /** Creates (or re-creates, e.g. for a day/night switch) the google map and re-attaches every layer. */
  GMap.prototype._build = function (dark) {
    var o = this._o, old = this._g, inner = document.createElement('div');
    inner.style.cssText = 'position:absolute;left:0;top:0;right:0;bottom:0';
    var opts = { center: this.cam.center, zoom: this.cam.zoom, heading: this.cam.heading, tilt: this.cam.tilt,
      mapId: o.mapId || 'DEMO_MAP_ID', disableDefaultUI: true, clickableIcons: false, gestureHandling: 'greedy', keyboardShortcuts: false,
      isFractionalZoomEnabled: true, headingInteractionEnabled: true, tiltInteractionEnabled: true };
    if (gm.RenderingType) opts.renderingType = gm.RenderingType.VECTOR;
    if (gm.ColorScheme) opts.colorScheme = dark ? gm.ColorScheme.DARK : gm.ColorScheme.LIGHT;
    var g = new gm.Map(inner, opts), me = this;
    this._div.appendChild(inner);
    if (old) { this._layers.forEach(function (l) { l._detach(); }); var od = old.getDiv(); setTimeout(function () { if (od.parentNode) od.parentNode.removeChild(od); }, 400); }
    this._g = g; this._dark = dark;
    this._layers.forEach(function (l) { l._attach(g); });
    // keep our camera in step with what the user does with their fingers
    ['center_changed', 'zoom_changed', 'heading_changed', 'tilt_changed'].forEach(function (n) {
      g.addListener(n, function () {
        if (me._animating) return;
        var c = g.getCenter();
        if (c) me.cam = { center: { lat: c.lat(), lng: c.lng() }, zoom: g.getZoom(), heading: g.getHeading() || 0, tilt: g.getTilt() || 0 };
        me.fire('move'); me.fire('camera');
      });
    });
    // long press (touch) / right-click → 'contextmenu' with the tapped position
    var down = null;
    g.addListener('mousedown', function (e) { down = e && e.latLng ? { at: Date.now(), ll: LL(e.latLng) } : null; });
    g.addListener('dragstart', function () { down = null; });
    g.addListener('mouseup', function () {
      if (down && Date.now() - down.at > 600) { me._lastCtx = Date.now(); me.fire('contextmenu', { latlng: down.ll }); }
      down = null;
    });
    g.addListener('contextmenu', function (e) {
      if (Date.now() - (me._lastCtx || 0) > 1500 && e && e.latLng) me.fire('contextmenu', { latlng: LL(e.latLng) });
    });
    if (this._o.onBuild) this._o.onBuild(g);
    return g;
  };
  GMap.prototype.setDark = function (dark) { if (gm && this._g && dark !== this._dark) this._build(dark); };

  /** User fingers on the map: one finger = panning (stop following); two = zoom/rotate/tilt (keep following, keep their view). */
  GMap.prototype._watchGestures = function () {
    var me = this, el = this._div;
    el.addEventListener('touchstart', function (e) {
      me._stopAnim();
      if (e.touches.length >= 2) me.fire('userzoom'); else me._oneFinger = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    }, { passive: true });
    el.addEventListener('touchmove', function (e) {
      var f = me._oneFinger; if (!f || e.touches.length !== 1) return;
      if (Math.abs(e.touches[0].clientX - f.x) + Math.abs(e.touches[0].clientY - f.y) > 12) { me._oneFinger = null; me.fire('dragstart'); }
    }, { passive: true });
    el.addEventListener('touchend', function () { me._oneFinger = null; }, { passive: true });
    el.addEventListener('wheel', function () { me._stopAnim(); me.fire('userzoom'); }, { passive: true });
    el.addEventListener('mousedown', function () { me._stopAnim(); me._mouse = true; });
    el.addEventListener('mousemove', function () { if (me._mouse) { me._mouse = false; me.fire('dragstart'); } });
    el.addEventListener('mouseup', function () { me._mouse = false; });
  };

  // ---------------- camera: smooth glide toward a target (like the Google Maps app), ~30 fps ----------------
  function angDiff(a, b) { return ((b - a + 540) % 360) - 180; }
  GMap.prototype._stopAnim = function () { this._target = null; };
  GMap.prototype.setCamera = function (t, immediate) {
    var c = this.cam;
    var tgt = { center: t.center ? LL(t.center) : c.center, zoom: t.zoom != null ? t.zoom : c.zoom,
      heading: t.heading != null ? t.heading : c.heading, tilt: t.tilt != null ? t.tilt : c.tilt };
    if (immediate || !this._g) { this.cam = tgt; this._target = null; this._apply(); return; }
    this._target = tgt;
    if (!this._raf) this._loop();
  };
  GMap.prototype._apply = function () {
    if (!this._g) return;
    this._animating = true;
    try { this._g.moveCamera({ center: this.cam.center, zoom: this.cam.zoom, heading: this.cam.heading, tilt: this.cam.tilt }); }
    finally { this._animating = false; }
    this.fire('move'); this.fire('camera');
  };
  GMap.prototype._loop = function () {
    var me = this, last = 0;
    function step(now) {
      var t = me._target;
      if (!t) { me._raf = null; return; }
      me._raf = requestAnimationFrame(step);
      if (now - last < 33) return;
      var dt = last ? Math.min(0.2, (now - last) / 1000) : 0.033; last = now;
      var f = Math.min(1, dt * 4), c = me.cam;
      var nc = { lat: c.center.lat + (t.center.lat - c.center.lat) * f, lng: c.center.lng + (t.center.lng - c.center.lng) * f };
      me.cam = { center: nc, zoom: c.zoom + (t.zoom - c.zoom) * f, heading: (c.heading + angDiff(c.heading, t.heading) * f + 360) % 360,
        tilt: c.tilt + (t.tilt - c.tilt) * f };
      var done = Math.abs(nc.lat - t.center.lat) < 1e-7 && Math.abs(nc.lng - t.center.lng) < 1e-7 && Math.abs(me.cam.zoom - t.zoom) < 0.01 &&
        Math.abs(angDiff(me.cam.heading, t.heading)) < 0.2 && Math.abs(me.cam.tilt - t.tilt) < 0.2;
      if (done) { me.cam = t; me._target = null; }
      me._apply();
    }
    this._raf = requestAnimationFrame(step);
  };

  /**
   * Puts `ll` at a pixel offset (off = [dx right, dy down]) from the middle of the map, at the given zoom / heading / tilt.
   * With a rotated map the offset is turned with it; tilt stretches the vertical a little (approximation).
   */
  GMap.prototype.centerWithOffset = function (ll, zoom, off, animate, heading, tilt) {
    ll = LL(ll);
    var z = zoom != null ? zoom : this.cam.zoom, h = (heading != null ? heading : this.cam.heading) * Math.PI / 180;
    var tl = tilt != null ? tilt : this.cam.tilt;
    var mpp = 156543.03392 * Math.cos(ll.lat * Math.PI / 180) / Math.pow(2, z), k = 1 / Math.cos(Math.min(tl, 60) * Math.PI / 180);
    var dx = (off ? off[0] : 0) * mpp, dy = (off ? off[1] : 0) * mpp * k;
    var east = dx * Math.cos(h) - dy * Math.sin(h), north = -dx * Math.sin(h) - dy * Math.cos(h);
    var center = { lat: ll.lat - north / 110540, lng: ll.lng - east / (111320 * Math.cos(ll.lat * Math.PI / 180)) };
    this.setCamera({ center: center, zoom: z, heading: heading, tilt: tilt }, animate === false);
  };

  // ---------------- Leaflet-style view calls ----------------
  GMap.prototype.setView = function (ll, z, o) { this.setCamera({ center: ll, zoom: z != null ? z : this.cam.zoom }, o && o.animate === false); return this; };
  GMap.prototype.setZoom = function (z) { this.setCamera({ zoom: z }); return this; };
  GMap.prototype.zoomIn = function () { this.fire('userzoom'); this.setCamera({ zoom: Math.min(21, Math.round(this.cam.zoom) + 1) }); return this; };
  GMap.prototype.zoomOut = function () { this.fire('userzoom'); this.setCamera({ zoom: Math.max(3, Math.round(this.cam.zoom) - 1) }); return this; };
  /** Overview: north-up, flat, the whole thing in view (padding like Leaflet's paddingTopLeft / paddingBottomRight). */
  GMap.prototype.fitBounds = function (b, o) {
    if (!b || !b.isValid || !b.isValid()) return this;
    o = o || {};
    var tl = o.paddingTopLeft || [30, 30], br = o.paddingBottomRight || [30, 30];
    this._stopAnim();
    if (!this._g) { this.cam.center = { lat: (b.n + b.s) / 2, lng: (b.e + b.w) / 2 }; return this; }
    this.cam.heading = 0; this.cam.tilt = 0; this._apply();
    this._g.fitBounds({ north: b.n, south: b.s, east: b.e, west: b.w }, { left: tl[0], top: tl[1], right: br[0], bottom: br[1] });
    return this;
  };
  GMap.prototype.closePopup = function () { if (GL._iw) GL._iw.close(); return this; };

  GL._openPopup = function (marker) {
    var g = marker._m && marker._m.map;
    if (!g) return;
    if (!GL._iw) GL._iw = new gm.InfoWindow({ disableAutoPan: false });
    var content = typeof marker._popup === 'function' ? marker._popup() : marker._popup;
    var wrap = document.createElement('div'); wrap.className = 'gpop';
    if (typeof content === 'string') wrap.innerHTML = content; else wrap.appendChild(content);
    GL._iw.setContent(wrap);
    GL._iw.open({ map: g, anchor: marker._m });
  };

  /**
   * GL.map(id, {key, mapId, lang, dark, onReady(), onFail(reason)}) — loads the Maps JavaScript API (marker library) once.
   * Google prints the exact refusal reason to the console (e.g. ApiNotActivatedMapError); it's passed to onFail.
   */
  GL.map = function (div, o) {
    var m = new GMap(div, o);
    var mapErr = '', origErr = console.error, failed = false;
    console.error = function () {
      var t = Array.prototype.join.call(arguments, ' '), x = t.match(/([A-Za-z]+MapError)/);
      if (x && !mapErr) mapErr = x[1];
      return origErr.apply(console, arguments);
    };
    function fail(why) { if (failed) return; failed = true; if (o.onFail) o.onFail(why); }
    window.gm_authFailure = function () { setTimeout(function () { fail(mapErr || 'key refused'); }, 400); };
    window.__dnGmReady = function () {
      gm = google.maps;
      if (!gm.marker || !gm.marker.AdvancedMarkerElement) { fail('marker library missing'); return; }
      try { m._build(!!o.dark); } catch (e) { fail('map could not start: ' + e.message); return; }
      if (o.onReady) o.onReady(m);
    };
    var sc = document.createElement('script');
    sc.src = 'https://maps.googleapis.com/maps/api/js?key=' + encodeURIComponent(o.key) + '&v=weekly&libraries=marker&language=' +
      (o.lang || 'en') + '&region=TH&callback=__dnGmReady&loading=async';
    sc.async = true;
    sc.onerror = function () { fail('could not load maps.googleapis.com (no internet?)'); };
    document.head.appendChild(sc);
    setTimeout(function () { if (!gm) fail('Google Maps did not load within 20 s'); }, 20000);
    return m;
  };
})();
