// 高德门牌级逆地理编码回归：优先采用、字段拼接、location 顺序、失败兜底、无 key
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

// __amap.mode: ok(门牌级) / invalid(key无效) / empty(空body) / silent(不回调→超时)
const FAKE = `
window.__amap = { mode: 'ok', urls: [], body: null };
(function () {
  const cv = document.createElement('canvas'); cv.width = 320; cv.height = 240;
  const md = navigator.mediaDevices || {};
  md.getUserMedia = async () => cv.captureStream(5);
  md.enumerateDevices = async () => ([{ kind: 'videoinput', deviceId: 'a', label: 'Back' }]);
  Object.defineProperty(navigator, 'mediaDevices', { value: md, configurable: true });
  delete navigator.geolocation;
  Object.defineProperty(navigator, 'geolocation', { value: undefined, configurable: true });

  // 屏蔽国外源：让 fetch 到 nominatim/bigdatacloud 直接失败，验证高德优先/兜底路径
  const realFetch = window.fetch.bind(window);
  window.fetch = (u, o) => {
    if (/nominatim|bigdatacloud/.test(String(u))) return Promise.reject(new Error('blocked'));
    // open-meteo 等天气源返回空，避免干扰
    if (/open-meteo/.test(String(u))) return Promise.resolve({ ok: false });
    return realFetch(u, o);
  };

  window.NativeSaver = { requestCameraPermission: () => true, saveFile() { }, exitApp() { } };
  window.NativeCloud = {
    httpGet(url) {
      window.__amap.urls.push(url);
      const m = window.__amap.mode;
      if (m === 'silent') return true;   // 挂起，触发 8 秒超时
      let body = window.__amap.body;
      if (body == null) {
        if (m === 'invalid') body = JSON.stringify({ status: '0', info: 'INVALID_USER_KEY', regeocode: null });
        else body = JSON.stringify({
          status: '1',
          regeocode: {
            formatted_address: '浙江省杭州市余杭区五常街道文一社区绿城桂花城南区12幢3单元',
            addressComponent: {
              province: '浙江省', city: '杭州市', district: '余杭区', township: '五常街道',
              neighborhood: { name: '绿城桂花城' }, building: { name: '12幢' },
              streetNumber: { street: '文一西路', number: '12号' }
            }
          }
        });
      }
      setTimeout(() => window.__amapHttp && window.__amapHttp(body), 15);
      return true;
    }
  };
})();`;

async function newPage(mode, key) {
  const p = await b.newPage();
  await p.setViewport({ width: 400, height: 820 });
  p.on('pageerror', e => { fail++; console.log('  FAIL  页面异常  →  ' + e.message); });
  await p.evaluateOnNewDocument(FAKE);
  await p.goto(PAGE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await sleep(150);
  await p.evaluate((m, k) => { window.__amap.mode = m; window.__zw.amapKey = k; }, mode, key || '');
  return p;
}

let b;
(async () => {
  b = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: ['--allow-file-access-from-files', '--no-sandbox']
  });

  // 1. 配 key + 高德门牌级返回 → 地点采用完整门牌地址
  {
    const p = await newPage('ok', 'test_amap_key_123');
    const name = await p.evaluate(() => window.__zw.reverseGeocode(30.27, 120.15));
    ok('高德地址被采用（市+区 · 小区名）', name === '杭州市余杭区 · 绿城桂花城', name);
    const url = await p.evaluate(() => window.__amap.urls[0] || '');
    ok('location 顺序为 lon,lat', /location=120\.15,30\.27/.test(url), url);
    ok('URL 带 key', /key=test_amap_key_123/.test(url), url);
    await p.close();
  }

  // 2. 高德 status=0（key 无效）→ 先试官方 all→base，再降级网页版；网页版也没数据才走兜底
  {
    const p = await newPage('invalid', 'bad_key');
    const name = await p.evaluate(() => window.__zw.reverseGeocode(30.27, 120.15));
    ok('高德无效 key 不落地错误地址', !/余杭区/.test(name), name);
    const rest = await p.evaluate(() => window.__amap.urls.filter(u => /restapi\.amap\.com/.test(u)));
    ok('无效 key 时先试 all 再补试 base', rest.length === 2 && /extensions=base/.test(rest[1] || ''), rest.join(' | '));
    ok('官方失败后降级到内置高德网页版', await p.evaluate(() => window.__amap.urls.some(u => /www\.amap\.com\/service\/regeo/.test(u))));
    await p.close();
  }

  // 3. 无 key → 不调高德官方接口，改用内置高德网页版（此 mock 未给网页版数据 → 最终兜底源被屏蔽为空）
  {
    const p = await newPage('ok', '');
    const name = await p.evaluate(() => window.__zw.reverseGeocode(30.27, 120.15));
    const urls = await p.evaluate(() => window.__amap.urls.slice());
    ok('无 key 不调高德官方接口', !urls.some(u => /restapi\.amap\.com/.test(u)), urls.join(' | '));
    ok('无 key 走内置高德网页版反查（lon,lat 顺序）', urls.some(u => /www\.amap\.com\/service\/regeo\?longitude=120\.15&latitude=30\.27/.test(u)), urls.join(' | '));
    ok('无 key 网页版无数据时返回空（走兜底源）', name === '', name);
    await p.close();
  }

  // 4. 原生桥挂起 → 7 秒超时兜底（超时属网络不通，不再白试 base）
  {
    const p = await newPage('silent', 'test_key');
    const name = await p.evaluate(() => window.__zw.reverseGeocode(30.27, 120.15));
    ok('原生桥无响应最终返回空', name === '', name);
    await p.close();
  }

  // 5. 完整定位流程：geo 拿坐标 → applyPosition 用高德地址落地 place
  {
    const p = await newPage('ok', 'test_amap_key_123');
    // 用原生兜底给坐标
    await p.evaluate(() => {
      window.NativeSaver.requestLocation = function () {
        setTimeout(() => window.__nativeLoc && window.__nativeLoc(30.274100, 120.155100, 15, 0), 20);
        return true;
      };
    });
    await p.evaluate(() => window.__zw.geo(true));
    await sleep(1400);   // 15 米点需 0.7 秒确认后落地再反查
    const place = await p.evaluate(() => window.__zw.place);
    ok('完整流程地点落地水印地址', place === '杭州市余杭区 · 绿城桂花城', String(place));
    const cell = await p.evaluate(() => document.getElementById('valPlace').textContent);
    ok('设置面板地点栏同步水印地址', /余杭区 · 绿城桂花城/.test(cell), cell);
    await p.close();
  }

  await b.close();
  console.log('\n==== ui-amap: ' + pass + ' PASS / ' + fail + ' FAIL ====');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
