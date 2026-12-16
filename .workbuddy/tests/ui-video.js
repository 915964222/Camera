const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PAGE = 'file:///' + path.resolve(__dirname, '../../www/index.html').replace(/\\/g, '/');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  PASS  ' + name); }
  else { fail++; console.log('  FAIL  ' + name + (detail ? '  →  ' + detail : '')); }
}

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

  // 生成测试视频 + mock 桥
  const videoB64 = await (async () => {
    const pg = await b.newPage();
    await pg.goto('about:blank');
    const r = await pg.evaluate(async () => {
      const cv = document.createElement('canvas'); cv.width = 320; cv.height = 240;
      const cx = cv.getContext('2d'); let t = 0;
      const iv = setInterval(() => { cx.fillStyle = 'hsl(' + (t++ * 20 % 360) + ',60%,50%)'; cx.fillRect(0,0,320,240); }, 40);
      const stream = cv.captureStream(15);
      const rec = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8' });
      const chunks = [];
      rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
      const done = new Promise(r => rec.onstop = r);
      rec.start(); await new Promise(r => setTimeout(r, 900)); rec.stop(); await done;
      clearInterval(iv); stream.getTracks().forEach(t => t.stop());
      const blob = new Blob(chunks, { type: 'video/webm' });
      return await new Promise(r => { const fr = new FileReader(); fr.onloadend = () => r(String(fr.result).split(',')[1]); fr.readAsDataURL(blob); });
    });
    await pg.close();
    return r;
  })();

  await p.evaluateOnNewDocument(() => {
    navigator.geolocation = { getCurrentPosition(f, e) { if (e) e({ code: 1 }); }, watchPosition() { return 0; }, clearWatch() { } };
    window.__saved = [];
    window.__localEvent = () => {};
    window.NativeLocal = { save(b64, name) { window.__saved.push({ name, len: b64.length }); } };
    window.NativeCloud = { enqueue() {}, recStart() {}, recChunk() {}, recFinish() {} };
  });
  await p.goto(PAGE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await sleep(400);

  console.log('== 视频引导与录制流程 ==');

  // 1. 初始：引导卡隐藏
  ok('初始为照片模式', await p.evaluate(() => window.__zw.mode === 'photo'));
  ok('初始引导卡隐藏', await p.evaluate(() => !document.getElementById('videoguide').classList.contains('show')));

  // 2. 真实点击「视频」按钮 → 引导卡显示
  await p.click('.modeswitch button[data-m="video"]');
  await sleep(250);
  ok('点击视频按钮切到视频模式', await p.evaluate(() => window.__zw.mode === 'video'));
  ok('进入视频模式显示引导卡', await p.evaluate(() => document.getElementById('videoguide').classList.contains('show')));

  // 3. 点击引导卡「选视频」→ 触发文件选择器
  const pick = await p.evaluate(() => {
    let clicked = false;
    const vi = document.getElementById('videoInput');
    const orig = vi.click.bind(vi);
    vi.click = () => { clicked = true; };
    document.getElementById('vgPick').click();
    vi.click = orig;
    return clicked;
  });
  ok('引导卡选视频按钮触发文件选择', pick === true);

  // 4. 导入视频 → 引导卡隐藏、videoReady
  await p.evaluate(async (b64) => {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    window.__zw.openVideo(new File([arr], 'test.webm', { type: 'video/webm' }));
    await new Promise(r => setTimeout(r, 800));
  }, videoB64);
  ok('导入后引导卡隐藏', await p.evaluate(() => !document.getElementById('videoguide').classList.contains('show')));
  ok('导入后视频就绪', await p.evaluate(() => window.__zw.videoReady));

  // 5. 录制 → 停止 → 保存
  await p.evaluate(() => window.__zw.startRecord());
  await sleep(1800);   // recorder.start(1000) 每秒一片，留足时间让分片事件到达
  ok('录制状态为 recording', await p.evaluate(() => window.__zw.recState === 'recording'));
  ok('录制产生数据分片', await p.evaluate(() => window.__zw.recChunks > 0));
  await p.evaluate(() => window.__zw.stopRecord());
  await sleep(1000);
  const saved = await p.evaluate(() => window.__saved);
  ok('导出并保存视频文件', saved.length > 0 && saved[0].name.startsWith('ZW_VIDEO_') && saved[0].len > 1000, JSON.stringify(saved));

  // 6. 切回照片模式 → 引导卡隐藏
  await p.click('.modeswitch button[data-m="photo"]');
  await sleep(250);
  ok('切回照片模式', await p.evaluate(() => window.__zw.mode === 'photo'));
  ok('离开视频模式引导卡隐藏', await p.evaluate(() => !document.getElementById('videoguide').classList.contains('show')));

  // 7. 再切回视频 → 引导卡重新显示（视频已被清空）
  await p.click('.modeswitch button[data-m="video"]');
  await sleep(250);
  ok('再次进入视频模式引导重现', await p.evaluate(() => document.getElementById('videoguide').classList.contains('show')));

  ok('无页面异常', errors.length === 0, errors.join(' | '));

  console.log('\n结果: ' + pass + ' PASS, ' + fail + ' FAIL');
  await b.close();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
