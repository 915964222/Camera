const puppeteer = require('puppeteer-core');
const path = require('path');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PAGE = 'file:///' + path.resolve(__dirname, '../../www/index.html').replace(/\\/g, '/');
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const b = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      '--allow-file-access-from-files', '--no-sandbox', '--autoplay-policy=no-user-gesture-required']
  });
  const p = await b.newPage();
  await p.setViewport({ width: 400, height: 820, deviceScaleFactor: 2 });
  const errors = [];
  p.on('pageerror', e => errors.push('PAGEERROR: ' + e.message));

  await p.evaluateOnNewDocument(() => {
    navigator.geolocation = { getCurrentPosition(f, e) { if (e) e({ code: 1 }); }, watchPosition() { return 0; }, clearWatch() { } };
    window.__toasts = [];
    const origToast = window.__zwToast;
    // 抓 toast 文本
    document.addEventListener('DOMContentLoaded', () => {
      const t = document.getElementById('toast') || document.querySelector('[id*=toast]');
    });
    window.NativeLocal = { save() {}, list() { window.__localEvent && window.__localEvent({t:'list',ok:true,items:[],count:0,total:0}); }, thumb() {}, read() {}, delete() {}, export() {}, clear() {}, stats() {}, deleteMany() {} };
    window.__localEvent = () => {};
    window.NativeCloud = { enqueue() {}, recStart() {}, recChunk() {}, recFinish() {} };
  });

  await p.goto(PAGE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await sleep(500);

  console.log('=== 初始状态 ===');
  console.log(await p.evaluate(() => ({
    mode: window.__zw.mode,
    videoBtn: !!document.querySelector('.modeswitch button[data-m="video"]'),
    albumLabel: document.getElementById('albumLabel') && document.getElementById('albumLabel').textContent,
    fileInputAccept: document.getElementById('fileInput') && document.getElementById('fileInput').accept,
    videoInputExists: !!document.getElementById('videoInput'),
    videoInputHidden: document.getElementById('videoInput') && getComputedStyle(document.getElementById('videoInput')).display
  })));

  console.log('=== 真实点击「视频」按钮 ===');
  await p.click('.modeswitch button[data-m="video"]');
  await sleep(400);
  console.log(await p.evaluate(() => ({
    mode: window.__zw.mode,
    videoBtnSelected: document.querySelector('.modeswitch button[data-m="video"]').classList.contains('sel'),
    albumLabel: document.getElementById('albumLabel') && document.getElementById('albumLabel').textContent,
    fileInputAccept: document.getElementById('fileInput') && document.getElementById('fileInput').accept,
    videoDisplay: document.getElementById('view') && document.getElementById('view').style.display,
    canvasVisible: !!document.getElementById('canvas') && getComputedStyle(document.getElementById('canvas')).display
  })));

  console.log('=== 真实点击「选视频」按钮（观察是否触发 videoInput）===');
  const chooserInfo = await p.evaluate(() => {
    let clicked = false;
    const vi = document.getElementById('videoInput');
    const origClick = vi.click.bind(vi);
    vi.click = () => { clicked = true; /* 不真弹选择器 */ };
    document.getElementById('btnAlbum').click();
    vi.click = origClick;
    return { clicked };
  });
  console.log('  ', JSON.stringify(chooserInfo));

  console.log('=== 错误 ===');
  console.log(errors.length ? errors.join('\n') : '  无');

  await b.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
