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
    // 假摄像头：2400×1600，够大，才能验「输出画质」确实缩了
    const cv = document.createElement('canvas'); cv.width = 2400; cv.height = 1600;
    const c = cv.getContext('2d'); let t = 0;
    setInterval(() => {
      t++;
      const g = c.createLinearGradient(0, 0, 2400, 1600);
      g.addColorStop(0, '#25425f'); g.addColorStop(1, '#0e1620');
      c.fillStyle = g; c.fillRect(0, 0, 2400, 1600);
      c.fillStyle = '#e8b04b'; c.fillRect(200 + (t % 40), 400, 600, 400);
    }, 90);
    const md = navigator.mediaDevices || {};
    md.getUserMedia = async () => cv.captureStream(20);
    md.enumerateDevices = async () => ([{ kind: 'videoinput', deviceId: 'a', label: 'Back' }]);
    Object.defineProperty(navigator, 'mediaDevices', { value: md, configurable: true });
    navigator.geolocation = { getCurrentPosition(f, e) { if (e) e({ code: 1 }); }, watchPosition() { return 0; }, clearWatch() { } };

    window.__calls = [];
    const call = (n, a) => window.__calls.push([n, a]);

    // ---- 本机网盘 ----
    window.__saved = [];
    window.__localList = [];
    for (let i = 0; i < 5; i++) {
      window.__localList.push({
        name: 'ZW_A1024_20261209_16081' + i + '.jpg',
        size: 1200000 + i * 40000, time: Date.now() - i * 60000
      });
    }
    window.NativeLocal = {
      save(b64, name, gallery) {
        window.__saved.push({ name, gallery, b64 });
        window.__localList.unshift({ name, size: 1400000, time: Date.now() });
        setTimeout(() => window.__localEvent({ t: 'saved', ok: true, name, size: 1400000, time: Date.now(), gallery: !!gallery }), 8);
      },
      list() {
        setTimeout(() => window.__localEvent({
          t: 'list', ok: true, items: window.__localList.slice(),
          count: window.__localList.length,
          total: window.__localList.reduce((a, x) => a + x.size, 0)
        }), 12);
      },
      thumb(name) { setTimeout(() => window.__localEvent({ t: 'thumb', name, data: '' }), 8); },
      read(name) { setTimeout(() => window.__localEvent({ t: 'read', ok: true, name, mime: 'image/jpeg', data: '' }), 8); },
      delete(name) {
        window.__localList = window.__localList.filter(x => x.name !== name);
        setTimeout(() => window.__localEvent({ t: 'deleted', name, ok: true }), 8);
      },
      export(name) { setTimeout(() => window.__localEvent({ t: 'exported', name, ok: true }), 8); },
      clear() {
        const n = window.__localList.length; window.__localList = [];
        setTimeout(() => window.__localEvent({ t: 'cleared', ok: true, count: n }), 8);
      },
      stats() {
        call('stats');
        setTimeout(() => window.__localEvent({
          t: 'stats', bytes: 24 * 1048576, count: 5, thumb: 400000
        }), 10);
      },
      deleteMany(json) {
        const names = JSON.parse(json);
        call('deleteMany', names);
        window.__localList = window.__localList.filter(x => names.indexOf(x.name) < 0);
        setTimeout(() => window.__localEvent({ t: 'deletedMany', ok: true, count: names.length, names }), 12);
      }
    };

    // ---- 云端 ----
    window.__deleted = [];
    window.__team = { joined: false };
    window.__acct = { uid: 'A1024', name: '张伟', created: Date.UTC(2026, 11, 9), hasRec: true, team: '' };
    window.NativeCloud = {
      setConfig() { }, enqueue() { }, pending: () => 0, retryNow() { }, test() { },
      login(u) { setTimeout(() => window.__cloudEvent({ t: 'auth', op: 'login', ok: true, uid: u, name: '张伟' }), 20); },
      register() { }, session: () => JSON.stringify({ ok: true, uid: 'A1024', name: '张伟' }), logout() { },
      list(token, max) {
        call('list', [token, max]);
        setTimeout(() => window.__cloudEvent({
          t: 'list', ok: true, team: false,
          items: [
            { key: 'watermark/A1024/20261209/ZW_A1024_20261209_160811.jpg', name: 'ZW_A1024_20261209_160811.jpg', size: 1300000, time: '2026-12-09 16:08', url: 'http://x/1.jpg' },
            { key: 'watermark/A1024/20261209/ZW_A1024_20261209_160812.jpg', name: 'ZW_A1024_20261209_160812.jpg', size: 1300000, time: '2026-12-09 16:09', url: 'http://x/2.jpg' },
            { key: 'watermark/A1024/20261208/ZW_A1024_20261208_100000.jpg', name: 'ZW_A1024_20261208_100000.jpg', size: 1200000, time: '2026-12-08 10:00', url: 'http://x/3.jpg' }
          ],
          next: '', more: false
        }), 20);
      },
      listTeam(token, max) {
        call('listTeam', [token, max]);
        setTimeout(() => window.__cloudEvent({
          t: 'list', ok: true, team: true,
          items: [
            { key: 'watermark/_team/AB12CD/20261209/ZW_B2_20261209_090000.jpg', name: 'ZW_B2_20261209_090000.jpg', size: 900000, time: '2026-12-09 09:00', url: 'http://x/t1.jpg' }
          ],
          next: '', more: false
        }), 20);
      },
      thumb() { }, photoUrl() { },
      deleteObject(k) {
        window.__deleted.push(k);
        setTimeout(() => window.__cloudEvent({ t: 'deleted', key: k, ok: true }), 10);
      },
      queueDetail() { }, dropItem() { }, retryItem() { },
      changePassword() { }, setRecovery() { }, resetPassword() { },
      accountInfo() { setTimeout(() => window.__cloudEvent(Object.assign({ t: 'acct', ok: true }, window.__acct)), 12); },
      rename(n) {
        call('rename', n);
        window.__acct.name = n;
        setTimeout(() => window.__cloudEvent({ t: 'auth', op: 'rename', ok: true, uid: 'A1024', name: n }), 15);
      },
      teamInfo() {
        call('teamInfo');
        setTimeout(() => window.__cloudEvent(Object.assign({ t: 'team', ok: true, sync: true }, window.__team)), 12);
      },
      teamCreate(n) {
        call('teamCreate', n);
        window.__team = { joined: true, code: 'AB12CD', name: n, owner: 'A1024', members: [{ uid: 'A1024', name: '张伟' }] };
        setTimeout(() => window.__cloudEvent(Object.assign({ t: 'team', ok: true, sync: true, msg: '团队已创建' }, window.__team)), 15);
      },
      teamJoin(c) {
        call('teamJoin', c);
        window.__team = { joined: true, code: c, name: '城东装维一组', owner: 'B2', members: [{ uid: 'B2', name: '李强' }, { uid: 'A1024', name: '张伟' }] };
        setTimeout(() => window.__cloudEvent(Object.assign({ t: 'team', ok: true, sync: true, msg: '已加入团队' }, window.__team)), 15);
      },
      teamLeave() {
        call('teamLeave');
        window.__team = { joined: false };
        setTimeout(() => window.__cloudEvent({ t: 'team', ok: true, joined: false, msg: '已退出团队' }), 12);
      },
      teamSync(on) { call('teamSync', on); window.__team.sync = on; setTimeout(() => window.__cloudEvent({ t: 'team', ok: true, joined: true, sync: on, msg: on ? '已开启团队同步' : '已关闭团队同步' }), 10); },
      usage() { call('usage'); setTimeout(() => window.__cloudEvent({ t: 'usage', queue: 2200000, cloud: 128 * 1048576, count: 96 }), 12); },
      saveCloud() { }, recStart() { }, recChunk() { }, recFinish() { }
    };
  });

  await p.goto(PAGE, { waitUntil: 'domcontentloaded' });
  await sleep(800);

  console.log('\n[1] 我的面板新增项');
  await p.evaluate(() => document.getElementById('btnMe').click());
  await sleep(260);
  ok('团队行存在', await p.$eval('#meTeam', el => !!el));
  ok('用量行存在', await p.$eval('#meUsage', el => !!el));
  ok('团队显示未加入', (await p.$eval('#meTeamTag', el => el.textContent)) === '未加入');

  console.log('\n[2] 存储用量');
  await p.evaluate(() => document.getElementById('meUsage').click());
  await sleep(260);
  const us = await p.$eval('#meUsageSub', el => el.textContent);
  ok('本机用量有值', /本机 24\.0 MB/.test(us), us);
  ok('云端用量有值', /云端 128\.0 MB/.test(us), us);
  ok('待传队列计入', /待传 2\.1 MB/.test(us), us);

  console.log('\n[3] 账号资料与改名');
  await p.evaluate(() => document.getElementById('meHead').click());
  await sleep(240);
  ok('打开账号资料', await p.$eval('#profileSheet', el => el.classList.contains('open')));
  ok('显示工号', (await p.$eval('#pfUid', el => el.textContent)) === 'A1024');
  ok('显示注册日期', (await p.$eval('#pfCreated', el => el.textContent)) === '2026-12-09',
    await p.$eval('#pfCreated', el => el.textContent));
  ok('重置码状态', (await p.$eval('#pfRecVal', el => el.textContent)) === '已设置');
  await p.evaluate(() => document.getElementById('pfRename').click());
  await sleep(160);
  ok('改名输入框出现', await p.$eval('#pfRenameBox', el => el.style.display) === 'block');
  await p.evaluate(() => { document.getElementById('pfNameInput').value = '张伟明'; });
  await p.evaluate(() => document.getElementById('pfNameOk').click());
  await sleep(300);
  ok('调用了 rename', await p.evaluate(() => window.__calls.some(c => c[0] === 'rename' && c[1] === '张伟明')));
  ok('资料页姓名已更新', (await p.$eval('#pfName', el => el.textContent)) === '张伟明');
  ok('输入框已收起', await p.$eval('#pfRenameBox', el => el.style.display) === 'none');
  ok('我的面板同步新名字', (await p.$eval('#meName', el => el.textContent)).indexOf('张伟明') >= 0);

  console.log('\n[4] 团队：创建');
  await p.evaluate(() => document.getElementById('profileSheet').classList.remove('open'));
  await p.evaluate(() => document.getElementById('btnMe').click());
  await sleep(200);
  await p.evaluate(() => document.getElementById('meTeam').click());
  await sleep(260);
  ok('团队面板打开', await p.$eval('#teamSheet', el => el.classList.contains('open')));
  ok('未加入显示创建入口', await p.$eval('#tmCreate', el => !!el));
  ok('未加入显示加入入口', await p.$eval('#tmJoin', el => !!el));
  await p.evaluate(() => { document.getElementById('tmNewName').value = '城东装维一组'; });
  await p.evaluate(() => document.getElementById('tmCreate').click());
  await sleep(360);
  ok('调用了 teamCreate', await p.evaluate(() => window.__calls.some(c => c[0] === 'teamCreate' && c[1] === '城东装维一组')));
  ok('显示团队码', (await p.$eval('.tm-code', el => el.textContent)) === 'AB12CD');
  ok('显示同步开关且默认开', await p.$eval('#tmSync', el => el.checked) === true);
  ok('成员列表 1 人', await p.evaluate(() => document.querySelectorAll('#teamBody .tm-member').length) === 1);
  ok('创建人有标记', await p.evaluate(() => !!document.querySelector('#teamBody .own')));

  await p.evaluate(() => document.getElementById('tmSync').click());
  await sleep(200);
  ok('关同步调用 teamSync(false)', await p.evaluate(() => window.__calls.some(c => c[0] === 'teamSync' && c[1] === false)));
  ok('同步开关不清空团队码', (await p.$eval('.tm-code', el => el.textContent)) === 'AB12CD');
  ok('同步开关不清空成员', await p.evaluate(() => document.querySelectorAll('#teamBody .tm-member').length) === 1);

  console.log('\n[5] 团队相册');
  await p.evaluate(() => document.getElementById('tmAlbum').click());
  await sleep(400);
  ok('相册标题变团队', (await p.$eval('#albumTitle', el => el.textContent)) === '团队相册');
  ok('走 listTeam 接口', await p.evaluate(() => window.__calls.some(c => c[0] === 'listTeam')));
  ok('团队照片已渲染', await p.evaluate(() => document.querySelectorAll('#albumGrid .cell').length) === 1);
  ok('团队照片键名正确', await p.evaluate(() => document.querySelector('#albumGrid .cell').dataset.k.indexOf('_team/') > 0));

  // 串台保护：团队相册开着时来一条个人 list，不应覆盖
  await p.evaluate(() => window.__cloudEvent({ t: 'list', ok: true, team: false, items: [], next: '', more: false }));
  await sleep(120);
  ok('忽略个人相册的迟到响应', await p.evaluate(() => document.querySelectorAll('#albumGrid .cell').length) === 1);

  console.log('\n[6] 云端相册多选删除');
  await p.evaluate(() => document.getElementById('albumClose').click());
  await sleep(160);
  await p.evaluate(() => document.getElementById('btnMe').click());
  await sleep(180);
  await p.evaluate(() => document.getElementById('meCloudRow').click());
  await sleep(420);
  ok('切回个人相册', (await p.$eval('#albumTitle', el => el.textContent)) === '云端相册');
  ok('个人照片 3 张', await p.evaluate(() => document.querySelectorAll('#albumGrid .cell').length) === 3);
  await p.evaluate(() => document.getElementById('albumSel').click());
  await sleep(160);
  ok('选择模式打开', await p.$eval('#albumSelBar', el => el.classList.contains('show')));
  ok('按钮文案变取消', (await p.$eval('#albumSel', el => el.textContent)) === '取消');
  await p.evaluate(() => { const c = document.querySelectorAll('#albumGrid .cell'); c[0].click(); c[1].click(); });
  await sleep(160);
  ok('已选 2 项', (await p.$eval('#albumSelCnt', el => el.textContent)) === '已选 2 项');
  ok('格子有选中态', await p.evaluate(() => document.querySelectorAll('#albumGrid .cell.sel').length) === 2);
  ok('选中不打开查看器', await p.$eval('#viewer', el => !el.classList.contains('show')));

  // 返回键先退出选择模式
  const back = await p.evaluate(() => window.__zwBack());
  await sleep(160);
  ok('返回键退选择模式', back === '1' && await p.$eval('#albumSelBar', el => !el.classList.contains('show')));
  ok('返回后面板仍开着', await p.$eval('#albumSheet', el => el.classList.contains('open')));

  await p.evaluate(() => document.getElementById('albumSel').click());
  await sleep(120);
  await p.evaluate(() => document.getElementById('albumSelAll').click());
  await sleep(140);
  ok('全选 3 项', (await p.$eval('#albumSelCnt', el => el.textContent)) === '已选 3 项');
  await p.evaluate(() => document.getElementById('albumSelAll').click());
  await sleep(140);
  ok('再点全选取消全选', (await p.$eval('#albumSelCnt', el => el.textContent)) === '未选择');
  await p.evaluate(() => { document.querySelectorAll('#albumGrid .cell')[0].click(); });
  await p.evaluate(() => document.getElementById('albumSelDel').click());
  await sleep(400);
  ok('调用 deleteObject', await p.evaluate(() => window.__deleted.length) === 1);
  ok('列表移除已删项', await p.evaluate(() => document.querySelectorAll('#albumGrid .cell').length) === 2);
  ok('删除后退出选择模式', await p.$eval('#albumSelBar', el => !el.classList.contains('show')));

  console.log('\n[7] 本机网盘多选删除');
  await p.evaluate(() => document.getElementById('albumSheet').classList.remove('open'));
  await p.evaluate(() => document.getElementById('btnMe').click());
  await sleep(180);
  await p.evaluate(() => document.getElementById('meLocal').click());
  await sleep(320);
  const ln = await p.evaluate(() => document.querySelectorAll('#localGrid .cell').length);
  await p.evaluate(() => document.getElementById('localSel').click());
  await sleep(140);
  ok('网盘进入选择模式', await p.$eval('#localSelBar', el => el.classList.contains('show')));
  await p.evaluate(() => { const c = document.querySelectorAll('#localGrid .cell'); c[0].click(); c[2].click(); });
  await sleep(140);
  ok('网盘已选 2 项', (await p.$eval('#localSelCnt', el => el.textContent)) === '已选 2 项');
  await p.evaluate(() => document.getElementById('localSelDel').click());
  await sleep(400);
  ok('调用 deleteMany', await p.evaluate(() => window.__calls.some(c => c[0] === 'deleteMany' && c[1].length === 2)));
  ok('网盘少 2 项', await p.evaluate(() => document.querySelectorAll('#localGrid .cell').length) === ln - 2);

  console.log('\n[8] 输出画质');
  await p.evaluate(() => document.getElementById('localClose').click());
  await sleep(150);
  await p.evaluate(() => { document.getElementById('sheet').classList.add('open'); window.__zw.refreshSheetValues(); });
  await sleep(180);
  ok('设置里有画质行', (await p.$eval('#valQuality', el => el.textContent)) === '原图');
  await p.evaluate(() => document.getElementById('rowQuality').click());
  await sleep(200);
  ok('选项面板打开', await p.$eval('#pickSheet', el => el.classList.contains('open')));
  ok('三个画质选项', await p.evaluate(() => document.querySelectorAll('#pickList .pick-opt').length) === 3);
  await p.evaluate(() => document.querySelectorAll('#pickList .pick-opt')[2].click());
  await sleep(220);
  ok('保存 1080 档', await p.evaluate(() => JSON.parse(localStorage.getItem('zhuangwei_watermark_config') || '{}').quality) === '1080',
    await p.evaluate(() => localStorage.getItem('zhuangwei_watermark_config')));
  ok('行内文案更新', (await p.$eval('#valQuality', el => el.textContent)) === '1080P · 1920px');

  await p.evaluate(() => { document.getElementById('sheet').classList.remove('open'); localStorage.setItem('zw_shot_delay', '0'); });
  await sleep(150);
  const before = await p.evaluate(() => window.__saved.length);
  await p.evaluate(() => window.__zw.shot());
  await sleep(1600);
  const dim = await p.evaluate(async () => {
    const s = window.__saved[window.__saved.length - 1];
    if (!s || !s.b64) return null;
    const img = new Image();
    img.src = 'data:image/jpeg;base64,' + s.b64;
    await new Promise(r => { img.onload = r; img.onerror = r; });
    return [img.naturalWidth, img.naturalHeight];
  });
  ok('确实出图', await p.evaluate(() => window.__saved.length) === before + 1);
  ok('长边缩到 1920', dim && Math.max(dim[0], dim[1]) === 1920, JSON.stringify(dim));

  console.log('\n[9] 团队：加入与退出');
  await p.evaluate(() => { window.__team = { joined: false }; });
  await p.evaluate(() => { document.getElementById('btnMe').click(); });
  await sleep(200);
  await p.evaluate(() => document.getElementById('meTeam').click());
  await sleep(400);
  ok('刷新后回到未加入', await p.$eval('#tmJoin', el => !!el));
  await p.evaluate(() => { document.getElementById('tmJoinCode').value = 'ab12cd'; });
  await p.evaluate(() => document.getElementById('tmJoin').click());
  await sleep(360);
  ok('团队码转大写提交', await p.evaluate(() => window.__calls.some(c => c[0] === 'teamJoin' && c[1] === 'AB12CD')));
  ok('成员 2 人', await p.evaluate(() => document.querySelectorAll('#teamBody .tm-member').length) === 2);
  await p.evaluate(() => document.getElementById('tmLeave').click());
  await sleep(360);
  ok('调用 teamLeave', await p.evaluate(() => window.__calls.some(c => c[0] === 'teamLeave')));
  ok('退出后回到创建入口', await p.$eval('#tmCreate', el => !!el));

  await b.close();
  console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  process.exit(fail ? 1 : 0);
})();
