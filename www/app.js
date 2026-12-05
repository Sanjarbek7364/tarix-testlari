// ===== HOLAT VA PROFILLAR =====
const STORE_KEY="tarix",PROFILES_KEY="tarix_profiles";
const defaultState=()=>({tokens:0,unlocked:[6],results:{},stats:{tests:0,right:0,answered:0},user:null});
let S;try{S=JSON.parse(localStorage.getItem(STORE_KEY))}catch(e){}
S=Object.assign(defaultState(),S||{});
S.unlocked=Array.isArray(S.unlocked)?S.unlocked:[6];
S.results=S.results&&typeof S.results==="object"?S.results:{};
S.stats=Object.assign({tests:0,right:0,answered:0},S.stats||{});

let PROFILES={};
try{PROFILES=JSON.parse(localStorage.getItem(PROFILES_KEY))||{}}catch(e){PROFILES={}}
if(!PROFILES||typeof PROFILES!=="object"||Array.isArray(PROFILES))PROFILES={};

const normEmail=e=>String(e||"").trim().toLowerCase();
const makeHandle=n=>String(n||"user").trim().toLowerCase().replace(/[^a-z0-9_]+/g,"_").replace(/^_+|_+$/g,"").slice(0,18)||"foydalanuvchi";
const makeId=e=>{let h=2166136261;const s=normEmail(e)||"guest";for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619)}return String(1000000+(Math.abs(h)%8999999))};

function syncLocalProfile(){
  if(!S.user||!S.user.email)return;
  const key=normEmail(S.user.email);
  PROFILES[key]={
    id:S.user.id,
    name:S.user.name,
    handle:S.user.handle,
    role:S.user.role,
    email:key,
    passHash:S.user.passHash||(PROFILES[key]&&PROFILES[key].passHash)||"",
    joinedYear:S.user.joinedYear,
    tokens:S.tokens,
    unlocked:[...S.unlocked],
    results:{...S.results},
    stats:{...S.stats},
    updatedAt:Date.now()
  };
  try{localStorage.setItem(PROFILES_KEY,JSON.stringify(PROFILES))}catch(e){}
}

async function cloudPushProfile(){
  const fb=CONFIG.firebase;
  if(!fb||!fb.projectId||!fb.apiKey||!S.user||!S.user.email)return;
  const key=normEmail(S.user.email);
  const docUrl=`https://firestore.googleapis.com/v1/projects/${encodeURIComponent(fb.projectId)}/databases/(default)/documents/profiles/${encodeURIComponent(key)}?key=${encodeURIComponent(fb.apiKey)}`;
  const payload={fields:{json:{stringValue:JSON.stringify(PROFILES[key])}}};
  try{await fetch(docUrl,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)})}catch(e){}
}

async function cloudPullProfile(email){
  const fb=CONFIG.firebase;
  if(!fb||!fb.projectId||!fb.apiKey)return null;
  const key=normEmail(email);
  const docUrl=`https://firestore.googleapis.com/v1/projects/${encodeURIComponent(fb.projectId)}/databases/(default)/documents/profiles/${encodeURIComponent(key)}?key=${encodeURIComponent(fb.apiKey)}`;
  try{
    const res=await fetch(docUrl,{cache:"no-store"});
    if(!res.ok)return null;
    const data=await res.json();
    const raw=data&&data.fields&&data.fields.json&&data.fields.json.stringValue;
    return raw?JSON.parse(raw):null;
  }catch(e){return null}
}

const save=()=>{
  syncLocalProfile();
  try{localStorage.setItem(STORE_KEY,JSON.stringify(S))}catch(e){}
  cloudPushProfile();
};

const app=document.getElementById("app");
let timerId=null,revealId=null,nextId=null,updating=false,profTab="results",navTab="home";
const verLabel=()=>"v"+((window.OTA_INFO&&window.OTA_INFO.version)||"1.5.1");
const isFreeUser=()=>Boolean(S.user&&Array.isArray(CONFIG.freeEmails)&&CONFIG.freeEmails.map(normEmail).includes(normEmail(S.user.email)));
const specialMap=()=>typeof SPECIAL!=="undefined"&&Array.isArray(SPECIAL)?SPECIAL:[];
const getBook=id=>BOOKS[id]||specialMap().find(x=>x.id===id)||null;
const isSpecialId=id=>typeof id==="string"&&id.startsWith("sp-");
const isMixId=id=>typeof id==="string"&&id.startsWith("mix-");
const sectionLabel=id=>isSpecialId(id)?(getBook(id)?.title||"Maxsus bo‘lim"):isMixId(id)?`${id.slice(4)}-sinf · Aralash quiz`:`${id}-sinf`;
const isSectionOpen=(id,price)=>isFreeUser()||S.unlocked.includes(id)||price===0;
const isGradeOpen=g=>isSectionOpen(g,CONFIG.price[g]);
const isSpecialOpen=id=>isSectionOpen(id,CONFIG.specialPrice??100);
function getGradeSubjects(g){
  const b=BOOKS[g];
  const uzCustom=(typeof BOOKS_UZ!=="undefined"&&BOOKS_UZ[g]&&BOOKS_UZ[g].topics)?BOOKS_UZ[g].topics:null;
  const uzArr=uzCustom||(b&&b.uzTopics)||(b&&b.subjects&&b.subjects.uz&&b.subjects.uz.topics)||null;
  const jhArr=(b&&b.jahonTopics)||(b&&b.subjects&&b.subjects.jahon&&b.subjects.jahon.topics)||null;
  const raw=b&&Array.isArray(b.topics)?b.topics:[];
  const isUzTitle=b&&/o[‘'`]?zbek/i.test(b.title||"");
  const uz=uzArr?uzArr.map((t,i)=>({t,idx:i,subj:"uz",rKey:`${g}-uz-${i}`})):raw.map((t,i)=>({t,idx:i,subj:"uz",rKey:`${g}-${i}`})).filter(x=>x.t.subject==="uz"||(!x.t.subject&&isUzTitle));
  const jahon=jhArr?jhArr.map((t,i)=>({t,idx:i,subj:"jahon",rKey:`${g}-jh-${i}`})):raw.map((t,i)=>({t,idx:i,subj:"jahon",rKey:`${g}-${i}`})).filter(x=>!x.t.subject?!isUzTitle:x.t.subject==="jahon");
  return {uz,jahon,total:uz.length+jahon.length};
}
const LETTERS=["A","B","C","D","E","F"];
const esc=s=>String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
async function hashPass(email,pass){
  const raw=normEmail(email)+":"+String(pass||"");
  if(window.crypto&&crypto.subtle&&window.TextEncoder){
    try{
      const buf=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(raw));
      return "s:"+Array.from(new Uint8Array(buf)).map(b=>b.toString(16).padStart(2,"0")).join("");
    }catch(e){}
  }
  let h1=0x811c9dc5,h2=0x9e3779b9;
  for(let i=0;i<raw.length;i++){
    const c=raw.charCodeAt(i);
    h1=Math.imul(h1^c,0x01000193);
    h2=Math.imul(h2^c,0x85ebca6b);
  }
  return "f:"+(h1>>>0).toString(16)+"_"+(h2>>>0).toString(16);
}

