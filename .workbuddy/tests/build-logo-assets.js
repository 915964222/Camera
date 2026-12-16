// 生成水印用「中国联通」横版完整 LOGO（红结 + 中国联通 + China unicom）
// 输出：www/assets/unicom_logo_h.png（白底/亮底用，深色文字）
//       www/assets/unicom_logo_h_light.png（深色水印卡片用，红结 + 白字）
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');
const CHROME = 'C://Program Files\\Google\\Chrome\\Application\\chrome.exe';
(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--allow-file-access-from-files', '--no-sandbox'] });
  const p = await b.newPage();
  await p.goto('about:blank');
  const knotB64 = fs.readFileSync(path.resolve(__dirname, '../../www/assets/unicom_knot.png')).toString('base64');
  const res = await p.evaluate(async (knotSrc) => {
    const knot = new Image(); knot.src = knotSrc; await new Promise((ok, bad) => { knot.onload = ok; knot.onerror = bad; });
    const S = 2;                        // 2x 输出，保证高分照片放大后依旧清晰
    const H = 128 * S;                  // 逻辑高度与参考图一致（1x=128）
    const knotH = Math.round(122 * S);  // 红结高度
    const knotW = Math.round(knotH * knot.naturalWidth / knot.naturalHeight);
    const gap = Math.round(23 * S);
    const blockW = Math.round(229 * S); // 文字块总宽（两行对齐同宽）

    // 红结统一成官方红 #e60012（原素材略偏橙）
    const kcv = document.createElement('canvas'); kcv.width = knot.naturalWidth; kcv.height = knot.naturalHeight;
    const kc = kcv.getContext('2d');
    kc.drawImage(knot, 0, 0);
    kc.globalCompositeOperation = 'source-in';
    kc.fillStyle = '#e60012';
    kc.fillRect(0, 0, kcv.width, kcv.height);

    function drawMarkup(color, iColor) {
      const W = knotW + gap + blockW + 8;
      const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
      const c = cv.getContext('2d');
      c.textBaseline = 'alphabetic'; c.textAlign = 'left';
      c.drawImage(kcv, 2, Math.round((H - knotH) / 2), knotW, knotH);
      const tx = 2 + knotW + gap;
      // 第一行：中国联通，宽度贴合文字块
      c.font = '900 100px "Microsoft YaHei","PingFang SC","Noto Sans CJK SC",sans-serif';
      let wZh = c.measureText('中国联通').width;
      const zhSize = 100 * (blockW / wZh);
      c.font = '900 ' + zhSize.toFixed(1) + 'px "Microsoft YaHei","PingFang SC","Noto Sans CJK SC",sans-serif';
      c.fillStyle = color;
      // 行框：上行顶端约在 0.12H，下行基线在 0.86H（与参考图比例接近）
      c.fillText('中国联通', tx, Math.round(H * 0.455));
      // 第二行：China unicom，整体宽度压到与中文行同宽；i 保留品牌红色
      const segs = [['Ch', color], ['i', iColor], ['na un', color], ['i', iColor], ['com', color]];
      c.font = '700 76px Arial, Helvetica, sans-serif';
      let wEn = 0; segs.forEach(s => wEn += c.measureText(s[0]).width);
      const enSize = 76 * (blockW / wEn);
      c.font = '700 ' + enSize.toFixed(1) + 'px Arial, Helvetica, sans-serif';
      let xx = tx;
      segs.forEach(s => { c.fillStyle = s[1]; c.fillText(s[0], xx, Math.round(H * 0.84)); xx += c.measureText(s[0]).width; });
      return cv;
    }
    const full = drawMarkup('#1a1a1a', '#e60012');
    // 浅色版：红结保留，全部文字白色
    const lightCv = drawMarkup('#ffffff', '#ffffff');
    // 裁掉四周多余透明边（保留 2px 余量）
    function trim(cv) {
      const c = cv.getContext('2d');
      const d = c.getImageData(0, 0, cv.width, cv.height).data;
      let x0 = cv.width, y0 = cv.height, x1 = -1, y1 = -1;
      for (let y = 0; y < cv.height; y++) for (let x = 0; x < cv.width; x++) {
        if (d[(y * cv.width + x) * 4 + 3] > 6) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      }
      const pd = 2; x0 = Math.max(0, x0 - pd); y0 = Math.max(0, y0 - pd); x1 = Math.min(cv.width - 1, x1 + pd); y1 = Math.min(cv.height - 1, y1 + pd);
      const out = document.createElement('canvas'); out.width = x1 - x0 + 1; out.height = y1 - y0 + 1;
      out.getContext('2d').drawImage(cv, -x0, -y0);
      return out;
    }
    const a = trim(full), b2 = trim(lightCv);
    return { full: a.toDataURL('image/png'), light: b2.toDataURL('image/png'), w: a.width, h: a.height };
  }, 'data:image/png;base64,' + knotB64);
  const outDir = path.resolve(__dirname, '../../www/assets');
  fs.writeFileSync(path.join(outDir, 'unicom_logo_h.png'), Buffer.from(res.full.split(',')[1], 'base64'));
  fs.writeFileSync(path.join(outDir, 'unicom_logo_h_light.png'), Buffer.from(res.light.split(',')[1], 'base64'));
  console.log('logo size', res.w + 'x' + res.h, 'aspect', (res.w / res.h).toFixed(3));
  await b.close();
})();
