(async function(){
  "use strict";
  const root="https://raw.githubusercontent.com/Sanjarbek7364/tarix-testlari/main/www/";
  const base=JSON.parse(document.getElementById("bundle").textContent);
  const files=["app.js","style.css","data/books.js","data/config.js"];
  let db,current=base,available="",checking=false;
  function open(){
    return new Promise((resolve,reject)=>{
      const req=indexedDB.open("tarixbek_windows_ota",1);
      req.onupgradeneeded=()=>req.result.createObjectStore("releases");
      req.onsuccess=()=>resolve(req.result);
      req.onerror=()=>reject(req.error);
    });
  }
  function access(mode,action){
    return new Promise((resolve,reject)=>{
      const tx=db.transaction("releases",mode);
      const request=action(tx.objectStore("releases"));
      tx.oncomplete=()=>resolve(request.result);
      tx.onabort=()=>reject(tx.error);
    });
  }
  async function fetchFile(path){
    const ctrl=new AbortController();
    const timer=setTimeout(()=>ctrl.abort(),path==="data/books.js"?90000:20000);
    try{
      const response=await fetch(root+path+"?t="+Date.now(),{signal:ctrl.signal,cache:"no-store",credentials:"omit"});
      if(!response.ok)throw Error();
      return await response.text();
    }catch{throw Error("Internetga ulanib bo‘lmadi. Oflayn ishlashda davom etishingiz mumkin.")}
    finally{clearTimeout(timer)}
  }
  async function latest(){
    const v=JSON.parse(await fetchFile("version.json"));
    if(!/^[1-9]\d*$/.test(v.version))throw Error("Versiya aniqlanmadi.");
    return v;
  }
  function showNotice(){
    if(!available)return;
    for(const key of ["w","h","p"]){
      const msg=document.getElementById("upd-"+key+"-msg");
      if(msg&&!msg.textContent){
        msg.setAttribute("role","status");
        msg.textContent="Tarixbek "+available+" chiqdi. Yangilash tugmasini bosing.";
        msg.className="upd-msg ok";
        const box=msg.parentNode;
        if(key==="h")box.parentNode.insertBefore(box,box.parentNode.querySelector(".card-list"));
      }
    }
  }
  async function notify(){
    if(checking||navigator.onLine===false)return;
    checking=true;
    try{const v=await latest();available=+v.version>+current.version?v.version:"";showNotice()}catch{}
    finally{checking=false}
  }
  async function digest(text){
    const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text));
    return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,"0")).join("");
  }
  async function verify(bundle){
    for(const file of files){
      if(!bundle[file]||!bundle.hashes?.[file]||await digest(bundle[file])!==bundle.hashes[file])
        throw Error("Fayllar mos kelmadi. Avvalgi versiya saqlandi. Keyinroq qayta urining.");
      if(file.endsWith(".js"))new Function(bundle[file]);
    }
    new Function(bundle["data/config.js"]+"\n;"+bundle["data/books.js"]+"\n;"+bundle["app.js"]);
  }
  window.TARIX_UPDATER={async update(status){
    if(!db)throw Error("Yangilash uchun brauzerda mahalliy saqlashga ruxsat bering.");
    const v=await latest();
    if(+v.version<=+current.version)return {updated:false,version:current.version};
    if(v.minDesktopCode>31)throw Error("Yangi Windows paketini o‘rnatish kerak.");
    status("Tarixbek "+v.version+" yuklanmoqda…");
    const next={version:v.version,hashes:v.sha256};
    await Promise.all(files.map(async file=>{next[file]=await fetchFile(file)}));
    await verify(next);
    await access("readwrite",s=>s.put({active:next,previous:current},"saved"));
    return {updated:true,version:next.version,notes:v.notes};
  }};
  window.TARIX_DESKTOP=true;
  window.tarixDesktopNotice=showNotice;
  try{
    db=await open();
    const saved=await access("readonly",s=>s.get("saved"));
    if(saved?.active&&+saved.active.version>+base.version){
      try{await verify(saved.active);current=saved.active}
      catch{if(+saved.previous?.version>+base.version){await verify(saved.previous);current=saved.previous}}
    }
  }catch{}
  window.OTA_INFO={version:current.version};
  const css=document.createElement("style");css.textContent=current["style.css"];document.head.append(css);
  const js=document.createElement("script");
  js.textContent=current["data/config.js"]+"\n;Object.assign(CONFIG,{firebase:null,payment:{adminEmails:[]},packs:[],freeEmails:[],proPlusEmails:[]});\n"+
    current["data/books.js"]+"\n;"+current["app.js"];
  document.body.append(js);
  if(!window.__TARIX_READY__){
    if(current!==base&&db){
      await access("readwrite",s=>s.delete("saved"));
      location.reload();return;
    }
    document.getElementById("app").textContent="Ilova ochilmadi. Chrome yoki Edge brauzerida oddiy oynada oching.";return;
  }
  addEventListener("online",notify);
  setInterval(notify,1800000);
  notify();
})();
