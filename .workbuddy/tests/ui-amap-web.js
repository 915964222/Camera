// 无高德 Key 自动获取地址：内置高德网页版反查（www.amap.com/service/regeo）解析、降级顺序与兜底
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
window.__W = { urls: [], rest: '', web: '', bdCalls: 0, webReject: false, webHang: false };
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
    if (/nominatim/.test(s)) return Promise.reject(new Error('blocked'));
    if (/www\\.amap\\.com\\/service\\/regeo/.test(s)) {
      const b = window.__W.web;
      if (b == null || b === '') return Promise.reject(new Error('cors'));
      return Promise.resolve({ ok: true, text: async () => (typeof b === 'string' ? b : JSON.stringify(b)) });
    }
    if (/bigdatacloud/.test(s)) {
      window.__W.bdCalls++;
      return new Promise(res => setTimeout(() => res({
        ok: true,
        json: async () => ({ principalSubdivision: '浙江省', city: '杭州市', locality: '拱墅区' })
      }), 15));
    }
    return realFetch(u, o);
  };

  window.NativeSaver = { requestCameraPermission: () => true, saveFile() { }, exitApp() { } };
  window.NativeCloud = {
    httpGet(url) {
      window.__W.urls.push(url);
      const back = body => setTimeout(() => window.__amapHttp && window.__amapHttp(body), 6);
      if (/restapi\\.amap\\.com/.test(url)) {
        back(typeof window.__W.rest === 'string' ? window.__W.rest : JSON.stringify(window.__W.rest || ''));
        return true;
      }
      if (/amap\\.com\\/service\\/regeo/.test(url)) {
        if (window.__W.webReject) {
          setTimeout(() => window.__amapHttp && window.__amapHttp(''), 4);
          return false;
        }
        if (window.__W.webHang) return true;
        const b = window.__W.web;
        back(b == null ? '' : (typeof b === 'string' ? b : JSON.stringify(b)));
        return true;
      }
      // 白名单外域名：原生桥拒绝
      setTimeout(() => window.__amapHttp && window.__amapHttp(''), 4);
      return false;
    }
  };
})();`;

const WEB_HZ = {
  status: '1',
  data: {
    code: '1', result: 'true',
    province: '浙江省', city: '杭州市', district: '西湖区',
    hn: '245-262号',
    pos: '在沈塘桥(地铁站)附近, 在沈塘桥路51弄旁边, 靠近莫干山路--文三支路路口',
    road_list: [
      { name: '莫干山路', distance: '12' },
      { name: '沈塘桥路51弄', distance: '84' },
      { name: '沈塘桥路', distance: '104' }
    ]
  }
};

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

  // 1. 无 key：内置高德网页版直接拿到「省市区 + 道路门牌 + 附近地标」
  {
    const p = await newPage();
    const r = await p.evaluate(web => {
      window.__W.web = web; window.__W.bdCalls = 0; window.__W.urls = [];
      return window.__zw.reverseGeocode(30.28, 120.15).then(name => ({
        name, urls: window.__W.urls.slice(), bdCalls: window.__W.bdCalls
      }));
    }, WEB_HZ);
    ok('无 key 也能自动获取完整地址', r.name === '浙江省杭州市西湖区莫干山路245-262号 · 沈塘桥(地铁站)附近', r.name);
    ok('请求高德网页版而非官方 Key 接口', r.urls.length === 1 && /^https:\/\/www\.amap\.com\/service\/regeo\?longitude=120\.15&latitude=30\.28$/.test(r.urls[0]), r.urls.join(' | '));
    ok('经纬度顺序 longitude,latitude 且不写反', r.urls[0].indexOf('longitude=120.15') > 0 && r.urls[0].indexOf('latitude=30.28') > 0, r.urls[0]);
    ok('网页版成功不再请求备用源', r.bdCalls === 0, String(r.bdCalls));
    await p.close();
  }

  // 2. 直辖市省/市同名去重
  {
    const p = await newPage();
    const name = await p.evaluate(web => {
      window.__W.web = web;
      return window.__zw.reverseGeocode(39.908, 116.397);
    }, {
      status: '1',
      data: {
        result: 'true', province: '北京市', city: '北京市', district: '东城区', hn: '69号',
        pos: '在天安门-城楼附近, 在广场西路旁边', road_list: [{ name: '西长安街', distance: '35' }]
      }
    });
    ok('直辖市不重复写省市', name === '北京市东城区西长安街69号 · 天安门-城楼附近', name);
    await p.close();
  }

  // 3. 填了高德 Key 且正常：仍优先官方（更精确），不问网页版
  {
    const p = await newPage();
    const r = await p.evaluate(() => {
      window.__zw.amapKey = 'test_key';
      window.__W.web = ''; window.__W.urls = [];
      window.__W.rest = JSON.stringify({
        status: '1',
        regeocode: { formatted_address: '浙江省杭州市余杭区五常街道绿城桂花城12幢', addressComponent: { province: '浙江省', city: '杭州市', district: '余杭区' } }
      });
      return window.__zw.reverseGeocode(30.27, 120.15).then(name => ({ name, urls: window.__W.urls.slice() }));
    });
    ok('有 Key 时优先官方接口', r.name.indexOf('绿城桂花城12幢') >= 0, r.name);
    ok('官方成功不再请求网页版', !r.urls.some(u => /www\.amap\.com/.test(u)), r.urls.join(' | '));
    await p.close();
  }

  // 4. Key 无效：官方 all→base 后降级网页版成功
  {
    const p = await newPage();
    const r = await p.evaluate(web => {
      window.__zw.amapKey = 'bad_key';
      window.__W.rest = JSON.stringify({ status: '0', info: 'INVALID_USER_KEY' });
      window.__W.web = web; window.__W.urls = []; window.__W.bdCalls = 0;
      return window.__zw.reverseGeocode(30.28, 120.15).then(name => ({ name, urls: window.__W.urls.slice(), bdCalls: window.__W.bdCalls }));
    }, WEB_HZ);
    const rest = r.urls.filter(u => /restapi\.amap\.com/.test(u));
    ok('Key 无效时官方先 all 再 base', rest.length === 2 && /extensions=all/.test(rest[0]) && /extensions=base/.test(rest[1]), rest.join(' | '));
    ok('Key 无效自动降级网页版拿到地址', r.name === '浙江省杭州市西湖区莫干山路245-262号 · 沈塘桥(地铁站)附近', r.name);
    ok('降级网页版成功后不请求备用源', r.bdCalls === 0, String(r.bdCalls));
    await p.close();
  }

  // 5. Key 网络失败：官方只试一次，随后网页版补上
  {
    const p = await newPage();
    const r = await p.evaluate(web => {
      window.__zw.amapKey = 'test_key';
      window.__W.rest = ''; window.__W.web = web; window.__W.urls = [];
      return window.__zw.reverseGeocode(30.28, 120.15).then(name => ({ name, urls: window.__W.urls.slice() }));
    }, WEB_HZ);
    ok('官方超时/失败后不重复 base', r.urls.filter(u => /restapi\.amap\.com/.test(u)).length === 1, r.urls.join(' | '));
    ok('官方失败后由网页版补上完整地址', r.name === '浙江省杭州市西湖区莫干山路245-262号 · 沈塘桥(地铁站)附近', r.name);
    await p.close();
  }

  // 6. 网页版不可用 / result=false / 空响应 → 走备用源
  {
    const p = await newPage();
    for (const [label, web] of [
      ['空响应', ''],
      ['result=false', JSON.stringify({ status: '1', data: { result: 'false' } })],
      ['status=0', JSON.stringify({ status: '0', info: 'error' })]
    ]) {
      const r = await p.evaluate(w => {
        window.__zw.amapKey = '';
        window.__W.web = w; window.__W.bdCalls = 0;
        return window.__zw.reverseGeocode(30.28, 120.15).then(name => ({ name, bdCalls: window.__W.bdCalls }));
      }, web);
      ok('网页版' + label + '时退回备用源', r.name === '浙江省杭州市拱墅区' && r.bdCalls >= 1, JSON.stringify(r));
    }
    await p.close();
  }

  // 7. 道路选择：乱序按距离取最近；全超 200 米不带路名
  {
    const p = await newPage();
    const near = await p.evaluate(w => {
      window.__W.web = w; window.__W.bdCalls = 0;
      return window.__zw.reverseGeocode(30.28, 120.15);
    }, {
      status: '1',
      data: {
        result: 'true', province: '浙江省', city: '杭州市', district: '西湖区', hn: '18号', pos: '',
        road_list: [{ name: '远路', distance: '180' }, { name: '近路', distance: '30' }, { name: '更远路', distance: '400' }]
      }
    });
    ok('road_list 乱序时取最近道路', near === '浙江省杭州市西湖区近路18号', near);

    const far = await p.evaluate(w => {
      window.__W.web = w;
      return window.__zw.reverseGeocode(30.28, 120.15);
    }, {
      status: '1',
      data: {
        result: 'true', province: '浙江省', city: '杭州市', district: '西湖区', hn: '18号', pos: '在西湖文化广场附近',
        road_list: [{ name: '太远路', distance: '260' }]
      }
    });
    ok('最近道路超过 200 米不写路名', far === '浙江省杭州市西湖区 · 西湖文化广场附近', far);
    await p.close();
  }

  // 8. 只有省市区（乡镇/无路名无地标）也能给出地址；无任何字段则不编造
  {
    const p = await newPage();
    const plain = await p.evaluate(w => {
      window.__W.web = w;
      return window.__zw.reverseGeocode(30.28, 120.15);
    }, { status: '1', data: { result: 'true', province: '河南省', city: '郑州市', district: '中原区', road_list: [], pos: '' } });
    ok('仅有省市区时仍返回地址', plain === '河南省郑州市中原区', plain);

    const empty = await p.evaluate(w => {
      window.__W.web = w; window.__W.bdCalls = 0;
      return window.__zw.reverseGeocode(30.28, 120.15);
    }, { status: '1', data: { result: 'true' } });
    ok('网页版无任何字段时不编造地址（走备用源）', empty === '浙江省杭州市拱墅区', empty);
    await p.close();
  }

  // 9. 超长地址截到 120 字以内
  {
    const p = await newPage();
    const name = await p.evaluate(w => {
      window.__W.web = w;
      return window.__zw.reverseGeocode(30.28, 120.15);
    }, {
      status: '1',
      data: {
        result: 'true', province: '新疆维吾尔自治区', city: '克孜勒苏柯尔克孜自治州', district: '阿克陶县',
        hn: '123456789号', pos: '在某某某某某某某某某某某某某某某某某某某某某某某某某某某某某某某某某附近',
        road_list: [{ name: '布伦口乡苏巴什村牧区专用道路', distance: '10' }]
      }
    });
    ok('超长地址截断到 120 字内', name.length <= 120 && name.length > 20, name.length + ' ' + name);
    await p.close();
  }

  // 10. 浏览器环境（无 NativeCloud.httpGet）：fetch 也能用网页版结果
  {
    const p = await newPage();
    const r = await p.evaluate(web => {
      delete window.NativeCloud.httpGet;
      window.__W.web = web;
      return window.__zw.reverseGeocode(30.28, 120.15);
    }, WEB_HZ);
    ok('无原生桥时 fetch 网页版也能取到地址', r === '浙江省杭州市西湖区莫干山路245-262号 · 沈塘桥(地铁站)附近', r);
    await p.close();
  }

  // 11. 原生 httpGet 白名单放行高德网页版域名（否则真机走不到）
  {
    const java = fs.readFileSync(path.resolve(__dirname, '../../android/app/src/main/java/com/zhuangwei/watermarkcam/MainActivity.java'), 'utf8');
    ok('原生 httpGet 放行 www.amap.com', /u\.startsWith\("https:\/\/www\.amap\.com\/"\)/.test(java));
    ok('原生 httpGet 放行 ditu.amap.com', /u\.startsWith\("https:\/\/ditu\.amap\.com\/"\)/.test(java));
    ok('原生 httpGet 仍放行 restapi.amap.com', /u\.startsWith\("https:\/\/restapi\.amap\.com\/"\)/.test(java));
  }

  ok('全程无页面异常', errors.length === 0, errors.join(' | '));
  console.log('\n==== ui-amap-web: ' + pass + ' PASS / ' + fail + ' FAIL ====');
  await b.close();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
