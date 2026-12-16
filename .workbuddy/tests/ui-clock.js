// 自动校时回归：秒级网络源、偏差自动校正、RTT 补偿、开关与恢复、持久化与历史恢复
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

// __clock.mode: same / fast5(设备快5分) / slow7(设备慢7分) / tiny(偏差1秒) / silent(桥不回调) / noBridge
const FAKE = `
window.__clock = { mode: 'same', delay: 20, urls: [] };
(function () {
  const cv = document.createElement('canvas'); cv.width = 320; cv.height = 240;
  const md = navigator.mediaDevices || {};
  md.getUserMedia = async () => cv.captureStream(5);
  md.enumerateDevices = async () => ([{ kind: 'videoinput', deviceId: 'a', label: 'Back' }]);
  Object.defineProperty(navigator, 'mediaDevices', { value: md, configurable: true });
  delete navigator.geolocation;
  Object.defineProperty(navigator, 'geolocation', { value: undefined, configurable: true });

  // 断掉 fetch 时间源，确保只走原生桥这条测试路径
  const realFetch = window.fetch.bind(window);
  window.fetch = (u, o) => {
    if (/timeapi|open-meteo/.test(String(u))) return Promise.reject(new Error('blocked'));
    return realFetch(u, o);
  };

  window.NativeSaver = { requestCameraPermission: () => true, saveFile() { }, exitApp() { } };
  window.NativeCloud = {
    httpDate(url) {
      window.__clock.urls.push(url);
      const m = window.__clock.mode;
      if (m === 'noBridge') return false;
      if (m === 'silent') return true;   // 挂起，等 7 秒超时
      let delta = 0;
      if (m === 'fast5') delta = -300000;
      else if (m === 'slow7') delta = 420000;
      else if (m === 'tiny') delta = -1000;
      const iso = new Date(Date.now() + delta).toISOString().replace(/\\.\\d{3}Z$/, 'Z');
      setTimeout(() => window.__netDate && window.__netDate(iso), window.__clock.delay);
      return true;
    }
  };
})();`;

