const puppeteer = require('puppeteer-core');
const CHROME = 'C://Program Files\\Google\\Chrome\\Application\\chrome.exe';
const TOK = 'alt_inf_gSYbDBJfUyUvlsXF6LhAdd2UbP7kFwkK';
(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
  const p = await b.newPage();
  p.setExtraHTTPHeaders({ Authorization: 'Bearer ' + TOK });
  for (const u of ['https://api.altare.sh/api/user/me', 'https://api.altare.sh/api/storage/u3/keys', 'https://api.altare.sh/api/storage/u3/endpoints', 'https://u3-eu.altare.global/']) {
    try {
      const r = await p.goto(u, { waitUntil: 'domcontentloaded', timeout: 25000 });
      const t = await p.evaluate(() => document.body ? document.body.innerText.slice(0, 400) : '(no body)');
      console.log('==', u, '→', r.status(), '\n', t.replace(/\n/g, ' ').slice(0, 300));
    } catch (e) { console.log('==', u, '→ ERR', String(e.message).slice(0, 120)); }
  }
  await b.close();
})();
