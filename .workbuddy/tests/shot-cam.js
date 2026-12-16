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
      const g=c.createLinearGradient(0,0,0,1280); g.addColorStop(0,'#2b4a6f'); g.addColorStop(1,'#16202e');
      c.fillStyle=g; c.fillRect(0,0,720,1280);
      c.fillStyle='#c9a227'; c.fillRect(120,420+(t%30),200,160);
      c.fillStyle='#6b7c93'; c.fillRect(420,700,180,300);
    },80);
    const md = navigator.mediaDevices||{}; md.getUserMedia=async()=>cv.captureStream(25);
    md.enumerateDevices=async()=>([{kind:'videoinput',deviceId:'a',label:'Back'}]);
    Object.defineProperty(navigator,'mediaDevices',{value:md,configurable:true});
    localStorage.setItem('zw_cloud_config', JSON.stringify({endpoint:'https://u3-eu.altare.global',region:'eu',bucket:'unicom-zw-photos',ak:'AKIAZ7Q2XK9LM4NP',sk:'k',prefix:'watermark',publicBase:'',onlyWifi:false,keepLocal:false}));
    window.NativeCloud={setConfig:()=>{},enqueue:()=>{window.__pending=1; setTimeout(()=>window.__cloudEvent({t:'done',id:'1',pending:0}),4000);},
      pending:()=>window.__pending||0,retryNow:()=>{},test:()=>{},
      login:(u,s)=>setTimeout(()=>window.__cloudEvent({t:'auth',op:'login',ok:true,uid:u,name:'张伟'}),40),
      register:()=>{},session:()=>JSON.stringify({ok:false}),logout:()=>{}};
  });
  await p.goto(PAGE,{waitUntil:'domcontentloaded'});
  await new Promise(r=>setTimeout(r,900));
  await p.screenshot({path: path.resolve(__dirname,'shot-login2.png')});
  await p.type('#lgUser','A1024'); await p.type('#lgPass','123456');
  await p.click('#lgSubmit'); await new Promise(r=>setTimeout(r,1200));
  await p.screenshot({path: path.resolve(__dirname,'shot-cam.png')});
  await p.click('#btnShot'); await new Promise(r=>setTimeout(r,1200));
  await p.screenshot({path: path.resolve(__dirname,'shot-chip.png')});
  await b.close();
})();
