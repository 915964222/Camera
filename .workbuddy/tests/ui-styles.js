// 水印版式与模板扩充回归：4 种新版式（横幅/网格/胶囊/单据）+ 内置模板库
// 覆盖：绘制不越界、字段缺省/密集不崩、新版式可套用、模板预览全部生成、自定义 LOGO 完整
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

const FAKE = () => {
  const cv = document.createElement('canvas'); cv.width = 320; cv.height = 240;
  const md = navigator.mediaDevices || {};
  md.getUserMedia = async () => cv.captureStream(5);
  md.enumerateDevices = async () => [{ kind: 'videoinput', deviceId: 'a', label: 'Back' }];
  Object.defineProperty(navigator, 'mediaDevices', { value: md, configurable: true });
  navigator.geolocation = { getCurrentPosition(f, e) { if (e) e({ code: 1 }); }, watchPosition() { return 0; }, clearWatch() { } };
  window.NativeSaver = { requestCameraPermission: () => true, saveFile() { }, exitApp() { } };
  window.NativeLocal = { save() { }, list() { }, thumb() { }, read() { }, delete() { }, export() { }, clear() { }, stats() { } };
};

const PROBE_SRC = `
window.__styleProbe = function (cfg) {
  const z = window.__zw;
  const allOn = { time: true, week: true, weather: true, place: true, owner: true, note: true, content: true, title: true, anti: true, coord: true, humidity: true, wind: true, lunar: true, festival: true, bearing: true, elevation: true, brand: true };
  z.fields = Object.assign({}, allOn, cfg.fields || {});
  z.place = '安徽省合肥市蜀山区长江西路123号联通大厦A座';
  z.line1 = '张伟 · 工号A1024';
  z.line2 = '工单号 GD-2026-0087';
  z.content = '宽带安装 · 现场施工';
  z.prjTitle = '中国联通装维';
  z.coord = '117.227,31.820';
  z.weather = '晴 18°C';
  z.elevation = '42m';
  z.humidity = '湿度 58%';
  z.windSpeed = '东北风 3 级';
  z.bearing = '157';
  z.markStyle = cfg.style;
  z.markScale = cfg.scale;
  z.markPos = cfg.pos || 'bl';
  const cv = document.createElement('canvas'); cv.width = cfg.w; cv.height = cfg.h;
  const ctx = cv.getContext('2d'); ctx.fillStyle = '#6d7787'; ctx.fillRect(0, 0, cfg.w, cfg.h);
  const P = CanvasRenderingContext2D.prototype;
  const oDI = P.drawImage, oFT = P.fillText;
  const rec = { imgs: [], texts: [] };
  P.drawImage = function (img, ...a) {
    let x, y, w, h;
    if (a.length === 2) { x = a[0]; y = a[1]; w = img.naturalWidth || img.width; h = img.naturalHeight || img.height; }
    else if (a.length === 4) { x = a[0]; y = a[1]; w = a[2]; h = a[3]; }
    else { x = a[4]; y = a[5]; w = a[6]; h = a[7]; }
    rec.imgs.push({ src: String(img.src || ''), x: x, y: y, w: w, h: h, nw: img.naturalWidth || img.width, nh: img.naturalHeight || img.height });
    return oDI.apply(this, arguments);
  };
  P.fillText = function (text, x, y) {
    const m = this.measureText(String(text));
    const fm = String(this.font || '').match(/(\\d+(?:\\.\\d+)?)px/);
    const fs = fm ? parseFloat(fm[1]) : 12;
    const al = this.textAlign || 'left', bl = this.textBaseline || 'alphabetic';
    let x0 = x;
    if (al === 'center') x0 = x - m.width / 2;
    else if (al === 'right' || al === 'end') x0 = x - m.width;
    let y0 = y - fs * 0.8;
    if (bl === 'middle') y0 = y - fs * 0.5;
    else if (bl === 'top') y0 = y;
    rec.texts.push({ text: String(text), x: x0, y: y0, w: m.width, fs: fs });
    return oFT.apply(this, arguments);
  };
  let err = null;
  try { z.drawMark(ctx, cfg.w, cfg.h, new Date(2026, 11, 16, 20, 3, 30)); }
  catch (e) { err = String(e && e.message || e); }
  finally { P.drawImage = oDI; P.fillText = oFT; }
  // 统计非背景像素，确认确实画出了东西
  const d = ctx.getImageData(0, 0, cfg.w, cfg.h).data;
  let ink = 0;
  for (let i = 0; i < d.length; i += 16) {
    if (Math.abs(d[i] - 109) > 12 || Math.abs(d[i + 1] - 119) > 12 || Math.abs(d[i + 2] - 135) > 12) ink++;
  }
  return { err: err, imgs: rec.imgs, texts: rec.texts, ink: ink };
};
`;

