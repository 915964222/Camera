// 美颜完善专项：照片编辑美颜（预设/精调/双向同步/重置）、静态照片预览真实美颜 + 对比原图、
// 导入照片保存成片确实变亮、视频只开美白/红润也生效
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');
const zlib = require('zlib');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PAGE = 'file:///' + path.resolve(__dirname, '../../www/index.html').replace(/\\/g, '/');
const SHOT = path.resolve(__dirname, 'shot-beauty-edit.png');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  PASS  ' + name); }
  else { fail++; console.log('  FAIL  ' + name + (detail ? '  →  ' + detail : '')); }
}

// 生成一张「人脸」测试图：蓝色背景 + 肤色脸区 + 皮肤噪声 + 深色眼睛/红唇
function makeFacePng(file, w, h) {
  w = w || 800; h = h || 600;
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
  let seed = 7; const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      let r = 43, g = 95, b = 143;
      if (x >= 200 && x < 600 && y >= 80 && y < 520) { r = 217; g = 160; b = 122; }
      if (x >= 210 && x < 590 && y >= 90 && y < 510) { const d = rnd() > .5 ? 14 : -14; r += d; g += d; b += d; }
      if (((x >= 300 && x < 360) || (x >= 480 && x < 540)) && y >= 235 && y < 265) { r = 42; g = 26; b = 20; }
      if (x >= 380 && x < 500 && y >= 415 && y < 440) { r = 164; g = 23; b = 42; }
      const o = y * (w * 3 + 1) + 1 + x * 3;
      raw[o] = Math.max(0, Math.min(255, r));
      raw[o + 1] = Math.max(0, Math.min(255, g));
      raw[o + 2] = Math.max(0, Math.min(255, b));
    }
  }
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  fs.writeFileSync(file, png);
}
const FACE = path.resolve(__dirname, 'imp_face.png');
makeFacePng(FACE);

const FAKE = () => {
  const cv = document.createElement('canvas'); cv.width = 1280; cv.height = 720;
  const c = cv.getContext('2d');
  const draw = () => {
    c.fillStyle = '#2b5f8f'; c.fillRect(0, 0, 1280, 720);
    c.fillStyle = '#d9a07a'; c.fillRect(340, 110, 600, 540);
    c.fillStyle = '#2a1a14'; c.fillRect(450, 280, 120, 34); c.fillRect(710, 280, 120, 34);
  };
  draw(); setInterval(draw, 150);
  const md = navigator.mediaDevices || {};
  md.getUserMedia = async () => cv.captureStream(20);
  md.enumerateDevices = async () => [{ kind: 'videoinput', deviceId: 'a', label: 'Back' }];
  Object.defineProperty(navigator, 'mediaDevices', { value: md, configurable: true });
  navigator.geolocation = { getCurrentPosition(f, e) { if (e) e({ code: 1 }); }, watchPosition() { return 0; }, clearWatch() { } };
  const realFetch = window.fetch.bind(window);
  window.fetch = (u, o) => {
    const s = String(u);
    if (/nominatim|bigdatacloud|open-meteo|restapi\.amap|amap\.com/.test(s)) return Promise.reject(new Error('blocked'));
    return realFetch(u, o);
  };
  window.__saved = [];
  window.NativeSaver = { requestCameraPermission: () => true, saveFile() { }, exitApp() { } };
  window.NativeLocal = {
    save(b64, name, gallery) {
      window.__saved.push({ name, gallery: !!gallery, b64: b64 || '' });
      setTimeout(() => { try { window.__localEvent({ t: 'saved', ok: true, name, size: 123456, time: Date.now(), gallery: !!gallery }); } catch (e) { } }, 8);
    },
    list() { setTimeout(() => { try { window.__localEvent({ t: 'list', ok: true, items: [], total: 0 }); } catch (e) { } }, 10); },
    thumb() { }, read() { }, delete() { }, export() { }, clear() { }, stats() { }
  };
  window.NativeCloud = {
    httpGet() { return false; }, setConfig() { }, enqueue() { }, pending: () => 0, retryNow() { }, test() { },
    session: () => JSON.stringify({ ok: false }), logout() { }, list() { }, thumb() { }, deleteObject() { }, photoUrl() { },
    queueDetail() { }, dropItem() { }, retryItem() { }, changePassword() { }, setRecovery() { }, resetPassword() { },
    accountInfo() { }, saveCloud() { }, recStart() { }, recChunk() { }, recFinish() { }
  };
  window.NativeBeauty = {
    detectFace() { return JSON.stringify({ ok: true, cx: .5, cy: .42, eyeDist: .2, conf: .95, count: 1 }); }
  };
};

