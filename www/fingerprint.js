/* 防伪指纹：SHA-256(拍摄内容) + 二维码
   - 指纹 = SHA-256(水印文本 + 图像采样摘要)
   - 短码：前 8 位十六进制（大写）
   - 二维码：完整指纹 + 关键字段，便于第三方扫码核对
   注：这是「内容指纹」，用于证明图片未被替换，不等同于司法时间戳。 */
(function (global) {
  'use strict';

  // 图像采样摘要：降采样到 16x16 灰度，取字节
  function imageDigest(srcCanvas, sw, sh) {
    const N = 16;
    const c = global.document.createElement('canvas');
    c.width = N; c.height = N;
    const ctx = c.getContext('2d');
    ctx.drawImage(srcCanvas, 0, 0, sw, sh, 0, 0, N, N);
    let d;
    try { d = ctx.getImageData(0, 0, N, N).data; } catch (e) { return ''; }
    let s = '';
    for (let i = 0; i < d.length; i += 4) {
      s += String.fromCharCode(d[i], d[i + 1], d[i + 2]);
    }
    return s;
  }

  function toHex(buf) {
    const b = new Uint8Array(buf);
    let s = '';
    for (let i = 0; i < b.length; i++) s += b[i].toString(16).padStart(2, '0');
    return s;
  }

  // 同步版简易哈希（Web Crypto 的 SHA-256 是异步的，这里用 FNV-1a 128bit 兜底）
  function fnv128(str) {
    let h1 = 0x811c9dc5, h2 = 0x01000193, h3 = 0x9e3779b9, h4 = 0x85ebca6b;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      h1 = ((h1 ^ c) * 0x01000193) >>> 0;
      h2 = ((h2 + c) * 0x85ebca6b) >>> 0;
      h3 = ((h3 ^ (c + i)) * 0xc2b2ae35) >>> 0;
      h4 = ((h4 + (c * (i + 1))) * 0x27d4eb2f) >>> 0;
    }
    const hex = (n) => n.toString(16).padStart(8, '0');
    return hex(h1) + hex(h2) + hex(h3) + hex(h4);
  }

  /**
   * 计算指纹
   * @param {object} o { text, canvas, sw, sh }
   * @returns {Promise<{short:string, full:string, hash:string}>}
   */
  async function compute(o) {
    o = o || {};
    const payload = (o.text || '') + '|' + imageDigest(o.canvas, o.sw, o.sh);
    let hash = '';
    try {
      if (global.crypto && global.crypto.subtle && global.TextEncoder) {
        const buf = await global.crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload));
        hash = toHex(buf);
      }
    } catch (e) { hash = ''; }
    if (!hash) hash = fnv128(payload);
    return {
      short: hash.slice(0, 8).toUpperCase(),
      full: hash.toUpperCase(),
      hash: hash
    };
  }

  /**
   * 把二维码画到 canvas 的指定位置
   * @param {object} qr  qrcode-generator 生成的二维码对象
   * @param {CanvasRenderingContext2D} c
   * @param {number} x,y 左上角
   * @param {number} size 边长（像素）
   * @param {string} dark 深色
   */
  function drawQR(c, qr, x, y, size, dark) {
    if (!qr) return 0;
    const n = qr.getModuleCount();
    const cell = size / n;
    c.save();
    c.fillStyle = dark || '#000';
    for (let r = 0; r < n; r++) {
      for (let col = 0; col < n; col++) {
        if (qr.isDark(r, col)) {
          c.fillRect(Math.round(x + col * cell), Math.round(y + r * cell),
            Math.ceil(cell), Math.ceil(cell));
        }
      }
    }
    c.restore();
    return size;
  }

  /** 生成二维码对象（需要全局 qrcode 库） */
  function makeQR(text, typeNumber) {
    try {
      if (!global.qrcode) return null;
      const qr = global.qrcode(typeNumber || 0, 'M');
      qr.addData(String(text), 'Byte');
      qr.make();
      return qr;
    } catch (e) { return null; }
  }

  global.Fingerprint = { compute, drawQR, makeQR, imageDigest, fnv128 };
})(typeof window !== 'undefined' ? window : this);
