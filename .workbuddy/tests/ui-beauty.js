// 专业美颜专项：肤色识别 / 多尺度保边磨皮 / 美白红润 / 人脸定位大眼瘦脸 / 精调面板 / 成片 / 视频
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

// 假摄像头：一张「脸」——肤色底 + 深色眼睛/眉毛线条 + 蓝色背景，带轻微纹理噪声
const FAKE = () => {
  const cv = document.createElement('canvas'); cv.width = 1280; cv.height = 720;
  const c = cv.getContext('2d');
  let seed = 7;
  const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
  const draw = () => {
    c.fillStyle = '#2b5f8f'; c.fillRect(0, 0, 1280, 720);              // 非肤色背景
    c.fillStyle = '#d9a07a'; c.fillRect(340, 110, 600, 540);            // 肤色脸区
    // 皮肤纹理噪声（高频小幅抖动，磨皮应把它压掉）
    for (let i = 0; i < 5000; i++) {
      const x = 360 + Math.floor(rnd() * 560), y = 130 + Math.floor(rnd() * 500);
      const d = rnd() > .5 ? 14 : -14;
      c.fillStyle = 'rgb(' + (217 + d) + ',' + (160 + d) + ',' + (122 + d) + ')';
      c.fillRect(x, y, 2, 2);
    }
    c.fillStyle = '#2a1a14';                                            // 眼睛/眉毛（高对比边缘）
    c.fillRect(450, 280, 120, 34); c.fillRect(710, 280, 120, 34);
    c.fillRect(590, 420, 110, 12);                                      // 嘴线
    c.fillStyle = '#a4172a'; c.fillRect(590, 420, 110, 26);
  };
  draw();
  setInterval(draw, 120);
  const md = navigator.mediaDevices || {};
  md.getUserMedia = async () => cv.captureStream(20);
  md.enumerateDevices = async () => [{ kind: 'videoinput', deviceId: 'a', label: 'Back' }];
  Object.defineProperty(navigator, 'mediaDevices', { value: md, configurable: true });
  navigator.geolocation = { getCurrentPosition(f, e) { if (e) e({ code: 1 }); }, watchPosition() { return 0; }, clearWatch() { } };
  window.NativeSaver = { requestCameraPermission: () => true, saveFile() { }, exitApp() { } };
  window.__saved = [];
  window.NativeLocal = {
    save(b64, name, gallery) { window.__saved.push({ name, b64, len: b64.length }); },
    list() { }, thumb() { }, read() { }, delete() { }, export() { }, clear() { }, stats() { }
  };
  // 模拟原生人脸检测桥：固定返回画面中央一张脸
  window.NativeBeauty = {
    detectFace() { return JSON.stringify({ ok: true, cx: .5, cy: .42, eyeDist: .2, conf: .95 }); }
  };
};