// ===== IKONKALAR (SVG) =====
const ICO={
  coin:`<span class="tok-coin" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="10" fill="#F5B942"/><circle cx="12" cy="12" r="7.2" stroke="#FFFFFF" stroke-opacity="0.6" stroke-width="1.4"/><path d="M12 7.6v8.8M9.8 10.1c0-.95.95-1.55 2.2-1.55s2.2.6 2.2 1.55c0 1.95-4.4 1.3-4.4 3.45 0 .95.95 1.6 2.2 1.6s2.2-.65 2.2-1.6" stroke="#142B4A" stroke-width="1.6" stroke-linecap="round"/></svg></span>`,
  book:`<svg width="32" height="32" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H11v17H6.5A2.5 2.5 0 0 0 4 22V5.5Z" fill="#2563EB" fill-opacity="0.16" stroke="#2563EB" stroke-width="1.8" stroke-linejoin="round"/><path d="M20 5.5A2.5 2.5 0 0 0 17.5 3H13v17h4.5A2.5 2.5 0 0 1 20 22V5.5Z" fill="#FFFFFF" stroke="#2563EB" stroke-width="1.8" stroke-linejoin="round"/><path d="M15.5 3v7l1.5-1.2L18.5 10V3" fill="#14B8A6"/></svg>`,
  google:`<svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47a5.54 5.54 0 0 1-2.4 3.63v3.01h3.88c2.27-2.09 3.54-5.17 3.54-8.88Z"/><path fill="#34A853" d="M12 24c3.24 0 5.96-1.07 7.95-2.91l-3.88-3.01c-1.07.72-2.45 1.15-4.07 1.15-3.13 0-5.78-2.11-6.73-4.96H1.26v3.1A12 12 0 0 0 12 24Z"/><path fill="#FBBC05" d="M5.27 14.27A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.37-2.27v-3.1H1.26A12 12 0 0 0 0 12c0 1.94.46 3.77 1.26 5.37l4.01-3.1Z"/><path fill="#EA4335" d="M12 4.77c1.76 0 3.34.61 4.58 1.8l3.43-3.43C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.69 1.26 6.63l4.01 3.1c.95-2.85 3.6-4.96 6.73-4.96Z"/></svg>`,
  back:`<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>`,
  chevron:`<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg>`,
  lock:`<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>`,
  close:`<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>`,
  clock:`<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`,
  refresh:`<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 0 1-15.3 6.36L3 16"/><path d="M3 12a9 9 0 0 1 15.3-6.36L21 8"/><path d="M3 21v-5h5M21 3v5h-5"/></svg>`,
  info:`<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/></svg>`,
  check:`<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>`,
  x:`<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>`,
  dot:`<svg width="8" height="8" viewBox="0 0 8 8" fill="currentColor" aria-hidden="true"><circle cx="4" cy="4" r="4"/></svg>`,
  menu:`<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>`,
  cap:`<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 10L12 5 2 10l10 5 10-5Z"/><path d="M6 12v5c0 1.7 2.7 3 6 3s6-1.3 6-3v-5"/></svg>`,
  calendar:`<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="3"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>`,
  trophy:`<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9H4a2 2 0 0 1-2-2V5h4M18 9h2a2 2 0 0 0 2-2V5h-4M6 4h12v6a6 6 0 0 1-12 0V4Z"/><path d="M12 16v4M8 20h8"/></svg>`,
  spark:`<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2L12 3Z"/></svg>`,
  logout:`<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5M21 12H9"/></svg>`,
  navHome:`<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z"/></svg>`,
  navTopics:`<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="7" height="7" rx="1.5"/><rect x="14" y="4" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>`,
  navRes:`<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 20V10M12 20V4M6 20v-6"/></svg>`,
  navProf:`<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 20a8 8 0 0 1 16 0"/></svg>`,
  navWallet:`<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M16 12h5"/><circle cx="16.5" cy="12" r="1.2" fill="currentColor"/></svg>`
};

// ===== TOVUSH =====
let ctx;function beep(ok){try{ctx=ctx||new (window.AudioContext||window.webkitAudioContext)();
const t=ctx.currentTime,notes=ok?[[660,0],[880,.12]]:[[200,0],[150,.15]];
notes.forEach(([f,d])=>{const o=ctx.createOscillator(),g=ctx.createGain();o.type=ok?"sine":"sawtooth";o.frequency.value=f;
g.gain.setValueAtTime(.2,t+d);g.gain.exponentialRampToValueAtTime(.001,t+d+.25);o.connect(g);g.connect(ctx.destination);o.start(t+d);o.stop(t+d+.26)});}catch(e){}
if(navigator.vibrate)navigator.vibrate(ok?60:[120,60,120]);}

// ===== TAYMER, MODAL VA NAVIGATSIYA =====
function clearTimers(){clearInterval(timerId);clearTimeout(revealId);clearTimeout(nextId);timerId=null;revealId=null;nextId=null}
function closeModal(){const m=document.getElementById("tarix-modal");if(m)m.remove()}
function setNav(tab){
  navTab=tab||"";
  const old=document.getElementById("tarix-bnav");
  if(old)old.remove();
  if(!tab||!S.user){app.classList.remove("has-nav");return}
  app.classList.add("has-nav");
  const nav=document.createElement("nav");
  nav.id="tarix-bnav";
  nav.className="bnav";
  nav.innerHTML=`<div class="bnav-inner">
    <button type="button" class="bnav-item ${tab==="home"?"active":""}" onclick="home()"><span class="bnav-ico">${ICO.navHome}</span><span>Asosiy</span></button>
    <button type="button" class="bnav-item ${tab==="topics"?"active":""}" onclick="allTopics()"><span class="bnav-ico">${ICO.navTopics}</span><span>Mavzular</span></button>
    <button type="button" class="bnav-item ${tab==="results"?"active":""}" onclick="resultsOverview()"><span class="bnav-ico">${ICO.navRes}</span><span>Natijalar</span></button>
    <button type="button" class="bnav-item ${tab==="profile"?"active":""}" onclick="profile()"><span class="bnav-ico">${ICO.navProf}</span><span>Sahifam</span></button>
    <button type="button" class="bnav-item ${tab==="wallet"?"active":""}" onclick="wallet()"><span class="bnav-ico">${ICO.navWallet}</span><span>Jamg‘arma</span></button>
  </div>`;
  document.body.appendChild(nav);
}

function showModal({icon=ICO.info,tone="",title,message,confirmText="Tushunarli",cancelText="",confirmClass="btn-primary",onConfirm=null}){
  closeModal();
  const wrap=document.createElement("div");
  wrap.id="tarix-modal";
  wrap.className="modal-backdrop";
  wrap.innerHTML=`<div class="modal-card" role="dialog" aria-modal="true">
    <div class="modal-ico ${tone}">${icon}</div>
    <h3 class="modal-title">${esc(title)}</h3>
    <p class="modal-msg">${esc(message)}</p>
    <div class="modal-actions">
      ${cancelText?`<button type="button" class="btn btn-secondary" data-act="cancel">${esc(cancelText)}</button>`:""}
      <button type="button" class="btn ${confirmClass}" data-act="ok">${esc(confirmText)}</button>
    </div>
  </div>`;
  wrap.addEventListener("click",e=>{
    const act=e.target&&e.target.closest("[data-act]")?.getAttribute("data-act");
    if(e.target===wrap||act==="cancel"){closeModal();return}
    if(act==="ok"){closeModal();if(onConfirm)onConfirm()}
  });
  document.body.appendChild(wrap);
}

// ===== STATISTIKA HISOBLAGICHLARI =====
function calcStats(){
  const entries=Object.entries(S.results||{}).map(([k,v])=>{
    const [r,t]=String(v).split("/").map(Number);
    if(k.startsWith("mix-")){
      const g=k.slice(4);
      return {key:k,g,i:"mix",mixed:true,right:r||0,total:t||1,score:v,title:`${g}-sinf · Aralash quiz`,bookTitle:"Aralash quiz"};
    }
    const uzM=k.match(/^(\d+)-uz-(\d+)$/),jhM=k.match(/^(\d+)-jh-(\d+)$/);
    if(uzM||jhM){
      const m=uzM||jhM,g=Number(m[1]),idx=Number(m[2]),subj=uzM?"uz":"jahon";
      const list=getGradeSubjects(g)[subj];
      const item=list&&list[idx];
      return {key:k,g,i:idx,subj,right:r||0,total:t||(item?item.t.qs.length:30),score:v,title:item?item.t.name:`${g}-sinf · ${idx+1}-mavzu`,bookTitle:subj==="uz"?"O‘zbekiston tarixi":"Jahon tarixi"};
    }
    const idx=k.lastIndexOf("-");
    const rawG=idx>0?k.slice(0,idx):k;
    const g=/^\d+$/.test(rawG)?Number(rawG):rawG;
    const i=idx>0?Number(k.slice(idx+1)):0;
    const book=getBook(g),topic=book&&book.topics[i];
    return {key:k,g,i,right:r||0,total:t||(topic?topic.qs.length:30),score:v,title:topic?topic.name:`${sectionLabel(g)} · ${(i||0)+1}-mavzu`,bookTitle:book?book.title:""};
  });
  const testsTaken=Math.max(S.stats.tests||0,entries.length);
  let bestPct=null;
  entries.forEach(e=>{
    const p=e.total>0?Math.round((e.right/e.total)*100):0;
    if(bestPct===null||p>bestPct)bestPct=p;
  });
  const avgPct=entries.length?Math.round(entries.reduce((a,e)=>a+(e.total?e.right/e.total*100:0),0)/entries.length):(S.stats.answered>0?Math.round((S.stats.right/S.stats.answered)*100):0);
  const totalRight=Math.max(S.stats.right||0,entries.reduce((a,e)=>a+e.right,0));
  return {entries,testsTaken,bestPct,avgPct,totalRight};
}

