const puppeteer = require('puppeteer-core');
const path = require('path');
const CHROME = 'C://Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PAGE = 'file:///' + path.resolve(__dirname, '../../www/index.html').replace(/\\/g, '/');
(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new',
    args: ['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--allow-file-access-from-files','--no-sandbox'] });
  const p = await b.newPage();
  await p.setViewport({ width: 400, height: 820, deviceScaleFactor: 2 });
  await p.evaluateOnNewDocument(() => {
    const cv = document.createElement('canvas'); cv.width=720; cv.height=1280;
    const c = cv.getContext('2d'); let t=0;
    setInterval(()=>{t++;
      const g=c.createLinearGradient(0,0,0,1280); g.addColorStop(0,'#3a6ea8'); g.addColorStop(1,'#1a2534');
      c.fillStyle=g; c.fillRect(0,0,720,1280);
      c.fillStyle='#d4a94e'; c.fillRect(140,380+(t%24),240,180);
      c.fillStyle='#7c8ea6'; c.fillRect(430,720,190,330);
      c.fillStyle='#3d8f5f'; c.fillRect(90,900,260,200);
    },80);
    const md = navigator.mediaDevices||{}; md.getUserMedia=async()=>cv.captureStream(25);
    md.enumerateDevices=async()=>([{kind:'videoinput',deviceId:'a',label:'Back Camera'}]);
    Object.defineProperty(navigator,'mediaDevices',{value:md,configurable:true});
    window.NativeCloud={setConfig:()=>{},enqueue:()=>{},pending:()=>0,retryNow:()=>{},test:()=>{},
      login:(u,s)=>setTimeout(()=>window.__cloudEvent({t:'auth',op:'login',ok:true,uid:u,name:'张伟'}),40),
      register:()=>{},session:()=>JSON.stringify({ok:false}),logout:()=>{}};
  });
  await p.goto(PAGE,{waitUntil:'domcontentloaded'});
  await new Promise(r=>setTimeout(r,1000));
  await p.click('#btnFunc');
  await new Promise(r=>setTimeout(r,500));
  const el = await p.$('#funcSheet');
  await el.screenshot({ path: path.resolve(__dirname,'shot-func-v184.png') });
  await p.screenshot({ path: path.resolve(__dirname,'shot-func-full-v184.png') });
  await b.close();
})();
