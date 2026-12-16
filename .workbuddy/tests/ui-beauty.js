// 美颜真实性专项：肤色识别 / 保边磨皮 / 美白红润 / 预览可见 / 成片生效 / 视频录制不崩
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
    const off = make(); const g = make(); const h = make();
    window.__zw.beautyLevel = 0; window.__zw.beautifyCanvas(off, 600, 400);
    window.__zw.beautyLevel = 3; window.__zw.beautifyCanvas(g, 600, 400);  // 重度
    const offBefore = px(g, 20, 20);
    const skin0 = px(off, 160, 100), skin3 = px(g, 160, 100);
    const bg3 = px(g, 30, 30);
    const edge0 = px(off, 280, 178), edge3 = px(g, 280, 178);
    const lum = a => Math.round(a[0] * .299 + a[1] * .587 + a[2] * .114);
    return {
      noise0: Math.round(noiseSigma(off) * 10) / 10, noise3: Math.round(noiseSigma(g) * 10) / 10
      , skinLum0: lum(skin0), skinLum3: lum(skin3)
      , bgSame: Math.abs(lum(px(g, 30, 30)) - lum(px(off, 30, 30))) <= 2
      , edgeKeep: Math.abs(lum(edge3) - lum(edge0)) <= 14 && lum(edge3) < 90
      , bgUnchangedPixel: Math.abs(px(g, 30, 30)[2] - px(off, 30, 30)[2]) <= 3
      , r0: skin0[0], g0: skin0[1], b0: skin0[2], r3: skin3[0], g3: skin3[1], b3: skin3[2]
    };
  });
  ok('美颜算法：皮肤区域变亮（美白提亮）', unit.skinLum3 > unit.skinLum0 + 6, JSON.stringify({ l0: unit.skinLum0, l3: unit.skinLum3 }));
  ok('美颜算法：肤色更红润（R 相对 G/B 抬升）', (unit.r3 - unit.g3) > (unit.r0 - unit.g0) && (unit.r3 - unit.b3) >= (unit.r0 - unit.b0), JSON.stringify(unit));
  ok('美颜算法：皮肤高频纹理被磨平', unit.noise3 < unit.noise0 * .85, `噪声 ${unit.noise0} → ${unit.noise3}`);
  ok('美颜算法：非肤色背景不受影响', unit.bgSame && unit.bgUnchangedPixel, JSON.stringify({ bgSame: unit.bgSame }));
  ok('美颜算法：五官深色边缘保留不被糊', unit.edgeKeep, JSON.stringify({ edgeKeep: unit.edgeKeep }));

  // 2. 预览：切到重度后 video 的 CSS 应有明显调色 + 柔焦
  await p.click('#btnFunc').catch(() => {});
  await sleep(300);
  await p.click('#beautySeg button[data-b="3"]');
  await sleep(500);
  const preview = await p.evaluate(() => {
    const v = document.getElementById('view');
    return { filter: v.style.filter, level: window.__zw.beautyLevel, on: !!window.__zw.beautyInfo };
  });
  ok('预览切到重度生效（filter 含调色与柔焦）', /brightness/.test(preview.filter) && /blur\(3(\.0)?px\)/.test(preview.filter), preview.filter);
  ok('美颜档位状态为 3', preview.level === 3, String(preview.level));

  // 3. 关闭美颜对照
  await p.click('#beautySeg button[data-b="0"]');
  await sleep(200);
  await p.click('#funcClose').catch(() => {});
  await sleep(300);
  await p.evaluate(() => { if (window.__zw) { window.__zw.beautyLevel = 0; } });
  await p.evaluate(() => window.__zw.shot());
  await sleep(1500);
  const shot0 = await p.evaluate(() => window.__saved.length);
  await p.evaluate(() => { window.__zw.beautyLevel = 3; });
  const bf0 = await p.evaluate(() => window.__zw.beautyFrames);
  const t0 = Date.now();
  await p.evaluate(() => window.__zw.shot());
  await sleep(1900);
  const after = await p.evaluate(() => ({
    saved: window.__saved.length, bf: window.__zw.beautyFrames, ms: window.__zw.lastShotMs
  }));
  ok('关闭美颜时拍到照片', shot0 >= 1, 'saved=' + shot0);
  ok('美颜开启后成片流程调用了 beautifyCanvas', after.bf > bf0, `frames ${bf0} → ${after.bf}`);
  ok('美颜开启时照片正常保存', after.saved > shot0, 'saved=' + after.saved);
  ok('重度美颜出图耗时仍可接受（< 1500ms）', after.ms > 0 && after.ms < 1500, after.ms + 'ms');

  // 4. 对比两张成片的肤色区像素，确认成片真的有变化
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
      // 肤色区采样（画面中心偏上，避开底部水印）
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

  // 5. 视频录制 + 美颜：走蒙版磨皮路径不能崩、能出视频
  await p.click('.modeswitch button[data-m="video"]');
  await sleep(900);
  await p.evaluate(() => { window.__zw.beautyLevel = 2; });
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
