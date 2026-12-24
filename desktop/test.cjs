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
 assert.deepEqual((await p.locator(".bnav-item").allTextContents()).slice(0,2).map(x=>x.trim()),["Darsliklar","Kitoblar"]);
 await p.click('button[onclick="personalBooks()"]');
 await p.waitForSelector("#personal-list .empty-box");
 assert.equal(await p.locator(".reader-link,.card").count(),0);
 await p.evaluate(()=>{window.prevOpen=S.unlocked;S.unlocked=[6,7,8,9,10,11];allTopics()});
 assert.equal(await p.locator(".reader-link").count(),0);
 const links=[];
 for(let grade=6;grade<=11;grade++){
   for(const subject of grade===6?["tarix"]:["ozbekiston-tarixi","jahon-tarixi"]){
     await p.evaluate(([g,s])=>g===6?gradeMenu(6):subjectTopics(g,s==="jahon-tarixi"?"jahon":"uz"),[grade,subject]);
     const url="https://www.darslik365.uz/uz/textbooks/"+grade+"/"+grade+"-sinf-"+subject+"/read";
     assert.equal(await p.locator(".reader-link").getAttribute("href"),url);
     assert(!links.includes(url));links.push(url);
     assert.equal((await p.locator(".bnav-item.active").innerText()).trim(),"Darsliklar");
   }
 }
 await p.evaluate(()=>{S.unlocked=window.prevOpen;gradeMenu(6)});
 p.on("console",m=>{if(m.type()==="error")console.log(m.text().slice(0,180))});
 const sample=await p.pdf({pageRanges:"1"});
 await c.setOffline(true);
 await p.setInputFiles(".book-tools input",{name:"Kitob.pdf",mimeType:"application/pdf",buffer:sample});
 await p.waitForFunction(()=>document.querySelector(".paper canvas")?.width>300);
 await p.click("#reader-close");await p.click(".book-remove");
 await p.waitForSelector(".book-save");
 await c.setOffline(false);
 await p.click(".book-save");
 await p.waitForSelector("#book-reader canvas",{timeout:70000});
 await p.waitForFunction(()=>document.querySelector(".paper canvas").width>300 && !document.querySelector(".paper [role=status]").textContent);
 await p.click("#nextPage");
 await p.waitForFunction(()=>localStorage["tarix-page-6-tarix"]==="2");
 await p.click("#reader-close");
 await c.setOffline(true);await p.reload();await p.waitForSelector("#upd-h");
 await p.evaluate(()=>gradeMenu(6));
 await p.click(".book-open");
 await p.waitForFunction(()=>document.querySelector(".reader-toolbar input")?.value==="2" && document.querySelector(".paper canvas").width>300 && !document.querySelector(".paper [role=status]").textContent);
 await p.click("#reader-close");
 const pdf=await p.pdf({pageRanges:"1"});
 await p.evaluate(()=>personalBooks());
 await p.setInputFiles("#personal-file",{name:"Sinov.pdf",mimeType:"application/pdf",buffer:pdf});
 await p.waitForSelector(".personal-row");
 await p.reload();await p.waitForSelector("#upd-h");
 await p.evaluate(()=>personalBooks());
 await p.click(".personal-row .reader-link");
 await p.waitForSelector("#book-reader canvas");
 await p.click("#reader-close");await p.click(".personal-delete");
 await p.waitForSelector("#personal-list .empty-box");
 await p.evaluate(()=>gradeMenu(6));
 await p.click(".book-remove");await p.waitForSelector(".book-save");
 await c.setOffline(false);await p.evaluate(()=>{home();start(6,0)});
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
