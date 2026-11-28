/* Dolphin Nav — Settings tab (car, energy model, prices, Telegram, Google, launcher, diagnostics). */
'use strict';
(function () {
  var $ = DN.$, esc = DN.esc, ok = DN.ok, fmt = DN.fmt;
  var el = $('#tab-settings');

  function num(key, label, step, min, max, unit) {
    return '<div class="field"><label>' + label + (unit ? ' (' + unit + ')' : '') + '</label><input type="number" data-k="' + key + '" step="' + step +
      '" min="' + min + '" max="' + max + '" value="' + esc(DN.S[key]) + '"></div>';
  }
  function toggle(key, label) {
    return '<label class="toggle"><span>' + label + '</span><input type="checkbox" data-k="' + key + '"' + (DN.S[key] ? ' checked' : '') + '></label>';
  }
  function seg(key, opts) {
    return '<div class="seg" data-seg="' + key + '">' + opts.map(function (o) {
      return '<button data-v="' + o[0] + '" class="' + (String(DN.S[key]) === String(o[0]) ? 'on' : '') + '">' + o[1] + '</button>';
    }).join('') + '</div>';
  }

  function render() {
    DN.loadSettings();
    var s = DN.S, cal = DN.calib(), home = DN.B.homeInfo() || {};
    var variants = Object.keys(DN.VARIANTS).map(function (k) {
      return '<option value="' + k + '"' + (s.variant === k ? ' selected' : '') + '>' + esc(DN.VARIANTS[k].name) + '</option>';
    }).join('');
    el.innerHTML =
      '<div class="card"><h3>🚗 Car</h3><div class="field"><label>Variant</label><select data-k="variant">' + variants + '</select></div>' +
      '<div class="fields2">' + num('capacity', 'Usable battery', 0.01, 30, 100, 'kWh') + num('dcKw', 'Max DC charging', 1, 20, 200, 'kW') + '</div>' +
      '<div class="small muted">AC charging is 7 kW on all Thai Dolphins.</div></div>' +

      '<div class="card"><h3>🔋 Trip planning</h3><div class="fields2">' +
      num('reserve', 'Arrive with at least', 1, 0, 50, '%') + num('arriveMin', 'Min. at a charger', 1, 0, 40, '%') +
      num('maxCharge', 'Charge stops up to', 1, 50, 100, '%') + num('acKw', 'A/C load', 0.1, 0, 3, 'kW') + '</div>' +
      '<div class="field"><label>Driving style</label>' + seg('style', [[0.92, 'Eco'], [1, 'Normal'], [1.1, 'Brisk'], [1.2, 'Sport']]) + '</div>' +
      '<div class="small muted">Calibration from your last trips: ×' + cal.factor.toFixed(2) +
      (cal.n >= 3 ? ' (median of ' + cal.n + ' trips' + (ok(cal.raw) && cal.raw !== cal.factor ? ', raw ' + cal.raw.toFixed(2) + ' clamped' : '') + ')' : ' — needs 3+ logged trips, using 1.00') + '</div></div>' +

      '<div class="card"><h3>฿ Prices & alerts</h3><div class="fields2">' + num('priceHome', 'Home', 0.1, 0, 30, '฿/kWh') + num('priceDc', 'Public DC', 0.1, 0, 30, '฿/kWh') +
      num('chargeAlert', 'Tell my phone at', 1, 50, 100, '%') + num('manualSoc', 'Battery % (if no car data)', 1, 1, 100, '%') + '</div></div>' +

      '<div class="card"><h3>📱 Telegram</h3>' +
      '<div class="small muted" style="margin-bottom:0.5rem">1. In Telegram, message <b>@BotFather</b> → /newbot → copy the token here. 2. Open your new bot on your phone and send <b>/start</b> — it pairs automatically.</div>' +
      '<div class="field"><label>Bot token</label><input type="password" data-k="tgToken" value="' + esc(s.tgToken) + '" placeholder="123456:ABC…" autocomplete="off"></div>' +
      '<div class="row"><div class="grow small">' + (s.tgChat ? 'Paired with chat <b>' + esc(s.tgChat) + '</b>' : '<span class="muted">Not paired yet</span>') + '</div>' +
      (s.tgChat ? '<button class="btn" id="tg-unpair">Unpair</button>' : '') + '<button class="btn primary" id="tg-test">Test</button></div>' +
      '<div class="small" id="tg-res" style="margin:0.4rem 0"></div>' +
      toggle('tgLive', 'Share live location while driving') + toggle('tgTrips', 'Send a summary after each trip') + toggle('tgAlerts', 'Low battery & charge-target alerts') + '</div>' +

      '<div class="card"><h3>🗺️ Map & Google (optional)</h3>' +
      '<div class="field"><label>Map style</label>' + seg('mapStyle', [['dark', 'Dark'], ['light', 'Light']]) + '</div>' +
      '<div class="small muted" style="margin-bottom:0.5rem">Free by default: OpenStreetMap search (Photon) and routing (OSRM, no traffic). ' +
      'With a Google Cloud API key (enable <b>Places API (New)</b> and <b>Routes API</b>; billing required) search finds more Thai places and routes use live traffic. ' +
      'The battery prediction is always this app\'s own model.</div>' +
      '<div class="field"><label>Google API key</label><input type="password" data-k="gKey" value="' + esc(s.gKey) + '" placeholder="AIza…" autocomplete="off"></div>' +
      toggle('gSearch', 'Use Google for search') + toggle('gRoute', 'Use Google for routes (traffic)') + '</div>' +

      '<div class="card"><h3>🏠 Launcher</h3>' +
      '<div class="small" style="margin-bottom:0.5rem">' + (home.isDefault ? '✅ Dolphin Nav is the Home screen.' : 'Dolphin Nav is not the Home screen.') +
      (home.other ? ' Stock launcher: <b>' + esc(home.other) + '</b> (⌂ in the dock always opens it).' : '') + '</div>' +
      '<div class="small muted" style="margin-bottom:0.5rem">To make it the Home screen, press the car\'s Home button and choose Dolphin Nav → Always, or use the button below. ' +
      'To undo, open the same screen and pick the BYD launcher. Untested on every DiLink firmware — some may reset it.</div>' +
      '<div class="btns"><button class="btn" id="home-set">Default Home app…</button><button class="btn" id="apps-refresh">Reload app list</button></div></div>' +

      '<div class="card"><h3>🔧 Diagnostics</h3><div class="small muted">Shows the raw values the car\'s API returns, to check the names in CarData.java on this firmware.</div>' +
      '<div class="btns"><button class="btn" id="diag">Run diagnostics</button></div><div id="diag-out"></div></div>' +
      '<div class="small muted" style="text-align:center;margin:0.5rem 0 1rem">Dolphin Nav 1.0 · personal use · map © OpenStreetMap contributors © CARTO</div>';

    DN.$$('[data-k]', el).forEach(function (inp) {
      inp.addEventListener('change', function () {
        var k = inp.getAttribute('data-k'), v;
        if (inp.type === 'checkbox') v = inp.checked;
        else if (inp.type === 'number') { v = parseFloat(inp.value); if (!ok(v)) return; }
        else v = inp.value.trim();
        var patch = {}; patch[k] = v;
        if (k === 'variant' && DN.VARIANTS[v] && v !== 'custom') { patch.capacity = DN.VARIANTS[v].capacity; patch.dcKw = DN.VARIANTS[v].dcKw; }
        if (k === 'capacity' || k === 'dcKw') patch.variant = 'custom';
        DN.save(patch);
        if (k === 'variant' || k === 'capacity' || k === 'dcKw' || k === 'tgToken') render();
        if (DN.onSettingsChanged && /capacity|dcKw|variant|reserve|arriveMin|maxCharge|acKw|manualSoc|gKey|gRoute/.test(k)) DN.onSettingsChanged();
      });
    });
    DN.$$('[data-seg]', el).forEach(function (g) {
      DN.$$('button', g).forEach(function (b) {
        b.onclick = function () {
          var k = g.getAttribute('data-seg'), v = b.getAttribute('data-v'), patch = {};
          patch[k] = k === 'style' ? parseFloat(v) : v;
          DN.save(patch);
          if (k === 'mapStyle') DN.setMapStyle(v);
          if (k === 'style' && DN.onSettingsChanged) DN.onSettingsChanged();
          render();
        };
      });
    });
    $('#tg-test').onclick = function () { $('#tg-res').innerHTML = '<span class="spinner"></span>Testing…'; DN.B.telegramTest(); };
    var up = $('#tg-unpair'); if (up) up.onclick = function () { DN.save({ tgChat: '' }); render(); };
    $('#home-set').onclick = function () { DN.B.openHomeSettings(); };
    $('#apps-refresh').onclick = function () { if (DN.reloadApps) DN.reloadApps(true); DN.toast('App list reloaded'); };
    $('#diag').onclick = function () {
      var d = DN.B.diag() || {}, rows = (d.values || []).map(function (r) {
        return '<tr><td>' + esc(r.name) + '</td>' + (r.error ? '<td class="err">' + esc(r.error) + '</td>' : '<td class="ok num">' + esc(r.value) + '</td>') + '</tr>';
      }).join('');
      $('#diag-out').innerHTML = '<table class="diag"><tr><td>Android</td><td>' + esc(d.android) + '</td></tr><tr><td>Model</td><td>' + esc(d.model) + '</td></tr>' +
        '<tr><td>Firmware</td><td>' + esc(d.firmware || '–') + '</td></tr><tr><td>Logger running</td><td>' + (d.serviceRunning ? 'yes' : 'no') + '</td></tr>' +
        '<tr><td>Location permission</td><td>' + (d.locationPermission ? 'yes' : 'no') + '</td></tr>' + rows + '</table>' +
        '<h4>Raw telemetry</h4><pre class="raw">' + esc(JSON.stringify(d.telemetry || DN.t, null, 1)) + '</pre>';
    };
  }

  window.onTelegramTest = function (msg) { var r = $('#tg-res'); if (r) r.textContent = msg; DN.loadSettings(); };
  DN.hooks.tab.push(function (name) { if (name === 'settings') render(); });
})();