(async () => {
  const b = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--allow-file-access-from-files', '--no-sandbox']
  });
  const errors = [];
  async function newPage(w, h) {
    const p = await b.newPage();
    await p.setViewport({ width: w || 400, height: h || 820, deviceScaleFactor: 2 });
    p.on('pageerror', e => { errors.push(e.message); console.log('  PAGEERROR ' + e.message); });
    await p.evaluateOnNewDocument(FAKE);
    await p.goto(PAGE, { waitUntil: 'load', timeout: 60000 });
    await sleep(900);
    return p;
  }
  const upload = async (p, file) => {
    const input = await p.$('#fileInput');
    await input.uploadFile(file);
    await sleep(1200);
  };
  // 画布上皮肤取样（源图 800x600 里 x≈240..280,y≈120..150 的皮肤区）平均亮度与噪声
  const skinStat = p => p.evaluate(() => {
    const cv = document.getElementById('canvas');
    const g = cv.getContext('2d');
    const cw = cv.width, ch = cv.height;
    // 与 drawEdited cover 一致：800x600 铺满 cw x ch，源图中心对齐
    const s = Math.max(cw / 800, ch / 600);
    const ox = (cw - 800 * s) / 2, oy = (ch - 600 * s) / 2;
    const x0 = Math.round(ox + 240 * s), y0 = Math.round(oy + 120 * s);
    const w = Math.max(6, Math.round(30 * s)), h = Math.max(6, Math.round(30 * s));
    const d = g.getImageData(x0, y0, w, h).data;
    let r = 0, gg = 0, bb = 0, n = 0; const lums = [];
    for (let i = 0; i < d.length; i += 4) {
      r += d[i]; gg += d[i + 1]; bb += d[i + 2]; n++;
      lums.push(d[i] * .299 + d[i + 1] * .587 + d[i + 2] * .114);
    }
    const m = lums.reduce((a, v) => a + v, 0) / lums.length;
    const sd = Math.sqrt(lums.reduce((a, v) => a + (v - m) * (v - m), 0) / lums.length);
    return { r: Math.round(r / n), g: Math.round(gg / n), b: Math.round(bb / n), lum: Math.round(m * 10) / 10, noise: Math.round(sd * 10) / 10, w: cw, h: ch };
  });

  // ===== 1. 编辑面板美颜 UI =====
  console.log('\n[1] 照片编辑面板美颜 UI');
  {
    const p = await newPage();
    await p.evaluate(() => window.__zw.openEditSheet());
    await sleep(300);
    const ui = await p.evaluate(() => ({
      open: document.getElementById('editSheet').classList.contains('open'),
      seg: document.querySelectorAll('#editBeautySeg button').length,
      segText: Array.from(document.querySelectorAll('#editBeautySeg button')).map(x => x.textContent),
      panelOpen: document.getElementById('editBeautyPanel').classList.contains('open'),
      sliders: ['ebSmooth', 'ebWhite', 'ebRosy', 'ebSpot', 'ebSlim', 'ebSmall', 'ebEye', 'ebNose', 'ebBright'].filter(id => !!document.getElementById(id)).length,
      groups: Array.from(document.querySelectorAll('#editBeautyPanel .progt')).map(x => x.textContent),
      proVisible: getComputedStyle(document.getElementById('editBeautyPanel')).display
    }));
    ok('编辑面板已打开且新增美颜区块', ui.open && ui.seg === 4, JSON.stringify(ui));
    ok('美颜预设四档：关闭/自然/清透/精致', ui.segText.join('/') === '关闭/自然/清透/精致', ui.segText.join('/'));
    ok('精调面板默认收起', ui.panelOpen === false && ui.proVisible === 'none', ui.proVisible);
    ok('精调面板包含九个滑块（肤质/脸型/五官）', ui.sliders === 9 && ui.groups.join('/') === '肤质/脸型/五官', 'sliders=' + ui.sliders + ' groups=' + ui.groups.join('/'));
    await p.click('#editBeautyPro');
    await sleep(200);
    ok('点击「精调」展开滑块面板', await p.evaluate(() => document.getElementById('editBeautyPanel').classList.contains('open') && document.getElementById('editBeautyPro').classList.contains('on')));
    // 截图（360 宽小屏验证布局不溢出）
    await p.setViewport({ width: 360, height: 740, deviceScaleFactor: 2 });
    await sleep(350);
    const fit = await p.evaluate(() => {
      const sheet = document.querySelector('#editSheet .sheetbody');
      const r = sheet.getBoundingClientRect();
      const rows = Array.from(document.querySelectorAll('#editBeautyPanel .prow'));
      const last = rows[rows.length - 1].getBoundingClientRect();
      return { sw: sheet.scrollWidth, cw: sheet.clientWidth, rowW: rows[0].getBoundingClientRect().width, panelDisp: getComputedStyle(document.getElementById('editBeautyPanel')).display, lastVisibleInSheet: last.bottom <= sheet.getBoundingClientRect().bottom + 400, sh: r.height };
    });
    ok('360 宽下美颜面板不横向溢出', fit.sw <= fit.cw + 1 && fit.rowW > 150 && fit.panelDisp === 'block', JSON.stringify(fit));
    await p.screenshot({ path: SHOT });
    await p.close();
  }

  // ===== 2. 预设/滑块双向同步 + 重置 =====
  console.log('\n[2] 双向同步与重置');
  {
    const p = await newPage();
    await p.evaluate(() => window.__zw.openEditSheet());
    await sleep(250);
    await p.click('#editBeautySeg button[data-b="3"]');
    await sleep(350);
    const syn = await p.evaluate(() => {
      const cfg = JSON.parse(localStorage.getItem('zhuangwei_watermark_config') || '{}');
      return {
        b: window.__zw.beauty, preset: window.__zw.beautyPreset,
        ebSmooth: document.getElementById('ebSmooth').value, ebSlimVal: document.getElementById('ebSlimVal').textContent,
        editSel: document.querySelectorAll('#editBeautySeg button.sel').length,
        editSelIdx: Number((document.querySelector('#editBeautySeg button.sel') || {}).dataset && document.querySelector('#editBeautySeg button.sel').dataset.b),
        camSelIdx: Number((document.querySelector('#beautySeg button.sel') || {}).dataset && document.querySelector('#beautySeg button.sel').dataset.b),
        camSmooth: document.getElementById('bvSmooth').value,
        saved: cfg.beauty || null
      };
    });
    ok('编辑面板选精致写入九维参数', syn.preset === 3 && syn.b.smooth === 68 && syn.b.eye === 42 && syn.b.slim === 36 && syn.b.spot === 62 && syn.b.small === 24 && syn.b.nose === 22 && syn.b.bright === 50, JSON.stringify(syn.b));
    ok('编辑面板滑块同步到精致数值', syn.ebSmooth === '68' && syn.ebSlimVal === '36', syn.ebSmooth + '/' + syn.ebSlimVal);
    ok('镜头功能面板同步选中精致', syn.camSelIdx === 3 && syn.camSmooth === '68', 'cam=' + syn.camSelIdx + '/' + syn.camSmooth);
    ok('编辑面板预设选中态唯一', syn.editSel === 1 && syn.editSelIdx === 3, syn.editSel + '/' + syn.editSelIdx);
    ok('美颜参数写入配置', !!syn.saved && syn.saved.smooth === 68 && syn.saved.rosy === 38 && syn.saved.bright === 50, JSON.stringify(syn.saved));

    await p.evaluate(() => {
      const el = document.getElementById('ebWhite'); el.value = 44;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await sleep(250);
    const custom = await p.evaluate(() => ({
      b: window.__zw.beauty, preset: window.__zw.beautyPreset,
      val: document.getElementById('ebWhiteVal').textContent,
      camWhite: document.getElementById('bvWhite').value,
      sel: document.querySelectorAll('#editBeautySeg button.sel').length + document.querySelectorAll('#beautySeg button.sel').length
    }));
    ok('编辑面板拖滑块只改该项并变成自定义', custom.b.white === 44 && custom.preset === -1 && custom.val === '44', JSON.stringify(custom));
    ok('滑块数值同步回镜头面板', custom.camWhite === '44' && custom.sel === 0, 'cam=' + custom.camWhite + ' sel=' + custom.sel);

    await p.click('#editBeautyPro');
    await sleep(200);
    await p.click('#editBeautyReset');
    await sleep(300);
    const rst = await p.evaluate(() => ({
      b: window.__zw.beauty, preset: window.__zw.beautyPreset,
      vals: ['ebSmooth', 'ebWhite', 'ebRosy', 'ebSpot', 'ebSlim', 'ebSmall', 'ebEye', 'ebNose', 'ebBright'].map(id => document.getElementById(id).value).join(','),
      camSel: document.querySelector('#beautySeg button.sel').dataset.b,
      editSel: document.querySelector('#editBeautySeg button.sel').dataset.b
    }));
    ok('编辑面板「重置」清空美颜并同步两处 UI', rst.preset === 0 && Object.values(rst.b).every(v => v === 0) && rst.vals === '0,0,0,0,0,0,0,0,0' && rst.camSel === '0' && rst.editSel === '0', JSON.stringify(rst));
    await p.close();
  }

  // ===== 3. 相册导入静态照片：预览真实美颜 + 对比原图 =====
  console.log('\n[3] 导入照片预览真实美颜 + 对比');
  {
    const p = await newPage();
    await upload(p, FACE);
    await sleep(500);
    const st0 = await skinStat(p);
    ok('导入后人脸照片显示在预览画布', st0.w > 200 && st0.lum > 100, JSON.stringify(st0));
    await p.evaluate(() => window.__zw.openEditSheet());
    await sleep(200);
    await p.click('#editBeautySeg button[data-b="3"]');
    await sleep(650);
    const st1 = await skinStat(p);
    ok('静态照片预览走真实美颜：肤色明显变亮', st1.lum > st0.lum + 4, `${st0.lum} → ${st1.lum}`);
    ok('静态照片预览：红润使 R 相对 G/B 提升', (st1.r - st1.g) > (st0.r - st0.g), JSON.stringify({ a: st0, b: st1 }));
    ok('静态照片预览：磨皮降低皮肤高频噪声', st1.noise < st0.noise, `噪声 ${st0.noise} → ${st1.noise}`);
    ok('静态照片预览确实走了人脸定位/形变管线', await p.evaluate(() => window.__zw.beautyWarps > 0));

    // 对比原图：临时关掉美颜 → 回到原图亮度；恢复后重新变亮
    await p.evaluate(() => window.__zw.setCompare(true));
    await sleep(250);
    const stC = await skinStat(p);
    ok('对比原图：肤色回到未美颜水平', Math.abs(stC.lum - st0.lum) <= 3, `${stC.lum} vs 原图 ${st0.lum}`);
    await p.evaluate(() => window.__zw.setCompare(false));
    await sleep(350);
    const st2 = await skinStat(p);
    ok('松开对比：美颜效果恢复', st2.lum > st0.lum + 4, `${st2.lum}`);
    await p.close();
  }

  // ===== 4. 导入照片保存成片：美颜确实进入输出 =====
  console.log('\n[4] 导入照片保存成片带美颜');
  {
    const analyzeSaved = p => p.evaluate(async () => {
      const arr = window.__saved || [];
      if (!arr.length) return null;
      const raw = arr[arr.length - 1].b64 || '';
      const b64 = raw.indexOf(';base64,') >= 0 ? raw.substring(raw.indexOf(';base64,') + 8) : raw;
      const bin = atob(b64); const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([u8], { type: 'image/jpeg' }));
      const im = new Image(); im.src = url;
      await new Promise((res, rej) => { im.onload = res; im.onerror = rej; });
      const cv = document.createElement('canvas'); cv.width = im.naturalWidth; cv.height = im.naturalHeight;
      const c = cv.getContext('2d'); c.drawImage(im, 0, 0);
      URL.revokeObjectURL(url);
      // 成片为源图 cover 铺满画布（800x600 -> w x h），取脸部上方纯皮肤区
      const s = Math.max(cv.width / 800, cv.height / 600);
      const ox = (cv.width - 800 * s) / 2, oy = (cv.height - 600 * s) / 2;
      const x0 = Math.round(ox + 240 * s), y0 = Math.round(oy + 120 * s);
      const w = Math.max(6, Math.round(36 * s)), h = Math.max(6, Math.round(36 * s));
      const d = c.getImageData(x0, y0, w, h).data;
      let r = 0, g = 0, b = 0, n = 0;
      for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
      return { w: cv.width, h: cv.height, r: Math.round(r / n), g: Math.round(g / n), b: Math.round(b / n), lum: Math.round((r * .299 + g * .587 + b * .114) / n * 10) / 10 };
    });
    // 关闭美颜保存一张（清掉前面用例留在 localStorage 里的美颜参数）
    const pA = await newPage();
    await pA.evaluate(() => { window.__zw.setBeautyPreset(0); window.__zw.saveConfig(); });
    await upload(pA, FACE);
    await pA.click('#impSave');
    await sleep(1900);
    const outA = await analyzeSaved(pA);
    await pA.close();
    // 重度美颜保存一张
    const pB = await newPage();
    await upload(pB, FACE);
    await pB.evaluate(() => window.__zw.openEditSheet());
    await sleep(200);
    await pB.click('#editBeautySeg button[data-b="3"]');
    await sleep(500);
    const wpBefore = await pB.evaluate(() => window.__zw.beautyWarps);
    await pB.click('#editOk');
    await sleep(250);
    await pB.click('#impSave');
    await sleep(2100);
    const outB = await analyzeSaved(pB);
    const wpAfter = await pB.evaluate(() => window.__zw.beautyWarps);
    const savedB = await pB.evaluate(() => window.__saved.length);
    const leftPreview = await pB.evaluate(() => window.__zw.importPreview);
    await pB.close();
    ok('关闭美颜时导出成功', !!outA && outA.w > 200, JSON.stringify(outA));
    ok('重度美颜时导出成功并回到相机', !!outB && savedB >= 1 && leftPreview === false, JSON.stringify({ outB, savedB, leftPreview }));
    ok('美颜成片肤色确实更亮（R/G/B 提亮 + 红润）', outB && outA && outB.lum > outA.lum + 4 && (outB.r - outB.g) > (outA.r - outA.g), JSON.stringify({ A: outA, B: outB }));
    ok('保存成片时执行了大眼/瘦脸形变', wpAfter > wpBefore, `${wpBefore} → ${wpAfter}`);
  }

  // ===== 5. 按住「对比」按钮（取景直通 CSS 关闭/恢复） =====
  console.log('\n[5] 按住对比原图按钮');
  {
    const p = await newPage(360, 740);
    await p.evaluate(() => window.__zw.setBeauty({ smooth: 60, white: 50, rosy: 35, eye: 0, slim: 0 }));
    await p.click('#btnFunc');
    await sleep(400);
    const head = await p.evaluate(() => {
      const sheet = document.getElementById('funcSheet').getBoundingClientRect();
      const cmp = document.getElementById('btnCompare').getBoundingClientRect();
      const done = document.getElementById('funcClose').getBoundingClientRect();
      const title = document.querySelector('.fsheet-head .ftitle').getBoundingClientRect();
      return { sw: sheet.width, cmpRight: cmp.right, doneRight: done.right, cmpW: cmp.width, titleRight: title.right, cmpLeft: cmp.left, gap: Math.round(cmp.left - title.right) };
    });
    ok('360 宽功能面板：按住对比 + 完成 不溢出且不挤压标题', head.cmpW >= 56 && head.cmpRight < head.doneRight && head.doneRight <= head.sw && head.gap >= 8, JSON.stringify(head));
    const f0 = await p.evaluate(() => document.getElementById('view').style.filter);
    ok('取景美颜滤镜已生效', /brightness/.test(f0) && /blur\(/.test(f0), f0);
    await p.evaluate(() => {
      const el = document.getElementById('btnCompare');
      el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    });
    await sleep(300);
    const down = await p.evaluate(() => ({ on: window.__zw.compareOn, filter: document.getElementById('view').style.filter, cls: document.getElementById('btnCompare').className }));
    ok('按下对比：关闭滤镜与柔焦', down.on === true && (down.filter === 'none' || down.filter === ''), JSON.stringify(down));
    ok('按下对比：按钮高亮', /on/.test(down.cls), down.cls);
    await p.evaluate(() => {
      const el = document.getElementById('btnCompare');
      el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    });
    await sleep(300);
    const up = await p.evaluate(() => ({ on: window.__zw.compareOn, filter: document.getElementById('view').style.filter }));
    ok('松开对比：美颜滤镜恢复', up.on === false && /brightness/.test(up.filter) && /blur\(/.test(up.filter), JSON.stringify(up));
    // 面板关闭时自动复位
    await p.evaluate(() => document.getElementById('btnCompare').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
    await p.click('#funcClose');
    await sleep(250);
    ok('关闭功能面板后对比状态自动复位', await p.evaluate(() => window.__zw.compareOn === false));
    await p.close();
  }

  // ===== 6. 视频只开美白/红润（不磨皮）也生效 =====
  console.log('\n[6] 视频只开美白/红润');
  {
    const p = await newPage();
    await p.click('.modeswitch button[data-m="video"]');
    await sleep(900);
    await p.evaluate(() => window.__zw.setBeauty({ smooth: 0, white: 60, rosy: 45, eye: 0, slim: 0 }));
    const t0 = await p.evaluate(() => window.__zw.vidBeautyTint);
    const s0 = await p.evaluate(() => window.__saved.length);
    await p.evaluate(() => window.__zw.startRecord());
    await sleep(3000);
    await p.evaluate(() => window.__zw.stopRecord());
    await sleep(2600);
    const after = await p.evaluate(() => ({ tint: window.__zw.vidBeautyTint, saved: window.__saved.length }));
    ok('仅美白/红润时视频逐帧叠加肤色提亮层', after.tint > t0 + 5, `tint ${t0} → ${after.tint}`);
    ok('仅美白/红润时视频录制正常出片', after.saved > s0, 'saved=' + after.saved);
    await p.close();
  }

  // ===== 7. 美图秀秀式进阶：祛斑 / 亮眼 / 瘦鼻 / 小脸 =====
  console.log('\n[7] 祛斑 · 亮眼 · 瘦鼻 · 小脸');
  {
    const p = await newPage();
    const r = await p.evaluate(() => {
      const lum = a => Math.round((a[0] * .299 + a[1] * .587 + a[2] * .114) * 10) / 10;
      const px = (cv, x, y) => Array.from(cv.getContext('2d').getImageData(x, y, 1, 1).data);
      // 祛斑：皮肤底 + 深色痘印点，只开 spot 应淡化痘印、正常皮肤不变
      const mk = () => {
        const cv = document.createElement('canvas'); cv.width = 600; cv.height = 400;
        const c = cv.getContext('2d');
        c.fillStyle = 'rgb(40,90,150)'; c.fillRect(0, 0, 600, 400);
        c.fillStyle = 'rgb(214,158,120)'; c.fillRect(120, 60, 360, 280);
        c.fillStyle = 'rgb(150,95,70)';
        [[200, 140], [260, 160], [320, 130], [380, 180], [300, 220]].forEach(pt => { c.beginPath(); c.arc(pt[0], pt[1], 5, 0, Math.PI * 2); c.fill(); });
        return cv;
      };
      const s0 = mk(), s1 = mk();
      window.__zw.setBeauty({ smooth: 0, white: 0, rosy: 0, spot: 0, eye: 0, slim: 0, small: 0, nose: 0, bright: 0 });
      window.__zw.beautifyCanvas(s0, 600, 400);
      window.__zw.setBeauty({ smooth: 0, white: 0, rosy: 0, spot: 85, eye: 0, slim: 0, small: 0, nose: 0, bright: 0 });
      window.__zw.beautifyCanvas(s1, 600, 400);
      const spot0 = lum(px(s0, 260, 160)), spot1 = lum(px(s1, 260, 160));
      const skin0 = lum(px(s0, 200, 260)), skin1 = lum(px(s1, 200, 260));

      // 亮眼：geo 双眼在 (240,168)/(360,168)，只开 bright 眼白变亮，背景不变
      const e0 = document.createElement('canvas'); e0.width = 600; e0.height = 400;
      const ec0 = e0.getContext('2d'); ec0.fillStyle = 'rgb(40,90,150)'; ec0.fillRect(0, 0, 600, 400);
      ec0.fillStyle = 'rgb(220,220,220)'; ec0.beginPath(); ec0.arc(240, 168, 16, 0, Math.PI * 2); ec0.fill();
      ec0.fillStyle = 'rgb(60,40,30)'; ec0.beginPath(); ec0.arc(240, 168, 6, 0, Math.PI * 2); ec0.fill();
      const e1 = document.createElement('canvas'); e1.width = 600; e1.height = 400; e1.getContext('2d').drawImage(e0, 0, 0);
      const geo = { cx: .5, cy: .42, eyeDist: .2, conf: .95 };
      window.__zw.setBeauty({ smooth: 0, white: 0, rosy: 0, spot: 0, eye: 0, slim: 0, small: 0, nose: 0, bright: 0 });
      window.__zw.beautifyCanvas(e0, 600, 400, geo);
      window.__zw.setBeauty({ smooth: 0, white: 0, rosy: 0, spot: 0, eye: 0, slim: 0, small: 0, nose: 0, bright: 80 });
      window.__zw.beautifyCanvas(e1, 600, 400, geo);
      const eye0 = lum(px(e0, 240, 156)), eye1 = lum(px(e1, 240, 156));
      const far0 = lum(px(e0, 520, 340)), far1 = lum(px(e1, 520, 340));

      // 瘦鼻 / 小脸：形变区像素搬移，远处背景不受影响
      const w = 400, h = 400;
      const base = document.createElement('canvas'); base.width = w; base.height = h;
      const bc = base.getContext('2d', { willReadFrequently: true });
      bc.fillStyle = '#204080'; bc.fillRect(0, 0, w, h);
      bc.fillStyle = '#d9a07a'; bc.fillRect(100, 60, 200, 240);
      const g2 = { cx: .5, cy: .42, eyeDist: .2, conf: .9 };   // ed=80, cx=200, cy=168
      bc.fillStyle = '#ffcc00'; bc.fillRect(210, 220, 10, 10);  // 鼻梁旁亮块
      bc.fillStyle = '#00ff88'; bc.fillRect(110, 225, 12, 12);  // 脸左缘亮块
      const noseOut = window.__zw.warpFace(base, w, h, g2, 0, 0, { nose: 90 });
      const smallOut = window.__zw.warpFace(base, w, h, g2, 0, 0, { small: 90 });
      const diffCount = (a, b, box) => {
        const ad = a.getContext('2d').getImageData(0, 0, w, h).data, bd = b.getContext('2d').getImageData(0, 0, w, h).data;
        let n = 0;
        for (let y = box[1]; y < box[3]; y += 2) for (let x = box[0]; x < box[2]; x += 2) {
          const i = (y * w + x) * 4;
          if (Math.abs(ad[i] - bd[i]) + Math.abs(ad[i + 1] - bd[i + 1]) + Math.abs(ad[i + 2] - bd[i + 2]) > 20) n++;
        }
        return n;
      };
      return {
        spot0, spot1, skin0, skin1, eye0, eye1, far0, far1,
        noseChanged: diffCount(base, noseOut, [160, 180, 240, 280]),
        noseFar: diffCount(base, noseOut, [0, 340, 120, 400]) + diffCount(base, noseOut, [300, 340, 400, 400]),
        smallChanged: diffCount(base, smallOut, [80, 60, 320, 320]),
        smallFar: diffCount(base, smallOut, [0, 350, 60, 400]),
        sameNoOpt: window.__zw.warpFace(base, w, h, g2, 0, 0, {}) === base
      };
    });
    ok('祛斑：痘印明显被淡化提亮', r.spot1 > r.spot0 + 6, `痘印 ${r.spot0} → ${r.spot1}`);
    ok('祛斑：正常皮肤不被误伤', Math.abs(r.skin1 - r.skin0) <= 2, `${r.skin0} → ${r.skin1}`);
    ok('亮眼：眼周变亮（眼神光/眼白）', r.eye1 > r.eye0 + 3, `${r.eye0} → ${r.eye1}`);
    ok('亮眼：远离眼睛的区域不受影响', Math.abs(r.far1 - r.far0) <= 1, `${r.far0} → ${r.far1}`);
    ok('瘦鼻：鼻梁区域像素被横向收拢', r.noseChanged > 5, 'changed=' + r.noseChanged);
    ok('瘦鼻：面部远处/背景不受影响', r.noseFar === 0, 'far=' + r.noseFar);
    ok('小脸：脸部区域整体内收搬移像素', r.smallChanged > 10, 'changed=' + r.smallChanged);
    ok('小脸：脸外远处不受影响', r.smallFar === 0, 'far=' + r.smallFar);
    ok('形变参数为空时原样返回', r.sameNoOpt === true);
    await p.close();
  }

  ok('全程无页面异常', errors.length === 0, errors.join(' | '));
  console.log(`ui-beauty-edit: ${pass} PASS / ${fail} FAIL`);
  await b.close();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
