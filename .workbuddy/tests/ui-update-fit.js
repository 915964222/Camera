// 更新弹窗显示完整性回归：各种屏幕尺寸 / 长更新说明 / 多条目下不出现裁切、遮挡、溢出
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

const SIZES = [
  { w: 320, h: 568, name: '320x568 小屏' },
  { w: 360, h: 640, name: '360x640 常见安卓' },
  { w: 375, h: 667, name: '375x667 iPhone SE' },
  { w: 390, h: 844, name: '390x844 iPhone 14' },
  { w: 393, h: 851, name: '393x851 主流安卓' },
  { w: 412, h: 915, name: '412x915 大屏安卓' },
  { w: 430, h: 932, name: '430x932 大屏' },
  { w: 360, h: 560, name: '360x560 极矮屏' }
];

const NOTES_SHORT = '1. 优化拍照体验，拍照更快更清楚\n2. 优化水印录入，录入更高效\n3. 优化团队水印，交互更友好';
const NOTES_NORMAL = [
  '升级弹窗主题风格焕新：光晕星点与双层云朵插画',
  '更新说明改为主题卡片逐条展示，层次更清晰',
  '顶部渐变标题、版本信息条与流光胶囊按钮统一主题蓝',
  '优化安装包信息排版，下载进度条更细腻'
].join('\n');
const NOTES_LONG = [
  '修复自动定位不获取地址：高德 all 失败自动降级 base，网络异常不再空等，备用地址源竞速并支持失败后台重试',
  '修复定位不准：系统 WGS-84 坐标统一纠偏为 GCJ-02，地址反查与显示坐标一致，丢弃 2 分钟前旧定位缓存',
  '水印地址统一为「市+区 · 小区/地标」样式，省名省略、不写附近，小区别墅楼宇优先，没有才用道路门牌',
  '水印视频改为分片直写保存，修复录制后视频未保存到相册的问题',
  '支持 9 种水印版式与 33 个内置模板，新增横幅、网格、胶囊、工单票据版式',
  '工程卡片左上角 LOGO 圆角裁切修复，联通 LOGO 完整显示不缺失',
  '水印地点/长字段自动折行不省略，完整地址完整保留',
  '优化连拍、美颜、校时，修复若干已知问题并提升稳定性'
].join('\n');

const FAKE = notes => `
window.__up = { notes: ${JSON.stringify(notes)} };
(function () {
  const cv = document.createElement('canvas'); cv.width = 320; cv.height = 240;
  const md = navigator.mediaDevices || {};
  md.getUserMedia = async () => cv.captureStream(5);
  md.enumerateDevices = async () => ([{ kind: 'videoinput', deviceId: 'a', label: 'Back' }]);
  Object.defineProperty(navigator, 'mediaDevices', { value: md, configurable: true });
  Object.defineProperty(navigator, 'geolocation', { value: undefined, configurable: true });
  const realFetch = window.fetch.bind(window);
  window.fetch = (u, o) => {
    if (/timeapi|open-meteo|amap|nominatim|bigdatacloud/.test(String(u))) return Promise.reject(new Error('blocked'));
    return realFetch(u, o);
  };
  window.NativeSaver = { requestCameraPermission: () => true, saveFile() {}, exitApp() {} };
  window.NativeCloud = {
    appVersion() { return '42|1.9.15'; },
    fetchManifest(url) {
      const body = JSON.stringify({ versionCode: 43, versionName: '1.9.16', apkUrl: 'https://cdn.example.com/a.apk', notes: window.__up.notes, size: 4509281 });
      setTimeout(() => window.__manifestHttp && window.__manifestHttp(body), 10);
      return true;
    },
    downloadApk() { return true; },
    canInstall() { return true; },
    installApk() { return true; }
  };
})();`;

async function measure(b, size, notes, label) {
  const p = await b.newPage();
  await p.setViewport({ width: size.w, height: size.h, deviceScaleFactor: 2 });
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  await p.evaluateOnNewDocument(FAKE(notes));
  await p.goto(PAGE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await p.evaluate(() => localStorage.clear());
  await p.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  await sleep(200);
  await p.evaluate(() => { window.__zw.updateUrl = 'https://example.com/version.json'; return window.__zw.checkUpdate(false); });
  await sleep(350);
  const r = await p.evaluate(() => {
    const vw = window.innerWidth, vh = window.innerHeight;
    const sheet = document.getElementById('updateSheet');
    const wrap = sheet.querySelector('.up-wrap');
    const card = sheet.querySelector('.up-card');
    const hero = sheet.querySelector('.up-hero');
    const rocket = sheet.querySelector('.up-rocket');
    const close = document.getElementById('upCancel');
    const btn = document.getElementById('upAction');
    const tip = sheet.querySelector('.up-tip');
    const title = document.getElementById('upTitle');
    const meta = document.getElementById('upMeta');
    const notesEl = document.getElementById('upNotes');
    const rect = el => { const b = el.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom, w: b.width, h: b.height }; };
    const cb = rect(card), wb = rect(wrap), rb = rect(rocket), clb = rect(close), bb = rect(btn), tb = rect(tip), hb = rect(hero), nb = rect(notesEl), ttl = rect(title), mb = rect(meta);
    // 内容被裁切：卡片/按钮/关闭按钮/火箭是否超出视口
    const out = {
      vw, vh,
      cardT: cb.t, cardB: cb.b, cardH: cb.h, cardL: cb.l, cardR: cb.r,
      closeT: clb.t, closeB: clb.b, closeL: clb.l, closeR: clb.r,
      rocketT: rb.t, rocketB: rb.b,
      btnB: bb.b, tipB: tb.b,
      heroH: hb.h,
      notesScrollH: notesEl.scrollHeight, notesClientH: notesEl.clientHeight,
      notesCanScroll: notesEl.scrollHeight > notesEl.clientHeight + 1,
      notesOverflowX: notesEl.scrollWidth > notesEl.clientWidth + 1,
      titleOverflow: title.scrollWidth > title.clientWidth + 1,
      titleWrap: ttl.h,
      metaOverflowX: meta.scrollWidth > meta.clientWidth + 1,
      metaH: mb.h,
      metaRowH: (() => { const rw = meta.querySelector('.up-meta-row'); return rw ? rw.getBoundingClientRect().height : 0; })(),
      notesFade: notesEl.classList.contains('has-more'),
      notesAtBottom: notesEl.scrollHeight - notesEl.scrollTop - notesEl.clientHeight <= 2,
      docOverflowX: document.documentElement.scrollWidth > vw + 1,
      sheetScrollH: sheet.scrollHeight, sheetClientH: sheet.clientHeight,
      bodyOverflow: document.documentElement.scrollHeight > vh + 1
    };
    return out;
  });
  await p.close();
  return { r, errs, label: label + ' @' + size.name };
}