function checkDraw(name, r, w, h) {
  ok(name + '：绘制无异常', !r.err, r.err);
  ok(name + '：水印有实际内容', r.ink > 30, 'ink=' + r.ink);
  const outTexts = r.texts.filter(t => t.x < -1 || t.y < -1 || t.x + t.w > w + 1 || t.y + t.fs > h + 1);
  ok(name + '：文字全部落在画布内', outTexts.length === 0, outTexts.slice(0, 3).map(t => t.text + '@' + Math.round(t.x) + ',' + Math.round(t.y)).join(' | '));
  const outImgs = r.imgs.filter(i => !(i.src.includes('unicom') || i.src.startsWith('data:image')));
  ok(name + '：未绘制无关图片', outImgs.length === 0, outImgs.map(i => i.src.slice(-30)).join('|'));
  const logos = r.imgs.filter(i => i.src.includes('unicom_logo'));
  logos.forEach(i => {
    ok(name + '：LOGO 等比不拉伸', Math.abs(i.w / i.h - i.nw / i.nh) < 0.03, (i.w / i.h).toFixed(3) + ' vs ' + (i.nw / i.nh).toFixed(3));
    ok(name + '：LOGO 完整落在画布内', i.x >= -0.5 && i.y >= -0.5 && i.x + i.w <= w + 0.5 && i.y + i.h <= h + 0.5, JSON.stringify({ x: +i.x.toFixed(1), y: +i.y.toFixed(1), w: +i.w.toFixed(1), h: +i.h.toFixed(1) }));
    ok(name + '：LOGO 尺寸不可忽略', i.w >= 14 && i.h >= 5, i.w.toFixed(1) + 'x' + i.h.toFixed(1));
  });
  return r;
}

