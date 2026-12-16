// 前置相机切换回归：模拟四种 WebView 行为（正常 / 忽略 facingMode / 软切换可救 / 全坏）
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

const FAKE = `
window.__cam = { mode: '__MODE__' };
window.__gum = []; window.__opened = []; window.__stopped = 0;
(function () {
  const cv = document.createElement('canvas'); cv.width = 1280; cv.height = 720;
  const c = cv.getContext('2d');
  setInterval(() => { c.fillStyle = '#25425f'; c.fillRect(0, 0, 1280, 720); c.fillStyle = '#e8b04b'; c.fillRect(100, 100, 400, 300); }, 80);
  window.__cv = cv;
  const DEVS = [
    { deviceId: 'cam-back', label: 'camera 0, facing back', face: 'environment' },
    { deviceId: 'cam-front', label: 'camera 1, facing front', face: 'user' }
  ];
  function makeTrack(face) {
    const realStream = cv.captureStream(15);
    const t = realStream.getVideoTracks()[0];
    const st = { facingMode: face, width: 1280, height: 720 };
    t.getSettings = () => Object.assign({}, st);
    t.__face = face;
    const base = t.stop.bind(t);
    t.stop = () => { window.__stopped++; base(); };
    t.applyConstraints = async (cs) => {
      if (cs.facingMode && window.__cam.mode === 'soft') {
        st.facingMode = cs.facingMode.ideal || cs.facingMode.exact || 'user';
        return;
      }
      if (cs.facingMode) { const e = new Error('no'); e.name = 'OverconstrainedError'; throw e; }
    };
    t.__stream = realStream;
    return t;
  }
  const devOf = id => DEVS.find(d => d.deviceId === id) || DEVS[0];
  const md = navigator.mediaDevices || {};
  md.enumerateDevices = async () => DEVS.map(d => ({
    kind: 'videoinput', deviceId: d.deviceId,
    label: window.__cam.mode === 'nolabel' || window.__cam.mode === 'worst' ? ('Camera ' + d.deviceId.slice(-1)) : d.label
  }));
  md.getUserMedia = async (all) => {
    const v = all && all.video ? all.video : true;
    window.__gum.push(JSON.parse(JSON.stringify(v === true ? { video: true } : v)));
    if (window.__cam.mode === 'worst') { const t = makeTrack('environment'); window.__opened.push('environment'); return t.__stream; }
    if (v && v.deviceId && v.deviceId.exact) {
      const d = devOf(v.deviceId.exact);
      const t = makeTrack(d.face); window.__opened.push(d.face);
      return t.__stream;
    }
    // 忽略 facingMode 的 WebView：要前置也给后置
    const want = v && v.facingMode ? (v.facingMode.ideal || v.facingMode.exact) : 'environment';
    const face = (window.__cam.mode === 'good' && want === 'user') ? 'user' : 'environment';
    const t = makeTrack(face); window.__opened.push(face);
    return t.__stream;
  };
  Object.defineProperty(navigator, 'mediaDevices', { value: md, configurable: true });
  navigator.geolocation = { getCurrentPosition(f, e) { if (e) e({ code: 1 }); }, watchPosition() { return 0; }, clearWatch() { } };
  window.NativeSaver = { requestCameraPermission: () => true, saveFile() { }, exitApp() { } };
})();`;

(async () => {
  const b = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: ['--allow-file-access-from-files', '--no-sandbox']
  });

  async function runMode(name, mode) {
    const p = await b.newPage();
    await p.setViewport({ width: 400, height: 820 });
    p.on('pageerror', e => { fail++; console.log('  FAIL  [' + name + '] 页面异常 → ' + e.message); });
    p.on('dialog', async d => { await d.accept(); });
    await p.evaluateOnNewDocument(FAKE.replace('__MODE__', mode));
    await p.goto(PAGE, { waitUntil: 'networkidle2', timeout: 60000 });
    await sleep(900);   // 等 120ms 自动开镜头 + applyZoom
    console.log('-- [' + name + ']');
    return p;
  }

  // 1. 正常 WebView：能开、能切、能切回，预览镜像跟随
  {
    const p = await runMode('good 正常', 'good');
    ok('启动拿到后置', await p.evaluate(() => window.__opened[0] === 'environment'));
    await p.evaluate(() => document.getElementById('btnFlip').click());
    await sleep(700);
    ok('切到前置成功', await p.evaluate(() => {
      const t = window.__opened[window.__opened.length - 1] === 'user';
      return window.__opened[window.__opened.length - 1] === 'user';
    }));
    ok('前置预览已镜像', await p.$eval('#view', el => el.style.transform === 'scaleX(-1)'));
    await p.evaluate(() => document.getElementById('btnFlip').click());
    await sleep(700);
    ok('切回后置成功', await p.evaluate(() => window.__opened[window.__opened.length - 1] === 'environment'));
    ok('后置预览无镜像', await p.$eval('#view', el => el.style.transform === ''));
    await p.close();
  }

  // 2. 烂 WebView（忽略 facingMode，但 label 能认出前后）：靠精确 deviceId 救回来
  {
    const p = await runMode('ignoreFacing 有label', 'ignore');
    await p.evaluate(() => document.getElementById('btnFlip').click());
    await sleep(900);
    ok('前置最终拿到 user', await p.evaluate(() => window.__opened[window.__opened.length - 1] === 'user'));
    ok('走的是精确 deviceId', await p.evaluate(() => {
      const last = window.__gum[window.__gum.length - 1];
      return !!(last && last.deviceId && last.deviceId.exact === 'cam-front');
    }));
    ok('拿错的流已被释放', await p.evaluate(() => window.__stopped >= 1));
    await p.close();
  }

  // 3. label 认不出 + 忽略 facingMode，但流上 applyConstraints 能改朝向：软切换救回，不重开镜头
  {
    const p = await runMode('soft 软切换', 'soft');
    await p.evaluate(() => document.getElementById('btnFlip').click());
    await sleep(900);
    ok('软切换拿到 user', await p.evaluate(() => {
      const v = document.getElementById('view');
      const t = v && v.srcObject && v.srcObject.getVideoTracks()[0];
      return t && t.getSettings().facingMode === 'user';
    }));
    ok('没有额外重开镜头（1 次调用）', await p.evaluate(() => window.__gum.length === 2));
    await p.close();
  }

  // 4. 全坏（label 乱、facingMode 无效、设置永远报 environment）：如实提示只有后置，按钮不空转
  {
    const p = await runMode('worst 全坏', 'worst');
    await p.evaluate(() => document.getElementById('btnFlip').click());
    await sleep(1400);
    ok('全部候选都试过', await p.evaluate(() => window.__gum.length >= 3));
    ok('如实校准回 environment', await p.$eval('#toast', el => el.textContent.includes('只有后置')));
    await p.close();
  }

  console.log('通过 ' + pass + ' / 失败 ' + fail);
  await b.close();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
