const puppeteer = require('puppeteer-core');
const path = require('path');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PAGE = 'file:///' + path.resolve(__dirname, '../../www/index.html').replace(/\\/g, '/');
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const b = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      '--allow-file-access-from-files', '--no-sandbox']
  });
  const p = await b.newPage();
  await p.setViewport({ width: 400, height: 820, deviceScaleFactor: 2 });
  p.on('dialog', async d => { await d.accept(); });

  await p.evaluateOnNewDocument(() => {
    const cv = document.createElement('canvas'); cv.width = 1280; cv.height = 960;
    const c = cv.getContext('2d');
    setInterval(() => {
      const g = c.createLinearGradient(0, 0, 1280, 960);
      g.addColorStop(0, '#2b4a68'); g.addColorStop(1, '#0d151f');
      c.fillStyle = g; c.fillRect(0, 0, 1280, 960);
      c.fillStyle = '#e8b04b'; c.fillRect(240, 320, 380, 300);
    }, 100);
    const md = navigator.mediaDevices || {};
    md.getUserMedia = async () => cv.captureStream(20);
    md.enumerateDevices = async () => ([{ kind: 'videoinput', deviceId: 'a', label: 'Back' }]);
    Object.defineProperty(navigator, 'mediaDevices', { value: md, configurable: true });
    navigator.geolocation = { getCurrentPosition(f, e) { if (e) e({ code: 1 }); }, watchPosition() { return 0; }, clearWatch() { } };

    const thumb = (hue) => {
      const c2 = document.createElement('canvas'); c2.width = 240; c2.height = 240;
      const x = c2.getContext('2d');
      const g = x.createLinearGradient(0, 0, 240, 240);
      g.addColorStop(0, `hsl(${hue},40%,38%)`); g.addColorStop(1, `hsl(${hue},28%,14%)`);
      x.fillStyle = g; x.fillRect(0, 0, 240, 240);
      x.fillStyle = `hsl(${(hue + 40) % 360},62%,60%)`; x.fillRect(30, 90, 80, 110);
      return c2.toDataURL('image/jpeg', .85);
    };
    window.__localList = [];
    for (let i = 0; i < 6; i++) window.__localList.push({ name: 'ZW_A1024_2026120' + (i + 1) + '_16081' + i + '.jpg', size: 1300000, time: Date.now() - i * 3600000 });
    window.NativeLocal = {
      save() { }, list() {
        setTimeout(() => window.__localEvent({ t: 'list', ok: true, items: window.__localList.slice(), count: window.__localList.length, total: 7800000 }), 10);
      },
      thumb(n) { const i = window.__localList.findIndex(x => x.name === n); setTimeout(() => window.__localEvent({ t: 'thumb', name: n, data: thumb((i * 61) % 360) }), 10); },
      read() { }, delete() { }, export() { }, clear() { }, stats() { }, deleteMany() { }
    };
    window.__team = { joined: true, code: 'AB12CD', name: '城东装维一组', owner: 'B2', members: [{ uid: 'B2', name: '李强' }, { uid: 'A1024', name: '张伟' }, { uid: 'C8', name: '王芳' }] };
    window.NativeCloud = {
      setConfig() { }, enqueue() { }, pending: () => 3, retryNow() { }, test() { },
      login() { }, register() { }, session: () => JSON.stringify({ ok: true, uid: 'A1024', name: '张伟' }), logout() { },
      list() {
        setTimeout(() => window.__cloudEvent({
          t: 'list', ok: true, team: false, next: '', more: true,
          items: [1, 2, 3, 4, 5, 6, 7, 8, 9].map(i => ({
            key: 'watermark/A1024/20261209/ZW_' + i + '.jpg', name: 'ZW_' + i + '.jpg',
            size: 1200000, time: '2026-12-09 1' + i + ':0' + (i % 6), url: 'http://x/' + i + '.jpg'
          }))
        }), 12);
      },
      listTeam() { setTimeout(() => window.__cloudEvent({ t: 'list', ok: true, team: true, next: '', more: false, items: [] }), 12); },
      thumb(k) { setTimeout(() => window.__cloudEvent({ t: 'thumb', key: k, data: thumb((k.length * 37) % 360) }), 12); },
      photoUrl() { }, deleteObject() { }, queueDetail() { }, dropItem() { }, retryItem() { },
      changePassword() { }, setRecovery() { }, resetPassword() { },
      accountInfo() { setTimeout(() => window.__cloudEvent({ t: 'acct', ok: true, uid: 'A1024', name: '张伟', created: Date.UTC(2026, 4, 6), hasRec: true, team: 'AB12CD' }), 10); },
      rename() { }, teamInfo() { setTimeout(() => window.__cloudEvent(Object.assign({ t: 'team', ok: true, sync: true }, window.__team)), 10); },
      teamCreate() { }, teamJoin() { }, teamLeave() { }, teamSync() { }, usage() { setTimeout(() => window.__cloudEvent({ t: 'usage', queue: 3600000, cloud: 268435456, count: 186 }), 10); },
      saveCloud() { }, recStart() { }, recChunk() { }, recFinish() { }
    };
  });

  await p.goto(PAGE, { waitUntil: 'domcontentloaded' });
  await sleep(900);
  await p.evaluate(() => document.getElementById('login').classList.remove('show'));
  await sleep(300);

  // 1 我的面板
  await p.evaluate(() => document.getElementById('btnMe').click());
  await sleep(500);
  await p.screenshot({ path: 'v18-me.png' });

  // 2 账号资料
  await p.evaluate(() => document.getElementById('meHead').click());
  await sleep(400);
  await p.screenshot({ path: 'v18-profile.png' });
  await p.evaluate(() => document.getElementById('pfRename').click());
  await sleep(250);
  await p.screenshot({ path: 'v18-rename.png' });
  await p.evaluate(() => { document.getElementById('pfNameCancel').click(); document.getElementById('profileSheet').classList.remove('open'); });

  // 3 团队
  await p.evaluate(() => { document.getElementById('btnMe').click(); });
  await sleep(250);
  await p.evaluate(() => document.getElementById('meTeam').click());
  await sleep(500);
  await p.screenshot({ path: 'v18-team.png' });

  // 4 团队相册空态
  await p.evaluate(() => document.getElementById('tmAlbum').click());
  await sleep(500);
  await p.screenshot({ path: 'v18-teamalbum.png' });
  await p.evaluate(() => document.getElementById('albumClose').click());

  // 5 云端相册 + 多选
  await p.evaluate(() => { document.getElementById('btnMe').click(); });
  await sleep(200);
  await p.evaluate(() => document.getElementById('meCloudRow').click());
  await sleep(700);
  await p.screenshot({ path: 'v18-album.png' });
  await p.evaluate(() => document.getElementById('albumSel').click());
  await sleep(200);
  await p.evaluate(() => { const c = document.querySelectorAll('#albumGrid .cell'); c[0].click(); c[3].click(); c[6].click(); });
  await sleep(300);
  await p.screenshot({ path: 'v18-sel.png' });
  await p.evaluate(() => document.getElementById('albumSelDone').click());
  await p.evaluate(() => document.getElementById('albumClose').click());

  // 6 画质选项
  await p.evaluate(() => { document.getElementById('sheet').classList.add('open'); window.__zw.refreshSheetValues(); });
  await sleep(250);
  await p.evaluate(() => document.getElementById('rowQuality').click());
  await sleep(300);
  await p.screenshot({ path: 'v18-quality.png' });

  await b.close();
  console.log('done');
})();
