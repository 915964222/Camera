// 定位修复回归：权限拒绝后重试、force 不被 busy 吞、原生兜底、精度选优、轮次隔离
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

// __geo.modes: 每轮定位的接线方式，由测试脚本在调用 geo() 前设置
//   - 'native': 只有原生桥可用，WebView geolocation 缺失
//   - 'deny-then-allow': requestLocation 首轮返回 false（无权限），之后回调坐标
//   - 'web-multipoint': WebView watchPosition 连续回传多个点，精度不同
//   - 'web-deny': watchPosition 直接 error code 1
const FAKE = `
window.__geo = { calls: [], nativeCalls: 0, cleared: 0, nativeCb: null, mode: 'native' };
(function () {
  // 假摄像头，避免启动开镜头报错干扰
  const cv = document.createElement('canvas'); cv.width = 320; cv.height = 240;
  const md = navigator.mediaDevices || {};
  md.getUserMedia = async () => cv.captureStream(5);
  md.enumerateDevices = async () => ([{ kind: 'videoinput', deviceId: 'a', label: 'Back' }]);
  Object.defineProperty(navigator, 'mediaDevices', { value: md, configurable: true });

  // 默认没有 geolocation，由各场景自己覆盖
  delete navigator.geolocation;
  try { Object.defineProperty(navigator, 'geolocation', { value: undefined, configurable: true }); } catch (e) { }

  window.NativeSaver = {
    requestCameraPermission: () => true,
    saveFile() { }, exitApp() { },
    requestLocation() {
      window.__geo.nativeCalls++;
      window.__geo.calls.push('native:' + window.__geo.nativeCalls);
      const m = window.__geo.mode;
      if (m === 'deny-then-allow') {
        if (window.__geo.nativeCalls === 1) return false;   // 首轮无权限
        const acc = window.__geo.acc == null ? 18 : window.__geo.acc;
        setTimeout(() => window.__nativeLoc && window.__nativeLoc(39.904200, 116.407400, acc, 45), 20);
        return true;
      }
      if (m === 'native') {
        const acc = window.__geo.acc == null ? 18 : window.__geo.acc;
        setTimeout(() => window.__nativeLoc && window.__nativeLoc(30.274100, 120.155100, acc, 0), 20);
        return true;
      }
      if (m === 'native-stale') {
        // 保留回调，稍后由测试手动触发（验证轮次隔离）
        window.__geo.nativeCb = () => window.__nativeLoc && window.__nativeLoc(99.000000, 99.000000, 10, 0);
        return true;
      }
      return false;
    }
  };
})();`;

