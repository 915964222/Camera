// 在线升级回归：版本比对、清单解析、提示、下载进度、安装、授权、容错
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

// __up.mock: 'new'(有新版) / 'same'(已最新) / 'bad'(清单坏) / 'none'(无地址)
const MANIFEST = JSON.stringify({
  versionCode: 30, versionName: '2.0.0',
  apkUrl: 'https://cdn.example.com/app-v2.apk',
  notes: '1. 修复定位\n2. 详细地址', size: 4500000
});
const FAKE = `
window.__up = { mock: 'new', events: [], downloads: [], installs: 0, perms: 0, prog: [10, 50, 100] };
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
    appVersion() { return '25|1.8.8'; },
    fetchManifest(url) {
      const m = window.__up.mock;
      let body = ${JSON.stringify(MANIFEST)};
      if (m === 'bad') body = 'not json';
      else if (m === 'none') body = '';
      else if (m === 'same') body = JSON.stringify({ versionCode: 25, versionName: '1.8.8', apkUrl: 'https://cdn.example.com/app-v188.apk' });
      setTimeout(() => window.__manifestHttp && window.__manifestHttp(body), 10);
      return true;
    },
    downloadApk(url) {
      window.__up.downloads.push(url);
      window.__up.prog.forEach(p => window.__updateEvent && window.__updateEvent({ t: 'progress', pct: p }));
      setTimeout(() => window.__updateEvent && window.__updateEvent({ t: 'downloaded', size: 4500000 }), 20);
      return true;
    },
    canInstall() { return true; },
    installApk() { window.__up.installs++; return true; },
    requestInstall() { window.__up.perms++; }
  };
})();`;