// ===== YANGILASH =====
async function checkUpdate(btnId,msgId){
  if(updating||!window.TARIX_UPDATER)return;
  const btn=document.getElementById(btnId),msg=document.getElementById(msgId);
  updating=true;if(btn)btn.disabled=true;
  const setMsg=(txt,cls)=>{if(msg){msg.textContent=txt;msg.className="upd-msg"+(cls?" "+cls:"")}};
  const setBtn=(html)=>{if(btn)btn.innerHTML=html};
  try{
    const res=await window.TARIX_UPDATER.update(txt=>setBtn(`${ICO.refresh} <span>${esc(txt)}</span>`));
    if(res.updated){
      setBtn(`${ICO.check} <span>Yangilandi!</span>`);
      setMsg("v"+res.version+" yuklandi"+(res.notes?" ("+res.notes+")":"")+". Ilova qayta ochilmoqda...","ok");
      setTimeout(()=>location.reload(),900);
    }else{
      setBtn(`${ICO.refresh} <span>Yangilash (${verLabel()})</span>`);
      setMsg("Sizda eng so‘nggi versiya ("+verLabel()+") o‘rnatilgan.","ok");
    }
  }catch(err){
    setBtn(`${ICO.refresh} <span>Yangilash (${verLabel()})</span>`);
    setMsg(err&&err.message?err.message:"Yangilashda xatolik yuz berdi.","err");
  }finally{
    updating=false;if(btn)btn.disabled=false;
  }
}

// ===== KIRISH / GOOGLE PROFIL =====
function auth(prefillName=""){
  clearTimers();closeModal();setNav("");
  app.innerHTML=`<div class="welcome"><div class="welcome-card">
    <div class="welcome-ico">${ICO.book}</div>
    <span class="welcome-tag">Tarix testlari</span>
    <h1 class="welcome-title">Profilga kirish</h1>
    <p class="auth-sub">Ism yoki taxallusingizni kiriting va Google hisobingiz orqali kiring</p>
    <div class="field">
      <label class="field-label" for="auth-name">Ism yoki taxallus</label>
      <input id="auth-name" class="field-input" type="text" maxlength="32" placeholder="Masalan: Sanjarbek yoki @taxallus" value="${esc(prefillName)}">
      <div id="auth-err" class="field-err"></div>
    </div>
    <button type="button" class="btn-google" onclick="openGoogleSheet()">${ICO.google}<span>Continue with Google</span></button>
    <div class="auth-hint">Yangi foydalanuvchiga boshlang‘ich <b>+${CONFIG.startTokens??10} token</b> beriladi. Avvalgi ism va Google emailingizni kiritsangiz, saqlangan profilingiz tiklanadi.</div>
    <button id="upd-w" class="upd-link" onclick="checkUpdate('upd-w','upd-w-msg')">${ICO.refresh}<span>Yangilash (${verLabel()})</span></button>
    <div id="upd-w-msg" class="upd-msg"></div>
  </div></div>`;
  const inp=document.getElementById("auth-name");
  if(inp)inp.addEventListener("input",()=>{const e=document.getElementById("auth-err");if(e)e.textContent=""});
}

function openGoogleSheet(){
  const inp=document.getElementById("auth-name"),err=document.getElementById("auth-err");
  const enteredName=(inp?inp.value:"").trim();
  const savedList=Object.values(PROFILES).sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0));
  if(!enteredName&&savedList.length===0){
    if(err)err.textContent="Iltimos, avval ism yoki taxallusingizni kiriting";
    if(inp)inp.focus();
    return;
  }
  closeModal();
  const wrap=document.createElement("div");
  wrap.id="tarix-modal";
  wrap.className="modal-backdrop";
  const acctHtml=savedList.length?`<div class="acct-list">${savedList.map(p=>`<button type="button" class="acct-row" data-pick="${esc(p.email)}">
    <span class="acct-av">${esc((p.name||"T").charAt(0).toUpperCase())}</span>
    <span class="acct-info"><div class="acct-name">${esc(p.name)}</div><div class="acct-mail">${esc(p.email)}</div></span>
    ${ICO.chevron}
  </button>`).join("")}</div><div class="auth-divider">yoki boshqa email</div>`:"";

  wrap.innerHTML=`<div class="modal-card left" role="dialog" aria-modal="true">
    <div class="modal-g-head">${ICO.google}<h3 class="modal-title">Hisobga kirish</h3></div>
    <p class="modal-msg">${enteredName?`${esc(enteredName)} — profilni saqlash va tiklash uchun e-mail va parolingizni kiriting`:"Saqlangan hisobni tanlang yoki e-mail va parol kiriting"}</p>
    ${acctHtml}
    ${!enteredName?`<div class="field"><label class="field-label" for="g-name">Username / Ism</label><input id="g-name" class="field-input" type="text" maxlength="32" placeholder="Ismingizni kiriting"></div>`:""}
    <div class="field">
      <label class="field-label" for="g-email">E-mail</label>
      <input id="g-email" class="field-input" type="email" inputmode="email" autocomplete="email" placeholder="example@gmail.com">
    </div>
    <div class="field">
      <label class="field-label" for="g-pass">Parol</label>
      <input id="g-pass" class="field-input" type="password" autocomplete="current-password" placeholder="Kamida 4 ta belgi">
      <div id="g-err" class="field-err"></div>
    </div>
    <div class="modal-actions">
      <button type="button" class="btn btn-secondary" data-act="cancel">Bekor qilish</button>
      <button type="button" class="btn btn-primary" id="g-submit">Kirish</button>
    </div>
  </div>`;

  wrap.addEventListener("click",async e=>{
    const pickBtn=e.target&&e.target.closest("[data-pick]");
    if(pickBtn){
      const mail=pickBtn.getAttribute("data-pick");
      const p=PROFILES[normEmail(mail)];
      const gNameInp=document.getElementById("g-name"),gMailInp=document.getElementById("g-email"),gPassInp=document.getElementById("g-pass"),gErr=document.getElementById("g-err");
      if(gNameInp&&p&&p.name)gNameInp.value=p.name;
      if(gMailInp)gMailInp.value=mail;
      if(gErr)gErr.textContent=p&&!p.passHash?"Hisobingiz uchun yangi parol o‘ylab toping (kamida 4 ta belgi)":"";
      if(gPassInp)gPassInp.focus();
      return;
    }
    const act=e.target&&e.target.closest("[data-act]")?.getAttribute("data-act");
    if(e.target===wrap||act==="cancel"){closeModal();return}
    if(e.target&&e.target.id==="g-submit"){
      const gNameInp=document.getElementById("g-name");
      const nameVal=enteredName||(gNameInp?gNameInp.value.trim():"");
      const mailVal=(document.getElementById("g-email")?.value||"").trim();
      const passVal=document.getElementById("g-pass")?.value||"";
      const gErr=document.getElementById("g-err");
      if(!nameVal){if(gErr)gErr.textContent="Ism yoki taxallusingizni kiriting";return}
      if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mailVal)){if(gErr)gErr.textContent="To‘g‘ri e-mail manzilini kiriting";return}
      if(passVal.length<4){if(gErr)gErr.textContent="Parol kamida 4 ta belgidan iborat bo‘lishi kerak";return}
      const btn=document.getElementById("g-submit");
      if(btn){btn.disabled=true;btn.textContent="Yuklanmoqda..."}
      const errMsg=await completeSignIn(nameVal,mailVal,passVal);
      if(errMsg){
        if(gErr)gErr.textContent=errMsg;
        if(btn){btn.disabled=false;btn.textContent="Kirish"}
      }
    }
  });
  document.body.appendChild(wrap);
  const mailFocus=document.getElementById("g-email");
  if(mailFocus&&enteredName)setTimeout(()=>mailFocus.focus(),40);
}

async function completeSignIn(rawName,rawEmail,rawPass){
  const name=String(rawName||"").trim();
  const email=normEmail(rawEmail);
  const passHash=await hashPass(email,rawPass);
  let existing=PROFILES[email]||null;
  if(!existing){
    const remote=await cloudPullProfile(email);
    if(remote&&remote.email)existing=remote;
  }
  if(existing&&existing.passHash&&existing.passHash!==passHash){
    return "Parol noto‘g‘ri. Qayta urinib ko‘ring.";
  }
  const hasLegacyGuest=!Object.keys(PROFILES).length&&(S.tokens>0||Object.keys(S.results).length>0);

  if(existing){
    S.tokens=existing.tokens||0;
    S.unlocked=Array.isArray(existing.unlocked)&&existing.unlocked.length?existing.unlocked:[6];
    S.results=existing.results||{};
    S.stats=Object.assign({tests:0,right:0,answered:0},existing.stats||{});
    S.user={
      id:existing.id||makeId(email),
      name:name||existing.name,
      handle:existing.handle||makeHandle(name||existing.name),
      role:existing.role||"Tarix o‘quvchisi",
      email,
      passHash:existing.passHash||passHash,
      joinedYear:existing.joinedYear||new Date().getFullYear()
    };
  }else{
    const startTok=CONFIG.startTokens??10;
    const guestTokens=hasLegacyGuest?Math.max(S.tokens,startTok):startTok;
    const guestUnlocked=hasLegacyGuest?S.unlocked:[6];
    const guestResults=hasLegacyGuest?S.results:{};
    const guestStats=hasLegacyGuest?S.stats:{tests:0,right:0,answered:0};
    S.tokens=guestTokens;
    S.unlocked=guestUnlocked;
    S.results=guestResults;
    S.stats=guestStats;
    S.user={
      id:makeId(email),
      name,
      handle:makeHandle(name),
      role:"Tarix o‘quvchisi",
      email,
      passHash,
      joinedYear:new Date().getFullYear()
    };
  }
  profTab="results";
  closeModal();
  save();
  home();
  return null;
}

