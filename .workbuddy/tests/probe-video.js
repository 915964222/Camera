const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');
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
  p.on('console', m => { if (m.type() === 'error') errors.push('CONSOLE: ' + m.text()); });

  // 假桥：NativeLocal/NativeCloud 记录保存
  await p.evaluateOnNewDocument(() => {
    navigator.geolocation = { getCurrentPosition(f, e) { if (e) e({ code: 1 }); }, watchPosition() { return 0; }, clearWatch() { } };
    window.__saved = [];
    window.__localEvent = () => {};
    window.NativeLocal = {
      save(b64, name, gallery) { window.__saved.push({ name, mime: name.split('.').pop(), len: b64.length }); }
    };
    window.__cloudReady = false;
    window.NativeCloud = { enqueue() {}, recStart() {}, recChunk() {}, recFinish() {} };
  });

  await p.goto(PAGE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await sleep(400);

  console.log('=== 1. 环境能力 ===');
  const caps = await p.evaluate(() => ({
    MediaRecorder: !!window.MediaRecorder,
    captureStream: !!(HTMLCanvasElement.prototype.captureStream),
    mimes: ['video/mp4;codecs=avc1.42E01E,mp4a.40.2','video/mp4','video/webm;codecs=vp9,opus','video/webm;codecs=vp8,opus','video/webm'].map(m => m + '=' + (window.MediaRecorder && MediaRecorder.isTypeSupported(m))),
    pickMime: window.__zw.pickMime(),
    mode: window.__zw.mode
  }));
  console.log(JSON.stringify(caps, null, 2));

  console.log('=== 2. 生成一个测试视频文件（canvas captureStream → MediaRecorder → webm blob）===');
  const videoPath = await p.evaluate(async () => {
    const cv = document.createElement('canvas'); cv.width = 320; cv.height = 240;
    const cx = cv.getContext('2d');
    let t = 0;
    const iv = setInterval(() => { cx.fillStyle = 'hsl(' + (t++ * 10 % 360) + ',60%,50%)'; cx.fillRect(0,0,320,240); }, 40);
    const stream = cv.captureStream(15);
    const types = ['video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
    let mime = '';
    for (const m of types) { if (MediaRecorder.isTypeSupported(m)) { mime = m; break; } }
    if (!mime) return { error: 'no record mime' };
    const rec = new MediaRecorder(stream, { mimeType: mime });
    const chunks = [];
    rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    const done = new Promise(r => rec.onstop = r);
    rec.start();
    await new Promise(r => setTimeout(r, 1200));
    rec.stop();
    await done;
    clearInterval(iv);
    stream.getTracks().forEach(t => t.stop());
    const blob = new Blob(chunks, { type: mime });
    // 转成 base64 传回 node 写文件
    const b64 = await new Promise(r => { const fr = new FileReader(); fr.onloadend = () => r(String(fr.result).split(',')[1]); fr.readAsDataURL(blob); });
    return { b64, mime, size: blob.size };
  });
  if (videoPath.error) { console.log('  生成失败:', videoPath.error); await b.close(); return; }
  const tmpVideo = path.join(__dirname, 'probe-video-input.webm');
  fs.writeFileSync(tmpVideo, Buffer.from(videoPath.b64, 'base64'));
  console.log('  测试视频: ' + videoPath.mime + ' / ' + videoPath.size + ' bytes');

  console.log('=== 3. 切到视频模式 ===');
  await p.evaluate(() => window.__zw.setMode('video'));
  await sleep(200);
  console.log('  mode =', await p.evaluate(() => window.__zw.mode));

  console.log('=== 4. 导入视频（直接调 openVideo，用 File）===');
  const importResult = await p.evaluate(async (b64) => {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    const file = new File([arr], 'test.webm', { type: 'video/webm' });
    window.__zw.openVideo(file);
    // 等 onloadeddata
    await new Promise(r => setTimeout(r, 900));
    return { videoReady: window.__zw.videoReady, mode: window.__zw.mode };
  }, videoPath.b64);
  console.log('  ', JSON.stringify(importResult));

  console.log('=== 5. 开始录制 ===');
  await p.evaluate(() => window.__zw.startRecord());
  await sleep(1500);
  const recState = await p.evaluate(() => ({ state: window.__zw.recState, chunks: window.__zw.recChunks }));
  console.log('  ', JSON.stringify(recState));

  console.log('=== 6. 停止录制 ===');
  await p.evaluate(() => window.__zw.stopRecord());
  await sleep(1200);
  const saved = await p.evaluate(() => window.__saved);
  console.log('  保存结果:', JSON.stringify(saved));

  console.log('=== 7. 错误汇总 ===');
  console.log(errors.length ? errors.join('\n') : '  无错误');

  fs.unlinkSync(tmpVideo);
  await b.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
