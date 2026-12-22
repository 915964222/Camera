// 自动获取地址加固：高德 all→base 降级、网络失败不空等、备用源竞速、失败自动重试、手填标记不再误锁、回前台自动补
const puppeteer = require('puppeteer-core');
const path = require('path');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PAGE = 'file:///' + path.resolve(__dirname, '../../www/index.html').replace(/\\/g, '/');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  PASS  ' + name); }
  else { fail++; console.log('  FAIL  ' + name + (detail ? '  → ' + detail : '')); }
}

const FAKE = `
window.__T = { urls: [], calls: 0, loc: { lat: 30.2741, lon: 120.1551, acc: 12 }, http: null, bd: null, bdDelay: 20, osm: 'reject', failAll: false };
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
    if (/restapi\\.amap/.test(s)) return Promise.reject(new Error('cors'));
    if (/open-meteo/.test(s)) return Promise.reject(new Error('weather-off'));
    if (/nominatim/.test(s)) {
      if (window.__T.osm === 'hang') return new Promise(() => { });
      return Promise.reject(new Error('blocked'));
    }
    if (/bigdatacloud/.test(s)) {
      if (window.__T.failAll) return Promise.reject(new Error('blocked'));
      const j = window.__T.bd || { principalSubdivision: '浙江省', city: '杭州市', locality: '拱墅區' };
      return new Promise(res => setTimeout(() => res({ ok: true, json: async () => j }), window.__T.bdDelay));
    }
    return realFetch(u, o);
  };

  window.NativeSaver = {
    requestCameraPermission: () => true, saveFile() { }, exitApp() { },
    requestLocation() {
      window.__T.calls++;
      const L = window.__T.loc;
      setTimeout(() => window.__nativeLoc && window.__nativeLoc(L.lat, L.lon, L.acc, 0), 15);
      return true;
    }
  };
  window.__rg = function (addr, extra) {
    var s = String(addr || '');
    var prov = (s.match(/^(.+?(?:省|自治区|特别行政区))/) || [])[1] || '';
    var rest = s.slice(prov.length);
    var city = (rest.match(/^(.+?(?:市|自治州|地区|盟))/) || [])[1] || '';
    rest = rest.slice(city.length);
    var dist = (rest.match(/^(.+?(?:区|县|旗))/) || [])[1] || '';
    return JSON.stringify({
      status: '1',
      regeocode: Object.assign({
        formatted_address: addr,
        addressComponent: { province: prov, city: city, district: dist }
      }, extra || {})
    });
  };
  window.NativeCloud = {
    httpGet(url) {
      window.__T.urls.push(url);
      const out = window.__T.http ? window.__T.http(url) : '';
      if (out === '__hang__') return true;
      setTimeout(() => window.__amapHttp && window.__amapHttp(out || ''), 8);
      return true;
    }
  };
})();`;