function signOut(){
  showModal({
    icon:ICO.logout,
    tone:"danger",
    title:"Profildan chiqish",
    message:"Joriy profil saqlanib qoladi. Keyin shu ism va Google email bilan qayta kirishingiz mumkin.",
    cancelText:"Bekor qilish",
    confirmText:"Chiqish",
    confirmClass:"btn-danger",
    onConfirm:()=>{
      syncLocalProfile();
      profTab="results";
      S=defaultState();
      try{localStorage.setItem(STORE_KEY,JSON.stringify(S))}catch(e){}
      auth();
    }
  });
}

function tokPill(){
  return `<span id="tok-pill" class="tok ${S.tokens<0?"neg":""}">${ICO.coin}<span id="tok-val">${S.tokens}</span></span>`;
}

// ===== ASOSIY EKRANLAR =====
function bar(back){
  const initial=S.user&&S.user.name?S.user.name.charAt(0).toUpperCase():"T";
  const right=`<div class="bar-right">${!back&&S.user?`<button type="button" class="bar-avatar" onclick="profile()" title="Sahifam">${esc(initial)}</button>`:""}${tokPill()}</div>`;
  return `<div class="bar">${back?`<button class="back" onclick="${back}">${ICO.back}<span>Orqaga</span></button>`:"<h1>Tarix testlari</h1>"}${right}</div>`;
}

function home(){
  if(!S.user){auth();return}
  clearTimers();closeModal();setNav("home");
  const specialCard=specialMap().length?`<button class="card special-card" onclick="specialSection()">
      <div class="card-left">
        <div class="grade-badge">${ICO.spark}</div>
        <div class="card-body">
          <div class="card-title">Maxsus bo‘lim</div>
          <div class="card-meta"><span class="badge-teal"><span class="dot-teal"></span>${specialMap().length} ta bo‘lim</span><span>${isFreeUser()?"Barchasi ochiq":(CONFIG.specialPrice??100)+" tokendan"}</span></div>
        </div>
      </div>
      <span class="card-action">${ICO.chevron}</span>
    </button>`:"";

  const cards=[6,7,8,9,10,11].map(g=>{
    const open=isGradeOpen(g);
    const sub=getGradeSubjects(g);
    const cls=open?"":"lock";
    const meta=open
      ?(sub.total>0
        ?`<span class="badge-teal"><span class="dot-teal"></span>${sub.total} ta mavzu</span><span>O‘zbekiston · Jahon · Aralash</span>`
        :`<span>O‘zbekiston · Jahon · Aralash</span>`)
      :`<span class="badge-price">${ICO.coin}<span>${CONFIG.price[g]} token kerak</span></span>`;
    const rightIco=open?ICO.chevron:ICO.lock;
    return `<button class="card ${cls}" onclick="openGrade(${g})">
      <div class="card-left">
        <div class="grade-badge">${g}</div>
        <div class="card-body">
          <div class="card-title">${g}-sinf</div>
          <div class="card-meta">${meta}</div>
        </div>
      </div>
      <span class="card-action">${rightIco}</span>
    </button>`;
  }).join("");

  app.innerHTML=bar()+`<div class="card-list">${specialCard}${cards}</div>`+
    `<div class="upd-box"><button id="upd-h" class="btn upd-btn" onclick="checkUpdate('upd-h','upd-h-msg')">${ICO.refresh}<span>Yangilash (${verLabel()})</span></button><div id="upd-h-msg" class="upd-msg"></div></div>`+
    `<div class="note"><span class="note-ico">${ICO.info}</span><span>Har bir sinf ichida O‘zbekiston tarixi, Jahon tarixi va Aralash quiz mavjud. Faqat 6-sinf bepul; to‘g‘ri javob +${CONFIG.rightTokens}, xato javob -${CONFIG.wrongTokens} token.</span></div>`;
}

function promptUnlock(id,label,price,onDone){
  if(S.tokens>=price){
    showModal({
      icon:ICO.lock,
      tone:"warn",
      title:`${label}ni ochish`,
      message:`${label}ni ${price} token evaziga ochasizmi?`,
      cancelText:"Bekor qilish",
      confirmText:"Ochish",
      onConfirm:()=>{S.tokens-=price;S.unlocked.push(id);save();onDone()}
    });
  }else{
    showModal({
      icon:ICO.coin,
      tone:"warn",
      title:"Token yetarli emas",
      message:`${label}ni ochish uchun ${price} token kerak, sizda: ${S.tokens} token. Jamg‘arma bo‘limidan token olishingiz mumkin.`,
      cancelText:"Yopish",
      confirmText:"Jamg‘armaga o‘tish",
      onConfirm:()=>wallet()
    });
  }
}

function specialSection(){
  if(!S.user){auth();return}
  clearTimers();closeModal();setNav("home");
  const price=CONFIG.specialPrice??100;
  const list=specialMap().map(sp=>{
    const open=isSpecialOpen(sp.id);
    const has=sp.topics&&sp.topics.length>0;
    const cls=open?(has?"":"muted"):"lock";
    const meta=open
      ?(has?`<span class="badge-teal"><span class="dot-teal"></span>${sp.topics.length} ta mavzu</span>`:`<span>Savollar tez orada</span>`)
      :`<span class="badge-price">${ICO.coin}<span>${price} token kerak</span></span>`;
    return `<button class="card ${cls}" onclick="openSpecialItem('${esc(sp.id)}')">
      <div class="card-left">
        <div class="grade-badge">${sp.num}</div>
        <div class="card-body">
          <div class="card-title">${sp.num}. ${esc(sp.title)}</div>
          <div class="card-meta">${meta}</div>
        </div>
      </div>
      <span class="card-action">${open?ICO.chevron:ICO.lock}</span>
    </button>`;
  }).join("");
  app.innerHTML=bar("home()")+
    `<h2>Maxsus bo‘lim</h2>`+
    `<p class="section-sub">${isFreeUser()?"Siz uchun barcha maxsus bo‘limlar ochiq":`Har bir bo‘lim ${price} token evaziga ochiladi`}</p>`+
    `<div class="card-list">${list}</div>`;
}

function openSpecialItem(id){
  const sp=specialMap().find(x=>x.id===id);
  if(!sp)return;
  if(!isSpecialOpen(id)){
    promptUnlock(id,sp.title,CONFIG.specialPrice??100,()=>specialSection());
    return;
  }
  if(!sp.topics||!sp.topics.length){
    showModal({
      icon:ICO.info,
      title:sp.title,
      message:"Bu bo‘lim savollari tez orada qo‘shiladi.",
      confirmText:"Tushunarli"
    });
    return;
  }
  topics(id);
}

function openGrade(g){
  if(!isGradeOpen(g)){
    promptUnlock(g,`${g}-sinf`,CONFIG.price[g],()=>gradeMenu(g));
    return;
  }
  gradeMenu(g);
}

function gradeMenu(g){
  if(!S.user){auth();return}
  clearTimers();closeModal();setNav("home");
  const sub=getGradeSubjects(g);
  app.innerHTML=bar("home()")+
    `<h2>${g}-sinf</h2>`+
    `<p class="section-sub">Yo‘nalish yoki aralash testni tanlang</p>`+
    `<div class="card-list">
      <button class="card ${sub.uz.length?"":"muted"}" onclick="subjectTopics(${g},'uz')">
        <div class="card-left">
          <div class="grade-badge">O‘Z</div>
          <div class="card-body">
            <div class="card-title">${g}-sinf O‘zbekiston tarixi</div>
            <div class="card-meta">${sub.uz.length?`<span class="badge-teal"><span class="dot-teal"></span>${sub.uz.length} ta mavzu</span>`:`<span>Savollar tez orada</span>`}</div>
          </div>
        </div>
        <span class="card-action">${ICO.chevron}</span>
      </button>
      <button class="card ${sub.jahon.length?"":"muted"}" onclick="subjectTopics(${g},'jahon')">
        <div class="card-left">
          <div class="grade-badge">JH</div>
          <div class="card-body">
            <div class="card-title">${g}-sinf Jahon tarixi</div>
            <div class="card-meta">${sub.jahon.length?`<span class="badge-teal"><span class="dot-teal"></span>${sub.jahon.length} ta mavzu</span>`:`<span>Savollar tez orada</span>`}</div>
          </div>
        </div>
        <span class="card-action">${ICO.chevron}</span>
      </button>
      <button class="card mix-card" onclick="mixedSetup(${g})">
        <div class="card-left">
          <div class="grade-badge">${ICO.spark}</div>
          <div class="card-body">
            <div class="card-title">${g}-sinf Aralash quiz</div>
            <div class="card-meta"><span>Mavzular va test sonini tanlab yeching</span></div>
          </div>
        </div>
        <span class="card-action">${ICO.chevron}</span>
      </button>
    </div>`;
}

