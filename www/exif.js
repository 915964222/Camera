/* EXIF 写入器：给 canvas 导出的 JPEG 拼 APP1 段（TIFF IFD）
   纯 JS 实现，不引库。写 DateTimeOriginal / GPS / 海拔 / 机型 / 描述。 */
(function (global) {
  'use strict';

  // ---- 字节序工具（TIFF 头声明 "II" = little endian，所有多字节字段必须小端）----
  function u16(v) { return [v & 255, (v >> 8) & 255]; }
  function u32(v) { return [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255]; }
  // JPEG 段头（FFE1 后的长度）是大端，跟 TIFF 内部相反，不能复用 u16
  function be16(v) { return [(v >> 8) & 255, v & 255]; }
  function i32(v) { return u32(v | 0); }
  function asciiBytes(s, withBom) {
    const out = [];
    if (withBom) { out.push(0xEF, 0xBB, 0xBF); } // UTF-8 BOM，标明编码
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c < 128) out.push(c);
      else { // 非 ASCII 用 UTF-8
        const b = [];
        let cp = c;
        if (cp < 0x800) { b.push(0xc0 | (cp >> 6), 0x80 | (cp & 63)); }
        else { b.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63)); }
        out.push.apply(out, b);
      }
    }
    out.push(0);
    return out;
  }
  // 字符串在 TIFF 里是 ASCII(1) 或 UNDEFINED(7)，末尾补 NUL
  // count 必须是「字节数含 NUL」，不是字符数 —— 中文走 UTF-8 时两者不等
  function strBytes(s) { return asciiBytes(s, false); }
  // 纯 ASCII 用 type=2；含非 ASCII 用 type=7(UNDEFINED) 装 UTF-8+BOM
  // （EXIF 规范里 type=2 只是 ASCII，中文塞进去会乱码）
  function strEntry(tag, s) {
    const asciiOnly = /^[\x20-\x7E]*$/.test(s);
    const bytes = asciiBytes(s, !asciiOnly);
    return { tag, type: asciiOnly ? 2 : 7, count: bytes.length, valueBytes: bytes };
  }
  // UserComment(0x9286)：EXIF 里唯一被普遍支持的中文载体
  // 结构 = 8 字节字符集标识 + 文本
  function userComment(s) {
    const head = [0x41, 0x53, 0x43, 0x49, 0x49, 0x00, 0x00, 0x00]; // "ASCII\0\0\0" 占位
    const bytes = [];
    // 单个 JPEG 段上限 64KB，注释留 4KB 足够，超了截断而不是把整段写坏
    for (let i = 0; i < s.length && bytes.length < 4000; i++) {
      const c = s.charCodeAt(i);
      if (c < 128) bytes.push(c);
      else if (c < 0x800) bytes.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      else bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    const all = head.concat(bytes);
    return { tag: 0x9286, type: 7, count: all.length, valueBytes: all };
  }

  // ---- IFD 条目构造 ----
  // type: 1=BYTE 2=ASCII 3=SHORT 4=LONG 5=RATIONAL 7=UNDEFINED 10=SRATIONAL
  const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 10: 8 };

  function rational(num, den) {
    if (den === 0) return [0, 0, 0, 0, 1, 0, 0, 0];
    return u32(num).concat(u32(den));
  }

  // entries: [{tag, type, count, valueBytes}]
  // selfOffset: 该 IFD 在 TIFF 中的绝对偏移（数据区偏移要基于它算）
  function buildIFD(entries, selfOffset) {
    // IFD: 2字节条目数 + N*12 字节条目 + 4字节 next IFD
    const count = entries.length;
    const dataStart = selfOffset + 2 + count * 12 + 4;
    const out = [];
    out.push.apply(out, u16(count));
    let data = [];
    let dataLen = 0;
    entries.forEach(e => {
      const size = TYPE_SIZE[e.type] * e.count;
      if (size <= 4) {
        const v = e.valueBytes.slice(0, 4);
        while (v.length < 4) v.push(0);
        out.push.apply(out, u16(e.tag).concat(u16(e.type), u32(e.count)));
        out.push.apply(out, v);
      } else {
        out.push.apply(out, u16(e.tag).concat(u16(e.type), u32(e.count)));
        out.push.apply(out, u32(dataStart + dataLen));
        data.push.apply(data, e.valueBytes);
        dataLen += size;
        if (size % 2) { data.push(0); dataLen++; }
      }
    });
    out.push.apply(out, u32(0)); // next IFD = 0
    out.push.apply(out, data);
    return out;
  }

  function dms(v) {
    // 度 → 度分秒
    const abs = Math.abs(v);
    const d = Math.floor(abs);
    const m = Math.floor((abs - d) * 60);
    const s = Math.round(((abs - d) * 60 - m) * 60 * 100);
    return [d, m, s];
  }
  function rationalArray(values, den) {
    const out = [];
    values.forEach(v => { out.push.apply(out, rational(v, den)); });
    return out;
  }
  // 经纬度三段不能共用分母：度、分是整数（30/1、16/1），只有秒带两位小数（2671/100）。
  // 统一除以 100 会把 30° 写成 0.3°，相册里的位置就跑到赤道去了。
  function dmsRational(v) {
    const [d, m, s] = dms(v);
    return rational(d, 1).concat(rational(m, 1), rational(s, 100));
  }

  /**
   * buildExifBlob(meta) -> Uint8Array
   * meta: { dateTime, lat, lon, alt, make, model, description, software }
   */
  function buildExif(meta) {
    meta = meta || {};
    const dt = meta.dateTime || '1970:01:01 00:00:00';

    // ===== IFD0 =====
    const ifd0 = [];
    // 0x010F Make
    if (meta.make) ifd0.push(strEntry(0x010F, meta.make));
    // 0x0110 Model
    if (meta.model) ifd0.push(strEntry(0x0110, meta.model));
    // 0x0112 Orientation = 1
    ifd0.push({ tag: 0x0112, type: 3, count: 1, valueBytes: u16(1) });
    // 0x0131 Software（保持 ASCII，中文另有归属）
    if (meta.software) ifd0.push(strEntry(0x0131, meta.software));
    // 0x0132 DateTime
    ifd0.push(strEntry(0x0132, dt));
    // 0x8298 Copyright
    if (meta.copyright) ifd0.push(strEntry(0x8298, meta.copyright));
    // 0x8769 ExifIFD pointer（占位，稍后回填）
    ifd0.push({ tag: 0x8769, type: 4, count: 1, valueBytes: u32(0) });
    // 0x8825 GPSInfo pointer（占位，稍后回填）
    if (meta.lat !== undefined && meta.lat !== null) {
      ifd0.push({ tag: 0x8825, type: 4, count: 1, valueBytes: u32(0) });
    }

    // ===== ExifIFD (0x8769) =====
    const exifIfd = [];
    // 0x9000 ExifVersion = "0221"
    exifIfd.push({ tag: 0x9000, type: 7, count: 4, valueBytes: [0x30, 0x32, 0x32, 0x31] });
    // 0x9003 DateTimeOriginal
    exifIfd.push(strEntry(0x9003, dt));
    // 0x9004 DateTimeDigitized
    exifIfd.push(strEntry(0x9004, dt));
    // 0x9291 SubSecTimeOriginal
    exifIfd.push(strEntry(0x9291, meta.subSec || '00'));
    // 0xA002 PixelXDimension
    if (meta.width) exifIfd.push({ tag: 0xA002, type: 4, count: 1, valueBytes: u32(meta.width) });
    // 0xA003 PixelYDimension
    if (meta.height) exifIfd.push({ tag: 0xA003, type: 4, count: 1, valueBytes: u32(meta.height) });
    // 0x9286 UserComment：工单号/地点/责任人等中文信息放这里
    if (meta.comment) exifIfd.push(userComment(meta.comment));

    // ===== GPS IFD (0x8825) =====
    const gpsEntries = [];
    if (meta.lat !== undefined && meta.lat !== null) {
      const lat = +meta.lat, lon = +meta.lon;
      // 0x0000 GPSVersionID = 2.3.0.0
      gpsEntries.push({ tag: 0x0000, type: 1, count: 4, valueBytes: [2, 3, 0, 0] });
      // 0x0001 GPSLatitudeRef = "N"/"S"
      gpsEntries.push(strEntry(0x0001, lat >= 0 ? 'N' : 'S'));
      // 0x0002 GPSLatitude = deg/min/sec rational
      gpsEntries.push({ tag: 0x0002, type: 5, count: 3, valueBytes: dmsRational(lat) });
      // 0x0003 GPSLongitudeRef
      gpsEntries.push(strEntry(0x0003, lon >= 0 ? 'E' : 'W'));
      // 0x0004 GPSLongitude
      gpsEntries.push({ tag: 0x0004, type: 5, count: 3, valueBytes: dmsRational(lon) });
      // 0x0005 GPSAltitudeRef = 0 (above sea level)
      if (meta.alt !== undefined && meta.alt !== null) {
        gpsEntries.push({ tag: 0x0005, type: 1, count: 1, valueBytes: [0] });
        // 0x0006 GPSAltitude
        gpsEntries.push({ tag: 0x0006, type: 5, count: 1, valueBytes: rational(Math.round(+meta.alt * 100), 100) });
      }
      // 0x001D GPSDateStamp "YYYY:MM:DD"
      if (meta.gpsDate) gpsEntries.push(strEntry(0x001D, meta.gpsDate));
    }

    // ---- 组装 TIFF ----
    // TIFF 头: "II" + 42(LE) + IFD0 offset(=8)
    // 三段布局：头(8) | IFD0 | ExifIFD | GPSIFD
    // 各段的数据区偏移依赖自身绝对位置，故按顺序两阶段构建。
    const header = [];
    header.push(0x49, 0x49); // II = little endian
    header.push.apply(header, u16(42));
    header.push.apply(header, u32(8)); // IFD0 紧跟在 8 字节头后

    // 阶段一：先算 IFD0 的长度（构建一次只为拿长度，数据区偏移随后回填）
    const ifd0Probe = buildIFD(ifd0, 8);
    const ifd0Len = ifd0Probe.length;
    const exifIfdOffset = 8 + ifd0Len;
    const exifIfdBytes = buildIFD(exifIfd, exifIfdOffset);

    let gpsIfdOffset = 0, gpsIfdBytes = null;
    if (gpsEntries.length) {
      gpsIfdOffset = exifIfdOffset + exifIfdBytes.length;
      gpsIfdBytes = buildIFD(gpsEntries, gpsIfdOffset);
    }

    // 阶段二：用真实偏移重建 IFD0（数据区偏移会不同）
    const ifd0Bytes = buildIFD(ifd0, 8);
    // IFD0 长度不变（数据区大小由条目决定，与偏移无关），但内容需重算
    const tiff = header.concat(ifd0Bytes);
    tiff.push.apply(tiff, exifIfdBytes);
    if (gpsIfdBytes) tiff.push.apply(tiff, gpsIfdBytes);

    // 回填 IFD0 里的指针
    function patchPointer(tiffBytes, tag, offset) {
      // IFD0 起始于 8；条目数 2 字节；逐条找 tag
      const count = tiffBytes[8] | (tiffBytes[9] << 8);
      for (let i = 0; i < count; i++) {
        const p = 10 + i * 12;
        const t = tiffBytes[p] | (tiffBytes[p + 1] << 8);
        if (t === tag) {
          const v = u32(offset);
          tiffBytes[p + 8] = v[0]; tiffBytes[p + 9] = v[1];
          tiffBytes[p + 10] = v[2]; tiffBytes[p + 11] = v[3];
          return true;
        }
      }
      return false;
    }
    patchPointer(tiff, 0x8769, exifIfdOffset);
    if (gpsIfdOffset) patchPointer(tiff, 0x8825, gpsIfdOffset);

    // ---- APP1 封装 ----
    // FFE1 <len> "Exif\0\0" <tiff>，len 为大端且含自身 2 字节
    const payload = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00].concat(tiff);
    const app1 = [0xFF, 0xE1].concat(be16(payload.length + 2)).concat(payload);
    return app1;
  }

  /**
   * 把 APP1 段插进 JPEG。
   * @param {Uint8Array|Array} jpegBytes 完整 JPEG
   * @param {Array} exifBytes buildExif 的返回
   */
  function insertExif(jpegBytes, exifBytes) {
    const src = jpegBytes instanceof Uint8Array ? jpegBytes : new Uint8Array(jpegBytes);
    if (src[0] !== 0xFF || src[1] !== 0xD8) return src; // 不是 JPEG，原样返回
    // 找到 APP0 段结束位置（JPEG 通常以 FFE0 开头 JFIF）
    let pos = 2;
    while (pos < src.length - 1) {
      if (src[pos] !== 0xFF) break;
      const marker = src[pos + 1];
      if (marker === 0xDA || marker === 0xD9) break; // 到了图像数据
      const len = (src[pos + 2] << 8) | src[pos + 3];
      pos += 2 + len;
    }
    const out = new Uint8Array(src.length + exifBytes.length);
    out.set(src.subarray(0, pos), 0);
    out.set(exifBytes, pos);
    out.set(src.subarray(pos), pos + exifBytes.length);
    return out;
  }

  /**
   * 主入口：dataURL(带/不带前缀) + meta → 带 EXIF 的 dataURL
   */
  function addExifToDataURL(dataURL, meta) {
    try {
      const b64 = String(dataURL).replace(/^data:[^;]+;base64,/, '');
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const exif = buildExif(meta);
      const merged = insertExif(bytes, exif);
      let s = '';
      const CH = 0x8000;
      for (let i = 0; i < merged.length; i += CH) {
        s += String.fromCharCode.apply(null, merged.subarray(i, i + CH));
      }
      return 'data:image/jpeg;base64,' + btoa(s);
    } catch (e) {
      return dataURL; // 失败不阻断保存
    }
  }

  global.ExifWriter = { buildExif, insertExif, addExifToDataURL };
})(typeof window !== 'undefined' ? window : this);
