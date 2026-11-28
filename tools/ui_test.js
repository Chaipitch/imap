const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
// Usage: node tools/ui_test.js [outDir]  — screenshots of the UI with mock car data and stubbed network
// (tiles, Photon, OSRM and Overpass are faked so it runs offline).
const ROOT = path.join(__dirname, '..', 'assets', 'index.html'), OUT = process.argv[2] || path.join(__dirname, '..', 'out', 'ui');
fs.mkdirSync(OUT, { recursive: true });
// 1×1 PNGs stretched to 256 px stand in for map tiles
const TILE = { dark: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMQk1IAAACaAFHUSphcAAAAAElFTkSuQmCC', 'base64'),
  light: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGN48+4DAAWUAsud94nBAAAAAElFTkSuQmCC', 'base64') };
function hav(a, b) { const R = 6371, r = Math.PI / 180, dLa = (b[0]-a[0])*r, dLo = (b[1]-a[1])*r;
  const x = Math.sin(dLa/2)**2 + Math.cos(a[0]*r)*Math.cos(b[0]*r)*Math.sin(dLo/2)**2; return 2*R*Math.asin(Math.sqrt(x)); }
function fakeRoute(wps) {
  const coords = [], legs = [];
  for (let w = 0; w < wps.length - 1; w++) {
    const a = wps[w], b = wps[w+1], km = hav(a, b) * 1.25, n = Math.max(4, Math.round(km / 0.5));
    const dist = [], dur = []; let prev = null;
    for (let i = (w ? 1 : 0); i <= n; i++) {
      const f = i / n, wig = Math.sin(f * Math.PI * 3) * 0.04 * Math.sin(f * Math.PI);
      const p = [a[0] + (b[0]-a[0]) * f + wig, a[1] + (b[1]-a[1]) * f - wig];
      if (w && i === 1) prev = a;
      if (prev) { const d = hav(prev, p) * 1.2 * 1000; dist.push(d);
        const kmDone = f * km, v = (kmDone < 12 || km - kmDone < 8) ? 38 : 92; dur.push(d / 1000 / v * 3600); }
      coords.push([p[1], p[0]]); prev = p;
    }
    legs.push({ annotation: { distance: dist, duration: dur } });
  }
  return { code: 'Ok', routes: [{ geometry: { coordinates: coords }, legs, duration: 1, distance: 1 }] };
}
const PLACES = { khon: ['Khon Kaen', 'Mueang Khon Kaen, Khon Kaen', 16.4322, 102.8236], patt: ['Pattaya Beach', 'Bang Lamung, Chonburi', 12.9276, 100.8771],
  cent: ['CentralWorld', 'Ratchaprasong, Pathum Wan, Bangkok', 13.7466, 100.5393] };
(async () => {
  const browser = await chromium.launch();
  const errors = [];
  async function newPage(vp, query) {
    const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 1, hasTouch: true });
    const page = await ctx.newPage();
    page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.type() + ': ' + m.text()); });
    page.on('pageerror', e => errors.push('pageerror: ' + e.message));
    await page.route(/basemaps\.cartocdn\.com/, r => r.fulfill({ body: TILE[r.request().url().includes('light') ? 'light' : 'dark'], contentType: 'image/png', headers: {'access-control-allow-origin': '*'} }));
    await page.route(/photon\.komoot\.io\/api/, r => {
      const q = new URL(r.request().url()).searchParams.get('q').toLowerCase();
      const feats = Object.keys(PLACES).filter(k => q.indexOf(k) >= 0 || k.indexOf(q.slice(0, 4)) >= 0).map(k => { const p = PLACES[k];
        return { geometry: { coordinates: [p[3], p[2]] }, properties: { name: p[0], city: p[1], osm_value: 'city' } }; });
      r.fulfill({ json: { features: feats }, headers: {'access-control-allow-origin': '*'} });
    });
    await page.route(/photon\.komoot\.io\/reverse/, r => r.fulfill({ json: { features: [{ geometry: { coordinates: [100.6, 13.8] }, properties: { name: 'Lat Phrao Road', city: 'Bangkok' } }] }, headers: {'access-control-allow-origin': '*'} }));
    await page.route(/router\.project-osrm\.org/, r => {
      const c = decodeURIComponent(new URL(r.request().url()).pathname.split('/').pop()).split(';').map(s => { const [lng, lat] = s.split(',').map(Number); return [lat, lng]; });
      r.fulfill({ json: fakeRoute(c), headers: {'access-control-allow-origin': '*'} });
    });
    await page.route(/overpass/, r => {
      const body = decodeURIComponent(r.request().postData().slice(5));
      const m = body.match(/around:(\d+),([^)]+)\)/), nums = m[2].split(',').map(Number), pts = [];
      for (let i = 0; i < nums.length; i += 2) pts.push([nums[i], nums[i+1]]);
      const els = []; let acc = 0;
      for (let i = 1; i < pts.length; i++) { acc += hav(pts[i-1], pts[i]);
        if (acc > 55 || pts.length === 1) { acc = 0; const dc = els.length % 4 !== 3;
          els.push({ type: 'node', id: 1000 + i, lat: pts[i][0] + 0.002, lon: pts[i][1] + 0.002, tags: dc ?
            { amenity: 'charging_station', name: ['PTT EV Station', 'EA Anywhere', 'PEA VOLTA', 'Elexa'][els.length % 4] + ' ' + i, operator: 'PTT',
              'socket:type2_combo': '2', 'socket:type2_combo:output': [60, 120, 50][els.length % 3] + ' kW' } :
            { amenity: 'charging_station', name: 'Hotel AC ' + i, 'socket:type2': '2', 'socket:type2:output': '7 kW' } }); } }
      if (pts.length === 1) for (let k = 0; k < 6; k++) els.push({ type: 'node', id: 50 + k, lat: pts[0][0] + 0.02 * Math.cos(k), lon: pts[0][1] + 0.03 * Math.sin(k),
        tags: { amenity: 'charging_station', name: ['EA Anywhere Siam', 'PEA VOLTA Rama 4', 'MG Super Charge', 'EleXA Emsphere', 'Lotus AC', 'Tesla Central'][k], 'socket:type2_combo': k < 4 ? '2' : 'no', 'socket:type2': k >= 4 ? '1' : 'no', 'socket:type2_combo:output': '120 kW' } });
      r.fulfill({ json: { elements: els }, headers: {'access-control-allow-origin': '*'} });
    });
    await page.goto('file://' + ROOT + (query || ''));
    await page.waitForTimeout(1800);
    return page;
  }
  const shot = (p, n) => p.screenshot({ path: path.join(OUT, n + '.png') });

  let p = await newPage({ width: 1920, height: 720 });
  await shot(p, '01_home');
  await p.fill('#q', 'khon'); await p.waitForTimeout(900); await shot(p, '02_search');
  await p.click('#results .item'); await p.waitForTimeout(1500); await shot(p, '03_plan');
  const plan = await p.evaluate(() => ({ arrive: DN.plan.arrive, km: DN.plan.P.totKm, stops: DN.plan.stops.map(s => [s.name, Math.round(s.arrive), s.target, Math.round(s.min)]), warn: DN.plan.warn }));
  console.log('PLAN', JSON.stringify(plan));
  await p.evaluate(() => document.querySelector('#plan').parentElement.scrollTop = 400); await p.waitForTimeout(200); await shot(p, '04_plan_stops');
  // popup on a charger
  await p.evaluate(() => { const m = document.querySelector('.chg.stopm'); m.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  await p.waitForTimeout(500); await shot(p, '05_popup');
  await p.click('[data-tab=trips]'); await p.waitForTimeout(500); await shot(p, '06_trips');
  await p.click('.trip'); await p.waitForTimeout(800); await shot(p, '07_trip_detail');
  await p.fill('#t-s', '90'); await p.click('#t-save'); await p.waitForTimeout(300);
  console.log('EDITED', await p.evaluate(() => JSON.stringify(DN.trips.filter(t => t.id === DN.trips[DN.trips.length-1].id).map(t => [t.startSoc, t.kwh, t.cons]))));
  await p.click('[data-tab=settings]'); await p.waitForTimeout(400); await shot(p, '08_settings');
  await p.click('#diag'); await p.evaluate(() => document.querySelector('#tab-settings').scrollTop = 99999); await p.waitForTimeout(200); await shot(p, '09_diag');
  await p.click('#dk-all'); await p.waitForTimeout(300); await shot(p, '10_drawer');
  await p.click('.app-tile [data-pin]'); await p.click('#drawer-close');
  await p.click('#f-style'); await p.click('[data-tab=route]'); await p.click('#f-chargers'); await p.waitForTimeout(800); await shot(p, '11_light_nearby');
  console.log('BACK', await p.evaluate(() => [window.onBack(), window.onBack(), window.onBack()]));

  // simulated drive along the route
  p = await newPage({ width: 1920, height: 720 }, '?sim=6000');
  await p.evaluate(() => DN.save({ mapStyle: 'dark' })); await p.evaluate(() => DN.setMapStyle('dark'));
  await p.fill('#q', 'patt'); await p.waitForTimeout(900); await p.click('#results .item'); await p.waitForTimeout(1500);
  await p.evaluate(() => DN.follow(true)); await p.waitForTimeout(6000); await shot(p, '12_drive');
  console.log('DRIVE', await p.evaluate(() => document.querySelector('#drive-inner').innerText.replace(/\n/g, ' | ')));

  // smaller density and portrait
  p = await newPage({ width: 1280, height: 480 }); await p.fill('#q', 'khon'); await p.waitForTimeout(900); await p.click('#results .item'); await p.waitForTimeout(1500); await shot(p, '13_1280x480');
  p = await newPage({ width: 720, height: 1280 }); await p.fill('#q', 'khon'); await p.waitForTimeout(900); await p.click('#results .item'); await p.waitForTimeout(1500); await shot(p, '14_portrait');
  console.log('ERRORS', JSON.stringify(errors, null, 1));
  await browser.close();
})();
