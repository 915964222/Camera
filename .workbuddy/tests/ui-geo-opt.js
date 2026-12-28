// 定位优化：地址优先小区（AOI 住宅优先 / 网页版 pos 多候选选小区 / 去重复前缀）、
// 20~50 米档双帧吻合提前落地、前台 90 秒自动静默校准（地点变了才轻提示）、原生 45 秒监听 + stopLocation、FUSED_PROVIDER
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PAGE = 'file:///' + path.resolve(__dirname, '../../www/index.html').replace(/\\/g, '/');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  PASS  ' + name); }
  else { fail++; console.log('  FAIL  ' + name + (detail ? '  →  ' + detail : '')); }
}
function latLonOf(coord) {
  const m = String(coord || '').match(/(\d+\.\d+)°N,(\d+\.\d+)°E/);
  return m ? { lat: parseFloat(m[1]), lon: parseFloat(m[2]) } : null;
}
function distM(a, b) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

const FAKE = `
window.__G = { watchers: [], cleared: 0, nativeCalls: 0, stopCalls: 0, urls: [], web: '', rest: '', nativeAuto: null };
(function () {
  const cv = document.createElement('canvas'); cv.width = 320; cv.height = 240;
  const md = navigator.mediaDevices || {};
  md.getUserMedia = async () => cv.captureStream(5);
  md.enumerateDevices = async () => ([{ kind: 'videoinput', deviceId: 'a', label: 'Back' }]);
  Object.defineProperty(navigator, 'mediaDevices', { value: md, configurable: true });
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: {
      watchPosition(s, e) { window.__G.watchers.push({ s, e }); return window.__G.watchers.length; },
      clearWatch() { window.__G.cleared++; },
      getCurrentPosition() { }
    }
  });
  const realFetch = window.fetch.bind(window);
  window.fetch = (u, o) => {
    const s = String(u);
    if (/nominatim|bigdatacloud/.test(s)) return Promise.reject(new Error('blocked'));
    if (/open-meteo/.test(s)) {
      return Promise.resolve({ ok: true, json: async () => ({ current: { temperature_2m: 20, weather_code: 0, relative_humidity_2m: 50, wind_speed_10m: 5 }, elevation: 50 }) });
    }
    return realFetch(u, o);
  };
  window.NativeSaver = {
    requestCameraPermission: () => true, saveFile() { }, exitApp() { },
    requestLocation() { window.__G.nativeCalls++; if (window.__G.nativeAuto) window.__G.nativeAuto(); return true; },
    stopLocation() { window.__G.stopCalls++; }
  };
  window.NativeCloud = {
    httpGet(url) {
      window.__G.urls.push(url);
      const back = b => setTimeout(() => window.__amapHttp && window.__amapHttp(b), 6);
      if (/www\\.amap\\.com\\/service\\/regeo/.test(url)) { back(window.__G.web || ''); return true; }
      if (/restapi\\.amap\\.com/.test(url)) { back(window.__G.rest || ''); return true; }
      back('');
      return false;
    }
  };
})();`;

const webPlace = (prov, city, dist, pos, roads) => JSON.stringify({
  status: '1',
  data: { result: 'true', province: prov, city: city, district: dist, pos: pos, road_list: roads || [] }
});

