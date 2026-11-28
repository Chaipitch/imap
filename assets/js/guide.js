/* Dolphin Nav — turn-by-turn: instruction text (EN/TH), arrows, lane arrows, turn card, voice prompts, speed limit. */
'use strict';
(function () {
  var $ = DN.$, esc = DN.esc, ok = DN.ok, S = function () { return DN.S; };

  // ---------------- words ----------------
  var T = {
    en: { left: 'turn left', right: 'turn right', 'slight left': 'bear left', 'slight right': 'bear right', 'sharp left': 'turn sharp left',
      'sharp right': 'turn sharp right', uturn: 'make a U-turn', straight: 'continue straight', keepL: 'keep left', keepR: 'keep right',
      exitL: 'take the exit on the left', exitR: 'take the exit on the right', merge: 'merge', round: 'at the roundabout, take the {n} exit',
      arrive: 'you have arrived', arriveStop: 'you have reached your charging stop', onto: ' onto ', toward: ' toward ',
      inM: 'In {d} meters, ', inKm: 'In {d} kilometers, ', then: ', then ', start: 'Starting route to {p}. You should arrive with {s} percent.',
      reroute: 'Rerouting' },
    th: { left: 'เลี้ยวซ้าย', right: 'เลี้ยวขวา', 'slight left': 'เบี่ยงซ้าย', 'slight right': 'เบี่ยงขวา', 'sharp left': 'เลี้ยวซ้ายหักศอก',
      'sharp right': 'เลี้ยวขวาหักศอก', uturn: 'กลับรถ', straight: 'ตรงไป', keepL: 'ชิดซ้าย', keepR: 'ชิดขวา',
      exitL: 'ออกทางซ้าย', exitR: 'ออกทางขวา', merge: 'เบี่ยงเข้าเลน', round: 'เข้าวงเวียน แล้วใช้ทางออกที่ {n}',
      arrive: 'ถึงจุดหมายแล้ว', arriveStop: 'ถึงจุดชาร์จแล้ว', onto: ' เข้าสู่ ', toward: ' ไปทาง ',
      inM: 'อีก {d} เมตร ', inKm: 'อีก {d} กิโลเมตร ', then: ' แล้ว', start: 'เริ่มนำทางไป {p} คาดว่าจะถึงด้วยแบตเตอรี่ {s} เปอร์เซ็นต์',
      reroute: 'กำลังคำนวณเส้นทางใหม่' }
  };
  var ORD = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth'];
  function lang() { return S().voiceLang === 'th' ? 'th' : 'en'; }
  function cap1(x) { return x ? x.charAt(0).toUpperCase() + x.slice(1) : x; }
  function isLeft(mod) { return /left/.test(mod || ''); }

  /** The words for a manoeuvre, without distance. */
  function action(st, L) {
    var w = T[L], m = st.mod || 'straight', t = st.type;
    if (t === 'arrive') return st.final ? w.arrive : w.arriveStop;
    if (/roundabout|rotary/.test(t)) return w.round.replace('{n}', L === 'en' ? (ORD[st.exit] || (st.exit || 1) + 'th') : (st.exit || 1));
    if (t === 'fork' || t === 'on ramp') return isLeft(m) ? w.keepL : w.keepR;
    if (t === 'off ramp') return isLeft(m) ? w.exitL : w.exitR;
    if (t === 'merge') return w.merge;
    return w[m] || w.straight;
  }
  function road(st) { return st.name || st.ref || ''; }
  /** Full sentence for voice/card, e.g. "turn right onto Sukhumvit Road". */
  function sentence(st, L) {
    if (st.text && L === lang()) return st.text;          // Google already wrote it in the chosen language
    var a = action(st, L), r = road(st);
    if (r && st.type !== 'arrive') a += (/fork|ramp/.test(st.type) ? T[L].toward : T[L].onto) + r;
    return a;
  }
  DN.sentence = sentence;

  /** Steps worth announcing (skips depart, name changes, straight continues). */
  function announce(st) {
    if (st.type === 'depart' || st.type === 'notification' || st.type === 'exit roundabout' || st.type === 'exit rotary') return false;
    if ((st.type === 'new name' || st.type === 'continue' || st.type === 'use lane') && (!st.mod || /straight/.test(st.mod))) return false;
    return true;
  }

  // ---------------- arrows (own drawings) ----------------
  // shaft path + where the head goes [x, y, angle°]
  var SHAPES = {
    straight: ['M24 44 V14', [24, 14, -90]],
    right: ['M17 44 V26 Q17 16 27 16 H32', [32, 16, 0]],
    left: ['M31 44 V26 Q31 16 21 16 H16', [16, 16, 180]],
    'slight right': ['M20 44 V30 L30 17', [30, 17, -52]],
    'slight left': ['M28 44 V30 L18 17', [18, 17, -128]],
    'sharp right': ['M16 44 V14 L29 27', [29, 27, 45]],
    'sharp left': ['M32 44 V14 L19 27', [19, 27, 135]],
    uturn: ['M31 44 V20 Q31 8 22 8 Q13 8 13 20 V26', [13, 26, 90]],
    merge: ['M15 44 Q15 30 24 22 V14', [24, 14, -90]]
  };
  function head(x, y, a, col) {
    return '<polygon points="0,0 -9,-8 -9,8" fill="' + col + '" transform="translate(' + x + ' ' + y + ') rotate(' + a + ') translate(7 0)"/>';
  }
  function kindOf(st) {
    if (st.type === 'arrive') return 'arrive';
    if (/roundabout|rotary/.test(st.type)) return isLeft(st.mod) ? 'round-left' : 'round-right';
    if (st.type === 'merge') return 'merge';
    if (/fork|ramp/.test(st.type)) return isLeft(st.mod) ? 'slight left' : 'slight right';
    return st.mod && SHAPES[st.mod] ? st.mod : 'straight';
  }
  DN.kindOf = kindOf;
  function arrowSvg(kind, col, size) {
    col = col || 'currentColor';
    var inner;
    if (kind === 'arrive') {
      inner = '<path d="M17 44 V8" stroke="' + col + '" stroke-width="4.5" stroke-linecap="round" fill="none"/>' +
        '<path d="M17 9 H36 L31 16 L36 23 H17 Z" fill="' + col + '"/>';
    } else if (kind === 'round-right' || kind === 'round-left') {
      var r = kind === 'round-right';
      inner = '<circle cx="24" cy="22" r="8" stroke="' + col + '" stroke-width="4" fill="none"/>' +
        '<path d="M24 44 V30" stroke="' + col + '" stroke-width="4.5" stroke-linecap="round"/>' +
        '<path d="M' + (r ? '30 16 L35 11' : '18 16 L13 11') + '" stroke="' + col + '" stroke-width="4.5" stroke-linecap="round"/>' +
        head(r ? 35 : 13, 11, r ? -45 : -135, col);
    } else {
      var sh = SHAPES[kind] || SHAPES.straight;
      inner = '<path d="' + sh[0] + '" stroke="' + col + '" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>' + head(sh[1][0], sh[1][1], sh[1][2], col);
    }
    return '<svg viewBox="0 0 48 48" width="' + (size || 48) + '" height="' + (size || 48) + '">' + inner + '</svg>';
  }
  DN.arrowSvg = arrowSvg;

  function laneSvg(lane, want) {
    var ind = lane.ind && lane.ind.length ? lane.ind : ['straight'];
    var pick = ind[0];
    if (lane.valid && want && ind.indexOf(want) >= 0) pick = want;
    if (pick === 'none') pick = 'straight';
    return '<span class="lane' + (lane.valid ? ' on' : '') + '">' + arrowSvg(SHAPES[pick] ? pick : 'straight', lane.valid ? 'var(--text)' : 'var(--muted)', 30) + '</span>';
  }

  // ---------------- distance text ----------------
  function distTxt(km) {
    if (!ok(km)) return '';
    if (km < 0.03) return 'Now';
    if (km < 1) { var m = km * 1000; m = m < 100 ? Math.round(m / 10) * 10 : Math.round(m / 50) * 50; return m + ' m'; }
    return (km < 10 ? km.toFixed(1) : Math.round(km)) + ' km';
  }
  DN.distTxt = distTxt;
  function distWords(km, L) {
    if (km < 1) { var m = Math.max(50, Math.round(km * 1000 / 50) * 50); return T[L].inM.replace('{d}', m); }
    var k = Math.round(km * 2) / 2;
    if (L === 'en' && k === 1) return 'In 1 kilometer, ';
    return T[L].inKm.replace('{d}', k.toString());
  }

  // ---------------- voice ----------------
  var voiceWarned = false;
  DN.say = function (text) {
    if (!S().voiceOn) return;
    var L = lang();
    var okSpoken = DN.B.speak ? DN.B.speak(text, L) : false;
    if (!okSpoken && L === 'th' && !voiceWarned) { voiceWarned = true; DN.toast('Thai voice not installed on this head unit — using English. (Android settings → Text-to-speech)'); }
    (DN.spoken = DN.spoken || []).push(text);
  };
  var said = {};

  // ---------------- next manoeuvre + turn card ----------------
  function nextSteps(P, live) {
    var out = [];
    for (var k = 0; k < P.steps.length && out.length < 2; k++) {
      var st = P.steps[k];
      if (!announce(st)) continue;
      if (st.idx < live.idx || (st.idx === live.idx && live.f > 0.6)) continue;
      out.push(st);
    }
    return out;
  }

  DN.hooks.tel.push(function (t) {
    var card = $('#turncard'), pl = DN.plan, live = DN.live;
    if (!pl || !live || !pl.P.steps.length) { card.classList.add('hidden'); DN.next = null; return; }
    var P = pl.P, ns = nextSteps(P, live), st = ns[0];
    if (!st) { card.classList.add('hidden'); DN.next = null; return; }
    var dist = P.cumKm[st.idx] - live.kmDone;
    var then = ns[1] && (P.cumKm[ns[1].idx] - P.cumKm[st.idx]) < 0.6 ? ns[1] : null;
    DN.next = { step: st, dist: dist, kind: kindOf(st), then: then };
    var L = lang(), title = road(st) || cap1(action(st, 'en')), sub = road(st) ? cap1(action(st, 'en')) : '';
    if (st.text) { title = st.text; sub = ''; }
    var lanes = st.lanes && st.lanes.length && dist < 2 ? '<div class="tc-lanes">' + st.lanes.map(function (l) { return laneSvg(l, st.mod); }).join('') + '</div>' : '';
    var html = '<div class="tc-main"><div class="tc-arrow">' + arrowSvg(kindOf(st), 'var(--text)', 64) + '</div><div class="grow">' +
      '<div class="tc-dist num">' + distTxt(dist) + '</div><div class="tc-name">' + esc(title) + '</div>' +
      (sub ? '<div class="tc-sub">' + esc(sub) + '</div>' : '') + '</div></div>' + lanes +
      (then ? '<div class="tc-then"><span class="muted">Then</span>' + arrowSvg(kindOf(then), 'var(--text)', 26) + '<span>' + esc(road(then) || cap1(action(then, 'en'))) + '</span></div>' : '');
    if (card._html !== html) { card._html = html; card.innerHTML = html; }
    card.classList.remove('hidden');

    // voice: far / near / now prompts per step
    if (!DN.driveOn) return;
    var fast = (t.speed || 0) > 70, far = fast ? 1.5 : 0.6, near = fast ? 0.4 : 0.15, now = fast ? 0.07 : 0.04;
    var key = pl.id + ':' + st.idx, lvl = said[key] || 0;
    var prevIdx = 0; P.steps.forEach(function (x) { if (x.idx < st.idx && announce(x)) prevIdx = x.idx; });
    var gap = P.cumKm[st.idx] - P.cumKm[prevIdx];
    var thenTxt = then ? T[L].then + sentence(then, L) : '';
    if (lvl < 1 && dist <= far && dist > near * 1.5 && gap > far * 0.8) { said[key] = 1; DN.say(distWords(dist, L) + sentence(st, L)); }
    else if (lvl < 2 && dist <= near && dist > now * 1.5) { said[key] = 2; DN.say(distWords(dist, L) + sentence(st, L) + thenTxt); }
    else if (lvl < 3 && dist <= now) { said[key] = 3; DN.say(cap1(sentence(st, L)) + thenTxt); }
  });

  DN.announceStart = function () {
    var pl = DN.plan; if (!pl) return;
    var L = lang();
    DN.say(T[L].start.replace('{p}', DN.dest.name).replace('{s}', Math.round(pl.arrive)));
  };

  // ---------------- speed limit ----------------
  // From the route's OSRM data when there is one; otherwise an Overpass lookup every ~30 s / 300 m while driving.
  var lim = { v: 0, at: 0, ll: null, busy: false };
  DN.speedLimit = function () {
    var live = DN.live;
    if (live && live.maxspeed) return live.maxspeed;
    return Date.now() - lim.at < 120000 ? lim.v : 0;
  };
  DN.hooks.tel.push(function (t) {
    if (!DN.driveOn || !ok(t.lat) || (DN.live && DN.live.maxspeed) || lim.busy) return;
    var moved = !lim.ll || DN.hav(lim.ll, [t.lat, t.lng]) > 0.3;
    if (!moved && Date.now() - lim.at < 30000) return;
    if (Date.now() - lim.tried < 15000) return;
    lim.busy = true; lim.tried = Date.now();
    var q = '[out:json][timeout:10];way(around:25,' + t.lat.toFixed(5) + ',' + t.lng.toFixed(5) + ')["highway"]["maxspeed"];out tags 3;';
    DN.fetchJson('https://overpass-api.de/api/interpreter', { method: 'POST', body: 'data=' + encodeURIComponent(q),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }, 12000).then(function (j) {
      var w = (j.elements || [])[0], v = w ? parseInt(w.tags.maxspeed, 10) : 0;
      if (w && /mph/.test(w.tags.maxspeed)) v = Math.round(v * 1.609);
      lim = { v: v || 0, at: Date.now(), ll: [t.lat, t.lng], busy: false, tried: lim.tried };
    }, function () { lim.busy = false; });
  });
})();
