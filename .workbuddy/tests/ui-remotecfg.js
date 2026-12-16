// 后端配置拉取（configUrl）回归
const puppeteer = require('puppeteer-core');
const path = require('path');
const CHROME = 'C://Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PAGE = 'file:///' + path.resolve(__dirname, '../../www/index.html').replace(/\\/g, '/');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (n, c) => { if (c) { pass++; console.log('  PASS  ' + n); } else { fail++; console.log('  FAIL  ' + n); } };

(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--allow-file-access-from-files', '--no-sandbox'] });
  const p = await b.newPage();
  await p.setViewport({ width: 400, height: 820 });
  p.on('pageerror', e => { fail++; console.log('  FAIL  页面异常 → ' + e.message); });

  await p.evaluateOnNewDocument(() => {
    window.__cfgCalls = [];
    const REAL = JSON.stringify({ endpoint: 'https://u3-eu.altare.global', region: 'eu', bucket: 'real-bucket', accessKeyId: 'AKIA-REAL-KEY', secretAccessKey: 'real-secret-0001', prefix: 'watermark' });
    window.NativeCloud = {
      setConfig(j) { window.__saved = j; },
      fetchConfig(url) {
        window.__cfgCalls.push(url);
        if (url.includes('broken')) window.__cloudEvent({ t: 'cfg', ok: false, msg: 'HTTP 404' });
        else window.__cloudEvent({ t: 'cfg', ok: true, body: REAL });
      },
      pending: () => 0, session: () => JSON.stringify({ ok: false }), accountInfo() { }
    };
    window.NativeLocal = { list() { } };
  });
  // 预置：本地只有 configUrl，没有桶和密钥（只在首次导航写入，reload 不覆盖）
  await p.evaluateOnNewDocument(() => {
    // 只在完全没有配置时播种；reload 时保留测试中途写入的配置
    if (!localStorage.getItem('zw_cloud_config')) {
      localStorage.setItem('zw_cloud_config', JSON.stringify({ endpoint: 'https://u3-eu.altare.global', region: 'eu', bucket: '', ak: '', sk: '', configUrl: 'https://example.com/zw-app-config.json', cv: 2 }));
    }
  });
  await p.goto(PAGE, { waitUntil: 'networkidle2' });
  await sleep(700);

  ok('启动调了 fetchConfig', await p.evaluate(() => window.__cfgCalls.length === 1 && window.__cfgCalls[0] === 'https://example.com/zw-app-config.json'));
  const cfg = await p.evaluate(() => JSON.parse(localStorage.getItem('zw_cloud_config') || '{}'));
  ok('桶已合并', cfg.bucket === 'real-bucket');
  ok('AK 已合并', cfg.ak === 'AKIA-REAL-KEY');
  ok('SK 已合并', cfg.sk === 'real-secret-0001');
  ok('configUrl 保留', cfg.configUrl === 'https://example.com/zw-app-config.json');
  ok('本地开关不被覆盖', cfg.keepLocal === true);
  ok('配置推给原生含新桶', (await p.evaluate(() => window.__saved || '')).includes('real-bucket'));
  ok('状态显示已配置', (await p.$eval('#lgState', el => el.textContent)).includes('已配置'));

  // 失败兜底：configUrl 指向 broken，本地已有一份好配置
  await p.evaluate(() => localStorage.setItem('zw_cloud_config', JSON.stringify({ endpoint: 'https://u3-eu.altare.global', region: 'eu', bucket: 'good-bucket', ak: 'AKIA-GOOD', sk: 'sk-good-0000000001', configUrl: 'https://broken.example/cfg.json', cv: 2 })));
  await p.reload({ waitUntil: 'networkidle2' });
  await sleep(700);
  const cfg2 = await p.evaluate(() => JSON.parse(localStorage.getItem('zw_cloud_config') || '{}'));
  console.log('  [dbg]', JSON.stringify(cfg2));
  ok('拉取失败维持本地配置', cfg2.bucket === 'good-bucket' && cfg2.ak === 'AKIA-GOOD');

  console.log(`通过 ${pass} / 失败 ${fail}`);
  await b.close();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
