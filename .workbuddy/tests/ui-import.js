// 相册选照片 → 照片预览页（带水印预览 + 重选/编辑/保存 + 返回相机）
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');
const zlib = require('zlib');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PAGE = 'file:///' + path.resolve(__dirname, '../../www/index.html').replace(/\\/g, '/');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  PASS  ' + name); }
  else { fail++; console.log('  FAIL  ' + name + (detail ? '  →  ' + detail : '')); }
}

// 生成纯色 PNG（纯色压缩后很小，4000px 也不占多少磁盘）
function makePng(file, w, h, r, g, b) {
  const crcT = new Int32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1); crcT[n] = c; }
  const crc = buf => { let c = -1; for (let i = 0; i < buf.length; i++) c = crcT[(c ^ buf[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const cr = Buffer.alloc(4); cr.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, cr]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; } }
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  fs.writeFileSync(file, png);
}

const GREEN = path.resolve(__dirname, 'imp_green.png');
const RED = path.resolve(__dirname, 'imp_red.png');
const BIG = path.resolve(__dirname, 'imp_big.png');
const BAD = path.resolve(__dirname, 'imp_bad.jpg');
makePng(GREEN, 800, 600, 0, 220, 0);
makePng(RED, 800, 600, 220, 0, 0);
makePng(BIG, 3600, 2400, 0, 120, 220);
fs.writeFileSync(BAD, 'this is not an image');

