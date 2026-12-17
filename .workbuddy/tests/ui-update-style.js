// 在线升级弹窗样式回归：居中圆角卡片、云朵/火箭插画、项目符号说明、蓝色胶囊按钮、圆形关闭、进度态
const puppeteer = require('puppeteer-core');
const path = require('path');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PAGE = 'file:///' + path.resolve(__dirname, '../../www/index.html').replace(/\\/g, '/');
const SHOT = process.env.UPDATE_SHOT || '';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  PASS  ' + name); }
  else { fail++; console.log('  FAIL  ' + name + (detail ? '  →  ' + detail : '')); }
}

const MANIFEST = JSON.stringify({
  versionCode: 30, versionName: '1.9.15',
  apkUrl: 'https://cdn.example.com/app-v2.apk',
  notes: '1. 优化拍照体验，拍照更快更清楚\n2. 优化水印录入，录入更高效\n3. 优化团队水印，交互更友好',
  size: 4500000
});
const FAKE = `
window.__up = { mock: 'new', downloads: [], installs: 0 };
(function () {
  const cv = document.createElement('canvas'); cv.width = 320; cv.height = 240;
  const md = navigator.mediaDevices || {};
  md.getUserMedia = async () => cv.captureStream(5);
  md.enumerateDevices = async () => ([{ kind: 'videoinput', deviceId: 'a', label: 'Back' }]);
  Object.defineProperty(navigator, 'mediaDevices', { value: md, configurable: true });
  delete navigator.geolocation;
  Object.defineProperty(navigator, 'geolocation', { value: undefined, configurable: true });
  const realFetch = window.fetch.bind(window);
  window.fetch = (u, o) => {
    if (/timeapi|open-meteo|amap|nominatim|bigdatacloud/.test(String(u))) return Promise.reject(new Error('blocked'));
    return realFetch(u, o);
  };
  window.NativeSaver = { requestCameraPermission: () => true, saveFile() {}, exitApp() {} };
  window.NativeCloud = {
    appVersion() { return '25|1.9.14'; },
    fetchManifest(url) {
      const body = window.__up.mock === 'array'
        ? JSON.stringify({ versionCode: 31, versionName: '2.0.0', apkUrl: 'https://cdn.example.com/a.apk', notes: ['修复定位偏移', '新增模板'] })
        : (window.__up.mock === 'empty'
          ? JSON.stringify({ versionCode: 32, versionName: '2.0.1', apkUrl: 'https://cdn.example.com/b.apk', notes: '' })
          : ${JSON.stringify(MANIFEST)});
      setTimeout(() => window.__manifestHttp && window.__manifestHttp(body), 10);
      return true;
    },
    downloadApk(url) {
      window.__up.downloads.push(url);
      setTimeout(() => window.__updateEvent && window.__updateEvent({ t: 'progress', pct: 30 }), 10);
      return true;
    },
    canInstall() { return true; },
    installApk() { return true; }
  };
})();`;

