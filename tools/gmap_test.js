// Drives the Google-map backend (gmap.js) with a fake google.maps that records what it's asked to do.
const { chromium } = require('playwright');
const path = require('path'), fs = require('fs');
const src = fs.readFileSync(path.join(__dirname, 'ui_test.js'), 'utf8');
const FAKE = `(function(){
  var log = window.__g = { maps: 0, polylines: 0, markers: 0, circles: 0, fit: [], cams: [], iw: 0, opts: null };
  function LatLng(a,b){ this._a=a; this._b=b; } LatLng.prototype.lat=function(){return this._a}; LatLng.prototype.lng=function(){return this._b};
  function Map(div, o){ log.maps++; log.opts=o; var me=this, c=o.center, z=o.zoom, h=o.heading||0, t=o.tilt||0, L={};
    this.getDiv=function(){return div}; this.getCenter=function(){return new LatLng(c.lat,c.lng)}; this.getZoom=function(){return z};
    this.getHeading=function(){return h}; this.getTilt=function(){return t};
    this.moveCamera=function(k){ if(k.center)c=k.center; if(k.zoom!=null)z=k.zoom; if(k.heading!=null)h=k.heading; if(k.tilt!=null)t=k.tilt; log.cams.push([+z.toFixed(2), Math.round(h), Math.round(t)]); };
    this.fitBounds=function(b,p){ log.fit.push(p); };
    this.addListener=function(n,f){ (L[n]=L[n]||[]).push(f); return {remove:function(){}} };
  }
  function Ov(kind){ return function(o){ log[kind]++; this.setMap=function(){}; this.setCenter=function(){}; this.setRadius=function(){}; } }
  function AME(o){ log.markers++; this.map=o.map; this.position=o.position; this.content=o.content; this.addListener=function(n,f){ this._click=f; }; }
  function IW(){ log.iw++; this.setContent=function(){}; this.open=function(){}; this.close=function(){}; }
  window.google = { maps: { Map: Map, Polyline: Ov('polylines'), Circle: Ov('circles'), InfoWindow: IW, marker: { AdvancedMarkerElement: AME },
    RenderingType: { VECTOR: 'VECTOR' }, ColorScheme: { DARK: 'DARK', LIGHT: 'LIGHT' } } };
  var u = new URL(document.currentScript.src); window.__gUrl = u.search; setTimeout(function(){ window[u.searchParams.get('callback')]() }, 30);
})();`;
// reuse the fake router / places from ui_test.js
const fakeRouteSrc = src.slice(src.indexOf('function hav('), src.indexOf('(async () => {'));
eval(fakeRouteSrc);
(async () => {
  const b = await chromium.launch();
  for (const mode of ['ok', 'refused']) {
    const p = await b.newPage({ viewport: { width: 1920, height: 720 } }); const errs = [];
    p.on('pageerror', e => errs.push(e.message));
    await p.route(/openstreetmap|cartocdn/, r => r.abort());
    await p.route(/photon\.komoot\.io\/api/, r => r.fulfill({ json: { features: [{ geometry: { coordinates: [100.8771, 12.9276] }, properties: { name: 'Pattaya Beach' } }] } }));
    await p.route(/router\.project-osrm\.org/, r => { const c = decodeURIComponent(new URL(r.request().url()).pathname.split('/').pop()).split(';').map(s => { const [lng, lat] = s.split(',').map(Number); return [lat, lng]; }); r.fulfill({ json: fakeRoute(c) }); });
    await p.route(/overpass/, r => r.fulfill({ json: { elements: [] } }));
    await p.route(/places\.googleapis/, r => r.fulfill({ json: { places: [] } }));
    await p.route(/maps\.googleapis\.com\/maps\/api\/js/, r => r.fulfill({ contentType: 'text/javascript',
      body: mode === 'ok' ? FAKE : 'setTimeout(function(){ console.error("Google Maps JavaScript API error: ApiNotActivatedMapError x"); window.gm_authFailure(); }, 30);' }));
    await p.goto('file://' + path.join(__dirname, '..', 'assets', 'index.html') + '?sim=240'); await p.waitForTimeout(300);
    await p.evaluate(() => { try { sessionStorage.clear(); } catch (e) {} DN.save({ gKey: 'AIzaTESTKEY_0123456789abcdef', gSearch: false, gRoute: false, gChargers: false, mapStyle: 'dark' }); });
    await p.reload(); await p.waitForTimeout(2500);
    if (mode === 'refused') {
      console.log(mode, JSON.stringify(await p.evaluate(() => ({ gmap: DN.gmapActive, leaflet: !!document.querySelector('.leaflet-container'),
        toast: document.querySelector('#toast').innerText, err: (DN.ls.get('lastGoogleError', {}) || {}).text }))), errs);
      await p.close(); continue;
    }
    const a = await p.evaluate(() => ({ gmap: DN.gmapActive, url: window.__gUrl, opts: { mapId: __g.opts.mapId, renderingType: __g.opts.renderingType, colorScheme: __g.opts.colorScheme, gesture: __g.opts.gestureHandling }, maps: __g.maps, markers: __g.markers, circles: __g.circles }));
    await p.fill('#q', 'patt'); await p.waitForTimeout(900); await p.click('#results .item'); await p.waitForTimeout(1500);
    const bplan = await p.evaluate(() => ({ polylines: __g.polylines, markers: __g.markers, fit: __g.fit.slice(-1)[0] }));
    await p.click('#p-start'); await p.waitForTimeout(5000);
    const drive = await p.evaluate(() => ({ lastCams: __g.cams.slice(-3), compassShown: !document.querySelector('#f-compass').classList.contains('hidden') }));
    // two-finger gesture → keep following but keep the user's view
    await p.evaluate(() => DN.map.fire('userzoom')); await p.waitForTimeout(300);
    const manual = await p.evaluate(() => ({ manualCam: DN.manualCam, following: DN.isFollowing() }));
    await p.evaluate(() => DN.map.fire('dragstart'));
    const dragged = await p.evaluate(() => ({ following: DN.isFollowing() }));
    await p.click('#f-follow'); await p.waitForTimeout(1500);
    const recenter = await p.evaluate(() => ({ following: DN.isFollowing(), manualCam: DN.manualCam, lastCam: __g.cams.slice(-1)[0] }));
    await p.screenshot({ path: path.join(__dirname, '..', 'out', 'gmap_test.png') });
    console.log(mode, JSON.stringify({ a, bplan, drive, manual, dragged, recenter }), errs.slice(0, 5));
    await p.close();
  }
  await b.close();
})();
