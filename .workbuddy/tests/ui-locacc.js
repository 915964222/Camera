// 定位精度修复：WGS-84→GCJ-02 纠偏（显示与反查一致）、旧缓存点丢弃、原生流式先粗后精择优、改 Key 重查不二次纠偏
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

const FAKE = `
window.__L = { mode: 'native', urls: [], web: '', rest: '', watchCb: null, cleared: 0, nativeCalls: 0 };
(function () {
  const cv = document.createElement('canvas'); cv.width = 320; cv.height = 240;
  const md = navigator.mediaDevices || {};
  md.getUserMedia = async () => cv.captureStream(5);
  md.enumerateDevices = async () => ([{ kind: 'videoinput', deviceId: 'a', label: 'Back' }]);
  Object.defineProperty(navigator, 'mediaDevices', { value: md, configurable: true });
  delete navigator.geolocation;
  try { Object.defineProperty(navigator, 'geolocation', { value: undefined, configurable: true }); } catch (e) { }

  const realFetch = window.fetch.bind(window);
  window.fetch = (u, o) => {
    const s = String(u);
    if (/nominatim|bigdatacloud|open-meteo/.test(s)) return Promise.reject(new Error('blocked'));
    return realFetch(u, o);
  };

  window.NativeSaver = {
    requestCameraPermission: () => true, saveFile() { }, exitApp() { },
    requestLocation() {
      window.__L.nativeCalls++;
      if (window.__L.mode === 'native') {
        setTimeout(() => window.__nativeLoc && window.__nativeLoc(30.28, 120.15, 10, 0, Date.now()), 10);
        return true;
      }
      if (window.__L.mode === 'coarse-then-fine') {
        setTimeout(() => window.__nativeLoc && window.__nativeLoc(30.0, 120.0, 500, 0, Date.now()), 10);
        setTimeout(() => window.__nativeLoc && window.__nativeLoc(30.28, 120.15, 8, 0, Date.now()), 90);
        return true;
      }
      return false;
    }
  };
  window.NativeCloud = {
    httpGet(url) {
      window.__L.urls.push(url);
      const back = body => setTimeout(() => window.__amapHttp && window.__amapHttp(body), 6);
      if (/www\\.amap\\.com\\/service\\/regeo/.test(url)) {
        back(window.__L.web || JSON.stringify({
          status: '1',
          data: {
            result: 'true', province: '浙江省', city: '杭州市', district: '西湖区', hn: '245-262号',
            pos: '在沈塘桥(地铁站)附近',
            road_list: [{ name: '莫干山路', distance: '12' }]
          }
        }));
        return true;
      }
      if (/restapi\\.amap\\.com/.test(url)) {
        back(window.__L.rest || JSON.stringify({
          status: '1',
          regeocode: { formatted_address: '浙江省杭州市西湖区莫干山路100号', addressComponent: { province: '浙江省', city: '杭州市', district: '西湖区' } }
        }));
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
  async function newPage() {
    const p = await b.newPage();
    await p.setViewport({ width: 400, height: 820 });
    p.on('pageerror', e => errors.push(e.message));
    await p.evaluateOnNewDocument(FAKE);
    await p.goto(PAGE, { waitUntil: 'load', timeout: 60000 });
    return p;
  }

  // 1. 坐标纠偏算法：杭州/北京/上海参考值；境外不转换
  {
    const p = await newPage();
    const r = await p.evaluate(() => {
      const w = window.__zw.wgs2gcj;
      const near = (a, b, e) => Math.abs(a - b) < (e || 1e-5);
      return {
        hz: w(30.2741, 120.1551), bj: w(39.9042, 116.4074), sh: w(31.2304, 121.4737),
        ny: w(40.7128, -74.006), odd: w(99, 99),
        okHz: near(w(30.2741, 120.1551).lat, 30.271771) && near(w(30.2741, 120.1551).lon, 120.159794),
        okBj: near(w(39.9042, 116.4074).lat, 39.905603) && near(w(39.9042, 116.4074).lon, 116.413642),
        okSh: near(w(31.2304, 121.4737).lat, 31.228458) && near(w(31.2304, 121.4737).lon, 121.478223)
      };
    });
    ok('杭州 WGS→GCJ 参考值一致', r.okHz, JSON.stringify(r.hz));
    ok('北京 WGS→GCJ 参考值一致', r.okBj, JSON.stringify(r.bj));
    ok('上海 WGS→GCJ 参考值一致', r.okSh, JSON.stringify(r.sh));
    ok('境外坐标不转换', r.ny.lat === 40.7128 && r.ny.lon === -74.006, JSON.stringify(r.ny));
    ok('范围外坐标不转换', r.odd.lat === 99 && r.odd.lon === 99, JSON.stringify(r.odd));
    await p.close();
  }

  // 2. 无 Key：坐标显示 + 网页版反查都用纠偏后的 GCJ-02（同一坐标，地址不偏）
  {
    const p = await newPage();
    await p.evaluate(() => window.__zw.geo(true));
    await sleep(1100);   // 10 米点：0.7 秒稳定确认
    const r = await p.evaluate(() => ({
      coord: window.__zw.coord, place: window.__zw.place, urls: window.__L.urls.slice(),
      geoText: document.getElementById('geoText').textContent
    }));
    ok('落地坐标是 GCJ-02（杭州 30.277681 / 120.154709）', /30\.277681°N/.test(r.coord) && /120\.154709°E/.test(r.coord), r.coord);
    ok('网页版反查用的是同一 GCJ-02 坐标', r.urls.some(u => /longitude=120\.15470\d*&latitude=30\.27768\d*/.test(u)), r.urls.join(' | '));
    ok('反查地址与纠正后坐标匹配', r.place === '杭州市西湖区 · 沈塘桥(地铁站)', r.place);
    ok('底部显示定位精度', /定位.*±10/.test(r.geoText), r.geoText);
    await p.close();
  }

  // 3. 有 Key：官方反查同样用 GCJ-02（location=lon,lat）
  {
    const p = await newPage();
    const r = await p.evaluate(async () => {
      window.__zw.amapKey = 'test_key';
      window.__L.urls = [];
      await window.__zw.geo(true);
      await new Promise(x => setTimeout(x, 1100));
      return { coord: window.__zw.coord, urls: window.__L.urls.slice(), place: window.__zw.place };
    });
    ok('有 Key 时官方请求坐标也是 GCJ-02（lon,lat 顺序）', r.urls.some(u => /restapi\.amap\.com/.test(u) && /location=120\.15470\d*,30\.27768\d*/.test(u)), r.urls.join(' | '));
    ok('有 Key 时地址来自官方接口', r.place === '杭州市西湖区 · 莫干山路100号', r.place);
    await p.close();
  }

  // 4. 旧缓存点（10 分钟前，哪怕很准）绝不落地；随后新鲜点才落地
  {
    const p = await newPage();
    await p.evaluate(() => {
      delete window.NativeSaver.requestLocation;
      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: {
          watchPosition(s) { window.__L.watchCb = s; return 1; },
          clearWatch() { window.__L.cleared++; }, getCurrentPosition() { }
        }
      });
    });
    await p.evaluate(() => window.__zw.geo(true));
    await sleep(30);
    const before = await p.evaluate(() => window.__zw.coord);
    await p.evaluate(() => {
      window.__L.watchCb({ coords: { latitude: 29.0, longitude: 119.0, accuracy: 8, timestamp: Date.now() - 10 * 60 * 1000 } });
    });
    await sleep(120);
    const stale = await p.evaluate(() => ({ coord: window.__zw.coord, cleared: window.__L.cleared }));
    ok('10 分钟前的旧缓存点被丢弃', stale.coord === before && !/119\.0/.test(stale.coord), stale.coord + ' vs ' + before);
    ok('旧点不触发收工（仍等待新鲜点）', stale.cleared === 0, 'cleared=' + stale.cleared);

    await p.evaluate(() => {
      window.__L.watchCb({ coords: { latitude: 31.0, longitude: 120.0, accuracy: 10, timestamp: Date.now() } });
    });
    await sleep(1100);
    const fresh = await p.evaluate(() => ({ coord: window.__zw.coord, cleared: window.__L.cleared }));
    ok('新鲜点落地并纠偏为 GCJ-02（31,120 → 30.997835,120.004745）', /30\.997835°N/.test(fresh.coord) && /120\.004745°E/.test(fresh.coord), fresh.coord);
    ok('落地后停止 watch', fresh.cleared >= 1, 'cleared=' + fresh.cleared);
    await p.close();
  }

  // 5. 精度 40 米的新鲜点不会立刻收工，等到 12 米的精点落地
  {
    const p = await newPage();
    await p.evaluate(() => {
      delete window.NativeSaver.requestLocation;
      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: { watchPosition(s) { window.__L.watchCb = s; return 1; }, clearWatch() { window.__L.cleared++; }, getCurrentPosition() { } }
      });
    });
    await p.evaluate(() => window.__zw.geo(true));
    await sleep(30);
    await p.evaluate(() => window.__L.watchCb({ coords: { latitude: 30.5, longitude: 120.5, accuracy: 40, timestamp: Date.now() } }));
    await sleep(120);
    const mid = await p.evaluate(() => ({ coord: window.__zw.coord, cleared: window.__L.cleared }));
    ok('40 米点不立即落地', mid.cleared === 0, 'cleared=' + mid.cleared);
    await p.evaluate(() => window.__L.watchCb({ coords: { latitude: 30.28, longitude: 120.15, accuracy: 12, timestamp: Date.now() } }));
    await sleep(1200);
    const fin = await p.evaluate(() => ({ coord: window.__zw.coord, cleared: window.__L.cleared }));
    ok('随后的 12 米精点落地', /30\.277681°N/.test(fin.coord) && /120\.154709°E/.test(fin.coord), fin.coord);
    await p.close();
  }

  // 6. 原生流式回调：先来 500 米粗点不落定，后来 8 米精点胜出
  {
    const p = await newPage();
    await p.evaluate(() => { window.__L.mode = 'coarse-then-fine'; window.__zw.geo(true); });
    await sleep(800);
    const r = await p.evaluate(() => ({
      coord: window.__zw.coord, acc: document.getElementById('geoText').textContent, urls: window.__L.urls.slice()
    }));
    ok('原生先粗后精：最终采用 8 米精点而非 500 米粗点', /30\.277681°N/.test(r.coord) && /120\.154709°E/.test(r.coord), r.coord);
    ok('仅用精点坐标反查地址', r.urls.length > 0 && r.urls.every(u => /120\.15470\d*/.test(u)), r.urls.join(' | '));
    ok('精度显示 8 米', /±8/.test(r.acc), r.acc);
    await p.close();
  }

  // 7. 改了高德 Key 后重查地址：用现有 GCJ 坐标，不再二次纠偏
  {
    const p = await newPage();
    await p.evaluate(() => window.__zw.geo(true));
    await sleep(1100);
    const r = await p.evaluate(async () => {
      window.__L.urls = [];
      document.getElementById('rowAmap').click();
      document.getElementById('fieldInput').value = 'new_key_123';
      document.getElementById('fieldOk').click();
      await new Promise(x => setTimeout(x, 300));
      return { coord: window.__zw.coord, place: window.__zw.place, urls: window.__L.urls.slice() };
    });
    ok('改 Key 后重查地址用的是已有 GCJ 坐标（不二次纠偏）', r.urls.some(u => /restapi\.amap\.com/.test(u) && /location=120\.15470\d*,30\.27768\d*/.test(u)), r.urls.join(' | '));
    ok('改 Key 后门牌地址更新', r.place === '杭州市西湖区 · 莫干山路100号', r.place);
    ok('改 Key 不会改动显示坐标', /30\.277681°N/.test(r.coord) && /120\.154709°E/.test(r.coord), r.coord);
    await p.close();
  }

  // 8. 原生源码：只收 30 秒内新鲜定位（连续监听 25 秒），时间戳传给网页
  {
    const java = fs.readFileSync(path.resolve(__dirname, '../../android/app/src/main/java/com/zhuangwei/watermarkcam/MainActivity.java'), 'utf8');
    ok('原生定位过滤超过 30 秒的旧缓存', /LOC_FRESH_MS\s*=\s*30000/.test(java) && /age\s*<=\s*LOC_FRESH_MS/.test(java) && /isFreshLocation/.test(java));
    ok('原生定位把时间戳作为第 5 个参数传网页', /__nativeLoc\(" \+ l\.getLatitude\(\) \+ "," \+ l\.getLongitude\(\) \+ "," \+ acc \+ "," \+ hd \+ "," \+ l\.getTime\(\)/.test(java));
    ok('原生连续监听 GPS/网络点并定时清理', /requestLocationUpdates/.test(java) && /removeUpdates/.test(java) && /LOC_LISTEN_MS\s*=\s*45000L/.test(java));
    ok('原生支持网页侧 stopLocation 提前收工', /public void stopLocation\(\)/.test(java) && /stopNativeLocation/.test(java));
  }

  ok('全程无页面异常', errors.length === 0, errors.join(' | '));
  console.log('\n==== ui-locacc: ' + pass + ' PASS / ' + fail + ' FAIL ====');
  await b.close();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
