/* 扫码填工单：jsQR 识别 + 工单内容解析
   工单二维码的格式各家不同，这里做通用解析：
   1) key=value 对（& / ; / , / 换行分隔，键名中英皆可）
   2) 纯 JSON
   3) URL query（?orderNo=xxx&addr=xxx）
   4) 兜底：整串当工单号 */
(function (global) {
  'use strict';

  // 常见字段的别名（键名 → 标准字段）
  const ALIAS = {
    orderno: 'order', order: 'order', workorder: 'order',
    workno: 'order', ticket: 'order', billno: 'order', bill: 'order',
    工单号: 'order', 工单: 'order', 单号: 'order', 订单号: 'order',
    orderid: 'order', taskno: 'order', taskid: 'order', id: 'order',

    address: 'addr', addr: 'addr', addressdetail: 'addr', installaddress: 'addr',
    地址: 'addr', 装机地址: 'addr', 施工地址: 'addr', 客户地址: 'addr',

    customer: 'cust', cust: 'cust', customername: 'cust', client: 'cust',
    客户: 'cust', 客户名称: 'cust', 用户名: 'cust',

    name: 'owner', owner: 'owner', operator: 'owner', handler: 'owner',
    责任人: 'owner', 装维员: 'owner', 处理人: 'owner', 师傅: 'owner',

    phone: 'phone', mobile: 'phone', tel: 'phone', contact: 'phone',
    电话: 'phone', 手机: 'phone', 联系电话: 'phone',

    product: 'product', model: 'product', devicemodel: 'product', terminalmodel: 'product',
    产品: 'product', 设备型号: 'product', 机型: 'product',

    sn: 'sn', serial: 'sn', serialnumber: 'sn', terminalcode: 'sn', mac: 'sn',
    sn号: 'sn', 串号: 'sn', 设备sn: 'sn', mac地址: 'sn',

    title: 'title', project: 'title', 项目: 'title', 标题: 'title',
    content: 'content', desc: 'content', remark: 'content', workcontent: 'content',
    施工内容: 'content', 备注: 'content', 内容: 'content'
  };

  function normKey(k) {
    return String(k || '').trim().toLowerCase().replace(/[\s_\-]/g, '');
  }
  function pick(map, candidates) {
    for (const c of candidates) {
      const v = map[c];
      if (v !== undefined && v !== null && String(v).trim()) return String(v).trim();
    }
    return '';
  }

  /**
   * 解析二维码文本 → { order, addr, cust, owner, phone, product, sn, title, content, raw }
   */
  function parse(text) {
    const raw = String(text || '').trim();
    const out = { order: '', addr: '', cust: '', owner: '', phone: '', product: '', sn: '', title: '', content: '', raw };
    if (!raw) return out;

    // 1) 纯 JSON
    if (raw[0] === '{' || raw[0] === '[') {
      try {
        const j = JSON.parse(raw);
        const o = Array.isArray(j) ? (j[0] || {}) : j;
        const map = {};
        Object.keys(o).forEach(k => { map[normKey(k)] = o[k]; });
        return assign(out, map);
      } catch (e) { /* 不是 JSON，继续 */ }
    }

    // 2) URL：取 query 部分
    let body = raw;
    if (/^https?:\/\//i.test(raw) || raw.indexOf('?') !== -1) {
      const qi = raw.indexOf('?');
      if (qi !== -1) body = raw.slice(qi + 1);
      else body = raw;
    }

    // 3) key=value 对
    const map = {};
    const pairs = body.split(/[&;；,，\n\r\t|]+/);
    let kvCount = 0;
    pairs.forEach(p => {
      const m = p.match(/^\s*([^=：:]{1,32}?)\s*[=：:]\s*(.+)$/);
      if (!m) return;
      kvCount++;
      let key = normKey(m[1]);
      // 中文键不做归一化（lowerCase 不影响中文，但去空格会）
      if (/[一-龥]/.test(m[1])) key = m[1].trim();
      const val = decodeURIComponentSafe(m[2].trim());
      map[key] = val;
    });
    if (kvCount > 0) return assign(out, map);

    // 4) 兜底：整串当工单号 —— 但要像工单号（含数字+字母组合或明确前缀）
    const looksLikeOrder = /^[A-Za-z0-9][A-Za-z0-9_\-]{2,39}$/.test(raw) &&
      /[0-9]/.test(raw) && /[A-Za-z]/.test(raw);
    if (looksLikeOrder) out.order = raw;
    else if (raw.length <= 80 && /^(http|www)/i.test(raw)) out.order = '';
    else out.content = raw; // 认不出来就当施工内容/备注
    return out;
  }

  function decodeURIComponentSafe(s) {
    try { return decodeURIComponent(s.replace(/\+/g, ' ')); } catch (e) { return s; }
  }

  function assign(out, map) {
    const g = key => {
      const n = normKey(key);
      const std = ALIAS[n];
      if (!std) return '';
      if (out[std]) return out[std];
      return pick(map, [n]);
    };
    // 中英别名逐个试
    out.order = pickAlias(map, ['orderno', 'order', 'workorder', 'workno', 'ticket', 'billno', 'bill', 'orderid', 'taskno', 'taskid', 'id', '工单号', '工单', '单号', '订单号']);
    out.addr = pickAlias(map, ['address', 'addr', 'addressdetail', 'installaddress', '地址', '装机地址', '施工地址', '客户地址']);
    out.cust = pickAlias(map, ['customer', 'cust', 'customername', 'client', '客户', '客户名称', '用户名']);
    out.owner = pickAlias(map, ['name', 'owner', 'operator', 'handler', '责任人', '装维员', '处理人', '师傅']);
    out.phone = pickAlias(map, ['phone', 'mobile', 'tel', 'contact', '电话', '手机', '联系电话']);
    out.product = pickAlias(map, ['product', 'model', 'devicemodel', 'terminalmodel', '产品', '设备型号', '机型']);
    out.sn = pickAlias(map, ['sn', 'serial', 'serialnumber', 'terminalcode', 'mac', 'sn号', '串号', '设备sn', 'mac地址']);
    out.title = pickAlias(map, ['title', 'project', '项目', '标题']);
    out.content = pickAlias(map, ['content', 'desc', 'remark', 'workcontent', '施工内容', '备注', '内容']);
    return out;
  }

  function pickAlias(map, keys) {
    for (const k of keys) {
      const v = map[k];
      if (v !== undefined && v !== null && String(v).trim()) return String(v).trim();
    }
    // 再试归一化后的键
    for (const k of keys) {
      const n = normKey(k);
      if (map[n] !== undefined && String(map[n]).trim()) return String(map[n]).trim();
    }
    return '';
  }

  global.OrderScanner = { parse };
})(typeof window !== 'undefined' ? window : this);
