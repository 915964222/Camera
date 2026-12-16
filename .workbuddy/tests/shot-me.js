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
    const cv = document.createElement('canvas'); cv.width = 720; cv.height = 1280;
    const c = cv.getContext('2d'); let t = 0;
    setInterval(() => { t++;
      const g = c.createLinearGradient(0,0,0,1280); g.addColorStop(0,'#2b4a6f'); g.addColorStop(1,'#16202e');
      c.fillStyle = g; c.fillRect(0,0,720,1280);
      c.fillStyle = '#c9a227'; c.fillRect(120,420+(t%30),200,160);
      c.fillStyle = '#6b7c93'; c.fillRect(420,700,180,300);
    }, 80);
    const md = navigator.mediaDevices || {};
    md.getUserMedia = async () => cv.captureStream(25);
    md.enumerateDevices = async () => ([{ kind:'videoinput', deviceId:'a', label:'Back' }]);
    Object.defineProperty(navigator,'mediaDevices',{value:md,configurable:true});
    navigator.geolocation = { getCurrentPosition(f,e){ if(e) e({code:1}); }, watchPosition(){return 0;}, clearWatch(){} };

    const mk = (hue) => {
      const c2 = document.createElement('canvas'); c2.width = 240; c2.height = 240;
      const x = c2.getContext('2d');
      const g = x.createLinearGradient(0,0,240,240); g.addColorStop(0,`hsl(${hue},36%,34%)`); g.addColorStop(1,`hsl(${hue},28%,14%)`);
      x.fillStyle = g; x.fillRect(0,0,240,240);
      x.fillStyle = `hsl(${(hue+40)%360},58%,56%)`; x.fillRect(28,90,70,96);
      x.fillStyle = 'rgba(255,255,255,.8)'; x.font = '13px sans-serif'; x.fillText('ZW', 12, 226);
      return c2.toDataURL('image/jpeg', .82);
    };
    const names = ['ZW_A1024_20261209_160817.jpg','ZW_A1024_20261209_160802.jpg','ZW_A1024_20261209_155930.jpg','ZW_A1024_20261208_174512.jpg','ZW_A1024_20261208_093044.mp4'];
    window.__list = names.map((n,i)=>({ name:n, size: 1800000+i*220000, time: Date.now()-i*3600000 }));
    const hues = [205,28,150,260,42];
    window.__th = {}; names.forEach((n,i)=>window.__th[n]=mk(hues[i]));
    window.NativeLocal = {
      save(){}, list(){ setTimeout(()=>window.__localEvent({t:'list',ok:true,items:window.__list.slice(),
        count:window.__list.length, total:window.__list.reduce((a,x)=>a+x.size,0)}),15); },
      thumb(n){ setTimeout(()=>window.__localEvent({t:'thumb',name:n,data:window.__th[n]||''}),12); },
      read(){}, delete(){}, export(){}, clear(){}
    };
    window.NativeCloud = { setConfig(){}, enqueue(){}, pending:()=>0, retryNow(){}, test(){},
      login(){}, register(){}, session:()=>JSON.stringify({ok:false}), logout(){},
      list(){}, thumb(){}, deleteObject(){}, photoUrl(){}, queueDetail(){}, dropItem(){}, retryItem(){},
      changePassword(){}, setRecovery(){}, resetPassword(){}, accountInfo(){}, saveCloud(){},
      recStart(){}, recChunk(){}, recFinish(){} };
    localStorage.setItem('zw_local_mode','1');
  });
  await p.goto(PAGE,{waitUntil:'domcontentloaded'});
  await sleep(1000);
  await p.screenshot({path: path.resolve(__dirname,'shot-local-mode.png')});
  await p.evaluate(()=>document.getElementById('btnMe').click());
  await sleep(500);
  await p.screenshot({path: path.resolve(__dirname,'shot-me.png')});
  await p.evaluate(()=>document.getElementById('meLocal').click());
  await sleep(700);
  await p.screenshot({path: path.resolve(__dirname,'shot-localdrive.png')});
  await b.close();
})();