function subjectTopics(g,subj){
  clearTimers();closeModal();setNav("topics");
  const sub=getGradeSubjects(g);
  const items=subj==="uz"?sub.uz:sub.jahon;
  const title=subj==="uz"?"O‘zbekiston tarixi":"Jahon tarixi";
  const body=items.length?`<div class="card-list">`+items.map((item,i)=>{
    const r=S.results[item.rKey];
    return `<button class="card" onclick="startSubject(${g},'${subj}',${i})">
      <div class="card-left">
        <div class="grade-badge">${i+1}</div>
        <div class="card-body">
          <div class="card-title">${esc(item.t.name)}</div>
          <div class="card-meta">
            <span>${item.t.qs.length} ta savol · ${CONFIG.minutes} daqiqa</span>
            ${r?`<span class="badge-best">Eng yaxshi: ${esc(r)}</span>`:""}
          </div>
        </div>
      </div>
      <span class="card-action">${ICO.chevron}</span>
    </button>`;
  }).join("")+`</div>`
  :`<div class="empty-box">${g}-sinf ${title} savollari tez orada qo‘shiladi.<button class="btn btn-secondary" onclick="gradeMenu(${g})">Orqaga</button></div>`;

  app.innerHTML=bar(`gradeMenu(${g})`)+
    `<h2>${g}-sinf · ${title}</h2>`+
    `<p class="section-sub">${items.length?items.length+" ta mavzu mavjud":"Tez orada qo‘shiladi"}</p>`+
    body;
}

let MIX={g:7,sel:{},count:20};
function mixedSetup(g){
  clearTimers();closeModal();setNav("home");
  const sub=getGradeSubjects(g);
  const all=[...sub.jahon.map((x,i)=>({id:"jahon-"+i,subj:"jahon",item:x})),...sub.uz.map((x,i)=>({id:"uz-"+i,subj:"uz",item:x}))];
  const sel={};
  all.forEach(x=>{sel[x.id]=true});
  const total=all.reduce((a,x)=>a+x.item.t.qs.length,0);
  MIX={g,sel,count:total>=20?20:total};
  renderMixedSetup();
}

function toggleMixTopic(id){
  MIX.sel[id]=!MIX.sel[id];
  renderMixedSetup();
}

function toggleMixAll(subj,flag){
  const sub=getGradeSubjects(MIX.g);
  const list=subj==="uz"?sub.uz:sub.jahon;
  list.forEach((_,i)=>{MIX.sel[`${subj}-${i}`]=flag});
  renderMixedSetup();
}

function setMixCount(val){
  const max=getMixPoolSize();
  const n=parseInt(val,10);
  if(!isNaN(n))MIX.count=Math.max(1,Math.min(max||1,n));
  renderMixedSetup();
}

function getMixPoolSize(){
  const sub=getGradeSubjects(MIX.g);
  let sum=0;
  sub.jahon.forEach((x,i)=>{if(MIX.sel["jahon-"+i])sum+=x.t.qs.length});
  sub.uz.forEach((x,i)=>{if(MIX.sel["uz-"+i])sum+=x.t.qs.length});
  return sum;
}

function renderMixedSetup(){
  const g=MIX.g,sub=getGradeSubjects(g);
  const avail=getMixPoolSize();
  if(avail>0&&(MIX.count<1||MIX.count>avail))MIX.count=Math.min(20,avail);
  const chosen=avail>0?MIX.count:0;

  const buildList=(list,subj)=>{
    if(!list.length)return `<div class="mix-empty">Mavzular tez orada qo‘shiladi</div>`;
    return `<div class="mix-list">${list.map((x,i)=>{
      const id=`${subj}-${i}`,on=Boolean(MIX.sel[id]);
      return `<button type="button" class="mix-opt ${on?"on":""}" onclick="toggleMixTopic('${id}')">
        <span class="mix-chk">${on?ICO.check:""}</span>
        <div>
          <div class="mix-opt-name">${esc(x.t.name)}</div>
          <div class="mix-opt-meta">${x.t.qs.length} ta savol</div>
        </div>
      </button>`;
    }).join("")}</div>`;
  };

  const jhAllOn=sub.jahon.length>0&&sub.jahon.every((_,i)=>MIX.sel["jahon-"+i]);
  const uzAllOn=sub.uz.length>0&&sub.uz.every((_,i)=>MIX.sel["uz-"+i]);
  const presets=[10,15,20,30,45].filter(n=>n<=avail);

  app.innerHTML=bar(`gradeMenu(${g})`)+
    `<h2>${g}-sinf · Aralash quiz</h2>`+
    `<p class="section-sub">Jahon va O‘zbekiston tarixidan mavzularni hamda umumiy test sonini tanlang</p>`+
    `<div class="mix-sec">
      <div class="mix-sec-head">
        <span class="mix-sec-title">Jahon tarixi</span>
        ${sub.jahon.length>1?`<button type="button" class="mix-sec-act" onclick="toggleMixAll('jahon',${!jhAllOn})">${jhAllOn?"Tozalash":"Barchasi"}</button>`:""}
      </div>
      ${buildList(sub.jahon,"jahon")}
    </div>`+
    `<div class="mix-sec">
      <div class="mix-sec-head">
        <span class="mix-sec-title">O‘zbekiston tarixi</span>
        ${sub.uz.length>1?`<button type="button" class="mix-sec-act" onclick="toggleMixAll('uz',${!uzAllOn})">${uzAllOn?"Tozalash":"Barchasi"}</button>`:""}
      </div>
      ${buildList(sub.uz,"uz")}
    </div>`+
    `<div class="mix-sec">
      <div class="mix-sec-head"><span class="mix-sec-title">Umumiy nechta test?</span></div>
      ${avail>0?`<div class="mix-presets">
        ${presets.map(n=>`<button type="button" class="mix-chip ${chosen===n?"on":""}" onclick="setMixCount(${n})">${n}</button>`).join("")}
        <button type="button" class="mix-chip ${chosen===avail?"on":""}" onclick="setMixCount(${avail})">Barchasi (${avail})</button>
      </div>
      <div class="mix-count-row">
        <span class="mix-opt-meta" style="font-size:13.5px;margin:0">Yoki o‘zingiz kiriting (1–${avail}):</span>
        <input id="mix-num" class="field-input" type="number" min="1" max="${avail}" value="${chosen}" onchange="setMixCount(this.value)">
      </div>
      <div class="mix-summary">Tanlangan mavzulardan aralashtirib jami <b>${chosen}</b> ta test beriladi.</div>`
      :`<div class="mix-empty">Test boshlash uchun kamida bitta mavzuni tanlang (yoki mavzular qo‘shilishini kuting).</div>`}
    </div>`+
    `<button type="button" class="btn btn-primary" ${avail<1?"disabled":""} onclick="launchMixed()">Aralash testni boshlash</button>`;
}

function shuffleArr(arr){
  const a=[...arr];
  for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]]}
  return a;
}

function launchMixed(){
  const g=MIX.g,sub=getGradeSubjects(g);
  const buckets=[];
  sub.jahon.forEach((x,i)=>{if(MIX.sel["jahon-"+i])buckets.push(shuffleArr(x.t.qs))});
  sub.uz.forEach((x,i)=>{if(MIX.sel["uz-"+i])buckets.push(shuffleArr(x.t.qs))});
  if(!buckets.length)return;
  const inp=document.getElementById("mix-num");
  if(inp){const v=parseInt(inp.value,10);if(!isNaN(v)&&v>=1)MIX.count=v}
  const totalAvail=buckets.reduce((a,b)=>a+b.length,0);
  const target=Math.max(1,Math.min(totalAvail,MIX.count||totalAvail));
  const picked=[];
  while(picked.length<target){
    let added=false;
    for(const b of buckets){
      if(b.length&&picked.length<target){picked.push(b.pop());added=true}
    }
    if(!added)break;
  }
  startMixed(g,shuffleArr(picked));
}

