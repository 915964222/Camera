// 完整地址：反查补全（高德组件/AOI/兜底源）+ 水印九种版式完整显示不省略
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

const FAKE = `
window.__A = { amap: null, urls: [], osm: null };
(function () {
  const cv = document.createElement('canvas'); cv.width = 320; cv.height = 240;
  const md = navigator.mediaDevices || {};
  md.getUserMedia = async () => cv.captureStream(5);
  md.enumerateDevices = async () => ([{ kind: 'videoinput', deviceId: 'a', label: 'Back' }]);
  Object.defineProperty(navigator, 'mediaDevices', { value: md, configurable: true });
  const realFetch = window.fetch.bind(window);
  window.fetch = (u, o) => {
    const s = String(u);
    if (/nominatim/.test(s)) {
      if (!window.__A.osm) return Promise.reject(new Error('blocked'));
      return Promise.resolve({ ok: true, json: async () => window.__A.osm });
    }
    if (/bigdatacloud|open-meteo|restapi\\.amap/.test(s)) return Promise.reject(new Error('blocked'));
    return realFetch(u, o);
  };
  window.NativeCloud = {
    httpGet(url) {
      window.__A.urls.push(url);
      const body = window.__A.amap == null ? JSON.stringify({ status: '1', regeocode: {} }) : window.__A.amap;
      setTimeout(() => window.__amapHttp && window.__amapHttp(body), 10);
      return true;
    }
  };
  // 拦截 fillText，记录水印实际画出的每一段文字
  window.__ftOn = false; window.__ft = [];
  const orig = CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText = function (text, x, y, mw) {
    if (window.__ftOn) {
      window.__ft.push({ t: String(text), x: x, y: y, w: this.measureText(String(text)).width, font: this.font });
    }
    return orig.apply(this, arguments);
  };
})();`;