async function newPage(mock) {
  const p = await b.newPage();
  await p.setViewport({ width: 400, height: 820 });
  p.on('pageerror', e => { fail++; console.log('  FAIL  页面异常  →  ' + e.message); });
  await p.evaluateOnNewDocument(FAKE);
  await p.goto(PAGE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await p.evaluate(() => localStorage.clear());
  await p.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  await sleep(200);
  if (mock) await p.evaluate(m => { window.__up.mock = m; }, mock);
  return p;
}

let b;
(async () => {
  b = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: ['--allow-file-access-from-files', '--no-sandbox']
  });

  // 1. 版本号从原生桥读取（不再写死 1.8.5）
  {
    const p = await newPage();
    const r = await p.evaluate(() => ({ code: window.__zw.appVerCode, name: window.__zw.appVerName, txt: document.getElementById('verText').textContent }));
    ok('版本号读原生真实值', r.code === 25 && r.name === '1.8.8' && r.txt === '1.8.8', JSON.stringify(r));
    await p.close();
  }

  // 2. 清单解析：完整格式 + 别名兼容
  {
    const p = await newPage();
    const r = await p.evaluate(() => ({
      full: window.__zw.parseManifest({ versionCode: 30, versionName: '2.0', apkUrl: 'https://x.com/a.apk', notes: '说明', size: 100 }),
      alias: window.__zw.parseManifest({ code: 31, url: 'https://x.com/b.apk', desc: '别名' }),
      bad: window.__zw.parseManifest({ code: 32 }),
      zero: window.__zw.parseManifest({ code: 0, url: 'https://x.com/a.apk' })
    }));
    ok('完整清单解析', r.full && r.full.code === 30 && r.full.url === 'https://x.com/a.apk', JSON.stringify(r.full));
    ok('别名兼容', r.alias && r.alias.code === 31 && r.alias.notes === '别名', JSON.stringify(r.alias));
    ok('缺apkUrl视为无效', r.bad === null, JSON.stringify(r.bad));
    ok('code为0视为无效', r.zero === null, JSON.stringify(r.zero));
    await p.close();
  }

  // 3. 有新版 → 弹升级提示，内容正确
  {
    const p = await newPage();
    await p.evaluate(() => { window.__zw.updateUrl = 'https://example.com/version.json'; return window.__zw.checkUpdate(false); });
    const r = await p.evaluate(() => ({
      open: document.getElementById('updateSheet').classList.contains('open'),
      title: document.getElementById('upTitle').textContent,
      meta: document.getElementById('upMeta').textContent,
      notes: document.getElementById('upNotes').textContent
    }));
    ok('有新版弹出升级提示', r.open === true, JSON.stringify(r));
    ok('显示新旧版本号', /1\.8\.8/.test(r.meta) && /2\.0\.0/.test(r.meta), r.meta);
    ok('显示更新说明', /修复定位/.test(r.notes), r.notes);
    ok('显示包大小', /MB/.test(r.meta), r.meta);
    await p.close();
  }

  // 4. 已是最新 → 不弹提示
  {
    const p = await newPage('same');
    await p.evaluate(() => { window.__zw.updateUrl = 'https://example.com/version.json'; return window.__zw.checkUpdate(true); });
    const r = await p.evaluate(() => ({
      open: document.getElementById('updateSheet').classList.contains('open'),
      val: document.getElementById('valCheckUpdate').textContent
    }));
    ok('已最新不弹提示', r.open === false, JSON.stringify(r));
    ok('设置显示已是最新', /已是最新/.test(r.val), r.val);
    await p.close();
  }

  // 5. 未配置地址 → 静默不查
  {
    const p = await newPage();
    await p.evaluate(() => { window.__zw.updateUrl = ''; return window.__zw.checkUpdate(false); });
    const r = await p.evaluate(() => ({ calls: window.__up.downloads.length, open: document.getElementById('updateSheet').classList.contains('open') }));
    ok('无地址不检查', r.calls === 0 && r.open === false, JSON.stringify(r));
    await p.close();
  }

  // 6. 清单损坏 → 不弹提示、不崩
  {
    const p = await newPage('bad');
    await p.evaluate(() => { window.__zw.updateUrl = 'https://example.com/version.json'; return window.__zw.checkUpdate(false); });
    const r = await p.evaluate(() => ({ open: document.getElementById('updateSheet').classList.contains('open') }));
    ok('坏清单不弹提示', r.open === false, JSON.stringify(r));
    await p.close();
  }

  // 7. 点击立即更新 → 下载进度 → 自动安装
  {
    const p = await newPage();
    await p.evaluate(() => { window.__zw.updateUrl = 'https://example.com/version.json'; return window.__zw.checkUpdate(false); });
    await p.evaluate(() => document.getElementById('upAction').click());
    await sleep(80);
    const r = await p.evaluate(() => ({
      downloads: window.__up.downloads,
      installs: window.__up.installs,
      bar: document.getElementById('upProgBar').style.width,
      progText: document.getElementById('upProgText').textContent,
      btn: document.getElementById('upAction').textContent
    }));
    ok('调用原生下载且URL正确', r.downloads.length === 1 && /app-v2\.apk/.test(r.downloads[0]), JSON.stringify(r.downloads));
    ok('下载进度回调落地', r.bar === '100%', r.bar);
    ok('下载完成自动安装', r.installs === 1, String(r.installs));
    await p.close();
  }

  // 8. needPerm 事件 → 按钮变「去授权」，点击跳系统设置
  {
    const p = await newPage();
    await p.evaluate(() => { window.__zw.updateUrl = 'https://example.com/version.json'; return window.__zw.checkUpdate(false); });
    await p.evaluate(() => window.__updateEvent({ t: 'needPerm' }));
    const before = await p.evaluate(() => ({ txt: document.getElementById('upAction').textContent }));
    ok('需授权时按钮变去授权', before.txt === '去授权', before.txt);
    await p.evaluate(() => document.getElementById('upAction').click());
    const after = await p.evaluate(() => ({ perms: window.__up.perms }));
    ok('点击跳系统授权页', after.perms === 1, JSON.stringify(after));
    await p.close();
  }

  // 9. fail 事件 → 重试按钮，再点重新下载
  {
    const p = await newPage();
    await p.evaluate(() => { window.__zw.updateUrl = 'https://example.com/version.json'; return window.__zw.checkUpdate(false); });
    await p.evaluate(() => window.__updateEvent({ t: 'fail', msg: '网络错误' }));
    const r1 = await p.evaluate(() => ({ txt: document.getElementById('upAction').textContent, ptext: document.getElementById('upProgText').textContent }));
    ok('失败显示重试与原因', r1.txt === '重试下载' && /网络错误/.test(r1.ptext), JSON.stringify(r1));
    await p.evaluate(() => document.getElementById('upAction').click());
    await sleep(60);
    const r2 = await p.evaluate(() => ({ n: window.__up.downloads.length }));
    ok('点击重试重新下载', r2.n === 1, JSON.stringify(r2));
    await p.close();
  }

  // 10. 更新地址持久化
  {
    const p = await newPage();
    await p.evaluate(() => {
      const KEY = 'zhuangwei_watermark_config';
      const c = JSON.parse(localStorage.getItem(KEY) || '{}');
      c.updateUrl = 'https://cdn.example.com/version.json';
      localStorage.setItem(KEY, JSON.stringify(c));
    });
    await p.reload({ waitUntil: 'domcontentloaded' });
    await sleep(150);
    const r = await p.evaluate(() => ({ url: window.__zw.updateUrl, txt: document.getElementById('valUpdateUrl').textContent }));
    ok('更新地址重启后保留', r.url === 'https://cdn.example.com/version.json', r.url);
    ok('设置面板显示地址', /cdn\.example\.com/.test(r.txt), r.txt);
    await p.close();
  }

  // 11. 内置默认更新源：空配置自动使用国内地址
  {
    const p = await newPage();
    const r = await p.evaluate(() => ({ url: window.__zw.updateUrl, txt: document.getElementById('valUpdateUrl').textContent }));
    ok('空配置自动使用内置升级源', /watermark-cam-update\.app\.workbuddy\.host\/version\.json\?sharecode=/.test(r.url), r.url);
    ok('设置面板显示内置源', /watermark-cam-update/.test(r.txt), r.txt);
    await p.close();
  }

  // 12. 旧失效地址自动迁移（GitHub raw / 缺 sharecode）
  {
    const p = await newPage();
    await p.evaluate(() => {
      const KEY = 'zhuangwei_watermark_config';
      const c = JSON.parse(localStorage.getItem(KEY) || '{}');
      c.updateUrl = 'https://raw.githubusercontent.com/915964222/Camera/master/version.json';
      localStorage.setItem(KEY, JSON.stringify(c));
    });
    await p.reload({ waitUntil: 'domcontentloaded' });
    await sleep(150);
    let url = await p.evaluate(() => window.__zw.updateUrl);
    ok('GitHub raw 旧地址自动迁移', /watermark-cam-update\.app\.workbuddy\.host/.test(url), url);
    await p.evaluate(() => {
      const KEY = 'zhuangwei_watermark_config';
      const c = JSON.parse(localStorage.getItem(KEY) || '{}');
      c.updateUrl = 'https://watermark-cam-update.app.workbuddy.host/version.json';
      localStorage.setItem(KEY, JSON.stringify(c));
    });
    await p.reload({ waitUntil: 'domcontentloaded' });
    await sleep(150);
    url = await p.evaluate(() => window.__zw.updateUrl);
    ok('缺 sharecode 的旧发布地址自动迁移', /sharecode=/.test(url), url);
    await p.close();
  }

  // 13. 启动自动检查并弹提示（不点任何按钮）
  {
    const p = await newPage('new');
    await sleep(2700);
    const r = await p.evaluate(() => ({ open: document.getElementById('updateSheet').classList.contains('open'), title: document.getElementById('upTitle').textContent }));
    ok('启动自动检查并弹出升级提示', r.open === true && /2\.0\.0/.test(r.title), JSON.stringify(r));
    await p.close();
  }

  await b.close();
  console.log('\n在线升级专项: ' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
