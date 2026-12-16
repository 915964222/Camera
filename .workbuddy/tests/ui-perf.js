// 照片模式响应速度专项：水印缓存 / 快门即时反馈 / 异步出图 / 美颜降采样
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

const FAKE = () => {
  const cv = document.createElement('canvas'); cv.width = 1920; cv.height = 1080;
  const c = cv.getContext('2d');
  setInterval(() => {
    c.fillStyle = '#25425f'; c.fillRect(0, 0, 1920, 1080);
    c.fillStyle = '#e8b04b'; c.fillRect(100, 100, 500, 400);
  }, 90);
  const md = navigator.mediaDevices || {};
  md.getUserMedia = async () => cv.captureStream(20);
  md.enumerateDevices = async () => [{ kind: 'videoinput', deviceId: 'a', label: 'Back' }];
  Object.defineProperty(navigator, 'mediaDevices', { value: md, configurable: true });
  navigator.geolocation = { getCurrentPosition(f, e) { if (e) e({ code: 1 }); }, watchPosition() { return 0; }, clearWatch() { } };
  window.NativeSaver = { requestCameraPermission: () => true, saveFile() { }, exitApp() { } };
  window.__saved = [];
  window.NativeLocal = {
    save(b64, name, gallery) { window.__saved.push({ name, gallery, len: b64.length }); },
    list() { }, thumb() { }, read() { }, delete() { }, export() { }, clear() { }, stats() { }
  };
};

(async () => {
  const b = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: ['--allow-file-access-from-files', '--no-sandbox']
  });
  const p = await b.newPage();
  await p.setViewport({ width: 400, height: 820, deviceScaleFactor: 2 });
  p.on('pageerror', e => { fail++; console.log('  FAIL  页面异常 → ' + e.message); });
  p.on('dialog', async d => { await d.accept(); });
  await p.evaluateOnNewDocument(FAKE);
  await p.goto(PAGE, { waitUntil: 'networkidle2', timeout: 60000 });
  await sleep(900);

  // 1. 水印按秒缓存：1.2 秒内重绘次数应远小于帧数（原来每帧一次 ≈ 70+ 次）
  const a = await p.evaluate(() => window.__wmPaints || 0);
  await sleep(1200);
  const c = await p.evaluate(() => window.__wmPaints || 0);
  ok('水印按秒缓存（1.2s 内重绘 <= 5 次）', c - a <= 5 && c - a >= 1, `${a} → ${c}`);
  ok('取景循环仍在渲染', await p.evaluate(() => document.getElementById('canvas').width > 0));

  // 1b. 视频直通：取景画面由 video 元素原生合成，canvas 不再每帧 drawImage 视频帧
  ok('视频直通已启用', await p.evaluate(() => window.__zw.directMode === true));
  const videoDraws = await p.evaluate(async () => {
    // 统计 1 秒内以 <video> 为源的 drawImage 调用：直通时应为 0
    const c2 = document.getElementById('canvas').getContext('2d');
    const orig = c2.drawImage;
    let n = 0;
    c2.drawImage = function (src) { if (src && src.tagName === 'VIDEO') n++; return orig.apply(this, arguments); };
    await new Promise(r => setTimeout(r, 1000));
    c2.drawImage = orig;
    return n;
  });
  ok('取景 1s 内画布不拷贝视频帧（0 次）', videoDraws === 0, 'videoDraws=' + videoDraws);

  // 2. 配置变更立即刷新水印
  const before = await p.evaluate(() => window.__wmPaints || 0);
  await p.evaluate(() => window.__zw.saveConfig());
  await sleep(120);
  ok('改配置立即刷新缓存', await p.evaluate(() => window.__wmPaints || 0) > before);

  // 3. 快门即时反馈：点击当帧就闪光，不等出图
  await p.evaluate(() => window.__zw.shot());
  ok('按下快门立即闪光', await p.evaluate(() => document.getElementById('shutterFlash').classList.contains('on')));

  // 4. 出图在下一帧完成，照片落盘
  await sleep(1600);
  ok('照片已保存', await p.evaluate(() => window.__saved.length >= 1),
    await p.evaluate(() => 'saved=' + window.__saved.length));
  const ms = await p.evaluate(() => window.__zw.lastShotMs);
  ok('出图耗时已记录', ms > 0, 'ms=' + ms);

  // 5. 水印缓存不影响成片（成片仍带水印字节）
  ok('成片为有效 JPEG', await p.evaluate(() => {
    const s = window.__saved[0];
    return !!s && s.len > 10000;
  }));

  console.log(`ui-perf: ${pass} PASS / ${fail} FAIL`);
  await b.close();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