async function newPage(mode) {
  const p = await b.newPage();
  await p.setViewport({ width: 400, height: 820 });
  p.on('pageerror', e => { fail++; console.log('  FAIL  页面异常  →  ' + e.message); });
  await p.evaluateOnNewDocument(FAKE);
  await p.goto(PAGE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  // 各页共享 file:// 的 localStorage，先清空再重载，避免上一条用例的校时状态串到下一条
  await p.evaluate(() => localStorage.clear());
  await p.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  await sleep(150);
  if (mode) await p.evaluate(m => { window.__clock.mode = m; }, mode);
  return p;
}
async function calibrate(p, mode, delay) {
  await p.evaluate((m, d) => {
    window.__clock.mode = m;
    if (d !== null && d !== undefined) window.__clock.delay = d;
    return window.__zw.checkClockSkew();
  }, mode, delay === undefined ? null : delay);
}

let b;
(async () => {
  b = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: ['--allow-file-access-from-files', '--no-sandbox']
  });

  // 1. 设备快 5 分钟 → 自动应用 -300 秒偏移
  {
    const p = await newPage();
    await calibrate(p, 'fast5');
    const r = await p.evaluate(() => ({
      off: window.__zw.clockOffset, skew: window.__zw.clockSkew,
      src: window.__zw.netTimeSrc, auto: window.__zw.autoClock,
      urls: window.__clock.urls.slice()
    }));
    ok('设备快5分钟自动校正', Math.abs(r.off + 300) <= 1, JSON.stringify(r));
    ok('时间源为原生Date头', r.src === 'native', r.src);
    ok('自动校时默认开启', r.auto === true, String(r.auto));
    ok('请求走百度Date头', /baidu\.com/.test(r.urls[0] || ''), String(r.urls[0]));
    await p.close();
  }

  // 2. 校正后 currentTime() 落在网络时间上（而非错误设备时间）
  {
    const p = await newPage();
    await calibrate(p, 'slow7');
    const r = await p.evaluate(() => {
      const t = window.__zw.currentTime().getTime();
      const net = Date.now() + 420000;   // 与 mock 的网络时间一致
      return { diff: Math.abs(t - net), off: window.__zw.clockOffset };
    });
    ok('慢7分钟校正后水印=网络时间', r.diff < 3000 && r.off > 0, JSON.stringify(r));
    await p.close();
  }

  // 3. 微小偏差(<3s)不校正，避免抖动
  {
    const p = await newPage();
    await calibrate(p, 'tiny');
    const r = await p.evaluate(() => ({ off: window.__zw.clockOffset, checked: window.__zw.clockChecked }));
    ok('1秒偏差不触发校正', r.off === 0 && r.checked === true, JSON.stringify(r));
    await p.close();
  }

  // 4. 关闭自动校时后不再应用偏移
  {
    const p = await newPage();
    await p.evaluate(() => { window.__zw.autoClock = false; });
    await calibrate(p, 'fast5');
    const r = await p.evaluate(() => ({ off: window.__zw.clockOffset, auto: window.__zw.autoClock }));
    ok('关闭自动校时后不校正', r.off === 0 && r.auto === false, JSON.stringify(r));
    await p.close();
  }

  // 5. 设置面板开关点击可切换
  {
    const p = await newPage();
    await p.evaluate(() => document.getElementById('rowAutoClock').click());
    const off = await p.evaluate(() => ({ auto: window.__zw.autoClock, txt: document.getElementById('valAutoClock').textContent }));
    ok('点击关闭自动校时', off.auto === false && /已关闭/.test(off.txt), JSON.stringify(off));
    await p.evaluate(() => document.getElementById('rowAutoClock').click());
    const on = await p.evaluate(() => ({ auto: window.__zw.autoClock, txt: document.getElementById('valAutoClock').textContent }));
    ok('再次点击重新开启', on.auto === true && /已开启/.test(on.txt), JSON.stringify(on));
    await p.close();
  }

  // 6. 恢复系统时间 → 偏移清零并关闭自动校时（防止下次启动又被改回）
  {
    const p = await newPage();
    await calibrate(p, 'fast5');
    await p.evaluate(() => document.getElementById('rowClock').click());
    const r = await p.evaluate(() => ({ off: window.__zw.clockOffset, auto: window.__zw.autoClock, txt: document.getElementById('valClock').textContent }));
    ok('点击恢复系统时间', r.off === 0 && r.auto === false, JSON.stringify(r));
    ok('恢复后文案正确', /设备时间|未校时|一致|已关/.test(r.txt), r.txt);
    await p.close();
  }

  // 7. RTT 补偿：桥回调晚 400ms 时校正仍准（不会把网络延迟算成设备偏差）
  {
    const p = await newPage();
    await calibrate(p, 'fast5', 400);
    const r = await p.evaluate(() => ({ off: window.__zw.clockOffset, skew: window.__zw.clockSkew }));
    ok('400ms延迟下校正仍准', Math.abs(r.off + 300) <= 1, JSON.stringify(r));
    await p.close();
  }

  // 8. 桥无响应/不可用 → 不崩、不误判，保留原状态
  {
    const p = await newPage('silent');
    await calibrate(p, 'silent');
    const r = await p.evaluate(() => ({ checked: window.__zw.clockChecked, off: window.__zw.clockOffset }));
    ok('桥超时不误判设备时间', r.checked === false && r.off === 0, JSON.stringify(r));
    await p.close();
  }
  {
    const p = await newPage('noBridge');
    await calibrate(p, 'noBridge');
    const r = await p.evaluate(() => ({ src: window.__zw.netTimeSrc, checked: window.__zw.clockChecked }));
    ok('无原生桥不报错', r.src === '' && r.checked === false, JSON.stringify(r));
    await p.close();
  }

  // 9. 自定义拍摄时间持久化：重启后 customDate 重建，水印用自定义时间
  {
    const p = await newPage();
    await p.evaluate(() => {
      const KEY = 'zhuangwei_watermark_config';
      const c = JSON.parse(localStorage.getItem(KEY) || '{}');
      c.customTime = '2020-01-01 08:00';
      localStorage.setItem(KEY, JSON.stringify(c));
    });
    await p.reload({ waitUntil: 'domcontentloaded' });
    await sleep(200);
    const r = await p.evaluate(() => ({
      custom: window.__zw.customTime,
      year: window.__zw.currentTime().getFullYear()
    }));
    ok('重启后自定义时间生效', r.custom === '2020-01-01 08:00' && r.year === 2020, JSON.stringify(r));
    await p.close();
  }

  // 10. 清空自定义时间后重启，水印回到当前时间（不被旧值卡住）
  {
    const p = await newPage();
    await p.evaluate(() => {
      const KEY = 'zhuangwei_watermark_config';
      const c = JSON.parse(localStorage.getItem(KEY) || '{}');
      c.customTime = '';
      localStorage.setItem(KEY, JSON.stringify(c));
    });
    await p.reload({ waitUntil: 'domcontentloaded' });
    await sleep(200);
    const r = await p.evaluate(() => ({
      custom: window.__zw.customTime,
      year: window.__zw.currentTime().getFullYear()
    }));
    ok('清空后回到当前时间', r.custom === '' && r.year >= 2026, JSON.stringify(r));
    await p.close();
  }

  // 11. 自动校时状态写入配置（下次启动保持）
  {
    const p = await newPage();
    await calibrate(p, 'fast5');
    const r = await p.evaluate(() => {
      const c = JSON.parse(localStorage.getItem('zhuangwei_watermark_config') || '{}');
      return { auto: c.autoClock, off: c.clockOffset, ver: c.ver };
    });
    ok('校时状态持久化', r.auto === true && Math.abs(r.off + 300) <= 1 && r.ver >= 11, JSON.stringify(r));
    await p.close();
  }

  await b.close();
  console.log('\n校时专项: ' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
