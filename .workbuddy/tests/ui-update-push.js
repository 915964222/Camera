// 更新推送可靠性：冷启动检查、回到前台补查、失败自动重试、关闭同版本不重复弹、新版本再弹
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

// 模拟原生桥：appVersion=45|1.9.18；清单默认 46|1.9.19；可切换失败 / 版本号
const FAKE = `
window.__up = { calls: 0, failFirst: 0, manifestCode: 46, manifestName: '1.9.19' };
(function () {
  const cv = document.createElement('canvas'); cv.width = 320; cv.height = 240;
  const md = navigator.mediaDevices || {};
  md.getUserMedia = async () => cv.captureStream(5);
  md.enumerateDevices = async () => ([{ kind: 'videoinput', deviceId: 'a', label: 'Back' }]);
  Object.defineProperty(navigator, 'mediaDevices', { value: md, configurable: true });
  delete navigator.geolocation;
  Object.defineProperty(navigator, 'geolocation', { value: undefined, configurable: true });
  const realFetch = window.fetch.bind(window);
  window.fetch = (u, o) => {
    if (/timeapi|open-meteo/.test(String(u))) return Promise.reject(new Error('blocked'));
    return realFetch(u, o);
  };
  window.NativeSaver = { requestCameraPermission: () => true, saveFile() {}, exitApp() {} };
  window.NativeCloud = {
    appVersion() { return '45|1.9.18'; },
    fetchManifest(url) {
      const u = window.__up;
      u.calls++;
      let body = '';
      if (u.failFirst > 0) u.failFirst--;
      else body = JSON.stringify({
        versionCode: u.manifestCode,
        versionName: u.manifestName,
        apkUrl: 'https://cdn.example.com/app-new.apk',
        notes: '修复已知问题', size: 4500000
      });
      setTimeout(() => window.__manifestHttp && window.__manifestHttp(body), 10);
      return true;
    },
    downloadApk() { return true; },
    canInstall() { return true; },
    installApk() { return true; },
    requestInstall() { }
  };
})();`;