(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--allow-file-access-from-files', '--no-sandbox'] });
  const p = await b.newPage();
  await p.setViewport({ width: 400, height: 820 });
  const errs = [];
  p.on('pageerror', e => { errs.push(e.message); });
  await p.evaluateOnNewDocument(FAKE);
  await p.evaluateOnNewDocument(PROBE_SRC);
  await p.goto(PAGE, { waitUntil: 'networkidle2', timeout: 60000 });
  await sleep(900);

  const NEW_STYLES = ['banner', 'grid', 'capsule', 'ticket'];
  const ALL_STYLES = ['clock', 'compact', 'brand', 'card', 'simple'].concat(NEW_STYLES);
  const SIZES = [
    { t: '900x1200', w: 900, h: 1200, scale: 0.85 },
    { t: '348x300', w: 348, h: 300, scale: 0.62 },
    { t: '1280x720', w: 1280, h: 720, scale: 0.85 }
  ];

  // 1. 新版式：全字段 + 多尺寸 + 多位置，绘制不越界
  for (const st of NEW_STYLES) {
    for (const sz of SIZES) {
      const r = await p.evaluate(c => window.__styleProbe(c), { style: st, w: sz.w, h: sz.h, scale: sz.scale });
      checkDraw(st + '@' + sz.t, r, sz.w, sz.h);
    }
    // 左上角 + 右下角
    for (const pos of ['tl', 'br']) {
      const r = await p.evaluate(c => window.__styleProbe(c), { style: st, w: 900, h: 1200, scale: 0.85, pos: pos });
      checkDraw(st + '@' + pos, r, 900, 1200);
    }
  }

  // 2. 极端字段组合：只有时间 / 只有地点 / 全关
  const fieldCases = [
    { n: '仅时间', f: { time: true, week: false, weather: false, place: false, owner: false, note: false, content: false, title: false, anti: false, coord: false, humidity: false, wind: false, lunar: false, festival: false, bearing: false, elevation: false, brand: false } },
    { n: '仅地点', f: { time: false, week: false, weather: false, place: true, owner: false, note: false, content: false, title: false, anti: false, coord: false, humidity: false, wind: false, lunar: false, festival: false, bearing: false, elevation: false, brand: false } },
    { n: '同开内容', f: { time: false, place: false, title: true, content: true, owner: false, note: false, week: false, weather: false, anti: false, coord: false, humidity: false, wind: false, lunar: false, festival: false, bearing: false, elevation: false, brand: true } },
    { n: '全关', f: { time: false, week: false, weather: false, place: false, owner: false, note: false, content: false, title: false, anti: false, coord: false, humidity: false, wind: false, lunar: false, festival: false, bearing: false, elevation: false, brand: false } }
  ];
  for (const st of NEW_STYLES) {
    for (const fc of fieldCases) {
      const r = await p.evaluate(c => window.__styleProbe(c), { style: st, w: 900, h: 1200, scale: 0.85, fields: fc.f });
      ok(st + '@' + fc.n + '：绘制无异常', !r.err, r.err);
      const out = r.texts.filter(t => t.x < -1 || t.y < -1 || t.x + t.w > 901 || t.y + t.fs > 1201);
      ok(st + '@' + fc.n + '：文字不越界', out.length === 0, out.slice(0, 2).map(t => t.text).join('|'));
    }
  }

  // 3. 9 种版式互不相同（像素指纹）
  const fp = await p.evaluate(() => {
    const z = window.__zw;
    z.fields = { time: true, week: true, weather: true, place: true, owner: true, note: true, content: true, title: true, anti: false, coord: false, humidity: false, wind: false, lunar: false, festival: false, bearing: false, elevation: false, brand: true };
    z.place = '安徽省合肥市蜀山区长江西路123号'; z.line1 = '张伟 · 工号A1024'; z.line2 = '工单 GD-2026-0087';
    z.content = '宽带安装 · 现场施工'; z.prjTitle = '中国联通装维'; z.weather = '晴 18°C';
    const res = {};
    for (const st of ['clock', 'compact', 'brand', 'card', 'simple', 'banner', 'grid', 'capsule', 'ticket']) {
      z.markStyle = st; z.markScale = 0.85; z.markPos = 'bl';
      const cv = document.createElement('canvas'); cv.width = 450; cv.height = 600;
      const c = cv.getContext('2d'); c.fillStyle = '#6d7787'; c.fillRect(0, 0, 450, 600);
      z.drawMark(c, 450, 600, new Date(2026, 11, 16, 20, 3, 30));
      const d = c.getImageData(0, 0, 450, 600).data;
      let h = 0;
      for (let i = 0; i < d.length; i += 64) h = (h * 31 + d[i] + d[i + 1] * 3 + d[i + 2] * 7) >>> 0;
      res[st] = h;
    }
    return res;
  });
  const uniq = new Set(Object.values(fp));
  ok('9 种版式视觉各不相同', uniq.size === 9, JSON.stringify(fp));

  // 4. 内置模板库：数量、预览图全部生成、可套用新版式模板
  await p.evaluate(() => { document.getElementById('btnTemplate').click(); });
  await sleep(1200);
  const tplInfo = await p.evaluate(() => {
    const cards = [...document.querySelectorAll('#tplGrid .tplcard')];
    return {
      count: cards.length,
      names: cards.map(c => c.querySelector('.nm').textContent),
      imgs: cards.map(c => {
        const im = c.querySelector('img');
        return { ok: im && im.src.startsWith('data:image/png') && im.src.length > 2000, len: im ? im.src.length : 0 };
      }),
      open: document.getElementById('tplSheet').classList.contains('open')
    };
  });
  ok('模板面板已打开', tplInfo.open);
  ok('内置模板数量扩充到 33 个', tplInfo.count === 33, 'count=' + tplInfo.count);
  ok('全部模板预览图生成成功', tplInfo.imgs.every(i => i.ok), JSON.stringify(tplInfo.imgs.filter(i => !i.ok)));
  ['安全巡检', '竣工验收', '装维签到', '车辆出行', '基站维护', '设备巡检', '质量抽检', '培训记录', '资产登记', '外勤打卡', '宽带测速', '会议记录', '客户回访', '施工工单', '隐患上报', '物资盘点', '消防检查']
    .forEach(n => ok('含新模板「' + n + '」', tplInfo.names.some(x => x.startsWith(n))));

  // 套用 4 种新版式模板，确认风格与字段生效
  const applyCases = [
    { name: '安全巡检', style: 'banner' }, { name: '设备巡检', style: 'grid' },
    { name: '宽带测速', style: 'capsule' }, { name: '施工工单', style: 'ticket' }
  ];
  for (const ac of applyCases) {
    await p.evaluate(() => { const sh = document.getElementById('tplSheet'); if (!sh.classList.contains('open')) document.getElementById('btnTemplate').click(); });
    await sleep(250);
    const clicked = await p.evaluate(n => {
      const card = [...document.querySelectorAll('#tplGrid .tplcard')].find(c => c.querySelector('.nm').textContent.startsWith(n));
      if (!card) return false;
      card.click();
      return true;
    }, ac.name);
    await sleep(350);
    const state = await p.evaluate(() => ({ style: window.__zw.markStyle, title: window.__zw.prjTitle, content: window.__zw.content }));
    ok('套用「' + ac.name + '」模板', clicked && state.style === ac.style && state.title.length > 0, JSON.stringify(state));
  }

  // 5. 自定义宽 LOGO 在新版式中完整不裁切、不压字
  await p.evaluate(async () => {
    const cv = document.createElement('canvas'); cv.width = 800; cv.height = 200;
    const c = cv.getContext('2d');
    c.fillStyle = '#1565c0'; c.fillRect(0, 0, 800, 200);
    c.fillStyle = '#fff'; c.font = '900 96px Arial'; c.textBaseline = 'middle'; c.fillText('MY LOGO', 60, 100);
    const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
    const dt = new DataTransfer(); dt.items.add(new File([blob], 'logo.png', { type: 'image/png' }));
    const inp = document.getElementById('logoInput'); inp.files = dt.files;
    inp.dispatchEvent(new Event('change'));
  });
  await sleep(600);
  ok('自定义 LOGO 已生效', await p.evaluate(() => document.getElementById('logoState').textContent) === '已自定义');
  for (const st of NEW_STYLES) {
    for (const sz of [{ w: 900, h: 1200, t: '900x1200' }, { w: 348, h: 300, t: '348x300' }]) {
      const r = await p.evaluate(c => window.__styleProbe(c), { style: st, w: sz.w, h: sz.h, scale: st === 'grid' || st === 'ticket' ? 0.85 : 0.85 });
      const logos = r.imgs.filter(i => i.src.startsWith('data:image/png'));
      ok('自定义@' + st + '@' + sz.t + '：LOGO 已绘制', logos.length >= 1, JSON.stringify(r.imgs.map(i => i.src.slice(0, 22))));
      logos.forEach(i => {
        ok('自定义@' + st + '@' + sz.t + '：LOGO 等比', Math.abs(i.w / i.h - i.nw / i.nh) < 0.03, (i.w / i.h).toFixed(3));
        ok('自定义@' + st + '@' + sz.t + '：LOGO 在画布内', i.x >= -0.5 && i.y >= -0.5 && i.x + i.w <= sz.w + 0.5 && i.y + i.h <= sz.h + 0.5, JSON.stringify({ x: +i.x.toFixed(1), y: +i.y.toFixed(1), w: +i.w.toFixed(1), h: +i.h.toFixed(1) }));
      });
    }
  }
  await p.evaluate(() => { document.getElementById('btnClearLogo').click(); });
  await sleep(300);
  ok('恢复默认标志', await p.evaluate(() => document.getElementById('logoState').textContent) === '默认标志');

  // 6. 风格自定义面板出现 9 个版式按钮，点击可选中
  await p.evaluate(() => { document.getElementById('btnTemplate').click(); });
  await sleep(200);
  await p.evaluate(() => { const t = document.getElementById('tplSetting'); if (t) t.click(); });
  await sleep(400);
  const segInfo = await p.evaluate(() => {
    const btns = [...document.querySelectorAll('#styleSheet .seg button[data-style]')];
    return { n: btns.length, labels: btns.map(b => b.textContent) };
  });
  ok('风格面板提供 9 种版式', segInfo.n === 9, JSON.stringify(segInfo));

  ok('无页面异常', errs.length === 0, errs.join(' | '));
  console.log('\nTOTAL pass=' + pass + ' fail=' + fail);
  await b.close();
  process.exit(fail ? 1 : 0);
})();
