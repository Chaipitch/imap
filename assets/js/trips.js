/* Dolphin Nav — Trips tab: totals, kWh/100km chart, trip list + detail (path, edit, delete), charges. */
'use strict';
(function () {
  var $ = DN.$, esc = DN.esc, ok = DN.ok, fmt = DN.fmt, map = DN.map;
  var el = $('#tab-trips'), pathLayer = DN.L.layerGroup().addTo(map), detailId = null;
  var DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function day(ms) { var d = new Date(ms); return DAYS[d.getDay()] + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()]; }
  function startOfWeek() { var d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getTime(); }
  function startOfMonth() { var d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(1); return d.getTime(); }

  function totals(since) {
    var km = 0, kwh = 0, kmE = 0, cost = 0, n = 0;
    DN.trips.forEach(function (t) {
      if (t.start < since) return;
      n++;
      if (ok(t.distKm)) km += t.distKm;
      if (ok(t.kwh) && ok(t.distKm)) { kwh += t.kwh; kmE += t.distKm; }
      if (ok(t.cost)) cost += t.cost;
    });
    return { n: n, km: km, kwh: kwh, cons: kmE > 1 ? kwh / kmE * 100 : NaN, cost: cost };
  }
  function totalsCard(label, x) {
    return '<div class="card"><div class="row between"><b>' + label + '</b><span class="small muted">' + x.n + ' trips</span></div><div class="k">' +
      '<div><b class="num">' + fmt(x.km, 0) + '</b><span>km</span></div><div><b class="num">' + fmt(x.kwh, 1) + '</b><span>kWh</span></div>' +
      '<div><b class="num">' + fmt(x.cons, 1) + '</b><span>kWh/100km</span></div><div><b class="num">฿' + fmt(x.cost, 0) + '</b><span>cost</span></div></div></div>';
  }

  /** Single-series bar chart: kWh/100km for the last 20 trips, dashed line = their average. */
  function chart(list) {
    var a = list.filter(function (t) { return ok(t.cons); }).slice(-20);
    if (a.length < 2) return '<div class="card muted small">The chart appears after a few logged trips.</div>';
    var W = 560, H = 170, padL = 30, padB = 20, padT = 8, n = a.length;
    var max = Math.max(20, Math.ceil(Math.max.apply(null, a.map(function (t) { return t.cons; })) / 5) * 5);
    var avg = a.reduce(function (s, t) { return s + t.cons; }, 0) / n;
    var bw = (W - padL) / n, y = function (v) { return padT + (H - padT - padB) * (1 - v / max); };
    var g = '';
    for (var v = 0; v <= max; v += 5) {
      g += '<line class="grid" x1="' + padL + '" x2="' + W + '" y1="' + y(v) + '" y2="' + y(v) + '"/>' +
        '<text class="axis" x="' + (padL - 6) + '" y="' + (y(v) + 4) + '" text-anchor="end">' + v + '</text>';
    }
    var bars = a.map(function (t, i) {
      var x = padL + i * bw + 1, w = Math.max(2, bw - 2), top = y(t.cons), h = y(0) - top, r = Math.min(4, w / 2, h);
      // rounded top, square at the baseline
      var d = 'M' + x + ' ' + y(0) + 'V' + (top + r) + 'Q' + x + ' ' + top + ' ' + (x + r) + ' ' + top + 'H' + (x + w - r) +
        'Q' + (x + w) + ' ' + top + ' ' + (x + w) + ' ' + (top + r) + 'V' + y(0) + 'Z';
      return '<path class="bar' + (t.id === detailId ? ' sel' : '') + '" d="' + d + '"/>' +
        '<rect x="' + (padL + i * bw) + '" y="0" width="' + bw + '" height="' + H + '" fill="transparent" data-i="' + i + '"/>';
    }).join('');
    var labels = [0, Math.floor(n / 2), n - 1].map(function (i) {
      return '<text class="axis" x="' + (padL + (i + 0.5) * bw) + '" y="' + (H - 4) + '" text-anchor="middle">' + day(a[i].start).slice(4) + '</text>';
    }).join('');
    DN._chartTrips = a;
    return '<div class="card"><div class="row between"><b>kWh/100km · last ' + n + ' trips</b><span class="small muted">avg ' + fmt(avg, 1) + ' (dashed)</span></div>' +
      '<div class="chart" id="chart"><svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none">' + g + bars +
      '<line class="avg" x1="' + padL + '" x2="' + W + '" y1="' + y(avg) + '" y2="' + y(avg) + '"/>' + labels + '</svg>' +
      '<div class="tip hidden" id="chart-tip"></div></div><div class="small muted">Tap a bar to open that trip.</div></div>';
  }

  function wireChart() {
    var c = $('#chart'); if (!c) return;
    var tip = $('#chart-tip');
    function at(e) {
      var r = e.target.getAttribute && e.target.getAttribute('data-i');
      return r == null ? null : DN._chartTrips[+r];
    }
    c.addEventListener('mousemove', function (e) {
      var t = at(e); if (!t) { tip.classList.add('hidden'); return; }
      var box = c.getBoundingClientRect();
      tip.innerHTML = '<b>' + fmt(t.cons, 1) + ' kWh/100km</b><br>' + day(t.start) + ' ' + DN.clock(t.start) + ' · ' + fmt(t.distKm, 1) + ' km';
      tip.style.left = (e.clientX - box.left) + 'px'; tip.style.top = (e.clientY - box.top) + 'px';
      tip.classList.remove('hidden');
    });
    c.addEventListener('mouseleave', function () { tip.classList.add('hidden'); });
    c.addEventListener('click', function (e) { var t = at(e); if (t) openDetail(t.id); });
  }

  function tripRow(t) {
    return '<div class="item trip" data-id="' + esc(t.id) + '"><div class="grow"><div class="t1"><b>' + DN.clock(t.start) + '</b>' +
      fmt(t.distKm, 1) + ' km · ' + fmt(t.kwh, 1) + ' kWh</div><div class="t2">' + fmt(t.startSoc, 0) + '% → ' + fmt(t.endSoc, 0) + '% · ' +
      DN.fmtDur(t.durMin) + ' · avg ' + fmt(t.avgSpeed, 0) + ' km/h</div></div>' +
      '<div class="r"><div class="num"><b>' + fmt(t.cons, 1) + '</b></div><div class="t2">฿' + fmt(t.cost, 0) + '</div></div></div>';
  }

  function render() {
    if (detailId) return renderDetail();
    var trips = DN.trips, wk = totals(startOfWeek()), mo = totals(startOfMonth()), all = totals(0);
    var html = '<div class="totals">' + totalsCard('This week', wk) + totalsCard('This month', mo) + '</div>' + chart(trips);
    html += '<div class="card"><div class="row between"><h3>Trips</h3><span class="small muted">all time ' + fmt(all.km, 0) + ' km · ' + fmt(all.cons, 1) + ' kWh/100km</span></div>';
    if (!trips.length) html += '<div class="muted">No trips yet. Trips are logged automatically when the car moves.</div>';
    var lastDay = '';
    trips.slice().reverse().slice(0, 150).forEach(function (t) {
      var d = day(t.start);
      if (d !== lastDay) { html += '<h4>' + d + '</h4>'; lastDay = d; }
      html += tripRow(t);
    });
    html += '</div>';
    var ch = DN.charges.slice().reverse().slice(0, 40);
    html += '<div class="card"><h3>Charging sessions</h3>' + (ch.length ? '' : '<div class="muted small">Detected when the battery is higher at the start of a trip than at the end of the previous one.</div>') +
      ch.map(function (c) {
        return '<div class="item" data-ch="' + esc(c.id) + '"><div class="ic">🔌</div><div class="grow"><div class="t1">' + day(c.to) + ' · ' +
          fmt(c.startSoc, 0) + '% → ' + fmt(c.endSoc, 0) + '%</div><div class="t2">+' + fmt(c.kwh, 1) + ' kWh · ≈ ฿' + fmt(c.kwh * DN.S.priceHome, 0) +
          ' at home rate</div></div><button class="btn danger" data-del="' + esc(c.id) + '">✕</button></div>';
      }).join('') + '</div>';
    el.innerHTML = html;
    wireChart();
    DN.$$('.trip', el).forEach(function (r) { r.onclick = function () { openDetail(r.getAttribute('data-id')); }; });
    DN.$$('[data-del]', el).forEach(function (b) {
      b.onclick = function (e) {
        e.stopPropagation();
        if (b.getAttribute('data-armed')) { DN.B.deleteCharge(b.getAttribute('data-del')); DN.loadData(); render(); }
        else { b.setAttribute('data-armed', '1'); b.textContent = 'Delete?'; }
      };
    });
  }

  function openDetail(id) {
    detailId = id;
    DN.backStack.push(closeDetail);
    renderDetail();
    el.scrollTop = 0;
  }
  function closeDetail() {
    detailId = null; pathLayer.clearLayers();
    DN.backStack = DN.backStack.filter(function (f) { return f !== closeDetail; });
    render();
  }

  function stat(v, l) { return '<div class="kpi"><div class="v num">' + v + '</div><div class="l">' + l + '</div></div>'; }

  function renderDetail() {
    var t = DN.trips.filter(function (x) { return x.id === detailId; })[0];
    if (!t) { detailId = null; return render(); }
    el.innerHTML = '<div class="card"><div class="row"><button class="btn" id="t-back">‹ Back</button><div class="grow">' +
      '<b>' + day(t.start) + '</b> <span class="muted">' + DN.clock(t.start) + ' → ' + DN.clock(t.end) + '</span></div></div>' +
      '<div class="statgrid">' + stat(fmt(t.distKm, 1), 'km') + stat(fmt(t.kwh, 2), 'kWh (' + esc(t.kwhSource || '?') + ')') + stat(fmt(t.cons, 1), 'kWh/100km') +
      stat('฿' + fmt(t.cost, 0), 'cost (home rate)') + stat(fmt(t.avgSpeed, 0), 'avg km/h') + stat(fmt(t.maxSpeed, 0), 'max km/h') +
      stat(DN.fmtDur(t.durMin), 'duration') + stat(DN.fmtDur(t.driveMin), 'moving') +
      stat(ok(t.endOdo) ? fmt(t.endOdo, 0) : '–', 'odometer km') + '</div>' +
      (ok(t.carCons) ? '<div class="small muted">Car display: ' + fmt(t.carCons, 1) + ' kWh/100km recent</div>' : '') +
      '<h4>Battery %</h4><div class="editrow"><div><label>Start</label><input id="t-s" type="number" step="0.1" min="0" max="100" value="' + (ok(t.startSoc) ? t.startSoc : '') + '"></div>' +
      '<div><label>End</label><input id="t-e" type="number" step="0.1" min="0" max="100" value="' + (ok(t.endSoc) ? t.endSoc : '') + '"></div></div>' +
      '<div class="btns"><button class="btn primary" id="t-save">Save battery %</button><button class="btn danger" id="t-del">Delete trip</button></div>' +
      '<div class="small muted" style="margin-top:0.5rem">Editing the battery % recalculates kWh, kWh/100km and cost (when the car\'s kWh meter is not available).</div></div>';
    $('#t-back').onclick = closeDetail;
    $('#t-save').onclick = function () {
      var p = {}, s = parseFloat($('#t-s').value), e = parseFloat($('#t-e').value);
      if (ok(s)) p.startSoc = s; if (ok(e)) p.endSoc = e;
      DN.B.updateTrip(t.id, p); DN.loadData(); renderDetail(); DN.toast('Trip updated');
    };
    $('#t-del').onclick = function () {
      var b = this;
      if (!b.getAttribute('data-armed')) { b.setAttribute('data-armed', '1'); b.textContent = 'Tap again to delete'; return; }
      DN.B.deleteTrip(t.id); DN.loadData(); closeDetail(); DN.toast('Trip deleted');
    };
    // draw the path
    pathLayer.clearLayers();
    var path = (t.path || []).filter(function (p) { return p && ok(p[0]); });
    if (path.length > 1) {
      DN.follow(false);
      DN.L.polyline(path, { color: '#000', weight: 9, opacity: 0.4, interactive: false }).addTo(pathLayer);
      DN.L.polyline(path, { color: '#3ea6ff', weight: 5, opacity: 0.95, interactive: false }).addTo(pathLayer);
      DN.L.circleMarker(path[0], { radius: 7, color: '#fff', weight: 2, fillColor: '#34d07b', fillOpacity: 1 }).addTo(pathLayer);
      DN.L.circleMarker(path[path.length - 1], { radius: 7, color: '#fff', weight: 2, fillColor: '#ff5a5f', fillOpacity: 1 }).addTo(pathLayer);
      map.fitBounds(DN.L.latLngBounds(path), DN.fitOpts());
    }
  }

  DN.hooks.tab.push(function (name) {
    if (name === 'trips') { DN.loadData(); render(); }
    else if (detailId) { detailId = null; pathLayer.clearLayers(); }
  });
  DN.renderTrips = render;
})();