const FAKE = () => {
  // 假摄像头：纯蓝画面
  const cv = document.createElement('canvas'); cv.width = 640; cv.height = 480;
  const c = cv.getContext('2d');
  setInterval(() => { c.fillStyle = '#0000ff'; c.fillRect(0, 0, 640, 480); }, 80);
  const md = navigator.mediaDevices || {};
  md.getUserMedia = async () => cv.captureStream(25);
  md.enumerateDevices = async () => ([{ kind: 'videoinput', deviceId: 'a', label: 'Back' }]);
  Object.defineProperty(navigator, 'mediaDevices', { value: md, configurable: true });
  navigator.geolocation = { getCurrentPosition(f, e) { if (e) e({ code: 1 }); }, watchPosition() { return 0; }, clearWatch() { } };
  const realFetch = window.fetch.bind(window);
  window.fetch = (u, o) => {
    const s = String(u);
    if (/nominatim|bigdatacloud|open-meteo|restapi\.amap|amap\.com/.test(s)) return Promise.reject(new Error('blocked'));
    return realFetch(u, o);
  };
  window.__saved = [];
  window.__toasts = [];
  // 拦截画布文字绘制，用来确认预览页确实在画水印
  window.__ft = []; window.__ftOn = false;
  const origFT = CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText = function (t, x, y, m) {
    if (window.__ftOn) window.__ft.push(String(t));
    return origFT.apply(this, arguments);
  };
  window.NativeSaver = { requestCameraPermission: () => true, saveFile() { }, exitApp() { } };
  window.NativeLocal = {
    save(b64, name, gallery) {
      window.__saved.push({ name, gallery: !!gallery, len: (b64 || '').length });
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
};

(async () => {
  const b = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--allow-file-access-from-files', '--no-sandbox']
  });
  const errors = [];
  async function newPage(w, h, before) {
    const p = await b.newPage();
    await p.setViewport({ width: w || 400, height: h || 820, deviceScaleFactor: 2 });
    p.on('pageerror', e => errors.push(e.message));
    p.on('dialog', async d => { await d.accept(); });
    await p.evaluateOnNewDocument(FAKE);
    if (before) await p.evaluateOnNewDocument(before);
    await p.goto(PAGE, { waitUntil: 'load', timeout: 60000 });
    await sleep(900);
    return p;
  }
  const px = p => p.evaluate(() => {
    const cv = document.getElementById('canvas');
    const g = cv.getContext('2d');
    const d = g.getImageData(Math.floor(cv.width / 2), Math.floor(cv.height / 3), 1, 1).data;
    return { r: d[0], g: d[1], b: d[2], a: d[3], w: cv.width, h: cv.height };
  });
  const upload = async (p, file) => {
    const input = await p.$('#fileInput');
    await input.uploadFile(file);
    await sleep(1100);
  };
  const state = p => p.evaluate(() => ({
    importing: window.__zw.importPreview,
    tag: window.__zw.sourceTag,
    size: window.__zw.sourceSize,
    body: document.body.className,
    panelDisp: getComputedStyle(document.querySelector('.panel')).display,
    impDisp: getComputedStyle(document.getElementById('impView')).display,
    videoDisp: getComputedStyle(document.getElementById('view')).display,
    toast: (document.getElementById('toast') || {}).textContent || '',
    ch: document.getElementById('canvas').height
  }));

  // ===== 1. 选照片后进入预览页，照片 + 水印可见 =====
  console.log('\n[1] 选照片 → 预览页');
  {
    const p = await newPage();
    const before = await state(p);
    ok('启动后相机取景就绪', await p.evaluate(() => window.__zw.camReady));
    ok('取景时摄像头视频层可见', before.videoDisp === 'block' && before.importing === false, JSON.stringify(before));
    await p.evaluate(() => { window.__ft = []; window.__ftOn = true; });
    await upload(p, GREEN);
    const s = await state(p);
    ok('进入照片预览页', s.importing === true, JSON.stringify(s));
    ok('预览页可见', s.impDisp === 'block', s.impDisp);
    ok('拍摄台隐藏（整屏预览）', s.panelDisp === 'none', s.panelDisp);
    ok('预览页标题「照片预览」', await p.$eval('.imp-title', el => el.textContent.trim()) === '照片预览');
    ok('保存按钮可见', await p.$eval('#impSave', el => { const r = el.getBoundingClientRect(); return r.width > 80 && r.height >= 42; }));
    ok('重选 / 编辑 / 返回按钮都在', await p.evaluate(() => ['impRetake', 'impEdit', 'impClose'].every(id => { const r = document.getElementById(id).getBoundingClientRect(); return r.width > 0 && r.height > 0; })));
    const after = await px(p);
    ok('画布显示所选照片（绿色）', after.g > 180 && after.r < 40 && after.b < 40, JSON.stringify(after));
    ok('相机画面已隐藏', s.videoDisp === 'none', s.videoDisp);
    ok('预览画布铺满整屏（高度变大）', after.h > before.ch, before.ch + ' → ' + after.h);
    ok('预览页有水印文字绘制', await p.evaluate(() => window.__ft.length > 0), JSON.stringify(await p.evaluate(() => window.__ft.slice(0, 4))));
    ok('水印文字含时间/日期', await p.evaluate(() => window.__ft.some(t => /\d{1,2}:\d{2}/.test(t))));
    ok('照片尺寸写入副标题', /800 × 600/.test(await p.$eval('#impSub', el => el.textContent)));
    await p.screenshot({ path: path.resolve(__dirname, 'shot-import-preview.png') });
    await p.close();
  }

  // ===== 2. 保存水印照片：出图保存并自动回到相机 =====
  console.log('\n[2] 保存 → 出图 + 回相机');
  {
    const p = await newPage();
    await upload(p, GREEN);
    await p.click('#impSave');
    await sleep(1600);
    const s = await state(p);
    const saved = await p.evaluate(() => window.__saved);
    ok('已生成本机成片', saved.length === 1 && /\.jpg$/.test(saved[0].name), JSON.stringify(saved));
    ok('成片是带内容的 JPEG base64', saved.length === 1 && saved[0].len > 3000, saved[0] && String(saved[0].len));
    ok('保存后退出预览页', s.importing === false, JSON.stringify(s));
    ok('拍摄台恢复显示', s.panelDisp !== 'none', s.panelDisp);
    ok('相机恢复取景', await p.evaluate(async () => { await new Promise(r => setTimeout(r, 500)); return window.__zw.camReady; }));
    ok('保存后不再弹已存本机提示', !/已存本机/.test(await p.$eval('#toast', el => el.textContent) || ''), await p.$eval('#toast', el => el.textContent));
    await p.close();
  }

  // ===== 3. 重选：预览页内换一张 =====
  console.log('\n[3] 重选照片');
  {
    const p = await newPage();
    await upload(p, GREEN);
    await upload(p, RED);
    const s = await state(p);
    const a = await px(p);
    ok('重选后仍在预览页', s.importing === true && s.impDisp === 'block', JSON.stringify(s));
    ok('预览画面换成新照片（红色）', a.r > 180 && a.g < 40, JSON.stringify(a));
    ok('没有误保存', (await p.evaluate(() => window.__saved.length)) === 0);
    await p.close();
  }

  // ===== 4. 返回 / 返回键：退出预览回相机 =====
  console.log('\n[4] 返回相机');
  {
    const p = await newPage();
    await upload(p, GREEN);
    await p.click('#impClose');
    await sleep(900);
    let s = await state(p);
    ok('点 ✕ 退出预览页', s.importing === false && s.panelDisp !== 'none', JSON.stringify(s));
    ok('✕ 返回不误保存', (await p.evaluate(() => window.__saved.length)) === 0);
    ok('相机重新就绪', await p.evaluate(() => window.__zw.camReady));

    // 返回键
    await upload(p, GREEN);
    ok('再次进入预览页', await p.evaluate(() => window.__zw.importPreview));
    const r = await p.evaluate(() => window.__zwBack());
    await sleep(700);
    s = await state(p);
    ok('返回键先退回相机而不是退出 App', r === '1' && s.importing === false, r + ' / ' + JSON.stringify(s));

    // 编辑面板优先于预览页
    await upload(p, GREEN);
    await p.click('#impEdit');
    await sleep(250);
    ok('预览页可打开编辑面板', await p.$eval('#editSheet', el => el.classList.contains('open')));
    const r1 = await p.evaluate(() => window.__zwBack());
    await sleep(200);
    ok('返回键先关编辑面板', r1 === '1' && await p.$eval('#editSheet', el => !el.classList.contains('open')) && await p.evaluate(() => window.__zw.importPreview));
    const r2 = await p.evaluate(() => window.__zwBack());
    await sleep(300);
    ok('再按返回键退出预览', r2 === '1' && !(await p.evaluate(() => window.__zw.importPreview)));
    await p.close();
  }

  // ===== 5. 超大照片自动缩放（避免 WebView 每帧绘整张原图卡死） =====
  console.log('\n[5] 大图缩放与兼容');
  {
    const p = await newPage();
    await upload(p, BIG);
    const s = await state(p);
    ok('3600×2400 原图进入预览页', s.importing === true, JSON.stringify(s));
    ok('预览源缩到最长边 ≤ 2560', s.size && Math.max(s.size.w, s.size.h) <= 2560 && Math.max(s.size.w, s.size.h) >= 2400, JSON.stringify(s.size));
    ok('缩放保持比例（3:2）', s.size && Math.abs(s.size.w / s.size.h - 1.5) < 0.02, JSON.stringify(s.size));
    ok('副标题显示缩放后的尺寸', /×/.test(await p.$eval('#impSub', el => el.textContent)));
    const a = await px(p);
    ok('大图预览画面正常显示（蓝色）', a.b > 150 && a.r < 60, JSON.stringify(a));
    await p.click('#impSave');
    await sleep(1500);
    ok('大图也能正常保存', (await p.evaluate(() => window.__saved.length)) === 1);
    await p.close();
  }

  // ===== 6. createImageBitmap 不可用时退回 <img> 解码 =====
  console.log('\n[6] 兼容与容错');
  {
    const p = await newPage(400, 820, () => { try { Object.defineProperty(window, 'createImageBitmap', { value: undefined, configurable: true }); } catch (e) { } });
    await upload(p, GREEN);
    const s = await state(p);
    ok('无 createImageBitmap 也能进预览', s.importing === true && s.tag === 'IMG', JSON.stringify(s));
    ok('无 createImageBitmap 画面正常显示', (await px(p)).g > 180);
    await p.close();
  }
  {
    const p = await newPage();
    await upload(p, GREEN);
    await upload(p, BAD);   // 不是图片
    const s = await state(p);
    ok('坏文件不崩溃、保留原预览', s.importing === true && (await px(p)).g > 180, JSON.stringify(s));
    ok('坏文件给出失败提示', /图片加载失败/.test(await p.$eval('#toast', el => el.textContent) || ''), await p.$eval('#toast', el => el.textContent));
    ok('坏文件没有误保存', (await p.evaluate(() => window.__saved.length)) === 0);
    await p.close();
  }
  {
    // 同一张照片连选两次：input.value 被清空，change 必须再次触发
    const p = await newPage();
    await upload(p, GREEN);
    await p.click('#impClose');
    await sleep(800);
    await upload(p, GREEN);
    ok('同一张照片可重复选择进入预览', await p.evaluate(() => window.__zw.importPreview));
    await p.close();
  }

  // ===== 7. 小屏（320 宽）预览页按钮不溢出 =====
  console.log('\n[7] 小屏适配');
  {
    const p = await newPage(320, 568);
    await upload(p, GREEN);
    const fit = await p.evaluate(() => {
      const vw = window.innerWidth;
      const ids = ['impRetake', 'impEdit', 'impSave', 'impClose'];
      return ids.map(id => { const r = document.getElementById(id).getBoundingClientRect(); return { id, l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width }; });
    });
    ok('预览页按钮都在视口内', fit.every(x => x.l >= 0 && x.r <= 320 + 0.6 && x.w > 30), JSON.stringify(fit));
    const sw = fit.find(x => x.id === 'impSave');
    ok('保存按钮宽度足够（≥110px）', sw && sw.w >= 110, JSON.stringify(sw));
    ok('标题不挤占关闭按钮', await p.evaluate(() => { const a = document.getElementById('impClose').getBoundingClientRect(); const t = document.querySelector('.imp-title').getBoundingClientRect(); return t.left >= a.right; }));
    await p.screenshot({ path: path.resolve(__dirname, 'shot-import-small.png') });
    await p.close();
  }

  ok('全程无页面异常', errors.length === 0, errors.join(' | '));
  [GREEN, RED, BIG, BAD].forEach(f => { try { fs.unlinkSync(f); } catch (e) { } });
  await b.close();
  console.log('\n通过 ' + pass + ' / 失败 ' + fail);
  process.exit(fail ? 1 : 0);
})();
