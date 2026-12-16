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

const PX = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

function item(i, video) {
  return {
    key: 'watermark/A1024/2026120' + (i % 9) + '/ZW_A1024_1608' + i + (video ? '.mp4' : '.jpg'),
    name: 'ZW_A1024_1608' + i + (video ? '.mp4' : '.jpg'),
    size: video ? 52428800 : 1843200 + i * 1000,
    time: '2026-12-0' + (1 + (i % 8)) + ' 16:0' + (i % 6),
    url: 'https://u3-eu.altare.global/b/watermark/x.jpg?X-Amz-Signature=abc' + i
  };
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
    const cv = document.createElement('canvas'); cv.width = 640; cv.height = 480;
    const c = cv.getContext('2d'); let t = 0;
    setInterval(() => { t++; c.fillStyle = '#20456e'; c.fillRect(0, 0, 640, 480); c.fillStyle = '#e8b04b'; c.fillRect(60, 120, 180, 120); }, 80);
    const md = navigator.mediaDevices || {};
    md.getUserMedia = async () => cv.captureStream(25);
    md.enumerateDevices = async () => ([{ kind: 'videoinput', deviceId: 'a', label: 'Back' }]);
    Object.defineProperty(navigator, 'mediaDevices', { value: md, configurable: true });
    try { Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }); } catch (e) { }
    navigator.geolocation = { getCurrentPosition(f, e) { if (e) e({ code: 1, message: 'denied' }); }, watchPosition() { return 0; }, clearWatch() { } };

    const PX = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
    window.__calls = [];
    const mk = (i, video) => ({
      key: 'watermark/A1024/2026120' + (i % 9) + '/ZW_A1024_1608' + i + (video ? '.mp4' : '.jpg'),
      name: 'ZW_A1024_1608' + i + (video ? '.mp4' : '.jpg'),
      size: video ? 52428800 : 1843200 + i * 1000,
      time: '2026-12-0' + (1 + (i % 8)) + ' 16:0' + (i % 6),
      url: 'https://u3-eu.altare.global/b/watermark/x.jpg?X-Amz-Signature=abc' + i
    });

    window.NativeCloud = {
      setConfig() { }, enqueue() { }, pending: () => 0, retryNow() { }, test() { },
      login: (u, s) => setTimeout(() => window.__cloudEvent({ t: 'auth', op: 'login', ok: true, uid: u, name: '张伟' }), 30),
      register() { },
      session: () => JSON.stringify({ ok: true, uid: 'A1024', name: '张伟' }),
      logout() { },
      list(token, max) {
        window.__calls.push('list:' + (token || '-'));
        setTimeout(() => {
          if (!token) {
            const items = [];
            for (let i = 0; i < 6; i++) items.push(mk(i, i === 2));
            window.__cloudEvent({ t: 'list', ok: true, items, next: 'tok2', more: true });
          } else {
            window.__cloudEvent({ t: 'list', ok: true, items: [mk(6), mk(7)], next: '', more: false });
          }
        }, 25);
      },
      thumb(key) {
        window.__calls.push('thumb:' + key);
        setTimeout(() => window.__cloudEvent({ t: 'thumb', key, data: PX }), 15);
      },
      deleteObject(key) {
        window.__calls.push('del:' + key);
        setTimeout(() => window.__cloudEvent({ t: 'deleted', key, ok: true, msg: '已删除' }), 20);
      },
      photoUrl(key) { setTimeout(() => window.__cloudEvent({ t: 'url', key, url: 'https://u3/x?sig=9' }), 10); },
      queueDetail() {
        setTimeout(() => window.__cloudEvent({
          t: 'queue', total: 2, items: [
            { id: '1', name: 'ZW_A1024_160801.jpg', size: 1843200, tries: 0, err: '' },
            { id: '2', name: 'ZW_VIDEO_160802.mp4', size: 52428800, tries: 3, err: '连接超时' }
          ]
        }), 20);
      },
      dropItem(id) { window.__calls.push('drop:' + id); setTimeout(() => window.__cloudEvent({ t: 'dropped', id, pending: 1 }), 10); },
      retryItem(id) { window.__calls.push('retry:' + id); },
      changePassword(o, n) { window.__calls.push('chpass:' + o + '/' + n); },
      setRecovery(c) { window.__calls.push('rec:' + c); setTimeout(() => window.__cloudEvent({ t: 'auth', op: 'recovery', ok: true }), 20); },
      resetPassword(u, c, pw) { window.__calls.push('reset:' + u + '/' + c + '/' + pw); },
      accountInfo() { setTimeout(() => window.__cloudEvent({ t: 'acct', ok: true, uid: 'A1024', name: '张伟', hasRec: false }), 15); },
      saveCloud(k, n) { window.__calls.push('saveCloud:' + n); },
      recStart(n, m) { window.__calls.push('recStart:' + n); },
      recChunk(d) { },
      recFinish() { }
    };
    localStorage.setItem('zw_cloud_config', JSON.stringify({
      endpoint: 'https://u3-eu.altare.global', region: 'eu', bucket: 'unicom-zw-photos',
      ak: 'AKIAZ7Q2XK9LM4NP', sk: 'wJalrXUtnFEMI', prefix: 'watermark', publicBase: '',
      onlyWifi: false, keepLocal: false
    }));
  });

  await p.goto(PAGE, { waitUntil: 'domcontentloaded' });
  await sleep(700);

  // ---- 打开云端相册 ----
  await p.click('#btnMore'); await sleep(280);
  await p.click('#moreAlbum'); await sleep(420);
  ok('相册面板打开', await p.$eval('#albumSheet', el => el.classList.contains('open')));
  const cells = await p.$$eval('#albumGrid .cell', els => els.length);
  ok('首屏渲染 6 个格子', cells === 6, '实际 ' + cells);
  const cnt = await p.$eval('#albumCnt', el => el.textContent);
  ok('计数显示 6 项+', /^6 项\+$/.test(cnt), cnt);
  const imgs = await p.$$eval('#albumGrid .cell img', els => els.length);
  ok('缩略图已回填', imgs >= 5, 'img 数 ' + imgs);
  const vidTag = await p.$$eval('#albumGrid .cell .vb', els => els.map(e => e.textContent));
  ok('视频角标出现', vidTag.length === 1 && vidTag[0] === '视频', JSON.stringify(vidTag));

  // ---- 加载更多 ----
  await p.click('#albumMore'); await sleep(320);
  const cells2 = await p.$$eval('#albumGrid .cell', els => els.length);
  ok('加载更多后 8 项', cells2 === 8, '实际 ' + cells2);
  ok('无更多时按钮隐藏', await p.$eval('#albumMore', el => el.style.display === 'none'));

  // ---- 打开大图 ----
  await p.click('#albumGrid .cell'); await sleep(320);
  ok('查看器打开', await p.$eval('#viewer', el => el.classList.contains('show')));
  const vname = await p.$eval('#vwName', el => el.textContent);
  ok('查看器标题为文件名', /^ZW_A1024_/.test(vname), vname);
  const vsub = await p.$eval('#vwSub', el => el.textContent);
  ok('查看器副标题含时间与大小', /\d{4}-\d{2}-\d{2}/.test(vsub) && /MB|KB|B/.test(vsub), vsub);

  // ---- 分享 ----
  await p.click('#vwShare'); await sleep(200);
  const toast1 = await p.$eval('#toast', el => el.textContent);
  ok('分享提示已复制', /复制/.test(toast1), toast1);

  // ---- 存到相册 ----
  await p.click('#vwSave'); await sleep(200);
  const calls = await p.evaluate(() => window.__calls.slice());
  ok('存到相册走原生', calls.some(c => c.startsWith('saveCloud:')), JSON.stringify(calls.slice(-3)));

  // ---- 删除 ----
  const before = await p.$$eval('#albumGrid .cell', els => els.length);
  await p.click('#vwDel'); await sleep(320);
  ok('删除后关闭查看器', await p.$eval('#viewer', el => !el.classList.contains('show')));
  const after = await p.$$eval('#albumGrid .cell', els => els.length);
  ok('删除后列表少一张', after === before - 1, before + ' → ' + after);

  // ---- 队列 ----
  await p.evaluate(() => { document.getElementById('albumSheet').classList.remove('open'); });
  await p.click('#btnMore'); await sleep(250);
  await p.click('#moreCloud'); await sleep(320);
  ok('云端面板打开', await p.$eval('#cloudSheet', el => el.classList.contains('open')));
  await p.click('#csQueue'); await sleep(360);
  ok('队列面板打开', await p.$eval('#queueSheet', el => el.classList.contains('open')));
  const rows = await p.$$eval('#queueList .qrow', els => els.length);
  ok('队列 2 行', rows === 2, '实际 ' + rows);
  const qs = await p.$$eval('#queueList .qs', els => els.map(e => e.textContent));
  ok('失败项显示重试次数', qs.some(t => /已重试 3 次/.test(t)), JSON.stringify(qs));
  ok('待传项显示大小', qs.some(t => /待上传 · 1\.8 MB/.test(t)), JSON.stringify(qs));

  // 丢弃一条
  await p.evaluate(() => document.querySelectorAll('#queueList .qrow [data-a="drop"]')[0].click());
  await sleep(280);
  const rows2 = await p.$$eval('#queueList .qrow', els => els.length);
  ok('丢弃后剩 1 行', rows2 === 1, '实际 ' + rows2);

  // ---- 修改密码校验 ----
  await p.evaluate(() => { document.getElementById('queueSheet').classList.remove('open'); document.getElementById('cloudSheet').classList.add('open'); });
  await sleep(220);
  await p.click('#csPwd'); await sleep(300);
  ok('密码面板打开', await p.$eval('#pwdSheet', el => el.classList.contains('open')));
  await p.click('#pwdOk'); await sleep(120);
  ok('空原密码被拦', /原密码/.test(await p.$eval('#pwdHint', el => el.textContent)));
  await p.type('#pwdOld', '123456');
  await p.type('#pwdNew', '123');
  await p.click('#pwdOk'); await sleep(120);
  ok('短新密码被拦', /至少 6 位/.test(await p.$eval('#pwdHint', el => el.textContent)));
  await p.evaluate(() => { document.getElementById('pwdNew').value = 'abcdef1'; });
  await p.type('#pwdNew2', 'abcdef2');
  await p.click('#pwdOk'); await sleep(120);
  ok('两次不一致被拦', /不一致/.test(await p.$eval('#pwdHint', el => el.textContent)));
  await p.evaluate(() => { document.getElementById('pwdNew2').value = 'abcdef1'; });
  await p.click('#pwdOk'); await sleep(160);
  const calls2 = await p.evaluate(() => window.__calls.slice());
  ok('校验通过后提交改密', calls2.some(c => c === 'chpass:123456/abcdef1'), JSON.stringify(calls2.slice(-2)));

  // ---- 重置码 ----
  await p.evaluate(() => {
    document.getElementById('pwdSheet').classList.remove('open');
    document.getElementById('cloudSheet').classList.add('open');
  });
  await sleep(200);
  await p.evaluate(() => document.getElementById('csRec').click());
  await sleep(280);
  ok('重置码面板标题正确', (await p.$eval('#pwdTitle', el => el.textContent)) === '设置重置码');
  ok('重置码模式隐藏原密码', await p.$eval('#pwdOldWrap', el => el.style.display === 'none'));
  await p.type('#pwdNew', '12');
  await p.click('#pwdOk'); await sleep(120);
  ok('重置码位数校验', /6 位数字/.test(await p.$eval('#pwdHint', el => el.textContent)));
  await p.evaluate(() => { document.getElementById('pwdNew').value = '246810'; });
  await p.click('#pwdOk'); await sleep(220);
  const calls3 = await p.evaluate(() => window.__calls.slice());
  ok('重置码提交', calls3.some(c => c === 'rec:246810'), JSON.stringify(calls3.slice(-2)));

  // ---- 忘记密码 ----
  await p.evaluate(() => { document.getElementById('cloudSheet').classList.remove('open'); });
  await p.evaluate(() => { document.getElementById('login').classList.add('show'); });
  await p.type('#lgUser', 'A1024');
  await p.click('#lgForgot'); await sleep(260);
  ok('忘记密码面板打开', await p.$eval('#resetSheet', el => el.classList.contains('open')));
  ok('工号已带入', (await p.$eval('#rsUser', el => el.value)) === 'A1024');
  await p.type('#rsCode', '111111');
  await p.type('#rsPass', '12345');
  const dbg = await p.evaluate(() => ({ code: document.getElementById('rsCode').value, pass: document.getElementById('rsPass').value }));
  console.log('    [debug] 输入值', JSON.stringify(dbg));
  await p.evaluate(() => document.getElementById('rsOk').click());
  await sleep(180);
  const t2 = await p.$eval('#toast', el => el.textContent);
  ok('新密码过短被拦', /至少 6 位/.test(t2), t2);
  await p.evaluate(() => { document.getElementById('rsPass').value = 'newpass8'; });
  await p.evaluate(() => document.getElementById('rsOk').click());
  await sleep(220);
  const calls4 = await p.evaluate(() => window.__calls.slice());
  ok('重设提交', calls4.some(c => c === 'reset:A1024/111111/newpass8'), JSON.stringify(calls4.slice(-2)));

  // ---- 上传进度胶囊 ----
  await p.evaluate(() => window.__cloudEvent({ t: 'progress', id: 'x', pct: 45, pending: 2 }));
  await sleep(150);
  const chip = await p.$eval('#cloudChipText', el => el.textContent);
  ok('胶囊显示百分比', /上传中 2 · 45%/.test(chip), chip);

  await p.screenshot({ path: path.resolve(__dirname, 'shot-album.png') });
  await b.close();

  console.log('\n通过 ' + pass + ' / 失败 ' + fail);
  process.exit(fail ? 1 : 0);
})();
