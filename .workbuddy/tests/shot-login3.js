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
    const cv = document.createElement('canvas'); cv.width = 640; cv.height = 480;
    const c = cv.getContext('2d'); let t = 0;
    setInterval(()=>{t++;const g=c.createLinearGradient(0,0,640,480);g.addColorStop(0,'#25425f');g.addColorStop(1,'#0e1620');c.fillStyle=g;c.fillRect(0,0,640,480);},80);
    const md = navigator.mediaDevices || {};
    md.getUserMedia = async () => cv.captureStream(25);
    md.enumerateDevices = async () => ([{ kind:'videoinput', deviceId:'a', label:'Back' }]);
    Object.defineProperty(navigator,'mediaDevices',{value:md,configurable:true});
    navigator.geolocation = { getCurrentPosition(f,e){ if(e) e({code:1}); }, watchPosition(){return 0;}, clearWatch(){} };
    window.NativeLocal = { save(){}, list(){}, thumb(){}, read(){}, delete(){}, export(){}, clear(){} };
    window.NativeCloud = { setConfig(){}, enqueue(){}, pending:()=>0, retryNow(){}, test(){},
      login(){}, register(){}, session:()=>JSON.stringify({ok:false}), logout(){},
      list(){}, thumb(){}, deleteObject(){}, photoUrl(){}, queueDetail(){}, dropItem(){}, retryItem(){},
      changePassword(){}, setRecovery(){}, resetPassword(){}, accountInfo(){}, saveCloud(){},
      recStart(){}, recChunk(){}, recFinish(){} };
  });
  await p.goto(PAGE,{waitUntil:'domcontentloaded'});
  await sleep(1100);
  await p.screenshot({path: path.resolve(__dirname,'shot-login3.png')});
  await b.close();
})();
