// 0.5x 广角变焦回归：按钮/标签、无原生能力时数码广角（整帧+模糊底无黑边）、成片不裁边、
// 原生 0.5x 能力走硬件、典型 min=1 设备不误判原生、关闭原生优先后归位到 1x 而非 0.5x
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

// mode: 'none' 无原生变焦 / 'wide' 原生 0.5~8 / 'std' 原生 1~4
const FAKE = `
window.__zm = '__MODE__';
(function () {
  const cv = document.createElement('canvas'); cv.width = 640; cv.height = 480;
  const c = cv.getContext('2d');
  // 图案：蓝底 + 两侧边条（绿/红）+ 中心白块
  setInterval(() => {
    c.fillStyle = '#1040c0'; c.fillRect(0, 0, 640, 480);
    c.fillStyle = '#00d020'; c.fillRect(0, 0, 40, 480);
    c.fillStyle = '#e01010'; c.fillRect(600, 0, 40, 480);
    c.fillStyle = '#ffffff'; c.fillRect(280, 180, 80, 120);
  }, 60);
  const md = navigator.mediaDevices || {};
  md.getUserMedia = async () => cv.captureStream(25);
  md.enumerateDevices = async () => ([{ kind: 'videoinput', deviceId: 'cam-back', label: 'camera 0, facing back' }]);
  // 给轨道加假的原生变焦能力
  const origCapture = HTMLCanvasElement.prototype.captureStream;
  HTMLCanvasElement.prototype.captureStream = function (fps) {
    const s = origCapture.call(this, fps);
    const t = s.getVideoTracks()[0];
    const m = window.__zm;
    const st = { facingMode: 'environment', width: 640, height: 480, zoom: 1 };
    window.__hwZoom = 1; window.__hwCalls = 0;
    t.getSettings = () => Object.assign({}, st, { zoom: window.__hwZoom });
    if (m === 'wide') {
      t.getCapabilities = () => ({ zoom: { min: 0.5, max: 8 }, focusMode: ['continuous'] });
      t.applyConstraints = async cs => {
        window.__hwCalls++;
        const adv = cs.advanced && cs.advanced[0];
        if (adv && typeof adv.zoom === 'number') window.__hwZoom = adv.zoom;
      };
    } else if (m === 'std') {
      t.getCapabilities = () => ({ zoom: { min: 1, max: 4 }, focusMode: ['continuous'] });
      t.applyConstraints = async cs => {
        window.__hwCalls++;
        const adv = cs.advanced && cs.advanced[0];
        if (adv && typeof adv.zoom === 'number') window.__hwZoom = adv.zoom;
      };
    } else {
      t.getCapabilities = () => ({ focusMode: ['continuous'] });
      t.applyConstraints = async () => { window.__hwCalls++; };
    }
    return s;
  };
  Object.defineProperty(navigator, 'mediaDevices', { value: md, configurable: true });
  navigator.geolocation = { getCurrentPosition(f, e) { if (e) e({ code: 1 }); }, watchPosition() { return 0; }, clearWatch() { } };
  const realFetch = window.fetch.bind(window);
  window.fetch = (u, o) => {
    const s = String(u);
    if (/nominatim|bigdatacloud|open-meteo|restapi\\.amap|amap\\.com/.test(s)) return Promise.reject(new Error('blocked'));
    return realFetch(u, o);
  };
  window.__saved = [];
  window.NativeSaver = { requestCameraPermission: () => true, saveFile() { }, exitApp() { } };
  window.NativeLocal = {
    save(b64, name, gallery) {
      window.__saved.push({ name, gallery: !!gallery, b64 });
      setTimeout(() => window.__localEvent({ t: 'saved', ok: true, name, size: 123456, time: Date.now(), gallery: !!gallery }), 8);
    },
    list() { setTimeout(() => window.__localEvent({ t: 'list', ok: true, items: [], total: 0 }), 10); },
    thumb() { }, read() { }, delete() { }, export() { }, clear() { }
  };
  window.NativeCloud = {
    httpGet() { return false; }, setConfig() { }, enqueue() { }, pending: () => 0, retryNow() { }, test() { },
    session: () => JSON.stringify({ ok: false }), logout() { }, list() { }, thumb() { }, deleteObject() { }, photoUrl() { },
    queueDetail() { }, dropItem() { }, retryItem() { }, changePassword() { }, setRecovery() { }, resetPassword() { },
    accountInfo() { }, saveCloud() { }, recStart() { }, recChunk() { }, recFinish() { }
  };
})();`;

