/* Dolphin Nav — Tesla-style dock: clock + battery, pinned apps, app drawer, stock BYD home. Starts the app. */
'use strict';
(function () {
  var $ = DN.$, esc = DN.esc;
  var apps = [], defaultPins = ['spotify', 'youtube', 'joox', 'music', 'radio', 'phone', 'camera', 'settings'];

  function iconHtml(a) {
    return a.icon ? '<img src="' + a.icon + '" alt="">' : '<span class="letter">' + esc((a.label || '?').charAt(0).toUpperCase()) + '</span>';
  }
  function pins() {
    var p = DN.S.dockApps;
    if (p && p.length) return p;
    // first run: guess a few useful ones
    var out = [];
    defaultPins.forEach(function (w) {
      apps.forEach(function (a) { if (out.length < 6 && out.indexOf(a.pkg) < 0 && (a.label + ' ' + a.pkg).toLowerCase().indexOf(w) >= 0) out.push(a.pkg); });
    });
    return out;
  }
  function byPkg(pkg) { return apps.filter(function (a) { return a.pkg === pkg; })[0]; }
  function launch(a) { if (!DN.B.launch(a.pkg, a.cls)) DN.toast('Could not open ' + a.label); }

  function renderDock() {
    var list = pins().map(byPkg).filter(Boolean);
    $('#dk-apps').innerHTML = '<button class="dk-app on" data-nav="1" title="Navigation">🧭</button>' + list.map(function (a, i) {
      return '<button class="dk-app" data-i="' + i + '" title="' + esc(a.label) + '">' + iconHtml(a) + '</button>';
    }).join('');
    DN.$$('#dk-apps .dk-app').forEach(function (b) {
      b.onclick = function () {
        if (b.getAttribute('data-nav')) { DN.showTab('route'); $('#q').focus(); return; }
        launch(list[+b.getAttribute('data-i')]);
      };
    });
  }

  function renderDrawer() {
    var p = pins();
    var sorted = apps.slice().sort(function (a, b) { return a.label.localeCompare(b.label); });
    $('#apps-grid').innerHTML = sorted.map(function (a, i) {
      var on = p.indexOf(a.pkg) >= 0;
      return '<div class="app-tile" data-i="' + i + '">' + iconHtml(a) + '<div class="nm">' + esc(a.label) + '</div>' +
        '<button class="pinb' + (on ? ' on' : '') + '" data-pin="' + i + '">' + (on ? '★' : '☆') + '</button></div>';
    }).join('') || '<div class="muted">No apps found.</div>';
    DN.$$('#apps-grid .app-tile').forEach(function (t) {
      t.onclick = function (e) {
        var a = sorted[+t.getAttribute('data-i')];
        if (e.target.getAttribute('data-pin') != null) {
          var cur = pins().slice(), k = cur.indexOf(a.pkg);
          if (k >= 0) cur.splice(k, 1); else cur.push(a.pkg);
          DN.save({ dockApps: cur.length ? cur : ['-'] });   // '-' = user chose an empty dock
          renderDrawer(); renderDock();
          return;
        }
        closeDrawer(); launch(a);
      };
    });
  }
  function openDrawer() { renderDrawer(); $('#drawer').classList.remove('hidden'); DN.backStack.push(closeDrawer); }
  function closeDrawer() { $('#drawer').classList.add('hidden'); DN.backStack = DN.backStack.filter(function (f) { return f !== closeDrawer; }); }

  DN.reloadApps = function (refresh) {
    try { apps = DN.B.apps(refresh) || []; } catch (e) { apps = []; }
    apps.forEach(function (a) { a.label = a.label || a.pkg; });
    renderDock();
  };

  $('#dk-all').onclick = openDrawer;
  $('#drawer-close').onclick = closeDrawer;
  $('#drawer').addEventListener('click', function (e) { if (e.target.id === 'drawer') closeDrawer(); });
  $('#dk-home').onclick = function () { if (!DN.B.systemHome()) DN.toast('No other home screen found'); };
  $('#dk-car').onclick = function () { DN.setPanel($('#panel').classList.contains('collapsed')); };

  function clock() {
    $('#dk-clock').textContent = DN.clock(Date.now());
    var s = DN.socNow();
    $('#dk-soc').textContent = Math.round(s.soc) + '%' + (DN.t && DN.t.charging ? ' ⚡' : '') + (DN.t && DN.t.moving ? ' · driving' : '');
  }
  setInterval(clock, 5000);

  // ---------------- start ----------------
  renderDock();
  DN.startLoop();
  clock();
  setTimeout(function () { DN.reloadApps(false); }, 1200);   // icon loading is slow on the head unit; don't block the map
})();
