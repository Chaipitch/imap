/* Dolphin Nav — turn signals from the car API, a draggable camera window that opens while signalling,
   and the car-API scanner used to find the right signal / gear methods on this firmware. */
'use strict';
(function () {
  var $ = DN.$, esc = DN.esc, ok = DN.ok, S = function () { return DN.S; };

  // ---------------- signals ----------------
  DN.sig = {};
  var lastOn = { left: 0, right: 0 };
  window.onCarSignals = function (o) {
    DN.sig = o || {};
    var now = Date.now();
    if (o.left) lastOn.left = now;
    if (o.right) lastOn.right = now;
    if (DN.onSignalsChanged) DN.onSignalsChanged(o);
  };
  /** 'left' | 'right' | null. A blinking indicator reads on/off, so "on within the last 1.2 s" counts as active. */
  DN.sigActive = function () {
    var now = Date.now(), l = now - lastOn.left < 1200, r = now - lastOn.right < 1200;
    if (l && r) return null;   // hazard lights
    return l ? 'left' : r ? 'right' : null;
  };
  /** For testing in a browser: DN.mockSignal('left', 4000) */
  DN.mockSignal = function (side, ms) {
    var end = Date.now() + (ms || 4000);
    var iv = setInterval(function () {
      var on = Date.now() < end && Math.floor(Date.now() / 400) % 2 === 0;
      window.onCarSignals({ left: side === 'left' && on, right: side === 'right' && on });
      if (Date.now() > end + 500) clearInterval(iv);
    }, 200);
  };

  // ---------------- camera window ----------------
  var win = $('#camwin'), video = $('#cam-video'), empty = $('#cam-empty'), stream = null, auto = false, curSide = null, offSince = 0, camIdx = 0;
  var box = DN.ls.get('camwin', null);
  function place() {
    var w = box ? box.w : Math.round(innerWidth * 0.3), h = box ? box.h : Math.round(w * 0.6);
    w = DN.clamp(w, 200, innerWidth - 20); h = DN.clamp(h, 140, innerHeight - 40);
    var x = box ? box.x : Math.round(innerWidth * 0.36 + 30), y = box ? box.y : 80;
    x = DN.clamp(x, 0, innerWidth - w); y = DN.clamp(y, 0, innerHeight - h - 40);
    win.style.left = x + 'px'; win.style.top = y + 'px'; win.style.width = w + 'px'; win.style.height = h + 'px';
    box = { x: x, y: y, w: w, h: h };
  }
  function stop() {
    if (stream) { stream.getTracks().forEach(function (t) { t.stop(); }); stream = null; }
    video.srcObject = null;
  }
  function devices() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return Promise.resolve([]);
    return navigator.mediaDevices.enumerateDevices().then(function (l) { return l.filter(function (d) { return d.kind === 'videoinput'; }); });
  }
  DN.cameraDevices = devices;
  function open(side, deviceId) {
    curSide = side;
    place();
    win.classList.remove('hidden');
    $('#cam-title').textContent = side ? (side === 'left' ? '◀ Left camera' : 'Right camera ▶') : 'Camera';
    win.classList.toggle('sig-left', side === 'left'); win.classList.toggle('sig-right', side === 'right');
    stop();
    empty.classList.add('hidden');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { showEmpty('This WebView has no camera access (getUserMedia missing).'); return; }
    var c = deviceId ? { video: { deviceId: { exact: deviceId } }, audio: false } : { video: true, audio: false };
    navigator.mediaDevices.getUserMedia(c).then(function (s) {
      stream = s; video.srcObject = s;
      var p = video.play(); if (p && p.catch) p.catch(function () { });
    }, function (e) {
      showEmpty('No camera feed (' + (e.name || e.message || e) + '). The car may not share its cameras with apps — check Settings → Camera.');
    });
  }
  function showEmpty(msg) { empty.textContent = msg; empty.classList.remove('hidden'); }
  function close() { win.classList.add('hidden'); stop(); auto = false; curSide = null; }
  DN.openCamera = open; DN.closeCamera = close;
  $('#cam-close').onclick = function (e) { e.stopPropagation(); close(); };
  $('#cam-next').onclick = function (e) {
    e.stopPropagation();
    devices().then(function (l) { if (!l.length) { open(curSide, null); return; } camIdx = (camIdx + 1) % l.length; open(curSide, l[camIdx].deviceId); DN.toast(l[camIdx].label || ('Camera ' + (camIdx + 1))); });
  };
  $('#f-cam').onclick = function () { if (win.classList.contains('hidden')) { auto = false; open(null, S().camLeft || null); } else close(); };

  // drag anywhere on the window, resize from the corner
  (function () {
    var mode = null, sx = 0, sy = 0, start = null;
    function pt(e) { var t = e.touches ? e.touches[0] : e; return [t.clientX, t.clientY]; }
    function down(e) {
      if (e.target.tagName === 'BUTTON') return;
      mode = e.target.classList.contains('cam-resize') ? 'size' : 'move';
      var p = pt(e); sx = p[0]; sy = p[1]; start = { x: box.x, y: box.y, w: box.w, h: box.h };
      if (e.cancelable) e.preventDefault();
    }
    function move(e) {
      if (!mode) return;
      var p = pt(e), dx = p[0] - sx, dy = p[1] - sy;
      if (mode === 'move') { box.x = start.x + dx; box.y = start.y + dy; } else { box.w = start.w + dx; box.h = start.h + dy; }
      place();
      if (e.cancelable) e.preventDefault();
    }
    function up() { if (mode) { mode = null; DN.ls.set('camwin', box); } }
    win.addEventListener('mousedown', down); win.addEventListener('touchstart', down, { passive: false });
    window.addEventListener('mousemove', move); window.addEventListener('touchmove', move, { passive: false });
    window.addEventListener('mouseup', up); window.addEventListener('touchend', up);
  })();

  // open while signalling, close 2.5 s after the indicator stops
  setInterval(function () {
    var side = DN.sigActive();
    if (side && S().camOnSignal) {
      offSince = 0;
      if (!auto || curSide !== side) { auto = true; open(side, (side === 'left' ? S().camLeft : S().camRight) || null); }
    } else if (auto) {
      if (!offSince) offSince = Date.now();
      if (Date.now() - offSince > 2500) close();
    }
  }, 200);

  // ---------------- car API scanner (Settings) ----------------
  var prevScan = null;
  DN.renderScan = function (target) {
    var data = DN.B.scan ? DN.B.scan() : { classes: [] }, prev = prevScan;
    prevScan = data;
    var prevVal = {};
    if (prev) (prev.classes || []).forEach(function (c) { (c.values || []).forEach(function (r) { prevVal[c.name + '#' + r.m] = r.v; }); });
    var found = (data.classes || []).filter(function (c) { return c.found; });
    var html = '<div class="small muted" style="margin:0.4rem 0">' + found.length + ' of ' + (data.classes || []).length + ' guessed classes exist on this car.' +
      (prev ? ' <b>Yellow</b> = changed since the last scan.' : ' Turn the left indicator on and tap "Scan again" to see which value changes.') + '</div>';
    found.forEach(function (c) {
      var short = c.name.split('.').pop();
      var rows = (c.values || []).map(function (r) {
        var key = c.name + '#' + r.m, changed = prev && prevVal[key] !== undefined && prevVal[key] !== r.v;
        return '<tr class="' + (changed ? 'changed' : '') + '"><td>' + esc(r.m) + '</td><td class="' + (r.e ? 'err' : 'ok') + ' num">' + esc(r.e || r.v) + '</td>' +
          '<td class="pick"><button data-spec="' + esc(key) + '" data-as="sigLeft">L</button><button data-spec="' + esc(key) + '" data-as="sigRight">R</button>' +
          '<button data-spec="' + esc(key) + '" data-as="gearSpec">G</button></td></tr>';
      }).join('');
      var consts = Object.keys(c.constants || {});
      html += '<details' + (/light|gearbox/i.test(short) ? ' open' : '') + '><summary><b>' + esc(short) + '</b>' + (c.error ? ' <span class="err">' + esc(c.error) + '</span>' : '') +
        ' <span class="muted small">' + (c.values || []).length + ' values</span></summary><table class="diag">' + rows + '</table>' +
        ((c.intMethods || []).length ? '<div class="small muted">Methods taking a number (test below as <code>' + esc(c.name) + '#method:NUMBER</code>): ' + esc(c.intMethods.join(', ')) + '</div>' : '') +
        (consts.length ? '<div class="small muted">Constants: ' + esc(consts.slice(0, 60).map(function (k) { return k + '=' + c.constants[k]; }).join(', ')) + '</div>' : '') + '</details>';
    });
    if (!found.length) html += '<div class="warnbox">None of the guessed BYD classes were found. Signals and gear can\'t be read on this firmware.</div>';
    target.innerHTML = html;
    DN.$$('[data-as]', target).forEach(function (b) {
      b.onclick = function () {
        var p = {}; p[b.getAttribute('data-as')] = b.getAttribute('data-spec'); DN.save(p);
        DN.toast(b.getAttribute('data-as') + ' = ' + b.getAttribute('data-spec').split('.').pop());
        var inp = document.querySelector('[data-k="' + b.getAttribute('data-as') + '"]'); if (inp) inp.value = b.getAttribute('data-spec');
      };
    });
  };
})();