(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--allow-file-access-from-files', '--no-sandbox'] });
  const errors = [];
  const pages = [];
  async function newPage(cfg) {
    const p = await b.newPage();
    await p.setViewport({ width: 400, height: 820 });
    p.on('pageerror', e => errors.push(e.message));
    await p.evaluateOnNewDocument(FAKE);
    await p.goto(PAGE, { waitUntil: 'domcontentloaded', timeout: 60000 });
    // 上一个页面存进 localStorage 的坐标/地点会带进来，跨页对比前先清掉
    await p.evaluate(() => {
      try { localStorage.clear(); } catch (e) { }
      window.__zw.autoClock = false;
      window.__zw.place = ''; window.__zw.coord = '';
    });
    if (cfg) await p.evaluate(c => { Object.assign(window.__zw.geoConfig, c); }, cfg);
    pages.push(p);
    return p;
  }
  async function emit(p, lat, lon, acc) {
    await p.evaluate((la, lo, a) => {
      const w = window.__G.watchers[window.__G.watchers.length - 1];
      if (w) w.s({ coords: { latitude: la, longitude: lo, accuracy: a, timestamp: Date.now() } });
    }, lat, lon, acc);
  }
  const snap = p => p.evaluate(() => ({
    coord: window.__zw.coord, place: window.__zw.place, acc: window.__zw.geoAcc,
    refining: window.__zw.geoRefining, cleared: window.__G.cleared,
    stopCalls: window.__G.stopCalls, watchers: window.__G.watchers.length, nativeCalls: window.__G.nativeCalls,
    toast: document.getElementById('toast').textContent
  }));
  const gcj = (p, lat, lon) => p.evaluate((la, lo) => window.__zw.wgs2gcj(la, lo), lat, lon);

  // A. 高德网页版 pos 多候选：优先小区名、剥掉重复的省市区前缀
  {
    const p = await newPage();
    const call = async (prov, city, dist, pos, roads) => p.evaluate(async w => {
      window.__G.web = w;
      return await window.__zw.reverseGeocode(25.431, 119.015);
    }, webPlace(prov, city, dist, pos, roads));
    let r = await call('福建省', '莆田市', '荔城区', '在国货精品购物广场附近, 在莆田市荔城区天通泰家苑附近, 靠近文献东路--县巷路口');
    ok('pos 多候选选小区名而不是排在前面的广场', r === '莆田市荔城区 · 天通泰家苑', r);
    r = await call('福建省', '莆田市', '荔城区', '在福建省莆田市荔城区天通泰家苑附近');
    ok('地点里重复的省市区前缀被剥掉（不出现「区 · 区」）', r === '莆田市荔城区 · 天通泰家苑', r);
    r = await call('浙江省', '杭州市', '西湖区', '在沈塘桥(地铁站)附近, 在沈塘桥路51弄旁边, 靠近莫干山路--文三支路路口');
    ok('无住宅类候选时仍取第一个「在X附近」', r === '杭州市西湖区 · 沈塘桥(地铁站)', r);
    r = await call('福建省', '莆田市', '荔城区', '在欢客便利店附近, 靠近文献东路--县巷路口');
    ok('只有商铺候选时退回第一个候选', r === '莆田市荔城区 · 欢客便利店', r);
    r = await call('福建省', '莆田市', '荔城区', '', [{ name: '文献东路', distance: '20' }]);
    ok('pos 为空时仍退 200 米内最近道路门牌', r === '莆田市荔城区 · 文献东路', r);
    await p.close();
  }

  // B. 有高德 Key：AOI 住宅区优先于更近的商铺
  {
    const p = await newPage();
    const call = async rest => p.evaluate(async w => {
      window.__zw.amapKey = 'test_key';
      window.__G.rest = w;
      return await window.__zw.reverseGeocode(25.431, 119.015);
    }, JSON.stringify(rest));
    const rg = aois => ({
      status: '1',
      regeocode: {
        formatted_address: '福建省莆田市荔城区文献东路', addressComponent: { province: '福建省', city: '莆田市', district: '荔城区' }, aois: aois
      }
    });
    let r = await call(rg([
      { name: '美宜佳便利店', distance: '12', type: '购物服务;便利店;便利店' },
      { name: '天通泰家苑', distance: '40', type: '商务住宅;住宅区;住宅区' }
    ]));
    ok('AOI 里 40 米的小区优先于 12 米的便利店', r === '莆田市荔城区 · 天通泰家苑', r);
    r = await call(rg([{ name: '美宜佳便利店', distance: '15', type: '购物服务;便利店;便利店' }]));
    ok('只有商铺 AOI 时仍采用商铺', r === '莆田市荔城区 · 美宜佳便利店', r);
    r = await call(rg([
      { name: '天通泰家苑', distance: '120', type: '商务住宅;住宅区;住宅区' },
      { name: '美宜佳便利店', distance: '15', type: '购物服务;便利店;便利店' }
    ]));
    ok('超出 80 米的住宅区不参与竞争，仍用附近商铺', r === '莆田市荔城区 · 美宜佳便利店', r);
    await p.close();
  }

  // C. 20~50 米档连收两帧吻合点提前落地（pairMs 700，softMs 5000）
  {
    const cfg = { pairMs: 700, confirmMs: 250, instantMs: 120, softMs: 5000, hardMs: 15000 };
    const p = await newPage(cfg);
    await p.evaluate(() => { window.__G.web = JSON.stringify({ status: '1', data: { result: 'true', province: '浙江省', city: '杭州市', district: '西湖区', pos: '在测试小区附近', road_list: [] } }); });
    await p.evaluate(() => window.__zw.geo(true));
    const before = await snap(p);
    await emit(p, 30.28, 120.15, 22);
    await sleep(300);
    const one = await snap(p);
    ok('单帧 22 米点仍按 softMs 等待，不提前落地', one.coord === before.coord && one.cleared === 0, JSON.stringify({ cleared: one.cleared }));
    await emit(p, 30.2801, 120.1501, 24);
    await sleep(800);
    const two = await snap(p);
    const exp = await gcj(p, 30.28005, 120.15005);
    const ll = latLonOf(two.coord);
    ok('两帧吻合点 1 秒内提前落地（远早于 softMs 5 秒）', two.coord !== before.coord && two.cleared >= 1, JSON.stringify({ coord: two.coord, cleared: two.cleared }));
    ok('提前落地用的是融合后的点（偏差 < 8 米）', !!ll && distM(ll, exp) < 8, two.coord + ' vs ' + JSON.stringify(exp));
    ok('提前落地后地址正常反查', two.place === '杭州市西湖区 · 测试小区', two.place);
    await p.close();

    // 两点相距太远不算吻合：不提前落地
    const p2 = await newPage(cfg);
    await p2.evaluate(() => window.__zw.geo(true));
    const b2 = await snap(p2);
    await emit(p2, 30.28, 120.15, 22);
    await sleep(120);
    await emit(p2, 30.30, 120.17, 25);      // 约 2.8 公里外，不能算同一处的两帧
    await sleep(900);
    const far = await snap(p2);
    ok('两个相距很远（>精度范围）的点不算吻合，不提前落地', far.coord === b2.coord && far.cleared === 0, JSON.stringify({ coord: far.coord, cleared: far.cleared }));
    await emit(p2, 30.2801, 120.1501, 24);   // 与首点吻合的第三帧到达后才提前落地
    await sleep(700);
    const far2 = await snap(p2);
    ok('之后收到与最优点吻合的点才提前落地', far2.coord !== b2.coord && far2.cleared >= 1, JSON.stringify({ coord: far2.coord, cleared: far2.cleared }));
    await p2.close();
  }

  // D. 前台 90 秒自动静默校准：回前台/按快门前调用；新鲜时不重复取点；地点变了轻提示且不弹「定位成功」
  {
    const p = await newPage({});
    await p.evaluate(() => { window.__G.web = JSON.stringify({ status: '1', data: { result: 'true', province: '浙江省', city: '杭州市', district: '西湖区', pos: '在30.280小区附近', road_list: [] } }); });
    await p.evaluate(() => window.__zw.geo(true));
    await emit(p, 30.28, 120.15, 10);
    await sleep(1100);
    const first = await snap(p);
    ok('手动定位（非静默）正常弹定位成功提示', /定位成功/.test(first.toast), first.toast);
    ok('落地后通知原生 stopLocation 提前收工', first.stopCalls >= 1, 'stopCalls=' + first.stopCalls);

    // 刚定位过（新鲜）：自动校准不应再发新一轮
    const fresh = await p.evaluate(() => ({ fired: window.__zw.autoGeoRefresh(false), watchers: window.__G.watchers.length, native: window.__G.nativeCalls }));
    ok('90 秒内自动校准不重复取点', fresh.fired === false && fresh.watchers === first.watchers && fresh.native === first.nativeCalls, JSON.stringify(fresh));

    // 模拟已过去 2 分钟（师傅走到另一个小区）：自动校准发起新轮
    const stale = await p.evaluate(() => {
      window.__G.web = JSON.stringify({ status: '1', data: { result: 'true', province: '浙江省', city: '杭州市', district: '西湖区', pos: '在30.500小区附近', road_list: [] } });
      window.__zw.geoLastOkAt = Date.now() - 120000;
      return { fired: window.__zw.autoGeoRefresh(false), watchers: window.__G.watchers.length, native: window.__G.nativeCalls };
    });
    ok('超过 90 秒自动校准发起新一轮取点', stale.fired === true && stale.watchers === first.watchers + 1 && stale.native === first.nativeCalls + 1, JSON.stringify(stale));
    await sleep(30);
    await emit(p, 30.50, 120.30, 10);
    await sleep(1100);
    const moved = await snap(p);
    const exp = await gcj(p, 30.50, 120.30);
    const ll = latLonOf(moved.coord);
    ok('自动校准后坐标更新到新位置', !!ll && distM(ll, exp) < 4, moved.coord);
    ok('自动校准后地点更新到新小区', moved.place === '杭州市西湖区 · 30.500小区', moved.place);
    ok('后台自动校准不弹「定位成功」', !/定位成功/.test(moved.toast), moved.toast);
    ok('地点变了给一句轻提示「地点已更新」', /地点已更新/.test(moved.toast) && /30\.500/.test(moved.toast), moved.toast);
    await p.close();

    // 首次定位还没好时，按快门触发的自动校准不抢跑
    const p2 = await newPage({});
    const g = await p2.evaluate(() => ({ onShot: window.__zw.autoGeoRefresh(true), watchers: window.__G.watchers.length }));
    ok('首次定位未就绪时按快门不抢开新一轮', g.onShot === false && g.watchers === 0, JSON.stringify(g));
    await p2.close();
  }

  // E. 原生源码：45 秒监听上限、stopLocation、FUSED_PROVIDER
  {
    const java = fs.readFileSync(path.resolve(__dirname, '../../android/app/src/main/java/com/zhuangwei/watermarkcam/MainActivity.java'), 'utf8');
    ok('原生监听上限 45 秒（覆盖网页精化窗口，网页可提前 stopLocation）', /LOC_LISTEN_MS\s*=\s*45000L/.test(java));
    ok('原生提供 stopLocation 桥接口', /public void stopLocation\(\)/.test(java) && /requestGeoPerms|stopNativeLocation/.test(java));
    ok('Android 12+ 增加 FUSED_PROVIDER 融合定位', /FUSED_PROVIDER/.test(java) && /Build\.VERSION_CODES\.S/.test(java));
    ok('原生仍过滤 30 秒以上旧缓存并连续监听 GPS/网络', /LOC_FRESH_MS\s*=\s*30000/.test(java) && /requestLocationUpdates/.test(java));
  }

  ok('全程无页面异常', errors.length === 0, errors.join(' | '));
  for (const p of pages) { try { await p.close(); } catch (e) { } }
  await b.close();
  console.log('\n==== ui-geo-opt: ' + pass + ' PASS / ' + fail + ' FAIL ====');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
