// 点击对焦回归：开流设连续对焦、点画面触发单次对焦+点选区域、对焦框可见、完成后恢复连续、降级容错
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
window.__focusCfg = { modes: ['manual', 'single-shot', 'continuous'], poi: true, rejectPoi: false, rejectAll: false };
window.__focusCalls = [];
(function () {
  const cv = document.createElement('canvas'); cv.width = 640; cv.height = 480;
  const c = cv.getContext('2d');
  setInterval(() => { c.fillStyle = '#2a3d52'; c.fillRect(0, 0, 640, 480); c.fillStyle = '#d9a441'; c.fillRect(120, 90, 260, 200); }, 80);
  let cached = null;
  const md = navigator.mediaDevices || {};
  md.enumerateDevices = async () => ([{ kind: 'videoinput', deviceId: 'cam-back', label: 'camera 0, facing back' }]);
  md.getUserMedia = async () => {
    if (cached && cached.getVideoTracks && cached.getVideoTracks()[0].readyState === 'live') return cached;
    const s = cv.captureStream(15);
    const t = s.getVideoTracks()[0];
    const cfg = window.__focusCfg;
    const st = { facingMode: 'environment', deviceId: 'cam-back', width: 640, height: 480 };
    t.getSettings = () => Object.assign({}, st);
    t.getCapabilities = () => {
      const o = { width: { max: 640, min: 1 }, height: { max: 480, min: 1 }, facingMode: ['environment'] };
      if (cfg.modes && cfg.modes.length) o.focusMode = cfg.modes.slice();
      if (cfg.poi) o.pointsOfInterest = {};
      return o;
    };
    const baseApply = t.applyConstraints ? t.applyConstraints.bind(t) : null;
    t.applyConstraints = async cs => {
      const c0 = cs && cs.advanced && cs.advanced[0] ? cs.advanced[0] : null;
      if (c0 && c0.focusMode) {
        window.__focusCalls.push({
          focusMode: c0.focusMode,
          poi: c0.pointsOfInterest ? JSON.parse(JSON.stringify(c0.pointsOfInterest)) : null,
          at: Date.now()
        });
        if (cfg.rejectAll) throw new Error('focus rejected');
        if (cfg.rejectPoi && c0.pointsOfInterest) throw new Error('poi unsupported');
        return;
      }
      if (baseApply) { try { await baseApply(cs); } catch (e) { } }
    };
    cached = s;
    return s;
  };
  Object.defineProperty(navigator, 'mediaDevices', { value: md, configurable: true });
  navigator.geolocation = { getCurrentPosition(f, e) { if (e) e({ code: 1 }); }, watchPosition() { return 0; }, clearWatch() { } };
  window.NativeSaver = { requestCameraPermission: () => true, saveFile() { }, exitApp() { } };
})();`;

let b;
async function newPage(cfg) {
  const p = await b.newPage();
  await p.setViewport({ width: 400, height: 820 });
  p.on('pageerror', e => { fail++; console.log('  FAIL  页面异常  →  ' + e.message); });
  await p.evaluateOnNewDocument(FAKE);
  await p.goto(PAGE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  if (cfg) await p.evaluate(c => Object.assign(window.__focusCfg, c), cfg);
  await sleep(900);   // 等自动开摄像头 + 初始化对焦
  return p;
}
const focusCalls = p => p.evaluate(() => window.__focusCalls.map(x => ({ focusMode: x.focusMode, poi: x.poi })));

(async () => {
  b = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--allow-file-access-from-files', '--no-sandbox']
  });

  // 1. 开流后自动设连续对焦；对焦框默认不可见
  {
    const p = await newPage();
    const r = await p.evaluate(() => {
      const fb = document.getElementById('focusbox');
      const cs = getComputedStyle(fb);
      return {
        ready: window.__zw.camReady,
        supported: window.__zw.focusSupported,
        calls: window.__focusCalls.map(x => x.focusMode),
        opacity: cs.opacity, width: cs.width, height: cs.height,
        corners: fb.querySelectorAll('i').length
      };
    });
    ok('相机就绪后检测到支持对焦', r.ready && r.supported === true, JSON.stringify({ ready: r.ready, supported: r.supported }));
    ok('开流自动设为连续自动对焦', r.calls[0] === 'continuous', JSON.stringify(r.calls));
    ok('对焦框默认隐藏且有四个角标', r.opacity === '0' && r.corners === 4, JSON.stringify(r));
    ok('对焦框尺寸 76px', r.width === '76px' && r.height === '76px', r.width + 'x' + r.height);
    await p.close();
  }

  // 2. 点击取景器：对焦框出现在点击位置并变绿、触发单次对焦（带点选区域）、1.4s 后恢复连续对焦
  {
    const p = await newPage();
    const before = await p.evaluate(() => window.__focusCalls.length);
    const box = await (await p.$('#viewport')).boundingBox();
    const cx = box.x + box.width * 0.5, cy = box.y + box.height * 0.42;
    const expectPt = await p.evaluate((x, y) => window.__zw.tapToFocusPoint(x, y), cx, cy);
    await p.mouse.click(cx, cy);
    await sleep(300);
    const r = await p.evaluate(() => {
      const fb = document.getElementById('focusbox');
      const cs = getComputedStyle(fb);
      const vp = document.getElementById('viewport').getBoundingClientRect();
      const b = fb.getBoundingClientRect();
      const cornerColor = getComputedStyle(fb.querySelector('i')).borderTopColor;
      return {
        calls: window.__focusCalls.slice().map(x => ({ focusMode: x.focusMode, poi: x.poi })),
        show: fb.classList.contains('show'), okClass: fb.classList.contains('ok'),
        opacity: cs.opacity, color: cornerColor,
        cx: Math.round(b.left - vp.left + b.width / 2), cy: Math.round(b.top - vp.top + b.height / 2)
      };
    });
    const newCalls = r.calls.slice(before);
    ok('点击触发单次自动对焦', newCalls.length >= 1 && newCalls[0].focusMode === 'single-shot', JSON.stringify(newCalls));
    ok('单次对焦携带点选归一化坐标', !!newCalls[0].poi && Math.abs(newCalls[0].poi[0].x - expectPt.x) < 0.002 && Math.abs(newCalls[0].poi[0].y - expectPt.y) < 0.002, JSON.stringify({ poi: newCalls[0].poi, expectPt }));
    ok('对焦框显示在点击位置', r.show && Math.abs(r.cx - Math.round(box.width * 0.5)) <= 2 && Math.abs(r.cy - Math.round(box.height * 0.42)) <= 2, JSON.stringify(r));
    ok('对焦成功框变绿且不透明', r.okClass && r.opacity === '1' && r.color === 'rgb(126, 242, 160)', JSON.stringify({ ok: r.okClass, op: r.opacity, color: r.color }));
    await sleep(1500);
    const after = await p.evaluate(() => ({
      calls: window.__focusCalls.map(x => x.focusMode),
      show: document.getElementById('focusbox').classList.contains('show'),
      frames: window.__zw.focusFrames
    }));
    ok('单次对焦完成后自动恢复连续对焦', after.calls[after.calls.length - 1] === 'continuous' && after.calls.filter(x => x === 'single-shot').length >= 1, JSON.stringify(after.calls));
    ok('对焦框 1.4 秒后自动消失', after.show === false, String(after.show));
    await p.close();
  }

  // 3. 设备不接受点选区域约束 → 自动退回不带区域的单次对焦
  {
    const p = await newPage({ rejectPoi: true });
    const res = await p.evaluate(() => {
      const vp = document.getElementById('viewport').getBoundingClientRect();
      return window.__zw.handleViewfinderTap(vp.left + vp.width / 2, vp.top + vp.height / 2);
    });
    const calls = await focusCalls(p);
    const shots = calls.filter(x => x.focusMode === 'single-shot');
    ok('点选区域被拒后重试不带区域', res && res.ok && res.mode === 'single-shot' && res.poi === false, JSON.stringify(res));
    ok('重试序列先带区域再不带区域', shots.length >= 2 && !!shots[shots.length - 2].poi && shots[shots.length - 1].poi === null, JSON.stringify(shots));
    await p.close();
  }

  // 4. 只支持 continuous 的设备：点击重新应用连续对焦也能触发对焦
  {
    const p = await newPage({ modes: ['continuous'], poi: false });
    const res = await p.evaluate(() => {
      const vp = document.getElementById('viewport').getBoundingClientRect();
      return window.__zw.handleViewfinderTap(vp.left + vp.width / 2, vp.top + vp.height / 2);
    });
    const calls = await focusCalls(p);
    ok('无单次对焦能力时用连续对焦重设', res && res.ok && res.mode === 'continuous' && calls.length >= 2 && calls[calls.length - 1].focusMode === 'continuous', JSON.stringify({ res, calls }));
    await p.close();
  }

  // 5. 设备完全不暴露对焦约束：只显示对焦框，不报错、不发非法约束
  {
    const p = await newPage({ modes: [], poi: false });
    const r = await p.evaluate(async () => {
      const vp = document.getElementById('viewport').getBoundingClientRect();
      const res = await window.__zw.handleViewfinderTap(vp.left + vp.width / 2, vp.top + vp.height / 2);
      const fb = document.getElementById('focusbox');
      return { supported: window.__zw.focusSupported, calls: window.__focusCalls.length, res, show: fb.classList.contains('show'), okClass: fb.classList.contains('ok') };
    });
    ok('无对焦能力时标记为不支持', r.supported === false && r.calls === 0, JSON.stringify(r));
    ok('仍显示对焦框但不误报对焦成功', r.show === true && r.okClass === false && r.res.ok === false, JSON.stringify(r));
    await p.close();
  }

  // 6. 约束被底层拒绝：不崩、不发成功绿框，保持原状
  {
    const p = await newPage({ rejectAll: true });
    const r = await p.evaluate(async () => {
      const vp = document.getElementById('viewport').getBoundingClientRect();
      const res = await window.__zw.handleViewfinderTap(vp.left + vp.width / 2, vp.top + vp.height / 2);
      const fb = document.getElementById('focusbox');
      return { supported: window.__zw.focusSupported, res, show: fb.classList.contains('show'), okClass: fb.classList.contains('ok') };
    });
    ok('底层拒绝对焦约束时优雅降级', r.res && r.res.ok === false && r.show === true && r.okClass === false && r.supported === false, JSON.stringify(r));
    await p.close();
  }

  // 7. 点顶部按钮不误触发对焦；对焦框贴近边缘会被收进画面内
  {
    const p = await newPage();
    const before = await p.evaluate(() => window.__focusCalls.length);
    await p.click('#btnVerify');
    await sleep(150);
    const r = await p.evaluate(() => ({
      calls: window.__focusCalls.length,
      show: document.getElementById('focusbox').classList.contains('show'),
      doc: document.getElementById('docSheet').classList.contains('open')
    }));
    ok('点击顶部按钮不触发对焦', r.calls === before && r.show === false && r.doc === true, JSON.stringify(r));
    const edge = await p.evaluate(() => {
      document.getElementById('docClose').click();
      const vp = document.getElementById('viewport').getBoundingClientRect();
      window.__zw.handleViewfinderTap(vp.left + 2, vp.top + 2);
      const fb = document.getElementById('focusbox');
      return { left: fb.style.left, top: fb.style.top, show: fb.classList.contains('show') };
    });
    ok('对焦框贴近边缘自动收进屏幕内', edge.left === '42px' && edge.top === '42px' && edge.show, JSON.stringify(edge));
    await p.close();
  }

  await b.close();
  console.log('\n点击对焦专项: ' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