function topics(g){
  const book=getBook(g);
  if(!book)return;
  clearTimers();closeModal();setNav("topics");
  const backFn=isSpecialId(g)?"specialSection()":"home()";
  const list=book.topics.map((t,i)=>{
    const r=S.results[g+"-"+i];
    return `<button class="card" onclick="start('${esc(g)}',${i})">
      <div class="card-left">
        <div class="grade-badge">${i+1}</div>
        <div class="card-body">
          <div class="card-title">${esc(t.name)}</div>
          <div class="card-meta">
            <span>${t.qs.length} ta savol · ${CONFIG.minutes} daqiqa</span>
            ${r?`<span class="badge-best">Eng yaxshi: ${esc(r)}</span>`:""}
          </div>
        </div>
      </div>
      <span class="card-action">${ICO.chevron}</span>
    </button>`;
  }).join("");

  app.innerHTML=bar(backFn)+
    `<h2>${isSpecialId(g)?esc(book.title):`${g}-sinf · ${esc(book.title)}`}</h2>`+
    `<p class="section-sub">${book.topics.length} ta mavzu mavjud</p>`+
    `<div class="card-list">${list}</div>`;
}

function allTopics(){
  clearTimers();closeModal();setNav("topics");
  const spCards=specialMap().filter(sp=>sp.topics&&sp.topics.length&&isSpecialOpen(sp.id)).map(sp=>
    sp.topics.map((t,i)=>{
      const r=S.results[sp.id+"-"+i];
      return `<button class="card" onclick="start('${esc(sp.id)}',${i})">
        <div class="card-left">
          <div class="grade-badge">${ICO.spark}</div>
          <div class="card-body">
            <div class="card-title">${esc(t.name)}</div>
            <div class="card-meta"><span>${esc(sp.title)} · ${t.qs.length} ta savol</span>${r?`<span class="badge-best">Eng yaxshi: ${esc(r)}</span>`:""}</div>
          </div>
        </div>
        <span class="card-action">${ICO.chevron}</span>
      </button>`;
    }).join("")
  ).join("");

  const grCards=[6,7,8,9,10,11].filter(g=>isGradeOpen(g)).map(g=>{
    const sub=getGradeSubjects(g);
    const renderSub=(list,subj,label)=>list.map((item,i)=>{
      const r=S.results[item.rKey];
      return `<button class="card" onclick="startSubject(${g},'${subj}',${i})">
        <div class="card-left">
          <div class="grade-badge">${g}</div>
          <div class="card-body">
            <div class="card-title">${esc(item.t.name)}</div>
            <div class="card-meta"><span>${g}-sinf · ${label} · ${item.t.qs.length} ta savol</span>${r?`<span class="badge-best">Eng yaxshi: ${esc(r)}</span>`:""}</div>
          </div>
        </div>
        <span class="card-action">${ICO.chevron}</span>
      </button>`;
    }).join("");
    return renderSub(sub.uz,"uz","O‘zbekiston tarixi")+renderSub(sub.jahon,"jahon","Jahon tarixi");
  }).join("");

  const blocks=spCards+grCards;
  const body=blocks?`<div class="card-list">${blocks}</div>`:`<div class="empty-box">Hozircha ochiq mavzular yo‘q. 6-sinf bepul (savollar tez orada), 7–11-sinflar hamda Maxsus bo‘limni token bilan ochishingiz mumkin.<button class="btn btn-primary" onclick="wallet()">Jamg‘armaga o‘tish</button></div>`;
  app.innerHTML=bar("home()")+`<h2>Ochiq mavzular</h2><p class="section-sub">Hozircha yechish uchun tayyor mavzular</p>${body}`;
}

function wallet(notice=""){
  if(!S.user){auth();return}
  clearTimers();closeModal();setNav("wallet");
  const packs=(CONFIG.packs||[]).map((p,idx)=>`<button type="button" class="pkg-card ${idx===1?"featured":""}" onclick="buyPack(${idx})">
    <div class="card-left">
      <div class="pkg-ico">${ICO.coin}</div>
      <div class="card-body">
        <div class="pkg-title-row">
          <span class="pkg-title">${p.tokens} ta token</span>
          ${p.badge?`<span class="pkg-badge ${idx===2?"teal":""}">${esc(p.badge)}</span>`:""}
        </div>
        <div class="pkg-sub">${esc(p.label)}</div>
      </div>
    </div>
    <span class="pkg-buy">${p.sum.toLocaleString("ru-RU")} so‘m</span>
  </button>`).join("");

  app.innerHTML=bar("home()")+
    `<h2>Jamg‘arma</h2><p class="section-sub">Token balansi va paketlarni sotib olish</p>`+
    (notice?`<div class="wallet-msg">${esc(notice)}</div>`:"")+
    `<div class="wallet-hero">
      <div class="wallet-top"><span class="wallet-label">Joriy balansingiz</span></div>
      <div class="wallet-bal ${S.tokens<0?"neg":""}">${ICO.coin}<span>${S.tokens} token</span></div>
      ${S.tokens<0?`<div class="wallet-neg-note">Balansingiz manfiyda (${S.tokens}). To‘g‘ri javoblar yoki token paketi orqali hisobni to‘ldiring.</div>`:""}
      <div class="wallet-rules">
        <span class="rule-chip ok">+${CONFIG.rightTokens} token · To‘g‘ri javob</span>
        <span class="rule-chip bad">-${CONFIG.wrongTokens} token · Xato javob</span>
      </div>
    </div>
    <div class="pkg-list">${packs}</div>
    <div class="note"><span class="note-ico">${ICO.info}</span><span>Sinov (Demo) rejimi: paket ustiga bosib tokenlarni hisobga qo‘shib tekshirishingiz mumkin. Payme va Click orqali haqiqiy to‘lov keyin ulanadi.</span></div>`;
}

function buyPack(idx){
  const p=CONFIG.packs&&CONFIG.packs[idx];
  if(!p)return;
  showModal({
    icon:ICO.coin,
    tone:"warn",
    title:`${p.tokens} ta token sotib olish`,
    message:`Narxi: ${p.sum.toLocaleString("ru-RU")} so‘m. Haqiqiy to‘lov (Payme/Click) tez orada ulanadi — hozir sinov tariqasida +${p.tokens} token qo‘shishingiz mumkin.`,
    cancelText:"Bekor qilish",
    confirmText:`Qo‘shish (+${p.tokens})`,
    onConfirm:()=>{
      S.tokens+=p.tokens;
      save();
      wallet(`Hisobingizga +${p.tokens} token qo‘shildi!`);
    }
  });
}

function openResultEntry(key){
  if(key.startsWith("mix-")){mixedSetup(Number(key.slice(4)));return}
  const uzM=key.match(/^(\d+)-uz-(\d+)$/),jhM=key.match(/^(\d+)-jh-(\d+)$/);
  if(uzM||jhM){
    const m=uzM||jhM;
    startSubject(Number(m[1]),uzM?"uz":"jahon",Number(m[2]));
    return;
  }
  const idx=key.lastIndexOf("-");
  const rawG=idx>0?key.slice(0,idx):key;
  const g=/^\d+$/.test(rawG)?Number(rawG):rawG;
  const i=idx>0?Number(key.slice(idx+1)):0;
  start(g,i);
}

function resultsOverview(){
  clearTimers();closeModal();setNav("results");
  const st=calcStats();
  const list=st.entries.length?st.entries.map(e=>{
    const pct=e.total>0?Math.round((e.right/e.total)*100):0;
    return `<button class="card" onclick="openResultEntry('${esc(e.key)}')">
      <div class="card-left">
        <div class="grade-badge">${isSpecialId(e.g)||e.mixed?ICO.spark:e.g}</div>
        <div class="card-body">
          <div class="card-title">${esc(e.title)}</div>
          <div class="card-meta">
            <span class="badge-best">${esc(e.score)} (${pct}%)</span>
            <span>Qayta ishlash</span>
          </div>
        </div>
      </div>
      <span class="card-action">${ICO.chevron}</span>
    </button>`;
  }).join("")
  :`<div class="empty-box">Hozircha ishlangan test natijalari yo‘q.<button class="btn btn-primary" onclick="home()">Test tanlash</button></div>`;

  app.innerHTML=bar("home()")+`<h2>Natijalarim</h2><p class="section-sub">${st.testsTaken} ta test · o‘rtacha ${st.avgPct}%</p><div class="card-list">${list}</div>`;
}