let b;
async function newPage(setup) {
  const p = await b.newPage();
  await p.setViewport({ width: 400, height: 820 });
  p.on('pageerror', e => { fail++; console.log('  FAIL  页面异常  →  ' + e.message); });
  await p.evaluateOnNewDocument(FAKE);
  await p.goto(PAGE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await p.evaluate(() => localStorage.clear());
  await p.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  if (setup) await p.evaluate(setup);
  return p;
}
const sheetOpen = p => p.evaluate(() => document.getElementById('updateSheet').classList.contains('open'));
const upCalls = p => p.evaluate(() => window.__up.calls);

(async () => {
  b = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--allow-file-access-from-files', '--no-sandbox']
  });

  // 1. 冷启动自动检查并弹升级提示
  {
    const p = await newPage();
    await sleep(2900);
    const r = await p.evaluate(() => ({
      open: document.getElementById('updateSheet').classList.contains('open'),
      title: document.getElementById('upTitle').textContent,
      calls: window.__up.calls,
      val: document.getElementById('valCheckUpdate').textContent
    }));
    ok('冷启动自动检查弹出新版本', r.open === true && /1\.9\.19/.test(r.title), JSON.stringify(r));
    ok('冷启动只请求一次清单', r.calls === 1, String(r.calls));
    ok('设置项显示发现新版本', /发现新版本 1\.9\.19/.test(r.val), r.val);
    await p.close();
  }

  // 2. 应用在后台被重新唤起（页面未重载）→ visibilitychange 触发补查
  {
    const p = await newPage();
    await sleep(400);   // 早于启动 2.2s 的定时检查
    await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await sleep(300);
    const r1 = await p.evaluate(() => ({
      open: document.getElementById('updateSheet').classList.contains('open'),
      calls: window.__up.calls
    }));
    ok('回前台立即检查并弹出更新', r1.open === true && r1.calls === 1, JSON.stringify(r1));
    await sleep(2600);  // 启动定时检查到点，但弹窗已开，不应重复请求
    const r2 = await p.evaluate(() => window.__up.calls);
    ok('弹窗已开时不重复请求清单', r2 === 1, String(r2));
    await p.close();
  }

  // 3. 冷启动时清单拉取失败 → 5 秒后自动重试成功并弹出（不再一次失败就永远错过）
  {
    const p = await newPage(() => { window.__up.failFirst = 1; });
    await sleep(3300);
    const r1 = await p.evaluate(() => ({ open: document.getElementById('updateSheet').classList.contains('open'), calls: window.__up.calls }));
    ok('首次拉取失败不弹窗', r1.open === false && r1.calls === 1, JSON.stringify(r1));
    await sleep(5200);
    const r2 = await p.evaluate(() => ({
      open: document.getElementById('updateSheet').classList.contains('open'),
      calls: window.__up.calls,
      title: document.getElementById('upTitle').textContent
    }));
    ok('失败后自动重试并弹出更新', r2.open === true && r2.calls >= 2 && /1\.9\.19/.test(r2.title), JSON.stringify(r2));
    await p.close();
  }

  // 4. 关闭弹窗后同版本不再自动弹；手动检查仍能弹；新版本会再次推送
  {
    const p = await newPage();
    await sleep(2800);
    ok('先弹出 1.9.19', await sheetOpen(p));
    await p.click('#upCancel');
    await sleep(100);
    const s1 = await p.evaluate(() => ({
      open: document.getElementById('updateSheet').classList.contains('open'),
      skip: window.__zw.upSkipCode,
      saved: JSON.parse(localStorage.getItem('zhuangwei_update_skip') || '{}').code
    }));
    ok('关闭后记住已跳过版本并持久化', s1.open === false && s1.skip === 46 && s1.saved === 46, JSON.stringify(s1));

    await p.evaluate(() => window.__zw.autoCheckUpdate(true));
    await sleep(200);
    const s2 = await p.evaluate(() => ({
      open: document.getElementById('updateSheet').classList.contains('open'),
      calls: window.__up.calls
    }));
    ok('同一版本自动检查不再打扰', s2.open === false && s2.calls === 2, JSON.stringify(s2));

    await p.evaluate(() => window.__zw.checkUpdate(true));
    await sleep(200);
    const s3 = await p.evaluate(() => ({
      open: document.getElementById('updateSheet').classList.contains('open'),
      skip: window.__zw.upSkipCode
    }));
    ok('手动检查更新仍会弹出', s3.open === true, JSON.stringify(s3));
    await p.click('#upCancel');
    await sleep(80);

    await p.evaluate(() => { window.__up.manifestCode = 47; window.__up.manifestName = '1.9.20'; window.__zw.autoCheckUpdate(true); });
    await sleep(250);
    const s4 = await p.evaluate(() => ({
      open: document.getElementById('updateSheet').classList.contains('open'),
      title: document.getElementById('upTitle').textContent
    }));
    ok('出现更新的版本会再次自动推送', s4.open === true && /1\.9\.20/.test(s4.title), JSON.stringify(s4));
    await p.click('#upCancel');
    await sleep(80);

    await p.evaluate(() => { window.__up.manifestCode = 45; window.__up.manifestName = '1.9.18'; window.__zw.autoCheckUpdate(true); });
    await sleep(250);
    const s5 = await p.evaluate(() => ({
      open: document.getElementById('updateSheet').classList.contains('open'),
      skip: window.__zw.upSkipCode,
      saved: localStorage.getItem('zhuangwei_update_skip')
    }));
    ok('升级到最新后清除跳过记录', s5.open === false && s5.skip === 0 && s5.saved === null, JSON.stringify(s5));
    await p.close();
  }

  // 5. 常驻前台定时巡检 + 联网恢复监听（源码级确认）
  {
    const src = fs.readFileSync(path.resolve(__dirname, '../../www/index.html'), 'utf8');
    ok('存在 5 分钟定时巡检', /setInterval\(\(\) => \{ autoCheckUpdate\(false\); \}, 5 \* 60 \* 1000\)/.test(src));
    ok('存在联网恢复补查', /addEventListener\('online', \(\) => \{ autoCheckUpdate\(true\); \}\)/.test(src));
    ok('回前台入口调用自动检查', /window\.__zwResume = function \(\) \{[\s\S]{0,160}autoCheckUpdate\(false\);/.test(src));
    ok('失败重试间隔为 5s/15s 两次', /const UP_RETRY_MS = \[5000, 15000\]/.test(src));
  }

  await b.close();
  console.log('\n更新推送可靠性: ' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
