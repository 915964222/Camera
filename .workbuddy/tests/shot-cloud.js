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
    const cv = document.createElement('canvas'); cv.width=640; cv.height=480;
    const c = cv.getContext('2d'); let t=0;
    setInterval(()=>{t++;c.fillStyle='#20456e';c.fillRect(0,0,640,480);c.fillStyle='#e8b04b';c.fillRect(60,120,180,120);},80);
    const md = navigator.mediaDevices||{}; md.getUserMedia=async()=>cv.captureStream(25);
    md.enumerateDevices=async()=>([{kind:'videoinput',deviceId:'a',label:'Back'}]);
    Object.defineProperty(navigator,'mediaDevices',{value:md,configurable:true});
    window.NativeCloud={setConfig:()=>{},enqueue:()=>{},pending:()=>3,retryNow:()=>{},test:()=>{},
      login:(u,s)=>setTimeout(()=>window.__cloudEvent({t:'auth',op:'login',ok:true,uid:u,name:'张伟'}),40),
      register:()=>{},session:()=>JSON.stringify({ok:false}),logout:()=>{}};
    localStorage.setItem('zw_cloud_config', JSON.stringify({endpoint:'https://u3-eu.altare.global',region:'eu',bucket:'unicom-zw-photos',ak:'AKIAZ7Q2XK9LM4NP',sk:'wJalrXUtnFEMIK7MDENGbPxRfiCY',prefix:'watermark',publicBase:'',onlyWifi:true,keepLocal:false}));
  });
  await p.goto(PAGE,{waitUntil:'domcontentloaded'});
  await new Promise(r=>setTimeout(r,600));
  await p.type('#lgUser','A1024'); await p.type('#lgPass','123456');
  await p.click('#lgSubmit'); await new Promise(r=>setTimeout(r,700));
  await p.click('#btnMore'); await new Promise(r=>setTimeout(r,300));
  await p.click('#moreCloud'); await new Promise(r=>setTimeout(r,500));
  await p.screenshot({path: path.resolve(__dirname,'shot-cloud.png')});
  await b.close();
})();