// ===== MUTOLAA USLUBIDAGI PROFIL ("SAHIFAM") =====
function profile(tab){
  if(!S.user){auth();return}
  if(tab)profTab=tab;
  clearTimers();closeModal();setNav("profile");
  const u=S.user,st=calcStats();
  const initial=(u.name||"T").charAt(0).toUpperCase();
  const unlockedCount=[6,7,8,9,10,11].filter(g=>isGradeOpen(g)).length;
  const totalTopics=[6,7,8,9,10,11].reduce((a,g)=>a+(BOOKS[g]?BOOKS[g].topics.length:0),0);

  let panelHtml="";
  if(profTab==="results"){
    panelHtml=st.entries.length?st.entries.map(e=>{
      const pct=e.total>0?Math.round((e.right/e.total)*100):0;
      return `<button class="card" onclick="openResultEntry('${esc(e.key)}')">
        <div class="card-left">
          <div class="grade-badge">${isSpecialId(e.g)||e.mixed?ICO.spark:e.g}</div>
          <div class="card-body">
            <div class="card-title">${esc(e.title)}</div>
            <div class="card-meta"><span class="badge-best">${esc(e.score)} · ${pct}%</span><span>${esc(e.mixed?"Aralash quiz":sectionLabel(e.g))}</span></div>
          </div>
        </div>
        <span class="card-action">${ICO.chevron}</span>
      </button>`;
    }).join("")
    :`<div class="empty-box">Hali birorta test yakunlanmagan. Ilk natijangizni qayd eting!<button class="btn btn-primary" onclick="home()">Test ishlash</button></div>`;
  }else if(profTab==="grades"){
    panelHtml=[6,7,8,9,10,11].map(g=>{
      const open=isGradeOpen(g);
      return `<button class="card ${open?"":"lock"}" onclick="openGrade(${g})">
        <div class="card-left">
          <div class="grade-badge">${g}</div>
          <div class="card-body">
            <div class="card-title">${g}-sinf</div>
            <div class="card-meta">${open?`<span class="badge-teal"><span class="dot-teal"></span>Ochiq</span>`:`<span>${CONFIG.price[g]} token</span>`}</div>
          </div>
        </div>
        <span class="card-action">${open?ICO.chevron:ICO.lock}</span>
      </button>`;
    }).join("");
  }else if(profTab==="badges"){
    const badges=[
      {title:"Ilk qadam",desc:"Kamida 1 ta testni yakunlash",done:st.testsTaken>=1},
      {title:"Token yig‘uvchi",desc:"100 va undan ko‘p token to‘plash",done:S.tokens>=100},
      {title:"Tarix bilimdoni",desc:"Kamida 80% natijaga erishish",done:(st.bestPct||0)>=80}
    ];
    panelHtml=badges.map(b=>`<div class="card">
      <div class="card-left">
        <div class="grade-badge" style="${b.done?"background:var(--success-soft);color:var(--success)":""}">${ICO.trophy}</div>
        <div class="card-body">
          <div class="card-title">${esc(b.title)}</div>
          <div class="card-meta">${b.done?`<span class="badge-best">Ochilgan</span>`:`<span>${esc(b.desc)}</span>`}</div>
        </div>
      </div>
    </div>`).join("");
  }else{
    const hasCloud=Boolean(CONFIG.firebase&&CONFIG.firebase.projectId&&CONFIG.firebase.apiKey);
    panelHtml=`<div class="card" style="display:block;cursor:default">
        <div class="card-title">Google hisob va zaxira</div>
        <div class="card-meta" style="margin-top:6px">${ICO.google}<span>${esc(u.email)}</span></div>
        <div class="card-meta" style="margin-top:6px">${hasCloud?`<span class="badge-best">Bulut sinxronizatsiyasi yoqilgan</span>`:`<span>Qurilmada saqlangan · Bulut (Firebase) keyin ulanadi</span>`}</div>
      </div>
      <button id="upd-p" class="btn upd-btn" onclick="checkUpdate('upd-p','upd-p-msg')">${ICO.refresh}<span>Yangilash (${verLabel()})</span></button>
      <div id="upd-p-msg" class="upd-msg"></div>
      <button class="btn btn-secondary" onclick="signOut()">${ICO.logout}<span>Boshqa akkauntga kirish / Chiqish</span></button>`;
  }

  app.innerHTML=`
    <div class="prof-hero">
      <div class="prof-cover">
        <button type="button" class="prof-cover-btn" onclick="profile('account')" title="Hisob sozlamalari">${ICO.menu}</button>
      </div>
      <div class="prof-body">
        <div class="prof-top-row">
          <div class="prof-avatar">${esc(initial)}</div>
          <div class="prof-actions">
            <button type="button" class="prof-edit-btn" onclick="openEditProfile()">Profilni tahrirlash</button>
            <button type="button" class="prof-icon-btn" onclick="signOut()" title="Chiqish">${ICO.logout}</button>
          </div>
        </div>
        <h1 class="prof-name">${esc(u.name)}</h1>
        <div class="prof-id">ID: ${esc(u.id)} &nbsp;|&nbsp; @${esc(u.handle)}</div>
        <div class="prof-meta-row">
          <span class="prof-meta-item">${ICO.cap}<span>${esc(u.role||"Tarix o‘quvchisi")}</span></span>
          <span class="prof-meta-item">${ICO.calendar}<span>${esc(u.joinedYear||2026)}-yilda qo‘shilgan</span></span>
        </div>
        <div class="prof-mail-chip">${ICO.google}<span>${esc(u.email)}</span></div>
        <div class="prof-follow"><b>${st.testsTaken}</b> ta test &nbsp;|&nbsp; <b>${st.avgPct}%</b> o‘rtacha natija</div>
      </div>
    </div>

    <div class="prof-banner">
      <div class="prof-banner-left">
        <div class="prof-banner-ico">${ICO.spark}</div>
        <div>
          <div class="prof-banner-title">Tarix testlari</div>
          <div class="prof-banner-sub">${unlockedCount} ta sinf ochiq · ${totalTopics} ta mavzu</div>
        </div>
      </div>
      <button type="button" class="prof-banner-cta" onclick="home()">Sinflar ›</button>
    </div>

    <div class="prof-stats">
      <div class="pstat">
        <div class="pstat-label">Token balansi</div>
        <div class="pstat-val" style="${S.tokens<0?"color:var(--error)":""}">${ICO.coin}<span>${S.tokens}</span></div>
      </div>
      <div class="pstat">
        <div class="pstat-label">Ishlangan test</div>
        <div class="pstat-val"><span style="color:var(--accent-teal)">${ICO.clock}</span><span>${st.testsTaken} ta</span></div>
      </div>
      <div class="pstat">
        <div class="pstat-label">Eng yaxshi</div>
        <div class="pstat-val"><span style="color:var(--gold)">${ICO.trophy}</span><span>${st.bestPct!==null?st.bestPct+"%":"-"}</span></div>
      </div>
      <div class="pstat">
        <div class="pstat-label">To‘g‘ri javoblar</div>
        <div class="pstat-val"><span style="color:var(--primary-blue)">${ICO.check}</span><span>${st.totalRight} ta</span></div>
      </div>
    </div>

    <div class="prof-tabs">
      <button type="button" class="prof-tab ${profTab==="results"?"active":""}" onclick="profile('results')">Natijalar</button>
      <button type="button" class="prof-tab ${profTab==="grades"?"active":""}" onclick="profile('grades')">Sinflar</button>
      <button type="button" class="prof-tab ${profTab==="badges"?"active":""}" onclick="profile('badges')">Yutuqlar</button>
      <button type="button" class="prof-tab ${profTab==="account"?"active":""}" onclick="profile('account')">Hisob</button>
    </div>

    <div class="prof-panel">${panelHtml}</div>
  `;
}

function openEditProfile(){
  if(!S.user)return;
  closeModal();
  const u=S.user,wrap=document.createElement("div");
  wrap.id="tarix-modal";
  wrap.className="modal-backdrop";
  wrap.innerHTML=`<div class="modal-card left" role="dialog" aria-modal="true">
    <h3 class="modal-title" style="margin-bottom:14px">Profilni tahrirlash</h3>
    <div class="field"><label class="field-label" for="ed-name">Ism</label><input id="ed-name" class="field-input" type="text" maxlength="32" value="${esc(u.name)}"></div>
    <div class="field"><label class="field-label" for="ed-handle">Taxallus (@)</label><input id="ed-handle" class="field-input" type="text" maxlength="20" value="${esc(u.handle)}"></div>
    <div class="field"><label class="field-label" for="ed-role">Yo‘nalish</label><input id="ed-role" class="field-input" type="text" maxlength="32" value="${esc(u.role||"Tarix o‘quvchisi")}"></div>
    <div id="ed-err" class="field-err"></div>
    <div class="modal-actions" style="margin-top:8px">
      <button type="button" class="btn btn-secondary" data-act="cancel">Bekor qilish</button>
      <button type="button" class="btn btn-primary" id="ed-save">Saqlash</button>
    </div>
  </div>`;
  wrap.addEventListener("click",e=>{
    const act=e.target&&e.target.closest("[data-act]")?.getAttribute("data-act");
    if(e.target===wrap||act==="cancel"){closeModal();return}
    if(e.target&&e.target.id==="ed-save"){
      const nm=(document.getElementById("ed-name")?.value||"").trim();
      const hd=makeHandle(document.getElementById("ed-handle")?.value||nm);
      const rl=(document.getElementById("ed-role")?.value||"").trim()||"Tarix o‘quvchisi";
      if(!nm){const er=document.getElementById("ed-err");if(er)er.textContent="Ism bo‘sh bo‘lishi mumkin emas";return}
      S.user.name=nm;S.user.handle=hd;S.user.role=rl;
      save();closeModal();profile();
    }
  });
  document.body.appendChild(wrap);
}