let b;
(async () => {
  b = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: ['--allow-file-access-from-files', '--no-sandbox']
  });
  const p = await b.newPage();
  await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  await p.evaluateOnNewDocument(FAKE);
  await p.goto(PAGE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await p.evaluate(() => localStorage.clear());
  await p.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  await sleep(250);
  await p.evaluate(() => { window.__zw.updateUrl = 'https://example.com/version.json'; return window.__zw.checkUpdate(false); });
  await sleep(350);

  const r = await p.evaluate(() => {
    const sheet = document.getElementById('updateSheet');
    const card = sheet.querySelector('.up-card');
    const wrap = sheet.querySelector('.up-wrap');
    const btn = document.getElementById('upAction');
    const close = document.getElementById('upCancel');
    const rocket = sheet.querySelector('.up-rocket');
    const hero = sheet.querySelector('.up-hero');
    const lis = [...document.querySelectorAll('#upNotes .up-list li')];
    const cs = el => getComputedStyle(el);
    const cb = card.getBoundingClientRect();
    const wb = wrap.getBoundingClientRect();
    const bb = btn.getBoundingClientRect();
    const clb = close.getBoundingClientRect();
    const rb = rocket.getBoundingClientRect();
    const hb = hero.getBoundingClientRect();
    return {
      open: sheet.classList.contains('open'),
      title: document.getElementById('upTitle').textContent,
      meta: document.getElementById('upMeta').textContent,
      items: lis.map(li => li.textContent),
      itemMarks: lis.map(li => cs(li, '::before').content !== 'none' && cs(li, '::before').width !== '0px'),
      btnText: btn.textContent,
      btnRadius: cs(btn).borderRadius,
      btnBg: cs(btn).backgroundImage,
      btnH: bb.height,
      btnW: bb.width,
      cardRadius: cs(card).borderRadius,
      cardBg: cs(card).backgroundColor,
      cardW: cb.width,
      centerX: Math.abs((cb.left + cb.right) / 2 - window.innerWidth / 2),
      centerY: Math.abs((cb.top + cb.bottom) / 2 - (window.innerHeight + 20) / 2) < 80,
      cardWrapsBtn: bb.right <= cb.right + 0.5 && bb.left >= cb.left - 0.5,
      tip: sheet.querySelector('.up-tip').textContent,
      tipColor: cs(sheet.querySelector('.up-tip')).color,
      closeCircle: cs(close).borderRadius,
      closeRound: Math.abs(clb.width - clb.height) <= 1 && clb.width >= 28,
      closeAbove: clb.bottom <= cb.top + 1,
      closeRight: Math.abs(clb.right - wb.right) <= 2,
      rocketOverTop: rb.top < cb.top,
      rocketInCard: rb.left >= cb.left && rb.right <= cb.right,
      heroBg: cs(hero).backgroundImage,
      closeColor: cs(sheet).backgroundColor
    };
  });

  ok('弹窗打开', r.open === true);
  ok('标题为「发现新版本 1.9.15」', r.title === '发现新版本 1.9.15', r.title);
  ok('显示新旧版本与包大小', /1\.9\.14/.test(r.meta) && /1\.9\.15/.test(r.meta) && /MB/.test(r.meta), r.meta);
  ok('更新说明拆成 3 条项目符号且去掉自带序号', r.items.length === 3 && r.items[0] === '优化拍照体验，拍照更快更清楚' && r.items[2] === '优化团队水印，交互更友好', JSON.stringify(r.items));
  ok('每条前面有小圆点', r.itemMarks.every(Boolean), JSON.stringify(r.itemMarks));
  ok('按钮文案为「立即升级」', r.btnText === '立即升级', r.btnText);
  ok('按钮为蓝色胶囊圆角', parseFloat(r.btnRadius) >= 20 && /gradient/.test(r.btnBg), r.btnRadius + ' | ' + r.btnBg);
  ok('按钮横向铺满卡片内容区', r.btnW > r.cardW * 0.7 && r.cardWrapsBtn, r.btnW + '/' + r.cardW);
  ok('按钮高度足够好点', r.btnH >= 42, String(r.btnH));
  ok('卡片为白色圆角', r.cardBg === 'rgb(255, 255, 255)' && parseFloat(r.cardRadius) >= 18, r.cardBg + ' ' + r.cardRadius);
  ok('卡片水平居中', r.centerX <= 1, String(r.centerX));
  ok('卡片垂直靠近居中', r.centerY === true);
  ok('卡片宽度适配手机', r.cardW <= 336 && r.cardW >= 280, String(r.cardW));
  ok('底部提示「99% 的用户已升级至最新版」', /99%/.test(r.tip) && /已升级至最新版/.test(r.tip), r.tip);
  ok('底部提示为蓝色系文字', /rgb\(\s*6[0-9]/.test(r.tipColor) || /rgb\(\s*3[0-9]/.test(r.tipColor), r.tipColor);
  ok('关闭按钮为圆形且在卡片右上外侧', r.closeRound && r.closeAbove && r.closeRight, JSON.stringify({ c: r.closeCircle, above: r.closeAbove, right: r.closeRight }));
  ok('火箭从卡片顶部探出', r.rocketOverTop === true && r.rocketInCard === true);
  ok('顶部为浅蓝渐变插画区', /gradient/.test(r.heroBg), r.heroBg);
  ok('遮罩为深色半透明', /rgba\(6, 9, 14/.test(r.closeColor), r.closeColor);

  if (SHOT) await p.screenshot({ path: SHOT });

  // 下载态：进度条出现、按钮禁用、文案切到下载中
  await p.evaluate(() => document.getElementById('upAction').click());
  await sleep(120);
  const d = await p.evaluate(() => ({
    progShown: getComputedStyle(document.getElementById('upProgWrap')).display !== 'none',
    barW: document.getElementById('upProgBar').style.width,
    btnText: document.getElementById('upAction').textContent,
    btnDisabled: document.getElementById('upAction').disabled,
    progText: document.getElementById('upProgText').textContent
  }));
  ok('下载时显示进度条', d.progShown && d.barW === '30%', JSON.stringify(d));
  ok('下载时按钮禁用并显示「下载中…」', d.btnText === '下载中…' && d.btnDisabled === true, JSON.stringify(d));

  // 点圆形关闭按钮关闭
  await p.evaluate(() => document.getElementById('upCancel').click());
  await sleep(60);
  const closed = await p.evaluate(() => document.getElementById('updateSheet').classList.contains('open'));
  ok('点关闭按钮关闭弹窗', closed === false);

  // 清单 notes 支持数组
  await p.evaluate(() => { window.__up.mock = 'array'; return window.__zw.checkUpdate(false); });
  await sleep(120);
  const arr = await p.evaluate(() => ({
    open: document.getElementById('updateSheet').classList.contains('open'),
    items: [...document.querySelectorAll('#upNotes .up-list li')].map(li => li.textContent),
    title: document.getElementById('upTitle').textContent
  }));
  ok('清单 notes 为数组也能渲染成列表', arr.open && arr.items.length === 2 && arr.items[0] === '修复定位偏移' && arr.items[1] === '新增模板', JSON.stringify(arr));
  ok('标题同步新版本号', /2\.0\.0/.test(arr.title), arr.title);

  // 说明为空时给默认一条，不出现空列表
  await p.evaluate(() => { window.__up.mock = 'empty'; return window.__zw.checkUpdate(false); });
  await sleep(120);
  const emptyItems = await p.evaluate(() => [...document.querySelectorAll('#upNotes .up-list li')].map(li => li.textContent));
  ok('更新说明为空时显示默认一条', emptyItems.length === 1 && /优化使用体验/.test(emptyItems[0]), JSON.stringify(emptyItems));
  ok('全程无页面异常', errs.length === 0, errs.join(' | '));

  await b.close();
  console.log('\n升级弹窗样式专项: ' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
