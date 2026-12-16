// 登录优化 + 配置粘贴识别 回归
const puppeteer = require('puppeteer-core');
const path = require('path');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PAGE = 'file:///' + path.resolve(__dirname, '../../www/index.html').replace(/\\/g, '/');

let pass = 0, fail = 0;
const ok = (name, cond) => {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ FAIL: ' + name); }
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const b = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: ['--allow-file-access-from-files', '--no-sandbox']
  });
  const page = await b.newPage();
  await page.setViewport({ width: 400, height: 820, deviceScaleFactor: 2 });
  page.on('pageerror', e => { fail++; console.log('  FAIL  页面异常  →  ' + e.message); });
  page.on('dialog', async d => { await d.accept(); });
  // 假原生桥：记录调用
  await page.evaluateOnNewDocument(() => {
    window.__calls = [];
    window.NativeCloud = {
      setConfig() { }, test() { window.__cloudEvent({ t: 'test', ok: true }); },
      login(u, p) { window.__calls.push(['login', u, p]); },
      register(u, n, p) { window.__calls.push(['register', u, n, p]); },
      session() { return JSON.stringify({ ok: false }); },
      accountInfo() { }
    };
    window.NativeLocal = { list() { } };
  });
  await page.goto(PAGE, { waitUntil: 'networkidle2', timeout: 60000 });
  await sleep(600);

  // 脚本在 IIFE 里，showLogin 不暴露到全局，走「我的」用户卡入口触发
  const show = () => page.evaluate(async () => {
    const ms = document.getElementById('meSheet');
    ms.classList.add('open');
    document.getElementById('meHead').click();
  });
  const $v = id => page.$eval('#' + id, el => el.value);
  const click = id => page.evaluate(id => document.getElementById(id).click(), id);

  // ============ 登录页基础 ============
  await show();
  await sleep(320);
  ok('登录页打开', await page.$eval('#login', el => el.classList.contains('show')));
  ok('有关闭按钮', await page.$('#lgClose') != null);
  ok('密码框默认是密文', await page.$eval('#lgPass', el => el.type) === 'password');
  ok('未登录文案「暂不登录」', (await page.$eval('#lgLocal', el => el.textContent)).includes('暂不登录'));

  // 关闭按钮
  await click('lgClose');
  await sleep(200);
  ok('点 × 收起登录页', await page.$eval('#login', el => !el.classList.contains('show')));

  // ============ 工号归一 ============
  await show(); await sleep(200);
  await page.evaluate(() => { document.getElementById('lgUser').focus(); });
  await page.type('#lgUser', 'a１０２４ ');   // 半角 a + 全角 1024 + 尾空格
  await page.evaluate(() => document.getElementById('lgUser').blur());
  await sleep(120);
  ok('全角+小写+空格 → A1024', (await $v('lgUser')) === 'A1024');
  ok('清空按钮出现', await page.$eval('#lgClear', el => el.style.display) !== 'none');

  await click('lgClear');
  ok('清空按钮清空工号', (await $v('lgUser')) === '');

  // ============ 密码显隐 ============
  await page.type('#lgUser', 'A1024');
  await page.type('#lgPass', 'secret66');
  await click('lgEye');
  ok('眼睛切为明文', await page.$eval('#lgPass', el => el.type) === 'text');
  ok('焦点仍在密码框', await page.evaluate(() => document.activeElement.id) === 'lgPass');
  await click('lgEye');
  ok('再点切回密文', await page.$eval('#lgPass', el => el.type) === 'password');

  // ============ 记住账号 ============
  // 模拟登录成功
  await page.evaluate(() => window.__cloudEvent({ t: 'auth', op: 'login', ok: true, uid: 'A1024', name: '张伟' }));
  await sleep(150);
  ok('登录成功后记住工号', await page.evaluate(() => localStorage.getItem('zw_last_uid')) === 'A1024');
  await sleep(600);   // 等自动关
  await page.evaluate(() => localStorage.removeItem('zw_local_mode'));
  await page.reload({ waitUntil: 'networkidle2' });  // 重置内存 session，用户卡才能走 showLogin 分支
  await sleep(600);
  await show(); await sleep(450);
  ok('重开预填上次工号', (await $v('lgUser')) === 'A1024');
  ok('焦点直接跳到密码', await page.evaluate(() => document.activeElement.id) === 'lgPass');

  // ============ 校验 ============
  // 注册模式缺确认密码（先给一份有效云端配置，避免被「未配置」拦住）
  await page.evaluate(() => localStorage.setItem('zw_cloud_config', JSON.stringify({ endpoint: 'https://u3-eu.altare.global', region: 'eu', bucket: 'unicom-zw-photos', ak: 'AKIAZ7Q2XK9LM4NP', sk: 'wJalrXUtnFEMIK7MDENGbPxRfiCY', prefix: 'watermark' })));
  await page.reload({ waitUntil: 'networkidle2' });
  await sleep(600);
  await show(); await sleep(300);
  await click('lgTabReg'); await sleep(120);
  ok('注册显示确认密码框', await page.$eval('#lgPass2Wrap', el => el.style.display) !== 'none');
  await page.evaluate(() => { document.getElementById('lgUser').value = 'B2'; document.getElementById('lgPass').value = 'abcdef'; document.getElementById('lgName').value = '李雷'; });
  await click('lgSubmit'); await sleep(120);
  ok('短工号被拦（3 位下限）', (await page.$eval('#lgMsg', el => el.textContent)).includes('3–24'));
  await page.evaluate(() => { document.getElementById('lgUser').value = 'B2048'; });
  await click('lgSubmit'); await sleep(120);
  ok('两次密码不一致被拦', (await page.$eval('#lgMsg', el => el.textContent)).includes('不一致'));
  await page.evaluate(() => { document.getElementById('lgPass2').value = 'abcdef'; });
  await click('lgSubmit'); await sleep(150);
  const reg = await page.evaluate(() => window.__calls.find(c => c[0] === 'register'));
  ok('校验过了才调 register', !!reg && reg[1] === 'B2048' && reg[2] === '李雷');
  ok('注册调用传大写工号', reg && reg[1] === 'B2048');

  // 登录模式：未配置云端 → 引导配置（cloudCfg 启动时读入，改完要 reload）
  await page.evaluate(() => localStorage.setItem('zw_cloud_config', JSON.stringify({ endpoint: 'https://u3-eu.altare.global', region: 'eu', bucket: '', ak: '', sk: '' })));
  await page.reload({ waitUntil: 'networkidle2' });
  await sleep(600);
  await show(); await sleep(300);
  await click('lgTabLogin'); await sleep(120);
  await page.evaluate(() => {
    document.getElementById('lgUser').value = 'A1024';
    document.getElementById('lgPass').value = 'abcdef';
    document.getElementById('lgPass2').value = '';
  });
  await click('lgSubmit'); await sleep(200);
  const loginCalled = await page.evaluate(() => window.__calls.some(c => c[0] === 'login'));
  ok('云端未配置时不发 login', !loginCalled);
  ok('提示去配置', (await page.$eval('#lgMsg', el => el.textContent)).includes('配置'));
  await sleep(900);   // 等自动打开配置面板
  ok('自动打开配置面板', await page.$eval('#cloudSheet', el => el.classList.contains('open')));
  await page.evaluate(() => document.getElementById('cloudSheet').classList.remove('open'));

  // ============ 粘贴识别 ============
  await page.evaluate(() => { document.getElementById('meSheet').classList.remove('open'); document.getElementById('cloudSheet').classList.add('open'); });
  const pasteSet = async (txt) => {
    await page.evaluate(t => { document.getElementById('csPaste').value = t; }, txt);
    await click('csPasteGo');
    await sleep(100);
  };
  // JSON 形态
  await pasteSet('{"bucket":"unicom-zw-photos","accessKeyId":"AKIAZ7Q2XK9LM4NP","secretAccessKey":"wJalrXUtnFEMIK7MDENGbPxRfiCY"}');
  ok('JSON: 桶名', (await $v('csBucket')) === 'unicom-zw-photos');
  ok('JSON: AK', (await $v('csAk')) === 'AKIAZ7Q2XK9LM4NP');
  ok('JSON: SK', (await $v('csSk')) === 'wJalrXUtnFEMIK7MDENGbPxRfiCY');
  // 纯文本三行
  await pasteSet('unicom-zw-photos\nAKIAZ7Q2XK9LM4NP\nwJalrXUtnFEMIK7MDENGbPxRfiCY');
  ok('文本: 桶名/AK/SK 三行拆分', (await $v('csBucket')) === 'unicom-zw-photos' && (await $v('csAk')).startsWith('AKIA') && (await $v('csSk')).length > 20);
  // 竖线分隔
  await pasteSet('photo-bucket | AKIAABCDEFGHIJKL12 | s3cr3tKeyWithAtLeast30Characters!!');
  ok('竖线分隔也能拆', (await $v('csBucket')) === 'photo-bucket' && (await $v('csAk')) === 'AKIAABCDEFGHIJKL12' && (await $v('csSk')).includes('s3cr3t'));
  // 垃圾输入不误填
  await pasteSet('今天天气不错');
  await sleep(100);
  ok('垃圾输入提示且不清字段', (await $v('csBucket')) === 'photo-bucket');

  console.log(`\n通过 ${pass} / 失败 ${fail}`);
  await b.close();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