(async () => {
  const b = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: ['--allow-file-access-from-files', '--no-sandbox',
      '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream']
  });
  const p = await b.newPage();
  await p.setViewport({ width: 400, height: 820, deviceScaleFactor: 2 });
  const errs = [];
  p.on('pageerror', e => { errs.push(e.message); console.log('  PAGEERROR ' + e.message); });
  await p.evaluateOnNewDocument(FAKE);
  await p.goto(PAGE, { waitUntil: 'networkidle2', timeout: 60000 });
  await sleep(900);

  // 1. 单元级：直接调用 beautifyCanvas 验证算法本身
  const unit = await p.evaluate(() => {
    function make() {
      const cv = document.createElement('canvas'); cv.width = 600; cv.height = 400;
      const c = cv.getContext('2d', { willReadFrequently: true });
      c.fillStyle = 'rgb(40,90,150)'; c.fillRect(0, 0, 600, 400);          // 非肤背景
      c.fillStyle = 'rgb(214,158,120)'; c.fillRect(120, 60, 360, 280);    // 肤色块
      // 纹理噪声
      let s = 3; const rnd = () => (s = (s * 9301 + 49297) % 233280) / 233280;
      for (let i = 0; i < 2600; i++) {
        const x = 130 + Math.floor(rnd() * 340), y = 70 + Math.floor(rnd() * 260);
        const d = rnd() > .5 ? 16 : -16;
        c.fillStyle = 'rgb(' + (214 + d) + ',' + (158 + d) + ',' + (120 + d) + ')';
        c.fillRect(x, y, 2, 2);
      }
      c.fillStyle = 'rgb(30,20,15)'; c.fillRect(250, 170, 100, 16);       // 深色边缘（眼睛）
      return cv;
    }
    const px = (cv, x, y) => Array.from(cv.getContext('2d').getImageData(x, y, 1, 1).data);
    const noiseSigma = (cv) => {
      const c = cv.getContext('2d'); const d = c.getImageData(140, 90, 100, 70).data;   // 纯皮肤区（避开眼睛）
      const lum = []; for (let i = 0; i < d.length; i += 4) lum.push(d[i] * .299 + d[i + 1] * .587 + d[i + 2] * .114);
      const m = lum.reduce((a, v) => a + v, 0) / lum.length;
      return Math.sqrt(lum.reduce((a, v) => a + (v - m) * (v - m), 0) / lum.length);
    };
    const lum = a => Math.round(a[0] * .299 + a[1] * .587 + a[2] * .114);
    const off = make(); const g = make(); const h = make();
    window.__zw.setBeauty({ smooth: 0, white: 0, rosy: 0, eye: 0, slim: 0 });
    window.__zw.beautifyCanvas(off, 600, 400);
    window.__zw.setBeauty({ smooth: 78, white: 62, rosy: 48, eye: 0, slim: 0 });
    window.__zw.beautifyCanvas(g, 600, 400);
    window.__zw.setBeauty({ smooth: 0, white: 70, rosy: 40, eye: 0, slim: 0 });
    window.__zw.beautifyCanvas(h, 600, 400);
    const skin0 = px(off, 160, 100), skin3 = px(g, 160, 100);
    return {
      noise0: Math.round(noiseSigma(off) * 10) / 10, noise3: Math.round(noiseSigma(g) * 10) / 10
      , noiseWhite: Math.round(noiseSigma(h) * 10) / 10
      , skinLum0: lum(skin0), skinLum3: lum(skin3), skinLumW: lum(px(h, 160, 100))
      , bgSame: Math.abs(lum(px(g, 30, 30)) - lum(px(off, 30, 30))) <= 2
      , edgeKeep: Math.abs(lum(px(g, 280, 178)) - lum(px(off, 280, 178))) <= 14 && lum(px(g, 280, 178)) < 90
      , bgUnchangedPixel: Math.abs(px(g, 30, 30)[2] - px(off, 30, 30)[2]) <= 3
      , r0: skin0[0], g0: skin0[1], b0: skin0[2], r3: skin3[0], g3: skin3[1], b3: skin3[2]
    };
  });
  ok('美颜算法：皮肤区域变亮（美白提亮）', unit.skinLum3 > unit.skinLum0 + 6, JSON.stringify({ l0: unit.skinLum0, l3: unit.skinLum3 }));
  ok('美颜算法：肤色更红润（R 相对 G/B 抬升）', (unit.r3 - unit.g3) > (unit.r0 - unit.g0) && (unit.r3 - unit.b3) >= (unit.r0 - unit.b0), JSON.stringify(unit));
  ok('美颜算法：皮肤高频纹理被磨平', unit.noise3 < unit.noise0 * .85, `噪声 ${unit.noise0} → ${unit.noise3}`);
  ok('美颜算法：只美白红润不糊纹理（保留皮肤质感）', unit.skinLumW > unit.skinLum0 + 4 && unit.noiseWhite > unit.noise0 * .7, `lum ${unit.skinLum0}→${unit.skinLumW}, noise ${unit.noise0}→${unit.noiseWhite}`);
  ok('美颜算法：非肤色背景不受影响', unit.bgSame && unit.bgUnchangedPixel, JSON.stringify({ bgSame: unit.bgSame }));
  ok('美颜算法：五官深色边缘保留不被糊', unit.edgeKeep, JSON.stringify({ edgeKeep: unit.edgeKeep }));

  // 2. 人脸定位加权：面部区域的美白强度高于远离人脸的同色皮肤
  const faceW = await p.evaluate(() => {
    const cv = document.createElement('canvas'); cv.width = 600; cv.height = 600;
    const c = cv.getContext('2d');
    c.fillStyle = 'rgb(40,90,150)'; c.fillRect(0, 0, 600, 600);
    c.fillStyle = 'rgb(210,155,118)';
    c.fillRect(180, 130, 240, 300);     // 人脸中心区（围绕 geo 中心）
    c.fillRect(20, 500, 100, 80);       // 远离脸的皮肤块
    const cvRef = document.createElement('canvas'); cvRef.width = 600; cvRef.height = 600;
    cvRef.getContext('2d').drawImage(cv, 0, 0);
    const geo = { cx: .5, cy: .42, eyeDist: .16, conf: .9 };
    window.__zw.setBeauty({ smooth: 0, white: 70, rosy: 0, eye: 0, slim: 0 });
    // 不传 geo：两处皮肤同样提亮
    const a = document.createElement('canvas'); a.width = 600; a.height = 600;
    a.getContext('2d').drawImage(cvRef, 0, 0);
    window.__zw.beautifyCanvas(a, 600, 600);
    // 传 geo：脸部加权、远处理减弱
    const b2 = document.createElement('canvas'); b2.width = 600; b2.height = 600;
    b2.getContext('2d').drawImage(cvRef, 0, 0);
    window.__zw.beautifyCanvas(b2, 600, 600, geo);
    const lum = (x, y) => { const d = x.getContext('2d').getImageData(0, 0, 1, 1).data; return d[0] * .299 + d[1] * .587 + d[2] * .114; };
    const refFace = 210 * .299 + 155 * .587 + 118 * .114;
    const refFar = refFace;
    return {
      faceGain: Math.round((lumAt(b2, 300, 250) - refFace) * 10) / 10,
      farGain: Math.round((lumAt(b2, 60, 540) - refFar) * 10) / 10,
      noGeoFace: Math.round((lumAt(a, 300, 250) - refFace) * 10) / 10,
      noGeoFar: Math.round((lumAt(a, 60, 540) - refFar) * 10) / 10
    };
    function lumAt(cvs, x, y) {
      const d = cvs.getContext('2d').getImageData(x, y, 1, 1).data;
      return d[0] * .299 + d[1] * .587 + d[2] * .114;
    }
  });
  ok('人脸定位加权：有 geo 时面部提亮强于远处理皮肤', faceW.faceGain > faceW.farGain + 1.5, JSON.stringify(faceW));
  ok('无 geo 时远近皮肤提亮一致', Math.abs(faceW.noGeoFace - faceW.noGeoFar) <= 1.2, JSON.stringify(faceW));

  // 3. 大眼/瘦脸形变：局部像素搬移，画面尺寸不变，远处不受影响
  const warp = await p.evaluate(() => {
    const w = 400, h = 400;
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const c = cv.getContext('2d', { willReadFrequently: true });
    c.fillStyle = '#204080'; c.fillRect(0, 0, w, h);
    const geo = { cx: .5, cy: .42, eyeDist: .2, conf: .9 };
    const ed = geo.eyeDist * w, cy = geo.cy * h, eLx = geo.cx * w - .5 * ed;
    c.fillStyle = '#ffcc00'; c.fillRect(eLx - 5, cy - 5, 10, 10);         // 左眼处亮块
    c.fillStyle = '#ffffff'; c.fillRect(120, 110, 30, 30);                 // 眼周检查块
    const out = window.__zw.warpFace(cv, w, h, geo, 60, 40);
    const oc = out.getContext('2d', { willReadFrequently: true });
    const od = oc.getImageData(0, 0, w, h).data, sd = c.getImageData(0, 0, w, h).data;
    let diffIn = 0, diffFar = 0;
    for (let y = 0; y < h; y += 2) {
      for (let x = 0; x < w; x += 2) {
        const i = (y * w + x) * 4;
        const d = Math.abs(od[i] - sd[i]) + Math.abs(od[i + 1] - sd[i + 1]) + Math.abs(od[i + 2] - sd[i + 2]);
        const near = x > 100 && x < 300 && y > 90 && y < 300;
        if (d > 24) { if (near) diffIn++; else if (y > 330 || x < 40) diffFar++; }
      }
    }
    const samePtr = window.__zw.warpFace(cv, w, h, null, 60, 40) === cv;
    return { w: out.width, h: out.height, diffIn, diffFar, samePtr, warps: window.__zw.beautyWarps };
  });
  ok('形变：输出画布尺寸不变', warp.w === 400 && warp.h === 400);
  ok('形变：双眼/脸颊区域像素确实被搬移（大眼瘦脸生效）', warp.diffIn > 10, 'diffIn=' + warp.diffIn);
  ok('形变：远处背景像素不受影响', warp.diffFar === 0, 'diffFar=' + warp.diffFar);
  ok('形变：无定位时原样返回', warp.samePtr === true);
  ok('形变：计数已记录', warp.warps >= 1);

  // 4. 精调面板：打开 / 滑块联动 / 自定义档位 / 重置
  await p.click('#btnFunc').catch(() => { });
  await sleep(300);
  await p.click('#btnBeautyPro');
  await sleep(200);
  ok('点击「精调」展开美颜参数面板', await p.evaluate(() => document.getElementById('beautyPro').classList.contains('open') && document.getElementById('btnBeautyPro').classList.contains('on')));
  await p.evaluate(() => {
    const el = document.getElementById('bvSmooth'); el.value = 40;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    const w = document.getElementById('bvWhite'); w.value = 50;
    w.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(350);
  const pro = await p.evaluate(() => ({
    b: window.__zw.beauty, preset: window.__zw.beautyPreset,
    sVal: document.getElementById('bvSmoothVal').textContent,
    wVal: document.getElementById('bvWhiteVal').textContent,
    filter: document.getElementById('view').style.filter,
    selCount: document.querySelectorAll('#beautySeg button.sel').length
  }));
  ok('滑块调节写入美颜参数', pro.b.smooth === 40 && pro.b.white === 50, JSON.stringify(pro.b));
  ok('滑块数值实时显示', pro.sVal === '40' && pro.wVal === '50', pro.sVal + '/' + pro.wVal);
  ok('自定义参数时预设取消选中', pro.preset === -1 && pro.selCount === 0, 'preset=' + pro.preset);
  ok('预览 filter 随参数更新（含调色与柔焦）', /brightness/.test(pro.filter) && /blur\(/.test(pro.filter), pro.filter);

  // 5. 预设重度：滑块同步、预览、配置持久化
  await p.click('#beautySeg button[data-b="3"]');
  await sleep(400);
  const preset3 = await p.evaluate(() => {
    const cfg = JSON.parse(localStorage.getItem('zhuangwei_watermark_config') || '{}');
    return {
      b: window.__zw.beauty, preset: window.__zw.beautyPreset,
      bv: document.getElementById('bvSmooth').value,
      filter: document.getElementById('view').style.filter,
      saved: cfg.beauty || null
    };
  });
  ok('精致预设写入九维参数', preset3.preset === 3 && preset3.b.smooth === 68 && preset3.b.eye === 42 && preset3.b.slim === 36 && preset3.b.spot === 62 && preset3.b.small === 24 && preset3.b.nose === 22 && preset3.b.bright === 50, JSON.stringify(preset3.b));
  ok('预设切换同步回滑块', preset3.bv === '68', preset3.bv);
  ok('重度预设预览调色 + 柔焦生效', /brightness/.test(preset3.filter) && /blur\(/.test(preset3.filter), preset3.filter);
  ok('美颜参数写入配置持久化', !!preset3.saved && preset3.saved.smooth === 68 && preset3.saved.slim === 36, JSON.stringify(preset3.saved));

  // 6. 重置
  await p.click('#beautyReset');
  await sleep(250);
  const reset = await p.evaluate(() => ({
    b: window.__zw.beauty, preset: window.__zw.beautyPreset,
    v: document.getElementById('bvSmoothVal').textContent,
    filter: document.getElementById('view').style.filter
  }));
  ok('重置清空所有美颜参数', reset.preset === 0 && Object.values(reset.b).every(v => v === 0) && reset.v === '0', JSON.stringify(reset.b));
  ok('重置后预览滤镜恢复', reset.filter === 'none' || reset.filter === '', reset.filter);

  await p.click('#funcClose').catch(() => { });
  await sleep(250);

  // 7. 成片：关闭 vs 重度（含人脸定位 → 大眼瘦脸 → 肤色磨皮）
  const shot0 = await p.evaluate(async () => window.__zw.shot());
  await sleep(1500);
  const saved0 = await p.evaluate(() => window.__saved.length);
  await p.click('#btnFunc').catch(() => { });
  await sleep(250);
  await p.click('#beautySeg button[data-b="3"]');
  await sleep(350);
  await p.click('#funcClose').catch(() => { });
  await sleep(250);
  const before = await p.evaluate(() => ({ bf: window.__zw.beautyFrames, wp: window.__zw.beautyWarps }));
  await p.evaluate(() => window.__zw.shot());
  await sleep(1900);
  const after = await p.evaluate(() => ({
    saved: window.__saved.length, bf: window.__zw.beautyFrames, wp: window.__zw.beautyWarps,
    ms: window.__zw.lastShotMs, face: window.__zw.detectFaceSync
  }));
  ok('关闭美颜时拍到照片', saved0 >= 1, 'saved=' + saved0);
  ok('成片流程调用了美颜磨皮', after.bf > before.bf, `frames ${before.bf} → ${after.bf}`);
  ok('成片流程执行了人脸形变（大眼/瘦脸）', after.wp > before.wp, `warps ${before.wp} → ${after.wp}`);
  ok('美颜开启时照片正常保存', after.saved > saved0, 'saved=' + after.saved);
  ok('重度美颜出图耗时仍可接受（< 1800ms）', after.ms > 0 && after.ms < 1800, after.ms + 'ms');

  // 8. 对比两张成片的肤色区像素，确认成片真的有变化
  const diff = await p.evaluate(() => {
    const arr = window.__saved;
    const load = async (item) => {
      const raw = item.b64 || '';
      const b64 = raw.indexOf(';base64,') >= 0 ? raw.substring(raw.indexOf(';base64,') + 8) : raw;
      const bin = atob(b64); const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([u8], { type: 'image/jpeg' }));
      const im = new Image(); im.src = url;
      await new Promise((res, rej) => { im.onload = res; im.onerror = rej; });
      const cv = document.createElement('canvas'); cv.width = im.naturalWidth; cv.height = im.naturalHeight;
      const c = cv.getContext('2d'); c.drawImage(im, 0, 0);
      URL.revokeObjectURL(url);
      return { w: cv.width, h: cv.height, d: c.getImageData(0, 0, cv.width, cv.height).data };
    };
    return (async () => {
      const a = await load(arr[0]), c = await load(arr[arr.length - 1]);
      let sa = 0, sc = 0, n = 0;
      for (let y = Math.round(c.h * .25); y < Math.round(c.h * .55); y += 7) {
        for (let x = Math.round(c.w * .35); x < Math.round(c.w * .65); x += 7) {
          const i = (y * c.w + x) * 4;
          sa += a.d[i] + a.d[i + 1] + a.d[i + 2];
          sc += c.d[i] + c.d[i + 1] + c.d[i + 2];
          n += 3;
        }
      }
      return { a: Math.round(sa / n), c: Math.round(sc / n), w: c.w, h: c.h };
    })();
  });
  ok('成片肤色区确实被美颜提亮（真效果）', diff.c > diff.a + 4, JSON.stringify(diff));

  // 9. 视频录制 + 美颜：走蒙版磨皮路径不能崩、能出视频
  await p.click('.modeswitch button[data-m="video"]');
  await sleep(900);
  await p.evaluate(() => window.__zw.setBeauty({ smooth: 55, white: 45, rosy: 35, eye: 0, slim: 0 }));
  const vs0 = await p.evaluate(() => window.__saved.length);
  await p.evaluate(() => window.__zw.startRecord());
  await sleep(3200);
  await p.evaluate(() => window.__zw.stopRecord());
  await sleep(2600);
  ok('视频模式 + 美颜录制成功出片', await p.evaluate(() => window.__saved.length) > vs0);
  ok('全程无页面异常', errs.length === 0, errs.join(' | '));

  console.log(`ui-beauty: ${pass} PASS / ${fail} FAIL`);
  await b.close();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
