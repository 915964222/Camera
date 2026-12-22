// 定位精度加固：分档确认、垃圾点过滤、旧缓存兜底、多帧融合、粗点落地后精化、原生连续流、粗略权限提示
const puppeteer = require('puppeteer-core');
const path = require('path');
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
window.__G = { watchers: [], cleared: 0, urls: [], nativeCalls: 0, nativeAuto: null };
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
    if (/nominatim|bigdatacloud|open-meteo/.test(s)) return Promise.reject(new Error('blocked'));
    return realFetch(u, o);
  };
  window.NativeSaver = {
    requestCameraPermission: () => true, saveFile() { }, exitApp() { },
    requestLocation() {
      window.__G.nativeCalls++;
      if (window.__G.nativeAuto) window.__G.nativeAuto();
      return true;
    }
  };
  window.NativeCloud = {
    httpGet(url) {
      window.__G.urls.push(url);
      const back = b => setTimeout(() => window.__amapHttp && window.__amapHttp(b), 6);
      if (/www\\.amap\\.com\\/service\\/regeo/.test(url)) {
        const m = url.match(/longitude=([-\\d.]+)&latitude=([-\\d.]+)/);
        const tag = m ? Number(m[2]).toFixed(3) : '0';
        back(JSON.stringify({ status: '1', data: { result: 'true', province: '浙江省', city: '杭州市', district: '西湖区', pos: '在' + tag + '小区附近', road_list: [] } }));
        return true;
      }
      back('');
      return false;
    }
  };
})();`;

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
    if (cfg) await p.evaluate(c => { Object.assign(window.__zw.geoConfig, c); }, cfg);
    await p.evaluate(() => window.__zw.geo(true));
    pages.push(p);
    return p;
  }
  // 给最近一轮的 watchPosition 回点
  async function emit(p, lat, lon, acc, ageMs) {
    await p.evaluate((la, lo, a, age) => {
      const w = window.__G.watchers[window.__G.watchers.length - 1];
      if (!w) return;
      const ts = age == null ? null : Date.now() - age;
      w.s({ coords: { latitude: la, longitude: lo, accuracy: a, timestamp: ts } });
    }, lat, lon, acc, ageMs == null ? null : ageMs);
  }
  const snap = p => p.evaluate(() => ({
    coord: window.__zw.coord, place: window.__zw.place, acc: window.__zw.geoAcc,
    refining: window.__zw.geoRefining, cleared: window.__G.cleared,
    urls: window.__G.urls.slice(), toast: document.getElementById('toast').textContent,
    geoText: document.getElementById('geoText').textContent
  }));
  const gcj = (p, lat, lon) => p.evaluate((la, lo) => window.__zw.wgs2gcj(la, lo), lat, lon);

  // 1. 首帧 15 米「伪精点」不立即落地；随后 8 米真精点替换并胜出
  {
    const p = await newPage({});
    const before = await snap(p);
    await emit(p, 30.30, 120.20, 15);
    await sleep(300);   // 还在 0.7 秒确认窗口内
    const mid = await snap(p);
    ok('15 米首点不立即落地（确认窗口内）', mid.coord === before.coord && mid.cleared === 0, JSON.stringify({ coord: mid.coord, cleared: mid.cleared }));
    await emit(p, 30.28, 120.15, 8);
    await sleep(600);
    const fin = await snap(p);
    const exp = await gcj(p, 30.28, 120.15);
    const ll = latLonOf(fin.coord);
    ok('随后 8 米精点胜出并落地', !!ll && distM(ll, exp) < 3, fin.coord + ' vs ' + JSON.stringify(exp));
    ok('已落地后停止监听', fin.cleared >= 1, 'cleared=' + fin.cleared);
    ok('落地坐标不是被替换掉的 15 米点', Math.abs((ll ? ll.lat : 0) - 30.30) > 0.01, fin.coord);
  }

  // 2. 垃圾点过滤：(0,0)、越界纬度、NaN、无 Accuracy 也不崩
  {
    const p = await newPage({ hardMs: 2500 });
    const before = await snap(p);
    await emit(p, 0, 0, 5);
    await emit(p, 99, 119, 5);
    await emit(p, 25.4, 999, 5);
    await emit(p, NaN, 119, 5);
    await sleep(1000);
    const mid = await snap(p);
    ok('垃圾点全部被丢弃，不落地也不清监听', mid.coord === before.coord && mid.cleared === 0, JSON.stringify({ coord: mid.coord, cleared: mid.cleared }));
    await emit(p, 30.28, 120.15, 7);
    await sleep(500);
    const fin = await snap(p);
    const exp = await gcj(p, 30.28, 120.15);
    const ll = latLonOf(fin.coord);
    ok('垃圾点之后的有效点正常落地', !!ll && distM(ll, exp) < 3, fin.coord);
  }

  // 3. 20 秒前的缓存点只兜底不抢先落地：有新点时用新点，没新点时硬超时才兜底
  {
    const p = await newPage({ hardMs: 900 });
    const before = await snap(p);
    await emit(p, 30.50, 120.30, 6, 20000);   // 20 秒前、精度 6 米的旧点
    await sleep(500);
    const mid = await snap(p);
    ok('8 秒以上的缓存点不抢先落地', mid.coord === before.coord && mid.cleared === 0, JSON.stringify({ coord: mid.coord, cleared: mid.cleared }));
    await emit(p, 30.28, 120.15, 14);
    await sleep(1000);
    const fin = await snap(p);
    const exp = await gcj(p, 30.28, 120.15);
    const ll = latLonOf(fin.coord);
    ok('有新点时选新点而不是旧缓存（即使旧点精度更高）', !!ll && distM(ll, exp) < 3, fin.coord);

    const p2 = await newPage({ hardMs: 600 });
    const b2 = await snap(p2);
    await emit(p2, 30.60, 120.40, 6, 20000);   // 只有缓存点，没有新点
    await sleep(1200);
    const f2 = await snap(p2);
    const e2 = await gcj(p2, 30.60, 120.40);
    const l2 = latLonOf(f2.coord);
    ok('完全没新点时，硬超时用缓存点兜底', f2.coord !== b2.coord && !!l2 && distM(l2, e2) < 3, f2.coord);

    const p3 = await newPage({ hardMs: 500 });
    const b3 = await snap(p3);
    await emit(p3, 30.70, 120.50, 5, 60000);   // 60 秒前，超过 30 秒上限
    await sleep(900);
    const f3 = await snap(p3);
    ok('超过 30 秒的旧缓存彻底丢弃（硬超时也不落地）', f3.coord === b3.coord, f3.coord + ' vs ' + b3.coord);
  }

  // 4. 多点加权融合：三帧 ±15 米抖动收敛到质心附近
  {
    const p = await newPage({});
    await emit(p, 30.28015, 120.15015, 15);
    await sleep(80);
    await emit(p, 30.27985, 120.14985, 16);
    await sleep(80);
    await emit(p, 30.28000, 120.15000, 14);
    await sleep(900);
    const fin = await snap(p);
    const ws = [[30.28015, 120.15015, 15], [30.27985, 120.14985, 16], [30.28000, 120.15000, 14]];
    let wS = 0, la = 0, lo = 0;
    for (const [a, o, ac] of ws) { const w = 1 / (ac * ac + 1); wS += w; la += a * w; lo += o * w; }
    const exp = await gcj(p, la / wS, lo / wS);
    const ll = latLonOf(fin.coord);
    ok('多帧抖动经加权融合后收敛到质心（偏差 < 4 米）', !!ll && distM(ll, exp) < 4, fin.coord + ' vs ' + JSON.stringify(exp));
    ok('融合后精度不虚报（≤ 单帧最优）', fin.acc > 0 && fin.acc <= 15, String(fin.acc));
    ok('融合后精度 <=20 米直接结束监听', fin.cleared >= 1 && fin.refining === false, JSON.stringify({ cleared: fin.cleared, refining: fin.refining }));
  }

  // 5. 粗点先落地，随后精点到达自动更新坐标与地址（精化），且不再重复弹「定位成功」
  {
    const p = await newPage({ softMs: 300, confirmMs: 250, instantMs: 120, refineMs: 5000 });
    await emit(p, 30.35, 120.20, 45);
    await sleep(700);
    const coarse = await snap(p);
    const expC = await gcj(p, 30.35, 120.20);
    const llC = latLonOf(coarse.coord);
    ok('45 米粗点按档位落地', !!llC && distM(llC, expC) < 6, coarse.coord);
    const tagC = expC.lat.toFixed(3);
    ok('粗点地址已反查', coarse.place.indexOf(tagC + '小区') >= 0, coarse.place + ' 期望 ' + tagC);
    ok('粗点落地后仍在监听精化', coarse.refining === true && coarse.cleared === 0, JSON.stringify({ refining: coarse.refining, cleared: coarse.cleared }));
    const urlCount1 = coarse.urls.length;

    // 40 米点没有明显更准 → 不应触发更新
    await emit(p, 30.34, 120.19, 40);
    await sleep(500);
    const same = await snap(p);
    ok('没有明显更准的点不会乱改坐标/重查地址', same.coord === coarse.coord && same.urls.length === urlCount1, JSON.stringify({ coord: same.coord, urls: same.urls.length }));

    // 10 米精点到达 → 350ms 防抖后自动更新坐标与地址，然后结束监听
    await emit(p, 30.28, 120.15, 10);
    await sleep(1100);
    const fine = await snap(p);
    const expF = await gcj(p, 30.28, 120.15);
    const llF = latLonOf(fine.coord);
    ok('精点到达后自动更新显示坐标', !!llF && distM(llF, expF) < 4, fine.coord);
    const tagF = expF.lat.toFixed(3);
    ok('精点到达后地址重查并更新', fine.place.indexOf(tagF + '小区') >= 0 && tagF !== tagC, fine.place + ' 期望 ' + tagF);
    ok('精点已足够准后结束监听', fine.cleared >= 1 && fine.refining === false, JSON.stringify({ cleared: fine.cleared, refining: fine.refining }));
    ok('精化更新不重复弹「定位成功」', !/定位成功/.test(fine.toast), fine.toast);
  }

  // 6. 800 米粗点落地时提示用户去开启系统「精确位置」
  {
    const p = await newPage({ hardMs: 300 });
    await emit(p, 30.28, 120.15, 800);
    await sleep(700);
    const r = await snap(p);
    ok('800 米粗点在硬超时后仍先落地', !!latLonOf(r.coord), r.coord);
    ok('粗略定位提示包含「精确位置」引导', /粗略定位/.test(r.toast) && /精确位置/.test(r.toast), r.toast);
    ok('粗略定位继续精化', r.refining === true, String(r.refining));
  }

  // 7. 原生连续流：450m → 25m → 10m，最终采用 10m 精点，原生只请求一次
  {
    const p = await b.newPage();
    await p.setViewport({ width: 400, height: 820 });
    p.on('pageerror', e => errors.push(e.message));
    pages.push(p);
    await p.evaluateOnNewDocument(FAKE + `
      window.__G.nativeAuto = function () {
        setTimeout(() => window.__nativeLoc && window.__nativeLoc(30.45, 120.30, 450, 0, Date.now()), 20);
        setTimeout(() => window.__nativeLoc && window.__nativeLoc(30.32, 120.20, 25, 0, Date.now()), 120);
        setTimeout(() => window.__nativeLoc && window.__nativeLoc(30.28, 120.15, 10, 0, Date.now()), 220);
      };
    `);
    await p.goto(PAGE, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await p.evaluate(() => window.__zw.geo(true));
    await sleep(1300);
    const r = await snap(p);
    const exp = await gcj(p, 30.28, 120.15);
    const ll = latLonOf(r.coord);
    const calls = await p.evaluate(() => window.__G.nativeCalls);
    ok('原生先粗后精：最终用 10 米精点', !!ll && distM(ll, exp) < 4, r.coord);
    ok('精点地址与坐标匹配', r.place.indexOf(exp.lat.toFixed(3) + '小区') >= 0, r.place + ' 期望 ' + exp.lat.toFixed(3));
    ok('原生只发起一次请求（连续流由原生内部完成）', calls === 1, 'nativeCalls=' + calls);
    ok('精度显示 10 米', /±10/.test(r.geoText), r.geoText);
  }

  ok('全程无页面异常', errors.length === 0, errors.join(' | '));
  for (const p of pages) { try { await p.close(); } catch (e) { } }
  await b.close();
  console.log('\n==== ui-geo-fine: ' + pass + ' PASS / ' + fail + ' FAIL ====');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