(async () => {
  const b = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--allow-file-access-from-files', '--no-sandbox']
  });
  const errors = [];
  async function open(mode) {
    const p = await b.newPage();
    await p.setViewport({ width: 400, height: 820, deviceScaleFactor: 1 });
    p.on('pageerror', e => errors.push(e.message));
    p.on('dialog', async d => { await d.accept(); });
    await p.evaluateOnNewDocument(FAKE.replace('__MODE__', mode));
    await p.goto(PAGE, { waitUntil: 'load', timeout: 60000 });
    await sleep(1100);
    return p;
  }
  // 点 0.5x 按钮
  async function clickZ(p, z) {
    await p.evaluate(v => document.querySelector('#zoomSeg button[data-z="' + v + '"]').click(), z);
    await sleep(500);
  }
  const state = p => p.evaluate(() => ({
    zoom: window.__zw.zoom, native: window.__zw.zoomNative, draw: window.__zw.zoomDraw(),
    direct: window.__zw.directMode, label: document.getElementById('zoomLabel').textContent,
    hw: window.__hwZoom, calls: window.__hwCalls,
    sel: [...document.querySelectorAll('#zoomSeg button.sel')].map(x => x.dataset.z)
  }));

  // ===== 1. 无原生变焦：0.5x 走数码广角 =====
  console.log('\n[1] 无原生能力 → 数码 0.5x 广角');
  {
    const p = await open('none');
    const btns = await p.$$eval('#zoomSeg button', xs => xs.map(x => x.textContent));
    ok('变焦档位包含 0.5x', btns[0] === '0.5x' && btns.length === 4, JSON.stringify(btns));
    let s = await state(p);
    ok('默认 1x 直通取景', s.zoom === 1 && s.draw === 1 && s.direct === true, JSON.stringify(s));
    await clickZ(p, 0.5);
    s = await state(p);
    ok('选 0.5x 后状态正确', s.zoom === 0.5 && s.label === '0.5x' && s.sel.join() === '0.5', JSON.stringify(s));
    ok('无原生时数码渲染 zoomDraw=0.5', s.native === false && s.draw === 0.5, JSON.stringify(s));
    ok('0.5x 关闭直通走画布合成', s.direct === false, JSON.stringify(s));
    // 画布像素：中间行左右边缘应看到完整画面的绿/红边条（1x 居中裁切看不到两侧）
    const px = await p.evaluate(() => {
      const cv = document.getElementById('canvas');
      const c = cv.getContext('2d');
      const w = cv.width, h = cv.height, y = Math.round(h * 0.42);
      const get = (x, yy) => Array.from(c.getImageData(x, yy, 1, 1).data);
      return { w, h, left: get(6, y), right: get(w - 7, y), top: get(Math.round(w / 2), 20), mid: get(Math.round(w / 2), y) };
    });
    ok('0.5x 露出画面左侧绿边条', px.left[1] > 140 && px.left[0] < 90 && px.left[2] < 90, JSON.stringify(px.left));
    ok('0.5x 露出画面右侧红边条', px.right[0] > 150 && px.right[1] < 90 && px.right[2] < 90, JSON.stringify(px.right));
    ok('0.5x 顶部空白区由模糊底填满不透明（不露黑/透明）', px.top[3] === 255 && (px.top[2] > 60 || px.top[0] > 40), JSON.stringify(px.top));
    ok('0.5x 中间仍是蓝色画面', px.mid[2] > 120, JSON.stringify(px.mid));
    // 成片：整帧完整输出，无黑边不裁边
    await p.evaluate(() => document.getElementById('btnShot').click());
    await sleep(1700);
    const cap = await p.evaluate(async () => {
      const it = window.__saved[window.__saved.length - 1];
      if (!it) return null;
      const img = new Image();
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = 'data:image/jpeg;base64,' + it.b64; });
      const cv = document.createElement('canvas'); cv.width = img.naturalWidth; cv.height = img.naturalHeight;
      const c = cv.getContext('2d'); c.drawImage(img, 0, 0);
      const g = (x, y) => Array.from(c.getImageData(x, y, 1, 1).data);
      return { w: cv.width, h: cv.height, name: it.name, left: g(8, Math.round(cv.height * 0.4)), right: g(cv.width - 9, Math.round(cv.height * 0.4)) };
    });
    ok('0.5x 成片尺寸为整帧 640x480', !!cap && cap.w === 640 && cap.h === 480, JSON.stringify(cap));
    ok('0.5x 成片左右边条完整（未裁边）', !!cap && cap.left[1] > 120 && cap.left[0] < 110 && cap.right[0] > 130 && cap.right[1] < 110, JSON.stringify(cap));
    // 切回 1x 恢复直通
    await clickZ(p, 1);
    s = await state(p);
    ok('切回 1x 恢复直通取景', s.zoom === 1 && s.direct === true && s.label === '1x', JSON.stringify(s));
    // 顶部胶囊循环 0.5→1→2→3→0.5
    await p.evaluate(() => document.getElementById('btnZoomMenu').click());
    await sleep(350);
    s = await state(p);
    ok('顶部胶囊从 1x 点到 2x', s.zoom === 2 && s.label === '2x', JSON.stringify(s));
    await p.evaluate(() => document.getElementById('btnZoomMenu').click());
    await sleep(350);
    await p.evaluate(() => document.getElementById('btnZoomMenu').click());
    await sleep(500);
    s = await state(p);
    ok('顶部胶囊 3x 后循环回 0.5x', s.zoom === 0.5 && s.label === '0.5x' && s.direct === false, JSON.stringify(s));
    await p.close();
  }

  // ===== 2. 原生支持 0.5x：走硬件广角 =====
  console.log('\n[2] 原生 0.5~8x → 0.5x 走硬件');
  {
    const p = await open('wide');
    let s = await state(p);
    ok('启动 1x 硬件归位 1', s.hw === 1 && s.native === true, JSON.stringify(s));
    await clickZ(p, 0.5);
    s = await state(p);
    ok('0.5x 下发硬件 0.5', Math.abs(s.hw - 0.5) < 1e-6 && s.native === true, JSON.stringify(s));
    ok('硬件生效后不再叠加数码缩放', s.draw === 1 && s.direct === true, JSON.stringify(s));
    const modeTxt = await p.$eval('#valZoomMode', el => el.textContent);
    ok('设置面板显示原生 0.5x', /原生 0\.5x/.test(modeTxt), modeTxt);
    await clickZ(p, 2);
    s = await state(p);
    ok('2x 硬件 2', Math.abs(s.hw - 2) < 1e-6 && s.native === true && s.draw === 1, JSON.stringify(s));
    // 关闭原生优先：硬件应归位到 1x（不能归到 0.5x 意外变广）
    await p.evaluate(() => { document.getElementById('fNativeZoom').checked = false; document.getElementById('btnSaveSheet').click(); });
    await sleep(600);
    s = await state(p);
    ok('关原生优先后硬件归位 1x 而非 0.5x', s.hw === 1 && s.native === false, JSON.stringify(s));
    await p.evaluate(() => { document.getElementById('fNativeZoom').checked = true; document.getElementById('btnSaveSheet').click(); });
    await sleep(500);
    await clickZ(p, 0.5);
    s = await state(p);
    ok('重新开启原生后 0.5x 再次硬件生效', Math.abs(s.hw - 0.5) < 1e-6 && s.native === true, JSON.stringify(s));
    await p.close();
  }

  // ===== 3. 常见设备 min=1：0.5x 不误判为原生 =====
  console.log('\n[3] 原生 1~4x → 0.5x 降级数码');
  {
    const p = await open('std');
    await clickZ(p, 0.5);
    let s = await state(p);
    ok('min=1 设备 0.5x 不判原生', s.native === false && s.hw === 1 && s.draw === 0.5, JSON.stringify(s));
    ok('min=1 设备 0.5x 走数码广角预览', s.direct === false && s.zoom === 0.5, JSON.stringify(s));
    await clickZ(p, 2);
    s = await state(p);
    ok('2x 在硬件范围内仍走原生', s.native === true && Math.abs(s.hw - 2) < 1e-6 && s.direct === true, JSON.stringify(s));
    await clickZ(p, 0.5);
    s = await state(p);
    ok('原生 2x 切 0.5x 后硬件复位到 1 并降级数码', s.native === false && s.hw === 1 && s.draw === 0.5 && s.direct === false, JSON.stringify(s));
    await p.close();
  }

  ok('全程无页面异常', errors.length === 0, errors.join(' | '));
  await b.close();
  console.log('\n通过 ' + pass + ' / 失败 ' + fail);
  process.exit(fail ? 1 : 0);
})();