// ===== TEST JARAYONI =====
let T;
function runQuiz(state){
  T=state;
  clearTimers();closeModal();setNav("");
  timerId=setInterval(()=>{
    T.left--;
    if(T.left<=0){finish();return}
    const e=document.getElementById("tm");
    if(e)e.textContent=fmt(T.left);
    const pill=document.getElementById("tm-pill");
    if(pill)pill.classList.toggle("low",T.left<=60);
  },1000);
  show();
}

function start(g,i){
  const book=getBook(g);
  if(!book||!book.topics[i])return;
  runQuiz({g,i,rKey:g+"-"+i,n:0,right:0,wrong:0,left:CONFIG.minutes*60,done:false,locked:false,qs:book.topics[i].qs});
}

function startSubject(g,subj,idx){
  const sub=getGradeSubjects(g);
  const item=(subj==="uz"?sub.uz:sub.jahon)[idx];
  if(!item)return;
  runQuiz({g,i:idx,subj,rKey:item.rKey,label:`${g}-sinf · ${subj==="uz"?"O‘zbekiston tarixi":"Jahon tarixi"}`,topicName:item.t.name,n:0,right:0,wrong:0,left:CONFIG.minutes*60,done:false,locked:false,qs:item.t.qs});
}

function startMixed(g,qs){
  if(!qs||!qs.length)return;
  runQuiz({g,i:"mix",mixed:true,rKey:"mix-"+g,label:`${g}-sinf · Aralash quiz`,topicName:`Aralash quiz (${qs.length} ta savol)`,n:0,right:0,wrong:0,left:CONFIG.minutes*60,done:false,locked:false,qs});
}

const fmt=s=>String(Math.floor(s/60)).padStart(2,"0")+":"+String(s%60).padStart(2,"0");

function confirmFinish(){
  showModal({
    icon:ICO.close,
    tone:"danger",
    title:"Testni tugatasizmi?",
    message:"Testni hozir tugatsangiz, joriy natijalaringiz saqlanadi.",
    cancelText:"Davom etish",
    confirmText:"Tugatish",
    confirmClass:"btn-danger",
    onConfirm:finish
  });
}

function show(){
  const q=T.qs[T.n];
  const pct=Math.round((T.n/T.qs.length)*100);
  app.innerHTML=`<div class="bar">
      <button class="back back-danger" onclick="confirmFinish()">${ICO.close}<span>Tugatish</span></button>
      <span id="tm-pill" class="timer ${T.left<=60?"low":""}">${ICO.clock}<span id="tm">${fmt(T.left)}</span></span>
      ${tokPill()}
    </div>
    <div class="prog-head">
      <span class="prog-label">Savol ${T.n+1} / ${T.qs.length}</span>
      <span id="prog-pct" class="prog-pct">${pct}%</span>
    </div>
    <div class="prog"><i id="prog-fill" style="width:${pct}%"></i></div>
    <div class="q-card">
      <span class="q-eyebrow">${esc(T.label||sectionLabel(T.g))} · ${T.n+1}-savol</span>
      <p class="q">${esc(q.q)}</p>
    </div>
    <div class="opts">${q.o.map((o,k)=>`<button class="opt" onclick="pick(${k},this)">
      <span class="opt-key">${LETTERS[k]||k+1}</span>
      <span class="opt-txt">${esc(o)}</span>
      <span class="opt-mark"></span>
    </button>`).join("")}</div>`;
}

function setMark(btn,ico){
  const m=btn&&btn.querySelector(".opt-mark");
  if(m)m.innerHTML=ico;
}

function pick(k,el){
  if(T.locked||T.done)return;
  T.locked=true;
  const q=T.qs[T.n],ok=k===q.a,btns=[...document.querySelectorAll(".opt")];
  if(ok){T.right++;S.tokens+=CONFIG.rightTokens}else{T.wrong++;S.tokens-=CONFIG.wrongTokens}
  save();

  el.classList.add("selected");
  setMark(el,ICO.dot);
  const nextPct=Math.round(((T.n+1)/T.qs.length)*100);
  const fill=document.getElementById("prog-fill"),pctEl=document.getElementById("prog-pct");
  if(fill)fill.style.width=nextPct+"%";
  if(pctEl)pctEl.textContent=nextPct+"%";

  clearTimeout(revealId);clearTimeout(nextId);
  revealId=setTimeout(()=>{
    if(T.done)return;
    el.classList.remove("selected");
    if(ok){
      el.classList.add("ok");
      setMark(el,ICO.check);
    }else{
      el.classList.add("bad");
      setMark(el,ICO.x);
      if(btns[q.a]){btns[q.a].classList.add("ok");setMark(btns[q.a],ICO.check)}
    }
    const tv=document.getElementById("tok-val"),tp=document.getElementById("tok-pill");
    if(tv)tv.textContent=S.tokens;
    if(tp)tp.classList.toggle("neg",S.tokens<0);
    beep(ok);
  },220);

  nextId=setTimeout(()=>{
    if(T.done)return;
    T.locked=false;T.n++;
    T.n>=T.qs.length?finish():show();
  },1050);
}

function finish(){
  if(T.done)return;
  T.done=true;
  clearTimers();closeModal();setNav("home");
  const key=T.rKey||(T.g+"-"+T.i),sc=T.right+"/"+T.qs.length,delta=T.right*CONFIG.rightTokens-T.wrong*CONFIG.wrongTokens;
  const best=parseInt(S.results[key]);
  if(!(best>=T.right)){S.results[key]=sc}
  S.stats.tests=(S.stats.tests||0)+1;
  S.stats.right=(S.stats.right||0)+T.right;
  S.stats.answered=(S.stats.answered||0)+T.right+T.wrong;
  save();

  const total=T.qs.length,unanswered=total-T.right-T.wrong,pct=Math.round((T.right/total)*100);
  const barColor=pct>=70?"var(--success)":pct>=40?"var(--primary-blue)":"var(--gold)";
  const topicName=T.topicName||(getBook(T.g)&&getBook(T.g).topics[T.i]?getBook(T.g).topics[T.i].name:"");
  const retryFn=T.mixed?"launchMixed()":T.subj?`startSubject(${T.g},'${T.subj}',${T.i})`:`start('${esc(T.g)}',${T.i})`;
  const backFn=T.mixed?`mixedSetup(${T.g})`:T.subj?`subjectTopics(${T.g},'${T.subj}')`:`topics('${esc(T.g)}')`;
  const backLbl=T.mixed?"Aralash quiz sozlamalari":"Mavzular";

  app.innerHTML=bar("home()")+
    `<h2>Natija</h2>
    <div class="res-card">
      <div class="res-head">
        <span class="res-tag">Test yakunlandi</span>
        <div class="res-score">${pct}%</div>
        <div class="res-sub">${T.right} / ${total} to‘g‘ri javob${topicName?" · "+esc(topicName):""}</div>
        <div class="res-bar"><i style="width:${pct}%;background:${barColor}"></i></div>
      </div>
      <div class="res-grid">
        <div class="stat ok"><div class="stat-label">To‘g‘ri</div><div class="stat-val">${T.right}</div></div>
        <div class="stat bad"><div class="stat-label">Noto‘g‘ri</div><div class="stat-val">${T.wrong}</div></div>
        <div class="stat"><div class="stat-label">Javobsiz</div><div class="stat-val">${unanswered}</div></div>
        <div class="stat tok-stat"><div class="stat-label">Tokenlar</div><div class="stat-val">${ICO.coin}<span>${delta>=0?"+"+delta:delta}</span></div></div>
      </div>
    </div>
    <div class="btn-stack">
      <button class="btn btn-primary" onclick="${retryFn}">Qayta ishlash</button>
      <button class="btn btn-secondary" onclick="${backFn}">${backLbl}</button>
    </div>`;
}

window.__TARIX_READY__=true;
S.user?home():auth();
