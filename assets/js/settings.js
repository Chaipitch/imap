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

  function text(key, label, ph) {
    return '<div class="field"><label>' + label + '</label><input type="text" data-k="' + key + '" value="' + esc(DN.S[key]) + '" placeholder="' + esc(ph || '') + '" spellcheck="false" autocomplete="off"></div>';
  }

  function render() {
    DN.loadSettings();
    var s = DN.S, cal = DN.calib(), home = DN.B.homeInfo() || {}, tts = DN.B.ttsInfo ? DN.B.ttsInfo() : {}, gu = DN.gUsage();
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
      '<div class="field"><label>Map style</label>' + seg('mapStyle', [['auto', 'Auto (day/night)'], ['light', 'Light'], ['dark', 'Dark']]) + '</div>' +
      '<div class="small muted" style="margin-bottom:0.5rem">Map tiles: without a key the map uses OpenStreetMap\'s own tiles. For the nicer CARTO dark/light maps, ' +
      'get a free key at carto.com/basemaps/apikey (free for personal use) <b>without website restrictions</b> and paste it here.</div>' +
      '<div class="field"><label>CARTO map key (optional — not a Google key)</label><input type="password" data-k="cartoKey" value="' + esc(s.cartoKey) + '" placeholder="leave empty to use OpenStreetMap tiles" autocomplete="off"></div>' +
      '<div class="small muted" style="margin-bottom:0.5rem">Free by default: OpenStreetMap search (Photon) and routing (OSRM, no traffic). ' +
      'With a Google Cloud API key (enable <b>Places API (New)</b>, <b>Routes API</b> and <b>Maps JavaScript API</b>; billing required) the app uses Google for the map, ' +
      'search, traffic-aware routes and chargers (with live free/busy where Google has it). The 3D road view and speed limits always come from OpenStreetMap. ' +
      'The battery prediction is always this app\'s own model.</div>' +
      '<div class="field"><label>Google API key (search + routes only — not the map)</label><input type="password" data-k="gKey" value="' + esc(s.gKey) + '" placeholder="AIza…" autocomplete="off"></div>' +
      toggle('gTiles', 'Use Google for the map') +
      '<div class="field"><label>Google Map ID (optional)</label><input type="text" data-k="gMapId" value="' + esc(s.gMapId) + '" placeholder="empty = Google\'s demo map ID" spellcheck="false" autocomplete="off"></div>' +
      toggle('mapHeadingUp', 'Map turns with the car while driving') + toggle('mapTilt', '3D tilt while driving') + toggle('gSearch', 'Use Google for search') + toggle('gRoute', 'Use Google for routes (traffic)') +
      toggle('gChargers', 'Use Google for chargers (live availability)') +
      '<div class="small muted">Map now: ' + ({ google: 'Google', carto: 'CARTO', osm: 'OpenStreetMap' }[DN.tileProvider()] || '…') + '. This month: ' +
      (gu.maps || 0) + ' map loads, ' + (gu.search || 0) + ' searches, ' + (gu.route || 0) + ' routes, ' +
      (gu.chargers || 0) + ' charger lookups. Each switches back to the free service before Google\'s free amount runs out ' +
      '(map loads 9,000 · searches/routes 4,500 · chargers 900).</div>' +
      (function () {
        var le = DN.lastGoogleError || DN.ls.get('lastGoogleError', null);
        return le ? '<h4>Last Google error · ' + esc(new Date(le.at).toLocaleString()) + ' · ' + esc(le.host) + '</h4><pre class="raw">' + esc(le.text) + '</pre>' : '';
      })() +
      '<div class="btns"><button class="btn" id="g-retry">Retry Google now</button></div></div>' +

      '<div class="card"><h3>🧭 Drive view & voice</h3>' + toggle('autoDrive', 'Switch to drive view when the car moves') + toggle('voiceOn', 'Spoken directions') +
      '<div class="field"><label>Left panel while driving</label>' + seg('leftPanel', [['info', 'Info cards'], ['road', '3D road']]) + '</div>' +
      '<div class="field"><label>Road view style</label>' + seg('sceneStyle', [['auto', 'Match map'], ['light', 'Light'], ['dark', 'Dark']]) + '</div>' +
      '<div class="field"><label>Car colour in the road view</label>' + seg('carColor', [['blue', 'Blue'], ['white', 'White'], ['grey', 'Grey'], ['red', 'Red'], ['pink', 'Pink'], ['green', 'Green']]) + '</div>' +
      '<div class="field"><label>Voice language</label>' + seg('voiceLang', [['en', 'English'], ['th', 'ไทย']]) + '</div>' +
      '<div class="small muted">' + (tts.ready ? 'Voice engine ready' + (tts.engine ? ' (' + esc(tts.engine) + ')' : '') + ' · Thai ' + (tts.th ? '✓' : '✗ not installed') + ' · English ' + (tts.en ? '✓' : '✗') : 'Voice engine not ready') +
      '</div><div class="btns"><button class="btn" id="voice-test">Test voice</button><button class="btn" id="music-access">Music info access</button></div>' +
      '<div class="small muted" style="margin-top:0.4rem">Music shows at the bottom of the drive view while it plays. Android needs "Notification access" for Dolphin Nav once.</div></div>' +

      '<div class="card"><h3>📷 Camera when signalling</h3>' + toggle('camOnSignal', 'Open a camera window while the indicator is on') +
      '<div class="small muted" style="margin-bottom:0.5rem">Needs the car\'s turn-signal reading (below) and a camera the car shares with apps. Drag the window anywhere; drag its corner to resize. 📷 on the map opens it by hand.</div>' +
      '<div class="fields2"><div class="field"><label>Left camera</label><select data-k="camLeft" id="cam-l"><option value="">Default</option></select></div>' +
      '<div class="field"><label>Right camera</label><select data-k="camRight" id="cam-r"><option value="">Default</option></select></div></div>' +
      '<div class="small muted" id="cam-info"></div>' +
      '<div class="btns"><button class="btn" id="cam-perm">Allow camera</button><button class="btn" id="cam-list">Find cameras</button></div></div>' +

      '<div class="card"><h3>🚦 Car signals (turn indicators, gear)</h3>' +
      '<div class="small muted" style="margin-bottom:0.5rem">The BYD names for these are unknown on your firmware. Tap <b>Scan car API</b>, switch the left indicator on, ' +
      'tap <b>Scan again</b>: the value that changed (yellow) is the one to use — press L, R or G next to it. Format: <code>Class#method</code> or <code>Class#method:NUMBER</code>.</div>' +
      text('sigLeft', 'Left indicator', 'android.hardware.bydauto.light.BYDAutoLightDevice#…') + text('sigRight', 'Right indicator', '') +
      '<div class="fields2">' + num('sigOn', 'Value meaning "on"', 1, -10, 1000, '') + text('gearMap', 'Gear values', 'e.g. 1=P,2=R,3=N,4=D') + '</div>' +
      text('gearSpec', 'Gear', '') +
      '<div class="small" id="sig-live"></div>' +
      '<div class="row" style="margin-top:0.5rem"><input type="text" id="spec-test" class="grow" placeholder="Test a method: Class#method:3" spellcheck="false"><button class="btn" id="spec-run">Test</button></div>' +
      '<div class="small" id="spec-out"></div>' +
      '<div class="btns"><button class="btn primary" id="scan">Scan car API</button><button class="btn" id="mock-sig">Try the camera with left signal</button></div><div id="scan-out"></div></div>' +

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
        if (k === 'gMapId' && DN.gmapActive) { setTimeout(function () { location.reload(); }, 300); return; }   // the map is built with its ID
        if (k === 'cartoKey' || k === 'gKey' || k === 'gTiles' || k === 'gMapId') DN.refreshTiles(true);
        if (k === 'voiceLang') DN.say && DN.say(v === 'th' ? 'ทดสอบเสียงนำทาง' : 'Voice guidance test');
        if (DN.onSettingsChanged && /capacity|dcKw|variant|reserve|arriveMin|maxCharge|acKw|manualSoc|gKey|gRoute/.test(k)) DN.onSettingsChanged();
      });
    });
    DN.$$('[data-seg]', el).forEach(function (g) {
      DN.$$('button', g).forEach(function (b) {
        b.onclick = function () {
          var k = g.getAttribute('data-seg'), v = b.getAttribute('data-v'), patch = {};
          patch[k] = k === 'style' ? parseFloat(v) : v;
          DN.save(patch);
          if (k === 'mapStyle' || k === 'voiceLang') DN.setMapStyle(DN.S.mapStyle);
          if (k === 'leftPanel' && DN.applyLeftPanel) DN.applyLeftPanel();   // Google map labels follow the voice language
          if (k === 'style' && DN.onSettingsChanged) DN.onSettingsChanged();
          if (k === 'voiceLang' && DN.say) DN.say(v === 'th' ? 'ทดสอบเสียงนำทาง' : 'Voice guidance test');
          render();
        };
      });
    });
    $('#tg-test').onclick = function () { $('#tg-res').innerHTML = '<span class="spinner"></span>Testing…'; DN.B.telegramTest(); };
    var up = $('#tg-unpair'); if (up) up.onclick = function () { DN.save({ tgChat: '' }); render(); };
    $('#music-access').onclick = function () { DN.B.openMediaAccess(); };
    $('#voice-test').onclick = function () {
      var was = DN.S.voiceOn; DN.S.voiceOn = true;
      DN.say(DN.S.voiceLang === 'th' ? 'อีก 300 เมตร เลี้ยวขวา เข้าสู่ ถนนสุขุมวิท' : 'In 300 meters, turn right onto Sukhumvit Road');
      DN.S.voiceOn = was;
    };
    function fillCams() {
      var info = DN.B.cameras ? DN.B.cameras() : [];
      $('#cam-info').textContent = 'Android cameras: ' + (info.length ? info.map(function (c) { return '#' + c.id + ' ' + (c.facing || '') + ' ' + (c.size || c.error || ''); }).join(' · ') : 'none');
      if (!DN.cameraDevices) return;
      DN.cameraDevices().then(function (list) {
        ['camLeft', 'camRight'].forEach(function (k) {
          var sel = $(k === 'camLeft' ? '#cam-l' : '#cam-r');
          if (!sel) return;
          sel.innerHTML = '<option value="">Default</option>' + list.map(function (d, i) {
            return '<option value="' + esc(d.deviceId) + '"' + (DN.S[k] === d.deviceId ? ' selected' : '') + '>' + esc(d.label || ('Camera ' + (i + 1))) + '</option>';
          }).join('');
        });
      });
    }
    fillCams();
    $('#cam-perm').onclick = function () { DN.B.requestCamera(); };
    $('#cam-list').onclick = function () {
      // labels only appear after a camera has been opened once
      if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
        navigator.mediaDevices.getUserMedia({ video: true }).then(function (st) { st.getTracks().forEach(function (t) { t.stop(); }); fillCams(); },
          function (e) { DN.toast('Camera: ' + (e.name || e.message)); fillCams(); });
      } else fillCams();
    };
    $('#scan').onclick = function () { DN.renderScan($('#scan-out')); this.textContent = 'Scan again'; };
    $('#mock-sig').onclick = function () {
      if (DN.isMock || !DN.S.sigLeft) { DN.mockSignal('left', 5000); DN.toast('Simulating the left indicator for 5 s'); }
      else DN.toast('Switch the left indicator on in the car');
    };
    $('#spec-run').onclick = function () { var v = $('#spec-test').value.trim(); $('#spec-out').textContent = v ? v.split('.').pop() + ' → ' + DN.B.testSpec(v) : ''; };
    DN.onSignalsChanged = function (o) {
      var el2 = $('#sig-live'); if (!el2) return;
      el2.innerHTML = 'Live: left ' + (ok(o.leftRaw) ? o.leftRaw : '–') + (o.left ? ' <b class="soc-warn">ON</b>' : '') +
        ' · right ' + (ok(o.rightRaw) ? o.rightRaw : '–') + (o.right ? ' <b class="soc-warn">ON</b>' : '') + ' · gear ' + (ok(o.gearRaw) ? o.gearRaw : '–');
    };
    DN.onSignalsChanged(DN.sig || {});
    $('#g-retry').onclick = function () {
      DN.lastGoogleError = null; DN.ls.set('lastGoogleError', null);
      DN.refreshTiles(true); DN.toast('Retrying Google…'); setTimeout(render, 4000);
    };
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

  DN.renderSettings = render;
  window.onTelegramTest = function (msg) { var r = $('#tg-res'); if (r) r.textContent = msg; DN.loadSettings(); };
  DN.hooks.tab.push(function (name) { if (name === 'settings') render(); });
})();