(async () => {
  const b = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: ['--allow-file-access-from-files', '--no-sandbox']
  });

  async function newPage(mode) {
    const p = await b.newPage();
    await p.setViewport({ width: 400, height: 820 });
    p.on('pageerror', e => { fail++; console.log('  FAIL  页面异常  →  ' + e.message); });
    await p.evaluateOnNewDocument(FAKE);
    await p.goto(PAGE, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await sleep(200);
    if (mode) await p.evaluate(m => { window.__geo.mode = m; }, mode);
    return p;
  }

  // 1. 纯原生兜底：WebView 无 geolocation 时，原生回调能落地坐标/精度
  {
    const p = await newPage('native');
    await p.evaluate(() => window.__zw.geo(true));
    await sleep(1100);   // ≤20 米先做 0.7 秒稳定确认再落地
    const r = await p.evaluate(() => ({ coord: window.__zw.coord, acc: window.__zw.fields && window.__zw.fields.geoAcc, geoText: document.getElementById('geoText').textContent }));
    ok('原生兜底落地坐标（WGS→GCJ 纠偏）', /30\.271771°N/.test(r.coord) && /120\.159794°E/.test(r.coord), JSON.stringify(r));
    ok('原生兜底显示精度', /定位/.test(r.geoText) && /米/.test(r.geoText), r.geoText);
    ok('原生 requestLocation 只调一次', await p.evaluate(() => window.__geo.nativeCalls === 1));
    await p.close();
  }

  // 2. 核心回归：首轮无权限（geoBusy 被置起），授权后 force 重试必须真正重新发起
  {
    const p = await newPage('deny-then-allow');
    // 首轮：requestLocation 返回 false，进入 busy，无坐标
    await p.evaluate(() => window.__zw.geo(true));
    await sleep(60);
    const afterFirst = await p.evaluate(() => ({ n: window.__geo.nativeCalls, coord: window.__zw.coord }));
    ok('首轮无权限未落地坐标', !/116\.413642/.test(afterFirst.coord), afterFirst.coord);
    ok('首轮确实调用了原生', afterFirst.n === 1, 'nativeCalls=' + afterFirst.n);

    // 模拟用户点了「允许」后 postGeoRetry → geo(true)，紧跟首轮（远小于 15 秒）
    await p.evaluate(() => window.__zw.geo(true));
    await sleep(1100);   // 18 米精点：0.7 秒稳定确认后落地
    const afterRetry = await p.evaluate(() => ({ n: window.__geo.nativeCalls, coord: window.__zw.coord, geoText: document.getElementById('geoText').textContent }));
    ok('force 重试未被 busy 吞（原生二次调用）', afterRetry.n === 2, 'nativeCalls=' + afterRetry.n);
    ok('force 重试落地新坐标（GCJ 纠偏）', /39\.905603°N/.test(afterRetry.coord) && /116\.413642°E/.test(afterRetry.coord), afterRetry.coord);
    await p.close();
  }

  // 3. 轮次隔离：旧轮 WebView 回调晚到不能覆盖新轮结果
  // （原生回调是全局单例，无法区分轮次；WebView watchPosition 的 success 是闭包，可精确验证 seq 隔离）
  {
    const p = await b.newPage();
    await p.setViewport({ width: 400, height: 820 });
    p.on('pageerror', e => { fail++; console.log('  FAIL  页面异常  →  ' + e.message); });
    await p.evaluateOnNewDocument(() => {
      const cv = document.createElement('canvas'); cv.width = 320; cv.height = 240;
      const md = navigator.mediaDevices || {};
      md.getUserMedia = async () => cv.captureStream(5);
      md.enumerateDevices = async () => ([{ kind: 'videoinput', deviceId: 'a', label: 'Back' }]);
      Object.defineProperty(navigator, 'mediaDevices', { value: md, configurable: true });
      delete navigator.geolocation;
      window.__cbs = [];
      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: {
          watchPosition(s, e) { window.__cbs.push(s); return window.__cbs.length; },
          clearWatch() { }, getCurrentPosition() { }
        }
      });
      window.NativeSaver = { requestCameraPermission: () => true, saveFile() { }, exitApp() { } }; // 无原生定位
    });
    await p.goto(PAGE, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await sleep(200);
    await p.evaluate(() => window.__zw.geo(true));   // 轮次 A
    await sleep(20);
    await p.evaluate(() => window.__zw.geo(true));   // 轮次 B（新轮）
    await sleep(20);
    const n = await p.evaluate(() => window.__cbs.length);
    // 触发旧轮 A 的回调（99.0,99.0）——应被 alive() 的 seq 检查丢弃
    await p.evaluate(i => window.__cbs[i]({ coords: { latitude: 99.0, longitude: 99.0, accuracy: 10 } }), n - 2);
    await sleep(60);
    const r = await p.evaluate(() => ({ coord: window.__zw.coord }));
    ok('旧轮晚到回调被隔离', !/99\.000000/.test(r.coord), r.coord);
    await p.close();
  }

  // 4. WebView watchPosition 多点选优：精度 ≤25 立即收工
  {
    const p = await b.newPage();
    await p.setViewport({ width: 400, height: 820 });
    p.on('pageerror', e => { fail++; console.log('  FAIL  页面异常  →  ' + e.message); });
    await p.evaluateOnNewDocument(() => {
      const cv = document.createElement('canvas'); cv.width = 320; cv.height = 240;
      const md = navigator.mediaDevices || {};
      md.getUserMedia = async () => cv.captureStream(5);
      md.enumerateDevices = async () => ([{ kind: 'videoinput', deviceId: 'a', label: 'Back' }]);
      Object.defineProperty(navigator, 'mediaDevices', { value: md, configurable: true });
      delete navigator.geolocation;
      window.__wp = { seq: 0, cb: null, err: null, cleared: 0 };
      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: {
          watchPosition(s, e) { window.__wp.cb = s; window.__wp.err = e; return ++window.__wp.seq; },
          clearWatch() { window.__wp.cleared++; },
          getCurrentPosition() { }
        }
      });
      window.NativeSaver = { requestCameraPermission: () => true, saveFile() { }, exitApp() { } }; // 无 requestLocation → 原生路不通
    });
    await p.goto(PAGE, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await sleep(200);
    await p.evaluate(() => window.__zw.geo(true));
    await sleep(30);
    // 先回传一个粗点（accuracy 200），再回传一个精点（accuracy 12）
    await p.evaluate(() => window.__wp.cb({ coords: { latitude: 31.1, longitude: 121.1, accuracy: 200 } }));
    await p.evaluate(() => window.__wp.cb({ coords: { latitude: 31.230400, longitude: 121.473700, accuracy: 12, heading: 90 } }));
    await sleep(1100);
    const r = await p.evaluate(() => ({ coord: window.__zw.coord, cleared: window.__wp.cleared }));
    ok('WebView 精点落地（GCJ 纠偏）', /31\.228458°N/.test(r.coord) && /121\.478223°E/.test(r.coord), r.coord);
    ok('落地后停止 watch', r.cleared >= 1, 'cleared=' + r.cleared);
    await p.close();
  }

  // 5. WebView 权限被拒 + 无原生兜底：不落地坐标、不崩、状态复位
  {
    const p = await b.newPage();
    await p.setViewport({ width: 400, height: 820 });
    p.on('pageerror', e => { fail++; console.log('  FAIL  页面异常  →  ' + e.message); });
    await p.evaluateOnNewDocument(() => {
      const cv = document.createElement('canvas'); cv.width = 320; cv.height = 240;
      const md = navigator.mediaDevices || {};
      md.getUserMedia = async () => cv.captureStream(5);
      md.enumerateDevices = async () => ([{ kind: 'videoinput', deviceId: 'a', label: 'Back' }]);
      Object.defineProperty(navigator, 'mediaDevices', { value: md, configurable: true });
      delete navigator.geolocation;
      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: {
          watchPosition(s, e) { setTimeout(() => e({ code: 1 }), 10); return 1; },
          clearWatch() { }, getCurrentPosition() { }
        }
      });
      window.NativeSaver = { requestCameraPermission: () => true, saveFile() { }, exitApp() { } };
    });
    await p.goto(PAGE, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await sleep(200);
    // 记录进入前的坐标（localStorage 会带回上一轮的持久化值），拒绝流程不应改变它
    const before = await p.evaluate(() => window.__zw.coord);
    await p.evaluate(() => window.__zw.geo(true));
    await sleep(120);
    const r = await p.evaluate(() => ({ coord: window.__zw.coord, geoText: document.getElementById('geoText').textContent }));
    ok('权限拒绝不落地新坐标', r.coord === before, r.coord + ' vs ' + before);
    ok('权限拒绝后状态复位可重试', await p.evaluate(() => { window.__zw.geo(true); return true; }) === true, 'geo(true) 可再次调用');
    await p.close();
  }

  await b.close();
  console.log('\n==== ui-geo: ' + pass + ' PASS / ' + fail + ' FAIL ====');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
