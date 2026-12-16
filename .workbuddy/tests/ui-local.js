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
      '--allow-file-access-from-files', '--no-sandbox']
  });
  const p = await b.newPage();
  await p.setViewport({ width: 400, height: 820, deviceScaleFactor: 2 });
  p.on('pageerror', e => { fail++; console.log('  FAIL  页面异常  →  ' + e.message); });
  p.on('dialog', async d => { await d.accept(); });

  await p.evaluateOnNewDocument(() => {
    // 假摄像头
    const cv = document.createElement('canvas'); cv.width = 640; cv.height = 480;
    const c = cv.getContext('2d'); let t = 0;
    setInterval(() => {
      t++;
      const g = c.createLinearGradient(0, 0, 640, 480);
      g.addColorStop(0, '#25425f'); g.addColorStop(1, '#0e1620');
      c.fillStyle = g; c.fillRect(0, 0, 640, 480);
      c.fillStyle = '#e8b04b'; c.fillRect(60 + (t % 20), 140, 180, 120);
    }, 80);
    const md = navigator.mediaDevices || {};
    md.getUserMedia = async () => cv.captureStream(25);
    md.enumerateDevices = async () => ([{ kind: 'videoinput', deviceId: 'a', label: 'Back' }]);
    Object.defineProperty(navigator, 'mediaDevices', { value: md, configurable: true });
    navigator.geolocation = { getCurrentPosition(f, e) { if (e) e({ code: 1 }); }, watchPosition() { return 0; }, clearWatch() { } };

    // ---- 假本机网盘 ----
    const thumb = (hue) => {
      const c2 = document.createElement('canvas'); c2.width = 120; c2.height = 120;
      const x = c2.getContext('2d');
      const g = x.createLinearGradient(0, 0, 120, 120);
      g.addColorStop(0, `hsl(${hue},38%,34%)`); g.addColorStop(1, `hsl(${hue},30%,16%)`);
      x.fillStyle = g; x.fillRect(0, 0, 120, 120);
      x.fillStyle = `hsl(${(hue + 40) % 360},60%,58%)`; x.fillRect(14, 44, 38, 52);
      return c2.toDataURL('image/jpeg', .8);
    };
    window.__saved = [];
    window.__localList = [];
    for (let i = 0; i < 4; i++) {
      window.__localList.push({
        name: 'ZW_A1024_20261209_16081' + i + '.jpg',
        size: 1200000 + i * 40000,
        time: Date.now() - i * 60000
      });
    }
    window.NativeLocal = {
      save(b64, name, gallery) {
        window.__saved.push({ name, gallery, len: (b64 || '').length });
        window.__localList.unshift({ name, size: 1400000, time: Date.now() });
        setTimeout(() => window.__localEvent({ t: 'saved', ok: true, name, size: 1400000, time: Date.now(), gallery: !!gallery }), 10);
      },
      list() {
        setTimeout(() => window.__localEvent({
          t: 'list', ok: true, items: window.__localList.slice(),
          count: window.__localList.length,
          total: window.__localList.reduce((a, x) => a + x.size, 0)
        }), 15);
      },
      thumb(name) {
        const i = window.__localList.findIndex(x => x.name === name);
        setTimeout(() => window.__cloudEventThumb(name, thumb((i * 57) % 360)), 12);
      },
      read(name) {
        setTimeout(() => window.__localEvent({
          t: 'read', ok: true, name, mime: 'image/jpeg',
          data: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwcJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPDs0NDT/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q=='
        }), 15);
      },
      delete(name) {
        window.__localList = window.__localList.filter(x => x.name !== name);
        setTimeout(() => window.__localEvent({ t: 'deleted', name, ok: true }), 12);
      },
      export(name) { window.__exported = name; setTimeout(() => window.__localEvent({ t: 'exported', name, ok: true }), 12); },
      clear() {
        const n = window.__localList.length; window.__localList = [];
        setTimeout(() => window.__localEvent({ t: 'cleared', ok: true, count: n }), 12);
      }
    };
    // thumb 事件走 localEvent，这里包一层方便复用
    window.__cloudEventThumb = (name, data) => window.__localEvent({ t: 'thumb', name, data });

    // ---- 假云端 ----
    window.NativeCloud = {
      setConfig() { }, enqueue(b64, name) { window.__enq = (window.__enq || []); window.__enq.push(name); },
      pending: () => 0, retryNow() { }, test() { },
      login(u, s) { setTimeout(() => window.__cloudEvent({ t: 'auth', op: 'login', ok: true, uid: u, name: '张伟' }), 30); },
      register() { }, session: () => JSON.stringify({ ok: false }), logout() { },
      list() { }, thumb() { }, deleteObject() { }, photoUrl() { }, queueDetail() { },
      dropItem() { }, retryItem() { }, changePassword() { }, setRecovery() { }, resetPassword() { },
      accountInfo() { }, saveCloud() { }, recStart() { }, recChunk() { }, recFinish() { }
    };
  });

  await p.goto(PAGE, { waitUntil: 'domcontentloaded' });
  await sleep(700);

  console.log('\n[1] 未登录也能用');
  ok('首次启动不弹登录页', await p.$eval('#login', el => !el.classList.contains('show')));
  ok('登录页仍在 DOM 里（按需打开）', await p.$eval('#lgLocal', el => !!el));
  ok('未登录不强制写本地模式标记', await p.evaluate(() => localStorage.getItem('zw_local_mode')) === null);
  // 从「我的」进登录页再退出来，确认不是单向门
  await p.evaluate(() => { document.getElementById('btnMe').click(); });
  await sleep(220);
  await p.evaluate(() => document.getElementById('meHead').click());
  await sleep(260);
  ok('点用户卡能打开登录页', await p.$eval('#login', el => el.classList.contains('show')));
  ok('返回键能退出登录页', await p.evaluate(() => window.__zwBack()) === '1');
  await sleep(160);
  ok('退出后登录页收起', await p.$eval('#login', el => !el.classList.contains('show')));

  await sleep(600);
  ok('取景器有画面', await p.evaluate(() => {
    const c = document.getElementById('canvas');
    return c.width > 0 && c.height > 0;
  }));

  console.log('\n[2] 未登录拍照 → 进本机网盘');
  await p.evaluate(() => window.__zw.shot());
  await sleep(900);
  const saved = await p.evaluate(() => window.__saved.slice());
  ok('调用了本机保存', saved.length === 1, JSON.stringify(saved));
  ok('文件名符合规范', saved[0] && /^ZW_.*\.jpg$/.test(saved[0].name), saved[0] && saved[0].name);
  ok('默认同时写系统相册', saved[0] && saved[0].gallery === true);
  ok('未登录不上传云端', await p.evaluate(() => !window.__enq || window.__enq.length === 0));

  console.log('\n[3] 我的面板');
  await p.evaluate(() => document.getElementById('btnMe').click());
  await sleep(300);
  ok('我的面板打开', await p.$eval('#meSheet', el => el.classList.contains('open')));
  ok('显示未登录', (await p.$eval('#meName', el => el.textContent)).indexOf('未登录') >= 0);
  ok('标记为未登录', await p.$eval('#mePill', el => el.textContent) === '未登录');
  ok('功能格子 8 个', await p.evaluate(() => document.querySelectorAll('#meSheet .me-cell').length) === 8);
  ok('网盘行显示张数', /张/.test(await p.$eval('#meLocalSub', el => el.textContent)), await p.$eval('#meLocalSub', el => el.textContent));

  console.log('\n[4] 个人网盘');
  await p.evaluate(() => document.getElementById('meLocal').click());
  await sleep(420);
  ok('网盘面板打开', await p.$eval('#localSheet', el => el.classList.contains('open')));
  const cells = await p.evaluate(() => document.querySelectorAll('#localGrid .cell').length);
  ok('列出本机照片', cells === 5, 'cells=' + cells);
  ok('缩略图已回填', await p.evaluate(() => document.querySelectorAll('#localGrid .cell img').length) >= 3);
  ok('计数带容量', /项/.test(await p.$eval('#localCnt', el => el.textContent)), await p.$eval('#localCnt', el => el.textContent));

  await p.evaluate(() => document.querySelector('#localGrid .cell').click());
  await sleep(360);
  ok('打开本机查看器', await p.$eval('#viewer', el => el.classList.contains('show')));
  ok('本机隐藏分享按钮', await p.$eval('#vwShare', el => el.style.display) === 'none');
  await p.evaluate(() => document.getElementById('vwSave').click());
  await sleep(200);
  ok('导出到相册走本机接口', await p.evaluate(() => !!window.__exported));

  await p.evaluate(() => document.getElementById('vwDel').click());
  await sleep(320);
  ok('删除后查看器关闭', await p.$eval('#viewer', el => !el.classList.contains('show')));
  ok('列表少一项', await p.evaluate(() => document.querySelectorAll('#localGrid .cell').length) === 4);

  console.log('\n[5] 延迟拍摄');
  await p.evaluate(() => document.getElementById('localClose').click());
  await sleep(200);
  await p.evaluate(() => document.getElementById('btnMe').click());
  await sleep(260);
  await p.evaluate(() => document.querySelector('#meSheet .me-cell[data-go="timer"]').click());
  await sleep(280);
  ok('延迟面板打开', await p.$eval('#timerSheet', el => el.classList.contains('open')));
  await p.evaluate(() => document.querySelector('#timerOpts .timer-opt[data-t="3"]').click());
  await sleep(220);
  ok('记录 3 秒', await p.evaluate(() => localStorage.getItem('zw_shot_delay')) === '3');

  const before = await p.evaluate(() => window.__saved.length);
  await p.evaluate(() => window.__zw.shot());
  await sleep(400);
  ok('显示倒计时', await p.$eval('#countdown', el => el.classList.contains('show')));
  ok('倒计时期间不拍', await p.evaluate(() => window.__saved.length) === before);
  await p.evaluate(() => window.__zw.shot());
  await sleep(200);
  ok('再按一次取消', await p.$eval('#countdown', el => !el.classList.contains('show')));
  await sleep(1200);
  ok('取消后不会补拍', await p.evaluate(() => window.__saved.length) === before);

  await p.evaluate(() => window.__zw.shot());
  await sleep(3600);
  ok('3 秒后自动拍', await p.evaluate(() => window.__saved.length) === before + 1);

  console.log('\n[6] 登录后双写');
  ok('延迟设置跨重启保留', await p.evaluate(() => localStorage.getItem('zw_shot_delay')) === '3');
  // 关掉延迟再重启：否则这一枪会先进 3 秒倒计时
  await p.evaluate(() => {
    localStorage.setItem('zw_shot_delay', '0');
    localStorage.setItem('zw_cloud_config', JSON.stringify({
      endpoint: 'https://u3-eu.altare.global', region: 'eu', bucket: 'b1', ak: 'a', sk: 's',
      prefix: 'watermark', publicBase: '', onlyWifi: false, keepLocal: true, cv: 2
    }));
    location.reload();
  });
  await sleep(1100);
  ok('重启后仍不弹登录', await p.$eval('#login', el => !el.classList.contains('show')));
  await p.evaluate(() => { document.getElementById('btnMe').click(); });
  await sleep(240);
  await p.evaluate(() => document.getElementById('meHead').click());
  await sleep(320);
  ok('点用户卡进登录', await p.$eval('#login', el => el.classList.contains('show')));
  await p.type('#lgUser', 'A1024');
  await p.type('#lgPass', '123456');
  await p.evaluate(() => document.getElementById('lgSubmit').click());
  await sleep(900);
  ok('登录成功收起', await p.$eval('#login', el => !el.classList.contains('show')));
  ok('登录后退出本地模式', await p.evaluate(() => localStorage.getItem('zw_local_mode')) === null);

  const b1 = await p.evaluate(() => window.__saved.length);
  await p.evaluate(() => window.__zw.shot());
  await sleep(1000);
  ok('登录后仍存本机', await p.evaluate(() => window.__saved.length) === b1 + 1);
  ok('同时进云端队列', await p.evaluate(() => (window.__enq || []).length) >= 1);

  console.log('\n[7] 配置默认值');
  const cfg = await p.evaluate(() => JSON.parse(localStorage.getItem('zw_cloud_config') || '{}'));
  ok('keepLocal 默认为真', cfg.keepLocal === true, JSON.stringify(cfg.keepLocal));

  console.log('\n----------------------------------------');
  console.log(`  通过 ${pass} 项，失败 ${fail} 项`);
  await b.close();
  process.exit(fail ? 1 : 0);
})();