(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--allow-file-access-from-files', '--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const p = await b.newPage();
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  await p.setViewport({ width: 400, height: 820 });
  await p.evaluateOnNewDocument(FAKE);
  await p.goto(PAGE, { waitUntil: 'load', timeout: 60000 });
  await sleep(500);
  await p.evaluate(() => { window.__zw.amapKey = 'test_key'; });

  console.log('== 反查地址补全 ==');
  // 1. formatted_address 只到街道门牌，组件里有更全省市区 → 用完整组件版
  let r = await p.evaluate(async () => {
    window.__A.amap = JSON.stringify({ status: '1', regeocode: {
      formatted_address: '长江西路123号',
      addressComponent: { province: '安徽省', city: '合肥市', district: '蜀山区', township: '三里庵街道',
        streetNumber: { street: '长江西路', number: '123号' }, neighborhood: { name: '联通大厦' }, building: { name: 'A座' } }
    } });
    return await window.__zw.reverseGeocode(31.85, 117.25);
  });
  ok('高德地址显示为「市+区 · 小区名」', r === '合肥市蜀山区 · 联通大厦', r);
  ok('高德请求带 extensions=all 以拿到 AOI 楼宇', await p.evaluate(() => /extensions=all/.test(window.__A.urls[0] || '')), await p.evaluate(() => window.__A.urls[0]));

  // 2. 完整 formatted_address 保留，并追加近处 AOI 楼宇
  r = await p.evaluate(async () => {
    window.__A.amap = JSON.stringify({ status: '1', regeocode: {
      formatted_address: '安徽省合肥市蜀山区长江西路123号',
      addressComponent: { province: '安徽省', city: '合肥市', district: '蜀山区', streetNumber: { street: '长江西路', number: '123号' } },
      aois: [{ name: '中国联通大厦', distance: '18', type: '商务住宅;楼宇;商务写字楼' }]
    } });
    return await window.__zw.reverseGeocode(31.85, 117.25);
  });
  ok('近处 AOI 优先作地点（市+区 · 楼宇名）', r === '合肥市蜀山区 · 中国联通大厦', r);

  // 3. 很远的 AOI 不乱加
  r = await p.evaluate(async () => {
    window.__A.amap = JSON.stringify({ status: '1', regeocode: {
      formatted_address: '安徽省合肥市蜀山区长江西路123号',
      addressComponent: { province: '安徽省', city: '合肥市', district: '蜀山区' },
      aois: [{ name: '远处的小卖部', distance: '480' }]
    } });
    return await window.__zw.reverseGeocode(31.85, 117.25);
  });
  ok('超过 80 米的 AOI 不采用，退道路门牌', r === '合肥市蜀山区 · 长江西路123号', r);

  // 4. 超长地址不再被截到 80 字
  r = await p.evaluate(async () => {
    const longAddr = '安徽省合肥市蜀山区三里庵街道长江西路123号中国联通大厦A座18层装维一班办公室（长江西路营业厅东侧入口乘电梯上18楼出电梯右转走到头第三间）';
    window.__A.amap = JSON.stringify({ status: '1', regeocode: {
      formatted_address: longAddr,
      addressComponent: { province: '安徽省', city: '合肥市', district: '蜀山区' }
    } });
    return { got: await window.__zw.reverseGeocode(31.85, 117.25), len: longAddr.length, want: longAddr };
  });
  ok('只有长 formatted_address 时保留完整尾段（不截断到 80 字）', r.got.indexOf('合肥市蜀山区 · 三里庵街道长江西路123号') === 0 && r.got.indexOf('第三间）') > 0 && r.got.length <= 120 && r.got.indexOf('…') < 0, r.got.length + ' → ' + r.got);

  // 5. 兜底源（高德不可用）：省市区路门牌齐全、从大到小排列
  r = await p.evaluate(async () => {
    window.__A.amap = JSON.stringify({ status: '0', info: 'INVALID_USER_KEY' });
    window.__A.osm = { display_name: '123号, 长江西路, 蜀山区, 合肥市, 安徽省, 中国',
      address: { province: '安徽省', city: '合肥市', city_district: '蜀山区', road: '长江西路', house_number: '123号' } };
    return await window.__zw.reverseGeocode(31.85, 117.25);
  });
  ok('兜底源也给出「市+区 · 道路门牌」', r === '合肥市蜀山区 · 长江西路123号', r);

  // 6. 只有 display_name 的源：小→大反转为省市区…完整地址
  r = await p.evaluate(async () => {
    window.__A.amap = JSON.stringify({ status: '0' });
    window.__A.osm = { display_name: '123号, 长江西路, 蜀山区, 合肥市, 安徽省, 中国' };
    return await window.__zw.reverseGeocode(31.85, 117.25);
  });
  ok('display_name 也转成「市+区 · 地点」且不含「中国」', r === '合肥市蜀山区 · 长江西路123号', r);

  console.log('== 水印完整显示地址 ==');
  const res = await p.evaluate(() => {
    const z = window.__zw;
    const styles = ['card', 'simple', 'compact', 'brand', 'clock', 'banner', 'grid', 'capsule', 'ticket'];
    const place = '安徽省合肥市蜀山区长江西路123号中国联通大厦A座18层装维一班办公室';
    const out = {};
    z.fields = { time: true, week: true, weather: true, place: true, owner: true, note: true, content: true, title: true, anti: true, coord: false, humidity: false, wind: false, lunar: false, festival: false, bearing: false, elevation: false, brand: true };
    z.place = place; z.line1 = '张伟 · 工号A1024'; z.line2 = '工单 GD-2026-0087';
    z.content = '宽带安装 · 现场施工'; z.prjTitle = '中国联通装维'; z.weather = '晴 18°C';
    const sizes = [{ w: 1080, h: 1440 }, { w: 1280, h: 720 }, { w: 900, h: 1200 }];
    styles.forEach(st => {
      z.markStyle = st;
      sizes.forEach(sz => {
        z.markScale = 0.85; z.markPos = 'bl';
        const cv = document.createElement('canvas'); cv.width = sz.w; cv.height = sz.h;
        const c = cv.getContext('2d'); c.fillStyle = '#6d7787'; c.fillRect(0, 0, sz.w, sz.h);
        window.__ft = []; window.__ftOn = true;
        z.drawMark(c, sz.w, sz.h, new Date(2026, 11, 16, 20, 3, 30));
        window.__ftOn = false;
        const calls = window.__ft.slice();
        const joined = calls.map(x => x.t).join('').replace(/\s/g, '');
        const outOfCanvas = calls.filter(x => x.x < -0.5 || x.x + x.w > sz.w + 1 || x.y < -0.5 || x.y > sz.h + 1)
          .map(x => x.t + '@' + Math.round(x.x) + ',' + Math.round(x.y) + ' w' + Math.round(x.w));
        out[st + '@' + sz.w + 'x' + sz.h] = {
          full: joined.indexOf(place) >= 0,
          ellipsis: calls.some(x => x.t.indexOf('…') >= 0),
          out: outOfCanvas,
          fonts: calls.filter(x => joined && x.t.length && place.indexOf(x.t) >= 0).map(x => x.font)
        };
      });
    });
    return out;
  });
  for (const k of Object.keys(res)) {
    const v = res[k];
    ok(k + '：完整地址全部画出（不省略）', v.full === true, JSON.stringify(v).slice(0, 200));
    ok(k + '：无省略号截断', v.ellipsis === false);
    ok(k + '：所有文字都在画布内', v.out.length === 0, v.out.join(' | '));
  }

  ok('无页面异常', errors.length === 0, errors.join(' | '));
  console.log('\n结果: ' + pass + ' PASS, ' + fail + ' FAIL');
  await b.close();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
