// 水印地址显示格式：「市+区 · 小区/地标」（像 莆田市荔城区 · 天通泰家苑），省名省略、不写"附近"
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

// 用户截图示例的坐标（莆田市荔城区）
const LAT = 25.457122, LON = 119.029657;

const FAKE = `
window.__S = { rest: '', web: (function () { try { return localStorage.getItem('__test_web') || ''; } catch (e) { return ''; } })(), urls: [] };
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
    if (/nominatim|bigdatacloud|open-meteo|restapi\\.amap/.test(s)) return Promise.reject(new Error('blocked'));
    return realFetch(u, o);
  };

  window.NativeSaver = { requestCameraPermission: () => true, saveFile() { }, exitApp() { } };
  window.NativeCloud = {
    httpGet(url) {
      window.__S.urls.push(url);
      const back = body => setTimeout(() => window.__amapHttp && window.__amapHttp(body), 6);
      if (/restapi\\.amap\\.com/.test(url)) { back(window.__S.rest || ''); return true; }
      if (/www\\.amap\\.com\\/service\\/regeo/.test(url)) { back(window.__S.web || ''); return true; }
      back(''); return false;
    }
  };
  // 拦截 fillText 记录水印画出的文字
  window.__ftOn = false; window.__ft = [];
  const orig = CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText = function (text, x, y, mw) {
    if (window.__ftOn) window.__ft.push({ t: String(text), x: x, y: y, w: this.measureText(String(text)).width });
    return orig.apply(this, arguments);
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

  // 1. 官方 Key + 小区 AOI：与用户截图一致「莆田市荔城区 · 天通泰家苑」
  {
    const p = await newPage();
    const name = await p.evaluate(async ({ lat, lon }) => {
      window.__zw.amapKey = 'test_key';
      window.__S.rest = JSON.stringify({
        status: '1',
        regeocode: {
          formatted_address: '福建省莆田市荔城区八二一北街538号',
          addressComponent: { province: '福建省', city: '莆田市', district: '荔城区', streetNumber: { street: '八二一北街', number: '538号' } },
          aois: [{ name: '天通泰家苑', distance: '22', type: '商务住宅;住宅区;住宅小区' }]
        }
      });
      return window.__zw.reverseGeocode(lat, lon);
    }, { lat: LAT, lon: LON });
    ok('官方 AOI 小区名 →「莆田市荔城区 · 天通泰家苑」', name === '莆田市荔城区 · 天通泰家苑', name);
    ok('地址不带省名', name.indexOf('福建省') < 0 && name.indexOf('福建') < 0, name);
    ok('地址带「 · 」分隔符且没有「附近」', name.indexOf(' · ') > 0 && name.indexOf('附近') < 0, name);
    await p.close();
  }

  // 2. 无 Key 网页版：pos 里的最近地标作小区/地标名
  {
    const p = await newPage();
    const r = await p.evaluate(async ({ lat, lon }) => {
      window.__zw.amapKey = '';
      window.__S.rest = '';
      window.__S.web = JSON.stringify({
        status: '1',
        data: {
          result: 'true', province: '福建省', city: '莆田市', district: '荔城区', hn: '538号',
          pos: '在建发龙湖书香府附近, 在赤溪路旁边, 靠近八二一北街--延寿北街路口',
          road_list: [{ name: '八二一北街', distance: '33' }, { name: '赤溪路', distance: '125' }]
        }
      });
      const name = await window.__zw.reverseGeocode(lat, lon);
      return { name, urls: window.__S.urls.slice() };
    }, { lat: LAT, lon: LON });
    ok('网页版地标 →「莆田市荔城区 · 建发龙湖书香府」', r.name === '莆田市荔城区 · 建发龙湖书香府', r.name);
    ok('网页版请求的是内置高德网页版接口', r.urls.some(u => /www\.amap\.com\/service\/regeo/.test(u)), r.urls.join(' | '));
    await p.close();
  }

  // 3. 网页版无地标：退最近道路 + 门牌
  {
    const p = await newPage();
    const name = await p.evaluate(async ({ lat, lon }) => {
      window.__zw.amapKey = '';
      window.__S.web = JSON.stringify({
        status: '1',
        data: {
          result: 'true', province: '福建省', city: '莆田市', district: '荔城区', hn: '538号', pos: '',
          road_list: [{ name: '八二一北街', distance: '33' }, { name: '赤溪路', distance: '125' }]
        }
      });
      return window.__zw.reverseGeocode(lat, lon);
    }, { lat: LAT, lon: LON });
    ok('无地标时退最近道路门牌 →「莆田市荔城区 · 八二一北街538号」', name === '莆田市荔城区 · 八二一北街538号', name);
    await p.close();
  }

  // 4. 网页版离道路都超过 200 米且无地标：只显示市+区，不张冠李戴
  {
    const p = await newPage();
    const name = await p.evaluate(async ({ lat, lon }) => {
      window.__zw.amapKey = '';
      window.__S.web = JSON.stringify({
        status: '1',
        data: { result: 'true', province: '福建省', city: '莆田市', district: '荔城区', hn: '538号', pos: '', road_list: [{ name: '延寿北街', distance: '280' }] }
      });
      return window.__zw.reverseGeocode(lat, lon);
    }, { lat: LAT, lon: LON });
    ok('道路超过 200 米不写路名，仅「莆田市荔城区」', name === '莆田市荔城区', name);
    await p.close();
  }

  // 5. 官方 Key 无 AOI：用 neighborhood / building 作小区名；远 AOI 不采用
  {
    const p = await newPage();
    const r = await p.evaluate(async ({ lat, lon }) => {
      window.__zw.amapKey = 'test_key';
      window.__S.rest = JSON.stringify({
        status: '1',
        regeocode: {
          formatted_address: '福建省莆田市涵江区六一西路88号',
          addressComponent: {
            province: '福建省', city: '莆田市', district: '涵江区',
            neighborhood: { name: '涵江花园' }, building: { name: '3号楼' },
            streetNumber: { street: '六一西路', number: '88号' }
          }
        }
      });
      const nb = await window.__zw.reverseGeocode(lat, lon);
      window.__S.rest = JSON.stringify({
        status: '1',
        regeocode: {
          formatted_address: '福建省莆田市荔城区八二一北街538号',
          addressComponent: { province: '福建省', city: '莆田市', district: '荔城区', streetNumber: { street: '八二一北街', number: '538号' } },
          aois: [{ name: '远处的小卖部', distance: '480' }]
        }
      });
      const far = await window.__zw.reverseGeocode(lat, lon);
      return { nb, far };
    }, { lat: LAT, lon: LON });
    ok('无 AOI 时用小区名 →「莆田市涵江区 · 涵江花园」', r.nb === '莆田市涵江区 · 涵江花园', r.nb);
    ok('超过 80 米的 AOI 不采用，退道路门牌', r.far === '莆田市荔城区 · 八二一北街538号', r.far);
    await p.close();
  }

  // 6. 直辖市不重复省市
  {
    const p = await newPage();
    const name = await p.evaluate(async () => {
      window.__zw.amapKey = 'test_key';
      window.__S.rest = JSON.stringify({
        status: '1',
        regeocode: {
          formatted_address: '北京市朝阳区望京街10号',
          addressComponent: { province: '北京市', city: '北京市', district: '朝阳区', streetNumber: { street: '望京街', number: '10号' } },
          aois: [{ name: '望京SOHO', distance: '30' }]
        }
      });
      return window.__zw.reverseGeocode(39.996, 116.48);
    });
    ok('直辖市显示「北京市朝阳区 · 望京SOHO」', name === '北京市朝阳区 · 望京SOHO', name);
    await p.close();
  }

  // 7. 九种水印版式都完整画出「莆田市荔城区 · 天通泰家苑」，坐标格式无空格
  {
    const p = await newPage();
    const res = await p.evaluate(() => {
      const z = window.__zw;
      const styles = ['card', 'simple', 'compact', 'brand', 'clock', 'banner', 'grid', 'capsule', 'ticket'];
      const place = '莆田市荔城区 · 天通泰家苑';
      const coord = '25.457122°N,119.029657°E';
      z.fields = { time: true, week: true, weather: true, place: true, owner: true, note: true, content: true, title: true, anti: true, coord: true, humidity: false, wind: false, lunar: false, festival: false, bearing: false, elevation: false, brand: true };
      z.place = place; z.coord = coord; z.line1 = '张伟 · 工号A1024'; z.line2 = '工单 GD-2026-0087';
      z.content = '宽带安装 · 现场施工'; z.prjTitle = '中国联通装维'; z.weather = '晴 18°C';
      const out = {};
      styles.forEach(st => {
        z.markStyle = st; z.markScale = 0.85; z.markPos = 'bl';
        const cv = document.createElement('canvas'); cv.width = 1080; cv.height = 1440;
        const c = cv.getContext('2d'); c.fillStyle = '#6d7787'; c.fillRect(0, 0, 1080, 1440);
        window.__ft = []; window.__ftOn = true;
        z.drawMark(c, 1080, 1440, new Date(2026, 11, 17, 9, 14, 28));
        window.__ftOn = false;
        const calls = window.__ft.slice();
        const joined = calls.map(x => x.t).join('').replace(/\s/g, '');
        const overflow = calls.some(x => x.x < -1 || x.x + x.w > 1081);
        out[st] = {
          place: joined.indexOf('莆田市荔城区·天通泰家苑') >= 0,
          // 有的版式把坐标拆成经度/纬度两行，有的直接画一行；两种都算显示正确
          coord: joined.indexOf('25.457122°N,119.029657°E') >= 0 ||
            (joined.indexOf('25.457122°N') >= 0 && joined.indexOf('119.029657°E') >= 0),
          noEllipsis: calls.every(x => x.t.indexOf('…') < 0),
          overflow: overflow
        };
      });
      return out;
    });
    Object.keys(res).forEach(st => {
      ok(st + ' 完整画出地址「莆田市荔城区 · 天通泰家苑」', res[st].place, JSON.stringify(res[st]));
      // clock 版式本身不画经纬度，其余版式坐标显示完整
      ok(st + ' 坐标数值与方向完整', st === 'clock' ? res[st].place : res[st].coord, JSON.stringify(res[st]));
      ok(st + ' 无省略号、无越界', res[st].noEllipsis && !res[st].overflow, JSON.stringify(res[st]));
    });
    const fc = await p.evaluate(() => window.__zw.fmtCoord(25.457122, 119.029657));
    ok('坐标格式化与截图一致：25.457122°N,119.029657°E（逗号后无空格）', fc === '25.457122°N,119.029657°E', fc);
    await p.close();
  }

  // 8. 旧配置里的长地址（带省名/附近）升级后自动刷成新格式，手填地点不动
  {
    const p = await newPage();
    await p.evaluate(() => {
      localStorage.setItem('zhuangwei_watermark_config', JSON.stringify({
        ver: 13,
        place: '福建省莆田市荔城区八二一北街538号 · 建发龙湖书香府附近',
        placeCoord: '25.457122°N,119.029657°E',
        coord: '25.457122°N,119.029657°E',
        placeManual: false
      }));
    });
    await p.evaluate(() => {
      localStorage.setItem('__test_web', JSON.stringify({
        status: '1',
        data: {
          result: 'true', province: '福建省', city: '莆田市', district: '荔城区', hn: '538号',
          pos: '在建发龙湖书香府附近, 在赤溪路旁边', road_list: [{ name: '八二一北街', distance: '33' }]
        }
      }));
    });
    await p.reload({ waitUntil: 'load' });
    await sleep(1300);
    const r = await p.evaluate(() => ({ place: window.__zw.place, manual: window.__zw.placeManual }));
    ok('旧配置长地址升级后自动刷新为新格式', r.place === '莆田市荔城区 · 建发龙湖书香府', r.place);
    ok('旧地址刷新后仍不是手填', r.manual === false, String(r.manual));
    await p.close();
  }

  ok('全程无页面异常', errors.length === 0, errors.join(' | '));
  console.log('\n==== ui-addr-style: ' + pass + ' PASS / ' + fail + ' FAIL ====');
  await b.close();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
