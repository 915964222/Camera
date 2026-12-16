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
    setInterval(()=>{t++;const g=c.createLinearGradient(0,0,640,480);g.addColorStop(0,'#25425f');g.addColorStop(1,'#0e1620');c.fillStyle=g;c.fillRect(0,0,640,480);c.fillStyle='#d8a83a';c.fillRect(60+(t%20),140,180,110);},80);
    const md = navigator.mediaDevices||{}; md.getUserMedia=async()=>cv.captureStream(25);
    md.enumerateDevices=async()=>([{kind:'videoinput',deviceId:'a',label:'Back'}]);
    Object.defineProperty(navigator,'mediaDevices',{value:md,configurable:true});
    navigator.geolocation={getCurrentPosition(f,e){if(e)e({code:1})},watchPosition(){return 0},clearWatch(){}};
    // 生成几张有内容的缩略图
    const mk = (i, hue) => {
      const c2=document.createElement('canvas'); c2.width=160; c2.height=160;
      const x=c2.getContext('2d');
      const g=x.createLinearGradient(0,0,160,160); g.addColorStop(0,`hsl(${hue},38%,32%)`); g.addColorStop(1,`hsl(${hue},30%,14%)`);
      x.fillStyle=g; x.fillRect(0,0,160,160);
      x.fillStyle=`hsl(${(hue+40)%360},60%,58%)`; x.fillRect(20,60,50,70);
      x.fillStyle='rgba(255,255,255,.75)'; x.font='10px sans-serif'; x.fillText('ZW_'+i, 8, 152);
      return c2.toDataURL('image/jpeg',.8);
    };
    const items=[]; const hues=[205,28,150,260,42,190,320,95];
    for(let i=0;i<8;i++) items.push({key:'watermark/A1024/20261209/ZW_A1024_1608'+i+(i===3?'.mp4':'.jpg'),
      name:'ZW_A1024_1608'+i+(i===3?'.mp4':'.jpg'), size: 1843200+i*82000,
      time:'2026-12-0'+(1+i%8)+' 16:0'+(i%6), url:'https://x/y.jpg'});
    window.__thumbs = {}; items.forEach((it,i)=>window.__thumbs[it.key]=mk(i,hues[i]));
    window.NativeCloud={setConfig(){},enqueue(){},pending:()=>0,retryNow(){},test(){},
      login:(u,s)=>setTimeout(()=>window.__cloudEvent({t:'auth',op:'login',ok:true,uid:u,name:'张伟'}),30),
      register(){},session:()=>JSON.stringify({ok:true,uid:'A1024',name:'张伟'}),logout(){},
      list:(t)=>setTimeout(()=>window.__cloudEvent({t:'list',ok:true,items: t?'':items,next:t?'':'tok2',more:!t}),25),
      thumb:(k)=>setTimeout(()=>window.__cloudEvent({t:'thumb',key:k,data:window.__thumbs[k]||''}),20),
      deleteObject(){},photoUrl(){},queueDetail(){},dropItem(){},retryItem(){},
      changePassword(){},setRecovery(){},resetPassword(){},
      accountInfo:()=>setTimeout(()=>window.__cloudEvent({t:'acct',ok:true,uid:'A1024',name:'张伟',hasRec:true}),20),
      saveCloud(){},recStart(){},recChunk(){},recFinish(){}};
    localStorage.setItem('zw_cloud_config', JSON.stringify({endpoint:'https://u3-eu.altare.global',region:'eu',bucket:'unicom-zw-photos',ak:'AKIAZ7Q2XK9LM4NP',sk:'k',prefix:'watermark',publicBase:'',onlyWifi:false,keepLocal:false}));
  });
  await p.goto(PAGE,{waitUntil:'domcontentloaded'});
  await sleep(800);
  await sleep(400);
  await p.evaluate(() => document.getElementById('btnMore').click());
  await sleep(320);
  await p.evaluate(() => document.getElementById('moreAlbum').click());
  await sleep(800);
  await p.screenshot({path: path.resolve(__dirname,'shot-album-grid.png')});
  await b.close();
})();
