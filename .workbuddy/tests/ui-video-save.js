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
    window.__localEvent = () => {};
    window.__vs = { calls: [], chunks: [], started: [], finished: 0, aborted: 0, save: 0 };
    // 模拟新版原生桥：分片直写私有目录
    window.NativeLocal = {
      save() { window.__vs.save++; },
      videoStart(name, alsoGallery) {
        window.__vs.calls.push('start');
        window.__vs.started.push({ name: name, alsoGallery: alsoGallery });
        window.__vs.chunks = [];
      },
      videoChunk(b64) { window.__vs.calls.push('chunk'); window.__vs.chunks.push(b64); },
      videoFinish() { window.__vs.calls.push('finish'); window.__vs.finished++; },
      videoAbort() { window.__vs.aborted++; }
    };
  });
  await p.goto(PAGE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await sleep(500);

  console.log('== 视频分片直写本机 ==');
  await p.click('.modeswitch button[data-m="video"]');
  await sleep(700);
  ok('进入视频模式摄像头就绪', await p.evaluate(() => window.__zw.mode === 'video' && window.__zw.camReady));

  await p.evaluate(() => window.__zw.startRecord());
  await sleep(3200);
  ok('录制中走本机分片直写', await p.evaluate(() => window.__zw.recSinks.local === true && window.__zw.recSinks.cloud === false));
  ok('开始录制即打开本机临时文件', await p.evaluate(() => window.__vs.started.length === 1));

  await p.evaluate(() => window.__zw.stopRecord());
  await sleep(2600);

  const st = await p.evaluate(() => {
    const v = window.__vs;
    const joined = v.chunks.join('');
    let hex = '';
    try {
      const bin = atob(joined.slice(0, 40));
      for (let i = 0; i < bin.length; i++) hex += ('0' + bin.charCodeAt(i).toString(16)).slice(-2);
    } catch (e) { hex = 'ERR'; }
    return {
      calls: v.calls, started: v.started, finished: v.finished, save: v.save,
      chunkCount: v.chunks.length, joinedLen: joined.length, hex: hex,
      chunks: v.chunks.map(c => c.slice(0, 24)),
      pure: v.chunks.every(c => /^[A-Za-z0-9+/=]+$/.test(c)),
      state: window.__zw.recState
    };
  });
  ok('启动参数为 ZW_VIDEO_ 文件名', st.started.length === 1 && /^ZW_VIDEO_\d{8}_\d{6}\.(webm|mp4)$/.test(st.started[0].name), JSON.stringify(st.started));
  ok('默认同时写入系统相册开关为开', st.started[0] && st.started[0].alsoGallery === true);
  ok('每秒分片都追加到本机（≥2 片）', st.chunkCount >= 2, 'chunks=' + st.chunkCount);
  ok('分片均为纯 base64', st.pure === true);
  ok('拼接后的视频数据足够大', st.joinedLen > 2000, 'len=' + st.joinedLen);
  ok('拼接首字节为有效视频容器头（MP4 ftyp 或 WebM EBML）', st.hex.indexOf('1a45dfa3') === 0 || st.hex.slice(8, 16) === '66747970', st.hex);
  ok('首片不含 codecs/base64 残片', st.chunks.every(c => c.indexOf('codecs') < 0 && c.indexOf(';base64') < 0));
  ok('停止后调用 videoFinish 落成正式文件', st.finished === 1);
  ok('顺序为 start → chunk… → finish', st.calls[0] === 'start' && st.calls[st.calls.length - 1] === 'finish');
  ok('不再整段 base64 走 NativeLocal.save', st.save === 0);
  ok('停止后退出录制态', st.state === 'inactive');

  const vname = st.started[0].name;
  const toastRes = await p.evaluate((name) => {
    window.__localEvent({ t: 'saved', ok: true, name: name, size: 4096, time: Date.now(), gallery: true, mime: 'video/webm' });
    return {
      toast: document.getElementById('toast').textContent,
      shown: document.getElementById('toast').classList.contains('show')
    };
  }, vname);
  ok('原生落盘回执后提示已保存到相册', toastRes.shown && toastRes.toast.indexOf('已保存到相册') >= 0 && toastRes.toast.indexOf(vname) >= 0, JSON.stringify(toastRes));

  const failRes = await p.evaluate(() => {
    window.__localEvent({ t: 'saved', ok: false, msg: '录像为空' });
    return { toast: document.getElementById('toast').textContent };
  });
  ok('落盘失败有明确报错提示', failRes.toast.indexOf('保存失败') >= 0 && failRes.toast.indexOf('录像为空') >= 0, JSON.stringify(failRes));

  // 再次录制：确认临时状态被重置，不会串上一次的数据
  await p.evaluate(() => window.__zw.startRecord());
  await sleep(2200);
  await p.evaluate(() => window.__zw.stopRecord());
  await sleep(2200);
  const second = await p.evaluate(() => ({
    started: window.__vs.started.length, finished: window.__vs.finished,
    bytes: window.__vs.chunks.join('').length
  }));
  ok('第二次录制重新开始并完成保存', second.started === 2 && second.finished === 2 && second.bytes > 1000, JSON.stringify(second));

  ok('无页面异常', errors.length === 0, errors.join(' | '));

  console.log('\n结果: ' + pass + ' PASS, ' + fail + ' FAIL');
  await b.close();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
