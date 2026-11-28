/* Dolphin Nav — now playing (any music app with a media session) in the drive pane and the dock. */
'use strict';
(function () {
  var $ = DN.$, esc = DN.esc;
  var cur = {}, got = 0;

  function mmss(ms) { if (!(ms > 0)) return '0:00'; var s = Math.floor(ms / 1000), m = Math.floor(s / 60); s %= 60; return m + ':' + (s < 10 ? '0' : '') + s; }
  function art(m, cls) { return m.art ? '<img class="' + cls + '" src="' + m.art + '" alt="">' : '<div class="' + cls + ' noart">♪</div>'; }

  function render() {
    var m = cur, np = $('#np'), dk = $('#dk-np');
    var pos = m.pos || 0;
    if (m.playing) pos += Date.now() - got;
    var pct = m.dur > 0 ? Math.min(100, pos / m.dur * 100) : 0;
    var html, mini;
    if (m.access === false) {
      html = '<div class="row"><div class="np-art noart">♪</div><div class="grow"><b>See what\'s playing</b><div class="small muted">Allow "Notification access" for Dolphin Nav once, to show the song and control Spotify, JOOX, YouTube Music…</div></div></div>' +
        '<div class="btns"><button class="btn primary" data-m="access">Allow access</button></div>';
      mini = '<button class="dk-np-btn" data-m="access" title="Allow music info">♪</button>';
    } else if (!m.title) {
      html = '<div class="row"><div class="np-art noart">♪</div><div class="grow"><b>Nothing playing</b><div class="small muted">Start music in any app — it shows up here.</div></div></div>';
      mini = '';
    } else {
      html = '<div class="row">' + art(m, 'np-art') + '<div class="grow np-text"><div class="np-title">' + esc(m.title) + '</div>' +
        '<div class="small muted np-artist">' + esc(m.artist || '') + (m.app ? ' · ' + esc(m.app) : '') + '</div>' +
        '<div class="np-bar"><i style="width:' + pct.toFixed(1) + '%"></i></div>' +
        '<div class="row between small muted num"><span>' + mmss(pos) + '</span><span>' + (m.dur > 0 ? mmss(m.dur) : '') + '</span></div></div></div>' +
        '<div class="np-ctl"><button data-m="prev">⏮</button><button data-m="toggle" class="big">' + (m.playing ? '⏸' : '▶') + '</button><button data-m="next">⏭</button></div>';
      mini = art(m, 'dk-np-art') + '<div class="dk-np-t"><div class="t1">' + esc(m.title) + '</div><div class="t2">' + esc(m.artist || m.app || '') + '</div></div>' +
        '<button class="dk-np-btn" data-m="toggle">' + (m.playing ? '⏸' : '▶') + '</button><button class="dk-np-btn" data-m="next">⏭</button>';
    }
    if (np._html !== html) { np._html = html; np.innerHTML = html; }
    if (dk._html !== mini) { dk._html = mini; dk.innerHTML = mini; dk.classList.toggle('hidden', !mini); }
  }

  function onClick(e) {
    var a = e.target.getAttribute('data-m');
    if (!a) { if (e.target.classList.contains('np-art') || e.target.classList.contains('dk-np-art')) { if (cur.pkg) DN.B.launch(cur.pkg, ''); } return; }
    if (a === 'access') { DN.B.openMediaAccess(); return; }
    DN.B.mediaCmd(a);
    if (a === 'toggle') { cur.playing = !cur.playing; got = Date.now(); render(); }
  }
  $('#np').addEventListener('click', onClick);
  $('#dk-np').addEventListener('click', onClick);

  function poll() {
    try { cur = (DN.B.media && DN.B.media()) || {}; } catch (e) { cur = {}; }
    got = Date.now();
    render();
  }
  setInterval(poll, 1000);
  setTimeout(poll, 300);
})();
