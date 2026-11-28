/* Dolphin Nav — left panel info cards while driving: next direction, arrival battery, consumption,
   chargers nearby, now playing (the music card itself is rendered by media.js). Settings → Left panel → "3D road"
   switches the panel back to the 3D road view. */
'use strict';
(function () {
  var $ = DN.$, esc = DN.esc, ok = DN.ok, fmt = DN.fmt, S = function () { return DN.S; };
  function cap1(x) { return x ? x.charAt(0).toUpperCase() + x.slice(1) : x; }
  function set(el, html) { if (el._html !== html) { el._html = html; el.innerHTML = html; } }

  /** Info cards or the 3D road; the music card moves with it (a card in the list, or an overlay on the road). */
  DN.applyLeftPanel = function () {
    var road = S().leftPanel === 'road';
    document.body.classList.toggle('lp-road', road);
    var np = $('#np'), target = road ? $('.dp-road') : $('#dp-info');
    if (np && target && np.parentNode !== target) target.appendChild(np);
  };
  DN.applyLeftPanel();

  // ---------------- next direction ----------------
  function cardNext() {
    var nx = DN.next, el = $('#dpi-next');
    if (!DN.plan || !DN.live || !nx) return set(el, '');
    var st = nx.step;
    set(el, '<h5><span>Next</span></h5><div class="dpi-next">' + DN.arrowSvg(nx.kind, 'currentColor', 48) +
      '<div class="grow" style="min-width:0"><div class="dpi-big num">' + DN.distTxt(nx.dist) + '</div>' +
      '<div class="dpi-sub">' + esc(cap1(DN.sentence(st, 'en'))) + '</div></div></div>' +
      (nx.then ? '<div class="dpi-sub" style="margin-top:0.3rem">Then ' + esc(DN.sentence(nx.then, 'en')) + '</div>' : ''));
  }

  // ---------------- battery at the destination ----------------
  function cardArrive() {
    var el = $('#dpi-arrive'), pl = DN.plan, lv = DN.live;
    if (!pl || !lv) {
      return set(el, '<h5><span>Destination</span></h5><button class="where" data-a="search">🔍<b>Where to?</b></button>');
    }
    var dcls = lv.delta >= 0 ? 'soc-good' : lv.delta > -5 ? 'soc-warn' : 'soc-bad';
    set(el, '<h5><span>Arrive at ' + esc(DN.dest.name) + '</span></h5>' +
      '<div class="row"><div class="dpi-big num ' + DN.socClass(lv.arrive) + '">' + Math.round(lv.arrive) + '%</div>' +
      '<div class="grow small ' + dcls + '" style="margin-left:0.6rem">' + (lv.delta >= 0 ? '+' : '') + fmt(lv.delta, 1) + '% vs plan</div></div>' +
      '<div class="dpi-grid"><div><b class="num">' + DN.clock(lv.eta) + '</b><span>arrival</span></div>' +
      '<div><b class="num">' + fmt(lv.remKm, lv.remKm < 10 ? 1 : 0) + ' km</b><span>left</span></div>' +
      '<div><b class="num">' + DN.fmtDur(lv.remMin) + '</b><span>to go</span></div></div>' +
      (lv.nextStop ? '<div class="dpi-sub" style="margin-top:0.35rem">⚡ ' + esc(lv.nextStop.name) + ' in ' + fmt(lv.nextStopKm, 0) +
        ' km → charge to ' + lv.nextStop.target + '%</div>' : ''));
  }
  $('#dpi-arrive').addEventListener('click', function (e) {
    var t = e.target; while (t && t !== this && !t.getAttribute('data-a')) t = t.parentNode;
    if (t && t.getAttribute && t.getAttribute('data-a') === 'search') {
      $('#dp-exit').click(); DN.showTab('route'); setTimeout(function () { $('#q').focus(); }, 300);
    }
  });

  // ---------------- consumption ----------------
  function avgTrips() {
    var a = (DN.trips || []).filter(function (x) { return ok(x.cons) && x.distKm >= 3; }).slice(-10);
    return a.length ? a.reduce(function (s, x) { return s + x.cons; }, 0) / a.length : NaN;
  }
  function cardCons() {
    var el = $('#dpi-cons'), t = DN.t || {}, trip = t.trip, cap = S().capacity, soc = DN.socNow().soc;
    var km = trip && ok(trip.km) ? trip.km : NaN;
    var used = trip && ok(trip.startSoc) && ok(soc) ? Math.max(0, trip.startSoc - soc) * cap / 100 : NaN;
    var cons, label;
    if (km >= 1 && used > 0) { cons = used / km * 100; label = 'this trip'; }
    else if (ok(t.recentCons)) { cons = t.recentCons; label = 'car, recent'; }
    else { cons = avgTrips(); label = 'last trips'; }
    var avg = avgTrips(), planC = DN.plan ? DN.plan.P.totKwh / DN.plan.P.totKm * 100 : NaN;
    var extra = [ok(avg) ? 'avg 10 trips ' + fmt(avg, 1) : '', ok(planC) ? 'route plan ' + fmt(planC, 1) : ''].filter(Boolean).join(' · ');
    set(el, '<h5><span>Consumption</span><span>' + label + '</span></h5>' +
      '<div class="row"><div class="dpi-big num">' + fmt(cons, 1) + '</div><div class="small muted" style="margin-left:0.4rem">kWh/100km</div></div>' +
      '<div class="dpi-grid"><div><b class="num">' + (ok(km) ? fmt(km, 1) : '–') + '</b><span>trip km</span></div>' +
      '<div><b class="num">' + (ok(used) ? fmt(used, 1) : '–') + '</b><span>kWh used</span></div>' +
      '<div><b class="num">฿' + (ok(used) ? fmt(used * S().priceHome, 0) : '–') + '</b><span>cost</span></div></div>' +
      (extra ? '<div class="dpi-sub" style="margin-top:0.35rem">' + extra + ' kWh/100km</div>' : ''));
  }

  // ---------------- chargers nearby (Google + OpenStreetMap; refreshed every 5 km or 10 min) ----------------
  var chg = { list: null, at: 0, ll: null, busy: false, err: '' };
  function refreshChargers(force) {
    var c = DN.carLL;
    if (!c || chg.busy || !DN.chargersNear) return;
    var stale = !chg.list || Date.now() - chg.at > 600000 || (chg.ll && DN.hav(chg.ll, c) > 5);
    if (!stale && !force) return;
    chg.busy = true;
    DN.chargersNear(c).then(function (list) {
      list.forEach(function (x) { x.d = DN.hav(c, [x.lat, x.lng]); });
      list.sort(function (a, b) { return (b.dc - a.dc) || a.d - b.d; });
      chg = { list: list.slice(0, 3), at: Date.now(), ll: c, busy: false, err: '' };
      cardChg();
    }, function (e) { chg.busy = false; chg.at = Date.now(); chg.ll = c; chg.err = e.message; cardChg(); });
  }
  function cardChg() {
    var el = $('#dpi-chg'), rows;
    if (!chg.list) rows = '<div class="dpi-sub">' + (chg.err ? 'Couldn\'t load chargers (' + esc(chg.err.slice(0, 60)) + ')' : '<span class="spinner"></span>Looking…') + '</div>';
    else if (!chg.list.length) rows = '<div class="dpi-sub">No chargers within 15 km.</div>';
    else rows = chg.list.map(function (x, i) {
      var av = x.avail != null && x.total ? (x.avail ? ' · 🟢 ' : ' · 🔴 ') + x.avail + '/' + x.total + ' free' : '';
      return '<div class="dpi-chg" data-i="' + i + '"><div class="ic' + (x.dc ? '' : ' ac') + '">' + (x.dc ? '⚡' : '🔌') + '</div>' +
        '<div class="grow" style="min-width:0"><div class="t1">' + esc(x.name) + '</div><div class="t2">' + fmt(x.d, 1) + ' km · ' +
        (x.dc ? 'DC ' : 'AC ') + (x.kwKnown ? Math.round(x.kw) + ' kW' : '') + av + '</div></div></div>';
    }).join('');
    set(el, '<h5><span>Chargers nearby</span><button data-a="refresh">↻ Refresh</button></h5>' + rows);
  }
  $('#dpi-chg').addEventListener('click', function (e) {
    var t = e.target; while (t && t !== this && !t.getAttribute('data-a') && !t.getAttribute('data-i')) t = t.parentNode;
    if (!t || t === this) return;
    if (t.getAttribute('data-a') === 'refresh') { chg.list = null; cardChg(); refreshChargers(true); return; }
    var x = chg.list && chg.list[+t.getAttribute('data-i')];
    if (x) DN.setDest({ name: x.name, addr: (x.dc ? 'DC ' : 'AC ') + (x.kwKnown ? Math.round(x.kw) + ' kW' : ''), lat: x.lat, lng: x.lng });
  });

  DN.hooks.tel.push(function () {
    if (!DN.driveOn || S().leftPanel === 'road') return;
    cardNext(); cardArrive(); cardCons(); cardChg();
    refreshChargers(false);
  });
})();
