const {chromium}=require("playwright-core");
const assert=require("node:assert/strict");
const fs=require("node:fs");
(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROME});
 try{
 const c=await b.newContext();
 const p=await c.newPage();
 p.on("pageerror",e=>console.error(e.message));
 p.on("dialog",d=>d.accept());
 p.setDefaultTimeout(8000);
 let phase=0;
 const v=JSON.parse(fs.readFileSync("www/version.json"));
 await c.route("https://raw.githubusercontent.com/**",route=>{
   const path=new URL(route.request().url()).pathname.split("/main/www/")[1];
   if(!phase)return route.abort();
   const body=path==="version.json"?JSON.stringify({...v,version:String(+v.version+1)}):phase===1&&path==="app.js"?"broken":fs.readFileSync("www/"+path);
   return route.fulfill({body,headers:{"access-control-allow-origin":"*"}});
 });
 await p.goto(require("url").pathToFileURL(process.cwd()+"/dist/Tarixbek.html").href);
 await p.click("#begin");
 await p.waitForSelector("#upd-h");
 await p.evaluate(()=>start(6,0));
 await p.click(".opt");
 await p.click(".quiz-nav button:last-child");
 await p.click(".quiz-nav button:first-child");
 await p.waitForSelector(".opt:disabled");
 for(const [width,height] of [[280,600],[320,568],[360,640],[390,844],[640,320],[1280,720]]){
   await p.setViewportSize({width,height});
   for(const name of ["confirmExitApp","confirmFinish"]){
     await p.evaluate(n=>window[n](),name);
     const buttons=p.locator(".modal-actions button");
     assert.deepEqual(await buttons.allTextContents(),["Yo‘q","Ha"]);
     const [a,b]=await Promise.all([buttons.first().boundingBox(),buttons.last().boundingBox()]);
     const card=await p.locator(".modal-card").boundingBox();
     assert(a.x>=card.x && b.x+b.width<=card.x+card.width && b.x+b.width<=width);
     assert(Math.abs(a.width-b.width)<1 && a.height===b.height && a.y===b.y);
     await buttons.first().click();
     assert.equal(await p.locator("#tarix-modal").count(),0);
   }
 }
 await p.evaluate(()=>confirmFinish());
 await p.click('.modal-actions [data-act="ok"]');
 await p.waitForSelector(".res-card");
 await p.evaluate(()=>home());
 const before=await p.evaluate(()=>JSON.parse(localStorage.tarix));
 assert.equal(before.stats.tests,1);
 const [download]=await Promise.all([p.waitForEvent("download"),p.evaluate(()=>desktopBackup())]);
 const backup=await download.path();
 await p.evaluate(()=>{S.results={};S.stats.tests=0;save()});
 await p.setInputFiles("#restore-file",backup);
 await p.waitForFunction(()=>JSON.parse(localStorage.tarix).stats.tests===1);
 phase=1;
 await p.evaluate(()=>window.dispatchEvent(new Event("online")));
 await p.waitForFunction(n=>document.querySelector("#upd-h-msg").textContent.includes(n),String(+v.version+1));
 await p.click("#upd-h");
 await p.waitForFunction(()=>document.querySelector("#upd-h-msg").textContent.includes("mos kelmadi"));
 phase=2;
 await p.click("#upd-h");
 await p.waitForFunction(n=>window.OTA_INFO?.version===n,String(+v.version+1));
 phase=0;
 await c.setOffline(true);await p.reload();
 await p.waitForSelector("#upd-h");
 assert.equal(await p.evaluate(()=>OTA_INFO.version),String(+v.version+1));
 const after=await p.evaluate(()=>JSON.parse(localStorage.tarix));
 for(const k of ["results","tokens","stats","unlocked"])assert.deepEqual(before[k],after[k]);
 console.log("PASS offline launch, navigation, recovery, simulated upgrade and offline restart");
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
