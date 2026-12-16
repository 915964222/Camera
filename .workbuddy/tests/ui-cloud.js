const puppeteer = require('puppeteer-core');
const path = require('path');

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PAGE = 'file:///' + path.resolve(__dirname, '../../www/index.html').replace(/\\/g, '/');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  PASS  ' + name); }
  else { fail++; console.log('  FAIL  ' + name + (extra !== undefined ? '  → ' + extra : '')); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: 'new',
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
           '--allow-file-access-from-files', '--no-sandbox', '--window-size=420,860']
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 400, height: 820, deviceScaleFactor: 2 });

  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

  await page.evaluateOnNewDocument(() => {
    // 假相机：一块会动的画布，保证 videoWidth 有值
    const mk = () => {
      const cv = document.createElement('canvas'); cv.width = 640; cv.height = 480;
      const ctx = cv.getContext('2d');
      let t = 0;
      setInterval(() => {
        t++;
        ctx.fillStyle = '#1e5fbf'; ctx.fillRect(0, 0, 640, 480);
        ctx.fillStyle = '#f0c040'; ctx.fillRect(40 + (t % 40), 40, 120, 80);
        ctx.fillStyle = '#ffffff'; ctx.font = '28px sans-serif'; ctx.fillText('CAM', 260, 300);
      }, 80);
      return cv.captureStream(25);
    };
    const md = navigator.mediaDevices || {};
    md.getUserMedia = async () => mk();
    md.enumerateDevices = async () => ([
      { kind: 'videoinput', deviceId: 'cam-back', label: 'Back Camera', groupId: 'g1' },
      { kind: 'videoinput', deviceId: 'cam-front', label: 'Front Camera', groupId: 'g2' },
      { kind: 'audioinput', deviceId: 'mic', label: 'Mic', groupId: 'g3' }
    ]);
    Object.defineProperty(navigator, 'mediaDevices', { value: md, configurable: true });

    // 原生云桥的桩
    window.__mock = { enqueued: [], cfg: null, pending: 0, logout: 0, tests: 0, authCalls: [], local: [] };
    window.NativeLocal = {
      save: (b64, name, gallery) => { window.__mock.local.push({ name, gallery, bytes: b64.length }); },
      list: () => { }, thumb: () => { }, read: () => { }, delete: () => { }, export: () => { }, clear: () => { }
    };
    window.NativeCloud = {
      setConfig: j => { window.__mock.cfg = j; },
      enqueue: (b64, name, mime, meta) => {
        window.__mock.enqueued.push({ name, mime, meta, bytes: b64.length });
        window.__mock.pending++;
        setTimeout(() => window.__cloudEvent({ t: 'done', id: 'x', name, pending: 0 }), 40);
      },
      pending: () => window.__mock.pending,
      retryNow: () => { window.__mock.retried = true; },
      test: () => { window.__mock.tests++; setTimeout(() => window.__cloudEvent({ t: 'test', ok: true, msg: '连接正常' }), 30); },
      login: (u, p) => {
        window.__mock.authCalls.push({ op: 'login', u, p });
        setTimeout(() => {
          if (u === 'A1024' && p === '123456') window.__cloudEvent({ t: 'auth', op: 'login', ok: true, uid: u, name: '张伟' });
          else window.__cloudEvent({ t: 'auth', op: 'login', ok: false, msg: '密码不对' });
        }, 40);
      },
      register: (u, n, p) => {
        window.__mock.authCalls.push({ op: 'register', u, n, p });
        setTimeout(() => window.__cloudEvent({ t: 'auth', op: 'register', ok: true, uid: u, name: n }), 40);
      },
      session: () => JSON.stringify({ ok: false }),
      logout: () => { window.__mock.logout++; }
    };
  });

  await page.goto(PAGE, { waitUntil: 'domcontentloaded' });
  await sleep(700);

  // ---- 1. 不强制登录，从「我的」进登录 ----
  ok('启动不弹登录页', await page.$eval('#login', el => !el.classList.contains('show')));
  await page.evaluate(() => document.getElementById('btnMe').click());
  await sleep(220);
  await page.evaluate(() => document.getElementById('meHead').click());
  await sleep(260);
  ok('从我的打开登录页', await page.$eval('#login', el => el.classList.contains('show')));
  ok('登录页标题正确', (await page.$eval('.lg-title', el => el.textContent.trim())) === '水印相机');
  ok('云端未配置时底部提示', (await page.$eval('#lgState', el => el.textContent)).includes('未配置'));

  // ---- 2. 密码太短要拦住 ----
  await page.type('#lgUser', 'A1024');
  await page.type('#lgPass', '123');
  await page.click('#lgSubmit');
  await sleep(120);
  ok('密码不足 6 位被拦截', (await page.$eval('#lgMsg', el => el.textContent)).includes('至少 6 位'));

  // ---- 3. 未配置云端不能登录 ----
  await page.$eval('#lgPass', el => el.value = '');
  await page.type('#lgPass', '123456');
  await page.click('#lgSubmit');
  await sleep(120);
  ok('未配置云端时拒绝登录', (await page.$eval('#lgMsg', el => el.textContent)).includes('配置云端'));

  // ---- 4. 去配置 → 填桶和密钥 ----
  await page.click('#lgCfg');
  await sleep(260);
  ok('从登录页能打开云端设置', await page.$eval('#cloudSheet', el => el.classList.contains('open')));
  ok('配置面板盖在登录页之上，登录页仍在', await page.$eval('#login', el => el.classList.contains('show')));
  const zOrder = await page.evaluate(() => {
    const s = getComputedStyle(document.getElementById('cloudSheet')).zIndex;
    const l = getComputedStyle(document.getElementById('login')).zIndex;
    return Number(s) > Number(l);
  });
  ok('配置面板层级高于登录页', zOrder === true);

  await page.$eval('#csEndpoint', el => el.value = '');
  await page.type('#csEndpoint', 'https://u3-eu.altare.global');
  await page.$eval('#csBucket', el => el.value = '');
  await page.type('#csBucket', 'zw-photos');
  await page.$eval('#csAk', el => el.value = '');
  await page.type('#csAk', 'AKIAEXAMPLE0001');
  await page.$eval('#csSk', el => el.value = '');
  await page.type('#csSk', 'secretkey0001');
  // 默认是开的（本地也能用），这里手动关掉，验证开关确实生效
  ok('相册开关默认开启', await page.$eval('#csKeep', el => el.checked));
  await page.evaluate(() => { const c = document.getElementById('csKeep'); if (c.checked) c.click(); });
  await page.click('#csSave');
  await sleep(300);

  const cfg = await page.evaluate(() => JSON.parse(localStorage.getItem('zw_cloud_config') || '{}'));
  ok('配置写入 localStorage', cfg.bucket === 'zw-photos' && cfg.ak === 'AKIAEXAMPLE0001');
  ok('配置已推给原生', (await page.evaluate(() => window.__mock.cfg || '')).includes('zw-photos'));
  ok('未填公开域名时留空', !cfg.publicBase);
  ok('保存后仍停在登录页', await page.$eval('#login', el => el.classList.contains('show')));

  // ---- 5. 登录成功 ----
  await page.evaluate(() => document.getElementById('login').classList.add('show'));
  await page.$eval('#lgUser', el => el.value = '');
  await page.type('#lgUser', 'A1024');
  await page.$eval('#lgPass', el => el.value = '');
  await page.type('#lgPass', '123456');
  await page.evaluate(() => document.getElementById('lgSubmit').click());
  await sleep(700);
  const dbg = await page.evaluate(() => ({ msg: document.getElementById('lgMsg').textContent, calls: window.__mock.authCalls, btnDisabled: document.getElementById('lgSubmit').disabled, uid: document.getElementById('lgUser').value, cfg: localStorage.getItem('zw_cloud_config') }));
  console.log('  [dbg]', JSON.stringify(dbg));
  ok('登录后收起登录页', !(await page.$eval('#login', el => el.classList.contains('show'))));
  const call = await page.evaluate(() => window.__mock.authCalls.slice(-1)[0]);
  ok('登录参数传对', call && call.u === 'A1024' && call.p === '123456', JSON.stringify(call));

  const owner = await page.evaluate(() => window.__zw.line1);
  ok('责任人自动填成 姓名 · 工号', owner === '张伟 · A1024', owner);

  // ---- 6. 账号面板显示当前用户 ----
  await page.click('#btnMore');
  await sleep(260);
  const moreVal = await page.$eval('#moreCloudVal', el => el.textContent);
  ok('更多面板显示云端已连接', moreVal === '已连接', moreVal);
  await page.evaluate(() => document.getElementById('moreCloud').click());
  await sleep(300);
  ok('账号面板显示用户', (await page.$eval('#csUser', el => el.textContent)).includes('张伟'));
  ok('数据存储说明改为云端', (await page.$eval('#storeText', el => el.textContent)).includes('云端'));

  // ---- 7. 测试连接 ----
  await page.click('#csTest');
  await sleep(300);
  ok('测试连接调用原生', (await page.evaluate(() => window.__mock.tests)) >= 1);
  await page.$eval('#cloudSheet', el => el.classList.remove('open'));
  await sleep(200);

  // ---- 8. 拍照：默认只进云端 ----
  const before = await page.evaluate(() => window.__mock.enqueued.length);
  await page.click('#btnShot');
  await sleep(1400);
  const after = await page.evaluate(() => window.__mock.enqueued);
  ok('拍完入队一张', after.length === before + 1, '入队 ' + (after.length - before) + ' 张');

  const item = after[after.length - 1];
  ok('文件名以工号为前缀', /^ZW_A1024_\d{8}_\d{6}\.jpg$/.test(item.name), item.name);
  ok('MIME 是 image/jpeg', item.mime === 'image/jpeg', item.mime);
  ok('携带工单元数据', !!item.meta && JSON.parse(item.meta).user === 'A1024', item.meta);
  ok('图片字节非空', item.bytes > 10000, item.bytes);

  // 未开启「同时存相册」时：本机网盘仍留一份（本地也能用），但不写系统相册
  const lc = await page.evaluate(() => window.__mock.local.slice());
  ok('本机网盘留了一份', lc.length >= 1, JSON.stringify(lc));
  ok('未开相册开关则不写系统相册', lc.every(x => x.gallery === false), JSON.stringify(lc));

  // ---- 9. 退出登录 ----
  page.on('dialog', async d => { await d.accept(); });
  await page.click('#btnMore');
  await sleep(200);
  await page.click('#moreCloud');
  await sleep(260);
  await page.click('#csLogout');
  await sleep(500);
  ok('退出登录后回到登录页', await page.$eval('#login', el => el.classList.contains('show')));
  ok('退出登录调用了原生', (await page.evaluate(() => window.__mock.logout)) === 1);

  ok('无 JS 异常', errors.length === 0, errors.join(' | '));

  await page.screenshot({ path: path.resolve(__dirname, 'shot-login.png') });
  console.log('\n通过 ' + pass + ' / 失败 ' + fail);
  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