async function shot(b, size, notes, file) {
  const p = await b.newPage();
  await p.setViewport({ width: size.w, height: size.h, deviceScaleFactor: 2 });
  await p.evaluateOnNewDocument(FAKE(notes));
  await p.goto(PAGE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await p.evaluate(() => localStorage.clear());
  await p.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  await sleep(200);
  await p.evaluate(() => { window.__zw.updateUrl = 'https://example.com/version.json'; return window.__zw.checkUpdate(false); });
  await sleep(350);
  await p.screenshot({ path: file });
  await p.close();
}

(async () => {
  const b = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: ['--allow-file-access-from-files', '--no-sandbox']
  });

  const cases = [
    { notes: NOTES_SHORT, label: '3条短说明' },
    { notes: NOTES_NORMAL, label: '4条常规说明' },
    { notes: NOTES_LONG, label: '8条长说明' }
  ];

  for (const c of cases) {
    console.log('\n=== ' + c.label + ' ===');
    for (const size of SIZES) {
      const { r, errs } = await measure(b, size, c.notes, c.label);
      const tag = size.name;
      ok(tag + ' 卡片完整在视口内（上下不裁切）', r.cardT >= 0 && r.cardB <= r.vh + 0.5, `cardT=${r.cardT.toFixed(1)} cardB=${r.cardB.toFixed(1)} vh=${r.vh}`);
      ok(tag + ' 关闭按钮完整可见', r.closeT >= 0 && r.closeB <= r.vh + 0.5 && r.closeL >= 0 && r.closeR <= r.vw + 0.5, `t=${r.closeT.toFixed(1)} l=${r.closeL.toFixed(1)} r=${r.closeR.toFixed(1)} vw=${r.vw}`);
      ok(tag + ' 火箭插画顶部不被裁切', r.rocketT >= -0.5, `rocketT=${r.rocketT.toFixed(1)}`);
      ok(tag + ' 底部提示完整可见', r.tipB <= r.vh + 0.5 && r.btnB <= r.vh + 0.5, `btnB=${r.btnB.toFixed(1)} tipB=${r.tipB.toFixed(1)} vh=${r.vh}`);
      ok(tag + ' 无横向溢出', !r.docOverflowX && !r.notesOverflowX && !r.metaOverflowX && !r.titleOverflow, JSON.stringify({ doc: r.docOverflowX, notes: r.notesOverflowX, meta: r.metaOverflowX, title: r.titleOverflow }));
      ok(tag + ' 版本信息不折行', r.metaRowH > 0 && r.metaRowH < 24, `rowH=${r.metaRowH.toFixed(1)}`);
      ok(tag + ' 说明可滚动时底部有渐隐提示', r.notesCanScroll ? r.notesFade === true : r.notesFade === false, `canScroll=${r.notesCanScroll} fade=${r.notesFade}`);
      ok(tag + ' 页面无异常', errs.length === 0, errs.join(' | '));
      console.log(`  [info] ${tag}: card ${r.cardH.toFixed(0)}px, notes ${r.notesClientH}/${r.notesScrollH} scroll=${r.notesCanScroll}, btnB=${r.btnB.toFixed(0)}, vh=${r.vh}`);
    }
  }

  if (process.env.FIT_SHOT_DIR) {
    const dir = process.env.FIT_SHOT_DIR;
    await shot(b, { w: 320, h: 568 }, NOTES_LONG, path.join(dir, 'fit-320x568-long.png'));
    await shot(b, { w: 360, h: 640 }, NOTES_NORMAL, path.join(dir, 'fit-360x640.png'));
    await shot(b, { w: 390, h: 844 }, NOTES_LONG, path.join(dir, 'fit-390x844-long.png'));
  }

  await b.close();
  console.log('\n弹窗显示完整性: ' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
