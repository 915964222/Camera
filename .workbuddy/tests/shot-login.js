const puppeteer = require('puppeteer-core');
const path = require('path');
const CHROME = 'C://Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PAGE = 'file:///' + path.resolve(__dirname, '../../www/index.html').replace(/\\/g, '/');
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const b = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: ['--allow-file-access-from-files', '--no-sandbox']
  });
  const p = await b.newPage();
  await p.setViewport({ width: 400, height: 820, deviceScaleFactor: 2 });
  await p.evaluateOnNewDocument(() => {
    window.NativeCloud = {
      setConfig() { }, test() { }, pending: () => 0,
      session: () => JSON.stringify({ ok: false }), accountInfo() { }
    };
    window.NativeLocal = { list() { } };
  });
  await p.goto(PAGE, { waitUntil: 'networkidle2' });
  await sleep(600);
  // 登录页（预填状态）
  await p.evaluate(() => localStorage.setItem('zw_last_uid', 'A1024'));
  await p.evaluate(() => { document.getElementById('meSheet').classList.add('open'); document.getElementById('meHead').click(); });
  await sleep(500);
  await p.evaluate(() => { document.getElementById('lgUser').value = 'A1024'; document.getElementById('lgEye').click(); });
  await sleep(200);
  await p.screenshot({ path: 'v181-login.png' });
  // 注册模式
  await p.evaluate(() => document.getElementById('lgTabReg').click());
  await sleep(200);
  await p.screenshot({ path: 'v181-reg.png' });
  // 配置面板（粘贴行）
  await p.evaluate(() => { document.getElementById('meSheet').classList.add('open'); document.getElementById('moreCloud') && document.getElementById('moreCloud').click(); document.getElementById('cloudSheet').classList.add('open'); });
  await sleep(300);
  await p.screenshot({ path: 'v181-cfg.png' });
  await b.close();
  console.log('done');
})().catch(e => { console.error(e); process.exit(1); });