(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--allow-file-access-from-files', '--no-sandbox'] });
  const errors = [];
  async function newPage(key) {
    const p = await b.newPage();
    await p.setViewport({ width: 400, height: 820 });
    p.on('pageerror', e => errors.push(e.message));
    await p.evaluateOnNewDocument(FAKE);
    await p.goto(PAGE, { waitUntil: 'load', timeout: 60000 });
    if (key) await p.evaluate(k => { window.__zw.amapKey = k; }, key);
    return p;
  }

  // 1. 自动定位 → 高德 all → 地址落地（且不是手填）
  {
    const p = await newPage('test_key');
    await p.evaluate(addr => {
      window.__T.http = () => JSON.stringify({
        status: '1',
        regeocode: {
          formatted_address: addr,
          addressComponent: { province: '浙江省', city: '杭州市', district: '拱墅区', streetNumber: { street: '莫干山路', number: '100号' } }
        }
      });
      window.__zw.place = '';
    }, '浙江省杭州市拱墅区莫干山路100号');
    await sleep(700);   // 让启动自动定位这一轮走完
    await p.evaluate(() => window.__zw.geo(true));
    await sleep(1300);
    const r = await p.evaluate(() => ({
      place: window.__zw.place, manual: window.__zw.placeManual, auto: window.__zw.autoPlace,
      urls: window.__T.urls.slice(), val: document.getElementById('valPlace').textContent
    }));
    ok('自动定位后地点自动填为「市+区 · 地点」', r.place === '杭州市拱墅区 · 莫干山路100号', r.place);
    ok('自动获取的地址不算手填', r.manual === false && r.auto === r.place, JSON.stringify({ manual: r.manual, auto: r.auto }));
    ok('首轮请求高德 extensions=all', r.urls.some(u => /extensions=all/.test(u)), r.urls[0]);
    ok('设置面板地点栏同步', r.val === r.place, r.val);
    await p.close();
  }

  // 2. all 返回空壳 → 自动补试 base
  {
    const p = await newPage('test_key');
    await p.evaluate(() => {
      window.__T.urls = [];
      window.__T.http = u => /extensions=all/.test(u)
        ? JSON.stringify({ status: '1', regeocode: {} })
        : window.__rg('浙江省杭州市拱墅区湖墅南路200号');
    });
    const r = await p.evaluate(async () => {
      const name = await window.__zw.reverseGeocode(31.2, 121.4);
      return { name, urls: window.__T.urls.slice(), err: window.__zw.amapLastErr };
    });
    ok('all 拿不到地址时补试 base 并成功', r.name === '杭州市拱墅区 · 湖墅南路200号', r.name);
    ok('第二次请求为 extensions=base', r.urls.length === 2 && /extensions=base/.test(r.urls[1] || ''), r.urls.join(' | '));
    ok('成功后不残留错误标记', r.err === '', r.err);
    await p.close();
  }

  // 3. 高德网络失败 → 不再白等 base，快速落到备用源
  {
    const p = await newPage('test_key');
    const r = await p.evaluate(async () => {
      window.__T.urls = [];
      window.__T.http = () => '';
      window.__T.failAll = false;
      const t0 = performance.now();
      const name = await window.__zw.reverseGeocode(31.85, 117.25);
      return { name, ms: performance.now() - t0, urls: window.__T.urls.slice(), err: window.__zw.amapLastErr };
    });
    ok('高德网络失败时改用备用源得到地址', r.name === '杭州市拱墅区', r.name);
    ok('网络失败不再重复请求 base（官方只请求 1 次）', r.urls.filter(u => /restapi\.amap\.com/.test(u)).length === 1, r.urls.join(' | '));
    ok('官方失败后还会试一次内置网页版', r.urls.filter(u => /www\.amap\.com\/service\/regeo/.test(u)).length === 1, r.urls.join(' | '));
    ok('备用源在 1.5 秒内返回', r.ms < 1500, Math.round(r.ms) + 'ms');
    ok('错误原因记为 http 超时类', /^(http|timeout)$/.test(r.err), r.err);
    await p.close();
  }

  // 4. 备用源竞速：不被挂起的慢源拖到 7 秒
  {
    const p = await newPage('');
    const r = await p.evaluate(async () => {
      window.__T.osm = 'hang';
      window.__T.bdDelay = 40;
      const t0 = performance.now();
      const name = await window.__zw.reverseGeocode(31.85, 117.25);
      return { name, ms: performance.now() - t0 };
    });
    ok('慢源挂起时仍拿到备用源地址', r.name === '杭州市拱墅区', r.name);
    ok('竞速等待明显缩短（<1.8s）', r.ms < 1800, Math.round(r.ms) + 'ms');
    await p.close();
  }

  // 5. 反查失败 → 显示未识别地址 → 后台自动重试成功
  {
    const p = await newPage('test_key');
    await p.evaluate(() => {
      window.__T.http = () => '';
      window.__T.failAll = true;
      window.__T.loc = { lat: 31.2, lon: 121.4, acc: 10 };
      window.__zw.place = '';
    });
    await sleep(600);
    await p.evaluate(() => window.__zw.geo(true));
    await sleep(1200);
    const first = await p.evaluate(() => window.__zw.place);
    ok('全部源失败先落未识别地址', first === '未识别地址', first);
    await p.evaluate(() => {
      window.__T.http = () => window.__rg('浙江省宁波市鄞州区天童南路500号');
      window.__T.failAll = false;
    });
    await sleep(3400);
    const second = await p.evaluate(() => window.__zw.place);
    ok('自动重试后地点自己恢复为「市+区 · 地点」', second === '宁波市鄞州区 · 天童南路500号', second);
    await p.close();
  }

  // 6. 手填标记：打开看一眼不改不算手填；真正改了才锁住自动覆盖
  {
    const p = await newPage('test_key');
    await p.evaluate(() => {
      window.__T.http = () => window.__rg('浙江省杭州市西湖区文三路1号');
      window.__T.failAll = false;
      window.__T.loc = { lat: 30.28, lon: 120.13, acc: 10 };
    });
    await sleep(600);
    await p.evaluate(() => window.__zw.geo(true));
    await sleep(1200);
    const opened = await p.evaluate(() => {
      document.getElementById('rowPlace').click();
      const v = document.getElementById('fieldInput').value;
      document.getElementById('fieldOk').click();
      return { v, place: window.__zw.place, manual: window.__zw.placeManual };
    });
    ok('地点栏回显自动地址', opened.v === '杭州市西湖区 · 文三路1号' && opened.place === opened.v, JSON.stringify(opened));
    ok('打开地点栏直接确定不会把地址锁成手填', opened.manual === false);

    await p.evaluate(() => {
      window.__T.http = () => window.__rg('浙江省杭州市滨江区江南大道2号');
      window.__T.loc = { lat: 30.21, lon: 120.21, acc: 10 };
    });
    await p.evaluate(() => window.__zw.geo(false, true));
    await sleep(1200);
    const moved = await p.evaluate(() => window.__zw.place);
    ok('没改地点文字则换地方后仍自动更新地址', moved === '杭州市滨江区 · 江南大道2号', moved);

    const manualSet = await p.evaluate(() => {
      document.getElementById('rowPlace').click();
      document.getElementById('fieldInput').value = '手填工地A';
      document.getElementById('fieldOk').click();
      return { place: window.__zw.place, manual: window.__zw.placeManual };
    });
    ok('真正改成别的地址才标记手填', manualSet.manual === true && manualSet.place === '手填工地A', JSON.stringify(manualSet));
    await p.evaluate(() => {
      window.__T.http = () => window.__rg('浙江省杭州市余杭区文一西路3号');
      window.__T.loc = { lat: 30.29, lon: 120.02, acc: 10 };
    });
    await p.evaluate(() => window.__zw.geo(false, true));
    await sleep(1200);
    const kept = await p.evaluate(() => window.__zw.place);
    ok('手填地点不会被自动定位覆盖', kept === '手填工地A', kept);
    await p.close();
  }

  // 7. 回前台钩子：地址丢失时自动补定位
  {
    const p = await newPage('test_key');
    await p.evaluate(() => {
      window.__T.http = () => '';
      window.__T.failAll = true;
      window.__T.loc = { lat: 32.0, lon: 118.8, acc: 9 };
      window.__zw.place = '';
    });
    await sleep(600);
    await p.evaluate(() => window.__zw.geo(true));
    await sleep(1200);
    const before = await p.evaluate(() => ({ place: window.__zw.place, calls: window.__T.calls }));
    await p.evaluate(() => {
      window.__T.http = () => window.__rg('江苏省南京市鼓楼区中山北路9号');
      window.__T.failAll = false;
    });
    const r = await p.evaluate(() => {
      window.__zwResume();
      return new Promise(res => setTimeout(() => res({ place: window.__zw.place, calls: window.__T.calls }), 1200));
    });
    ok('定位失败状态下回前台会重新定位', r.calls > before.calls, before.calls + ' → ' + r.calls);
    ok('回前台后地址自动补齐', r.place === '南京市鼓楼区 · 中山北路9号', r.place);
    ok('页面提供 __zwResume 钩子', await p.evaluate(() => typeof window.__zwResume === 'function'));
    await p.close();
  }

  // 8. 旧配置里被误置的手填标记：与上次自动结果一致时自动解除
  {
    const p = await newPage('');
    await p.evaluate(() => {
      localStorage.setItem('zhuangwei_watermark_config', JSON.stringify({ ver: 13, place: 'A地址', placeManual: true, autoPlace: 'A地址' }));
    });
    await p.reload({ waitUntil: 'load' });
    const m1 = await p.evaluate(() => ({ manual: window.__zw.placeManual, auto: window.__zw.autoPlace }));
    ok('地点等于上次自动结果时旧手填标记被解除', m1.manual === false && m1.auto === 'A地址', JSON.stringify(m1));
    await p.evaluate(() => {
      localStorage.setItem('zhuangwei_watermark_config', JSON.stringify({ ver: 13, place: '自定义工地', placeManual: true, autoPlace: 'A地址' }));
    });
    await p.reload({ waitUntil: 'load' });
    const m2 = await p.evaluate(() => ({ manual: window.__zw.placeManual, place: window.__zw.place }));
    ok('真正不同的手填地址仍保留手填标记', m2.manual === true && m2.place === '自定义工地', JSON.stringify(m2));
    await p.close();
  }

  ok('全程无页面异常', errors.length === 0, errors.join(' | '));
  console.log('\n==== ui-addr-auto: ' + pass + ' PASS / ' + fail + ' FAIL ====');
  await b.close();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
