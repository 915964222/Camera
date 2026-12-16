const puppeteer = require('puppeteer-core');
const path = require('path');
const CHROME = 'C://Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PAGE = 'file:///' + path.resolve(__dirname, '../../www/index.html').replace(/\\/g, '/');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new',
    args: ['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--allow-file-access-from-files','--no-sandbox'] });
  const p = await b.newPage();
  await p.setViewport({ width: 400, height: 820, deviceScaleFactor: 2 });
  await p.evaluateOnNewDocument(() => {
    const cv = document.createElement('canvas'); cv.width=640; cv.height=480;
    const c = cv.getContext('2d'); let t=0;
    setInterval(()=>{t++;const g=c.createLinearGradient(0,0,640,480);g.addColorStop(0,'#25425f');g.addColorStop(1,'#0e1620');c.fillStyle=g;c.fillRect(0,0,640,480);},80);
    const md = navigator.mediaDevices||{}; md.getUserMedia=async()=>cv.captureStream(25);
    md.enumerateDevices=async()=>([{kind:'videoinput',deviceId:'a',label:'Back'}]);
    Object.defineProperty(navigator,'mediaDevices',{value:md,configurable:true});
    navigator.geolocation={getCurrentPosition(f,e){if(e)e({code:1})},watchPosition(){return 0},clearWatch(){}};
    // 造一张带水印的假原图
    const big=document.createElement('canvas'); big.width=540; big.height=720;
    const x=big.getContext('2d');
    const g=x.createLinearGradient(0,0,540,720); g.addColorStop(0,'#3a5a7d'); g.addColorStop(1,'#101a24');
    x.fillStyle=g; x.fillRect(0,0,540,720);
    x.fillStyle='#c9a227'; x.fillRect(60,220,180,160);
    x.fillStyle='rgba(0,0,0,.55)'; x.fillRect(0,560,540,160);
    x.fillStyle='#fff'; x.font='bold 22px sans-serif'; x.fillText('装维施工 · 9栋2单元8楼', 24, 600);
    x.font='16px sans-serif'; x.fillStyle='#ffd34d'; x.fillText('2026-12-09 16:08:17', 24, 632);
    x.fillStyle='#dfe6ef'; x.fillText('湖南省长沙市岳麓区 · 张伟 A1024', 24, 660);
    const DATA = big.toDataURL('image/jpeg',.9);
    const it={key:'watermark/A1024/20261209/ZW_A1024_160817.jpg',name:'ZW_A1024_160817.jpg',size:2384000,time:'2026-12-09 16:08',url:DATA};
    window.NativeCloud={setConfig(){},enqueue(){},pending:()=>0,retryNow(){},test(){},
      login(){},register(){},session:()=>JSON.stringify({ok:true,uid:'A1024',name:'张伟'}),logout(){},
      list:(t)=>setTimeout(()=>window.__cloudEvent({t:'list',ok:true,items:[it],next:'',more:false}),25),
      thumb:(k)=>setTimeout(()=>window.__cloudEvent({t:'thumb',key:k,data:DATA}),20),
      deleteObject(){},photoUrl(){},queueDetail(){},dropItem(){},retryItem(){},
      changePassword(){},setRecovery(){},resetPassword(){},
      accountInfo:()=>setTimeout(()=>window.__cloudEvent({t:'acct',ok:true,uid:'A1024',name:'张伟',hasRec:true}),20),
      saveCloud(){},recStart(){},recChunk(){},recFinish(){}};
    localStorage.setItem('zw_cloud_config', JSON.stringify({endpoint:'https://u3-eu.altare.global',region:'eu',bucket:'unicom-zw-photos',ak:'AKIAZ7Q2XK9LM4NP',sk:'k',prefix:'watermark',publicBase:'',onlyWifi:false,keepLocal:false}));
  });
  await p.goto(PAGE,{waitUntil:'domcontentloaded'});
  await sleep(700);
  await p.evaluate(() => document.getElementById('btnMore').click());
  await sleep(300);
  await p.evaluate(() => document.getElementById('moreAlbum').click());
  await sleep(600);
  await p.evaluate(() => document.querySelector('#albumGrid .cell').click());
  await sleep(700);
  await p.screenshot({path: path.resolve(__dirname,'shot-viewer.png')});
  await b.close();
})();
