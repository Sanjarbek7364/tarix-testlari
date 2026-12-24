document.title="Tarixbek";
// ===== HOLAT VA PROFILLAR =====
const STORE_KEY="tarix",PROFILES_KEY="tarix_profiles",ORDERS_KEY="tarix_orders";
const defaultState=()=>({tokens:0,unlocked:[6],results:{},stats:{tests:0,right:0,answered:0},creditedOrders:[],user:null});
let S;try{S=JSON.parse(localStorage.getItem(STORE_KEY))}catch(e){}
S=Object.assign(defaultState(),S||{});
S.unlocked=Array.isArray(S.unlocked)?S.unlocked:[6];
S.results=S.results&&typeof S.results==="object"?S.results:{};
S.stats=Object.assign({tests:0,right:0,answered:0},S.stats||{});
S.creditedOrders=Array.isArray(S.creditedOrders)?S.creditedOrders:[];

let PROFILES={};
try{PROFILES=JSON.parse(localStorage.getItem(PROFILES_KEY))||{}}catch(e){PROFILES={}}
if(!PROFILES||typeof PROFILES!=="object"||Array.isArray(PROFILES))PROFILES={};

const normEmail=e=>String(e||"").trim().toLowerCase();
const makeHandle=n=>String(n||"user").trim().toLowerCase().replace(/[^a-z0-9_]+/g,"_").replace(/^_+|_+$/g,"").slice(0,18)||"foydalanuvchi";
const makeId=e=>{let h=2166136261;const s=normEmail(e)||"guest";for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619)}return String(1000000+(Math.abs(h)%8999999))};

const safeAvatarSrc=s=>typeof s==="string"&&/^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(s)?s:"";

function syncLocalProfile(){
  if(!S.user||!S.user.email)return;
  const key=normEmail(S.user.email);
  PROFILES[key]={
    id:S.user.id,
    name:S.user.name,
    handle:S.user.handle,
    role:S.user.role,
    email:key,
    avatar:safeAvatarSrc(S.user.avatar),
    plan:isProPlus(S.user)?"pro_plus":"standard",
    passHash:S.user.passHash||(PROFILES[key]&&PROFILES[key].passHash)||"",
    joinedYear:S.user.joinedYear,
    tokens:S.tokens,
    unlocked:[...S.unlocked],
    results:{...S.results},
    stats:{...S.stats},
    creditedOrders:[...(S.creditedOrders||[])],
    updatedAt:Date.now()
  };
  try{localStorage.setItem(PROFILES_KEY,JSON.stringify(PROFILES))}catch(e){}
}

function loadLocalOrders(){
  try{const a=JSON.parse(localStorage.getItem(ORDERS_KEY));return Array.isArray(a)?a:[]}catch(e){return []}
}
function saveLocalOrders(list){
  try{localStorage.setItem(ORDERS_KEY,JSON.stringify(list))}catch(e){}
}
function upsertLocalOrder(ord){
  const list=loadLocalOrders();
  const idx=list.findIndex(x=>x.id===ord.id);
  if(idx>=0)list[idx]=ord;else list.unshift(ord);
  saveLocalOrders(list);
}
async function cloudPushOrder(ord){
  const fb=CONFIG.firebase;
  if(!fb||!fb.projectId||!fb.apiKey||!ord||!ord.id)return;
  const docUrl=`https://firestore.googleapis.com/v1/projects/${encodeURIComponent(fb.projectId)}/databases/(default)/documents/orders/${encodeURIComponent(ord.id)}?key=${encodeURIComponent(fb.apiKey)}`;
  const payload={fields:{json:{stringValue:JSON.stringify(ord)},email:{stringValue:ord.email||""},status:{stringValue:ord.status||"pending"},createdAt:{integerValue:String(ord.createdAt||Date.now())}}};
  try{await fetch(docUrl,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)})}catch(e){}
}
async function cloudFetchOrders(){
  const fb=CONFIG.firebase;
  if(!fb||!fb.projectId||!fb.apiKey)return [];
  const url=`https://firestore.googleapis.com/v1/projects/${encodeURIComponent(fb.projectId)}/databases/(default)/documents/orders?pageSize=100&key=${encodeURIComponent(fb.apiKey)}`;
  try{
    const res=await fetch(url,{cache:"no-store"});
    if(!res.ok)return [];
    const data=await res.json();
    return (data.documents||[]).map(d=>{
      const raw=d&&d.fields&&d.fields.json&&d.fields.json.stringValue;
      try{return raw?JSON.parse(raw):null}catch(e){return null}
    }).filter(Boolean);
  }catch(e){return []}
}
async function getOrders(emailFilter=""){
  const local=loadLocalOrders();
  const remote=await cloudFetchOrders();
  const map=new Map();
  local.forEach(o=>{if(o&&o.id)map.set(o.id,o)});
  remote.forEach(o=>{
    if(!o||!o.id)return;
    const prev=map.get(o.id);
    if(!prev||(o.reviewedAt||0)>=(prev.reviewedAt||0))map.set(o.id,o);
    upsertLocalOrder(o);
  });
  let list=[...map.values()].sort((a,b)=>(b.createdAt||0)-(a.createdAt||0));
  if(emailFilter){const em=normEmail(emailFilter);list=list.filter(o=>normEmail(o.email)===em)}
  return list;
}
function reconcileApprovedOrders(orders){
  if(!S.user||!S.user.email)return 0;
  const em=normEmail(S.user.email);
  S.creditedOrders=Array.isArray(S.creditedOrders)?S.creditedOrders:[];
  let added=0;
  (orders||loadLocalOrders()).forEach(o=>{
    if(o&&normEmail(o.email)===em&&o.status==="approved"&&!S.creditedOrders.includes(o.id)){
      S.tokens+=(Number(o.tokens)||0);
      S.creditedOrders.push(o.id);
      added+=(Number(o.tokens)||0);
    }
  });
  if(added>0)save();
  return added;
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

async function cloudFetchProfiles(){
  const fb=CONFIG.firebase;
  if(!fb||!fb.projectId||!fb.apiKey)return [];
  const list=[];
  let token="";
  for(let page=0;page<10;page++){
    const url=`https://firestore.googleapis.com/v1/projects/${encodeURIComponent(fb.projectId)}/databases/(default)/documents/profiles?pageSize=100${token?"&pageToken="+encodeURIComponent(token):""}&key=${encodeURIComponent(fb.apiKey)}`;
    try{
      const res=await fetch(url,{cache:"no-store"});
      if(!res.ok)break;
      const data=await res.json();
      (data.documents||[]).forEach(d=>{
        const raw=d&&d.fields&&d.fields.json&&d.fields.json.stringValue;
        try{if(raw){const o=JSON.parse(raw);if(o&&o.email)list.push(o)}}catch(e){}
      });
      token=data.nextPageToken||"";
      if(!token)break;
    }catch(e){break}
  }
  return list;
}

async function getAllUsers(){
  const remote=await cloudFetchProfiles();
  const map=new Map();
  Object.values(PROFILES||{}).forEach(p=>{
    if(!p||!p.email)return;
    const k=normEmail(p.email);
    map.set(k,p);
  });
  remote.forEach(p=>{
    if(!p||!p.email)return;
    const k=normEmail(p.email);
    const prev=map.get(k);
    if(!prev||(p.updatedAt||0)>=(prev.updatedAt||0))map.set(k,p);
  });
  const users=[...map.values()].map(p=>({
    id:p.id||makeId(p.email),
    name:p.name||"Foydalanuvchi",
    handle:p.handle||makeHandle(p.name||"user"),
    role:p.role||"Tarix o‘quvchisi",
    email:normEmail(p.email),
    avatar:safeAvatarSrc(p.avatar),
    plan:p.plan||"",
    tokens:Number(p.tokens)||0,
    tests:Number(p.stats&&p.stats.tests)||Object.keys(p.results||{}).length||0,
    right:Number(p.stats&&p.stats.right)||0,
    answered:Number(p.stats&&p.stats.answered)||0,
    unlockedCount:Array.isArray(p.unlocked)?p.unlocked.length:1,
    updatedAt:Number(p.updatedAt)||0
  }));
  users.sort((a,b)=>b.updatedAt-a.updatedAt);
  return users;
}

const save=()=>{
  syncLocalProfile();
  try{localStorage.setItem(STORE_KEY,JSON.stringify(S))}catch(e){}
  cloudPushProfile();
};

const app=document.getElementById("app");
let timerId=null,updating=false,profTab="results",navTab="home",allowBrowserBack=false,navSeq=0,lastPresencePing=0,ADMIN_USERS_CACHE=null;
const verLabel=()=>"v"+((window.OTA_INFO&&window.OTA_INFO.version)||"31");
const isSingleGrade=g=>Number(g)===6;
const isProPlus=uOrEmail=>{
  const u=typeof uOrEmail==="string"?{email:uOrEmail}:(uOrEmail||S.user);
  if(!u||!u.email)return false;
  const em=normEmail(u.email);
  if(Array.isArray(CONFIG.proPlusEmails)&&CONFIG.proPlusEmails.map(normEmail).includes(em))return true;
  return u.plan==="pro_plus"||Boolean(PROFILES[em]&&PROFILES[em].plan==="pro_plus");
};
const isFreeUser=()=>isProPlus()||Boolean(S.user&&Array.isArray(CONFIG.freeEmails)&&CONFIG.freeEmails.map(normEmail).includes(normEmail(S.user.email)));
const isAdmin=()=>Boolean(S.user&&Array.isArray(CONFIG.payment?.adminEmails)&&CONFIG.payment.adminEmails.map(normEmail).includes(normEmail(S.user.email)));
const specialMap=()=>typeof SPECIAL!=="undefined"&&Array.isArray(SPECIAL)?SPECIAL:[];
const getBook=id=>BOOKS[id]||specialMap().find(x=>x.id===id)||null;
const isSpecialId=id=>typeof id==="string"&&id.startsWith("sp-");
const isMixId=id=>typeof id==="string"&&id.startsWith("mix-");
const sectionLabel=id=>isSpecialId(id)?(getBook(id)?.title||"Maxsus bo‘lim"):isMixId(id)?`${id.slice(4)}-sinf · Aralash quiz`:`${id}-sinf`;
const isSectionOpen=(id,price)=>isFreeUser()||S.unlocked.includes(id)||price===0;
const isGradeOpen=g=>isSectionOpen(g,CONFIG.price[g]);
const isSpecialOpen=id=>{
  const legacyId=getBook(id)?.legacyUnlockId;
  return isSectionOpen(id,CONFIG.specialPrice??100)||Boolean(legacyId&&S.unlocked.includes(legacyId));
};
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
  camera:`<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>`,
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
function clearTimers(){clearInterval(timerId);timerId=null}
function closeModal(){const m=document.getElementById("tarix-modal");if(m)m.remove()}
function setNav(tab){
  navSeq++;
  navTab=tab||"";
  const old=document.getElementById("tarix-bnav");
  if(old)old.remove();
  if(!tab||!S.user){app.classList.remove("has-nav");return}
  app.classList.add("has-nav");
  const nav=document.createElement("nav");
  nav.id="tarix-bnav";
  nav.className="bnav";
  nav.innerHTML=`<div class="bnav-inner">
    <button type="button" class="bnav-item ${tab==="home"?"active":""}" onclick="home()"><span class="bnav-ico">${ICO.navHome}</span><span>Darsliklar</span></button>
    <button type="button" class="bnav-item ${tab==="books"?"active":""}" onclick="personalBooks()"><span class="bnav-ico">${ICO.navTopics}</span><span>Kitoblar</span></button>
    <button type="button" class="bnav-item ${tab==="results"?"active":""}" onclick="resultsOverview()"><span class="bnav-ico">${ICO.navRes}</span><span>Natijalar</span></button>
    <button type="button" class="bnav-item ${tab==="profile"?"active":""}" onclick="profile()"><span class="bnav-ico">${ICO.navProf}</span><span>Sahifam</span></button>
    <button type="button" class="bnav-item ${tab==="wallet"?"active":""}" onclick="wallet()"><span class="bnav-ico">${ICO.navWallet}</span><span>Jamg‘arma</span></button>
  </div>`;
  document.body.appendChild(nav);
}

function showModal({icon=ICO.info,tone="",title,message,confirmText="Tushunarli",cancelText="",confirmClass="btn-primary",cancelClass="btn-secondary",onConfirm=null,onCancel=null}){
  closeModal();
  const wrap=document.createElement("div");
  wrap.id="tarix-modal";
  wrap.className="modal-backdrop";
  wrap.innerHTML=`<div class="modal-card" role="dialog" aria-modal="true">
    <div class="modal-ico ${tone}">${icon}</div>
    <h3 class="modal-title">${esc(title)}</h3>
    <p class="modal-msg">${esc(message)}</p>
    <div class="modal-actions">
      ${cancelText?`<button type="button" class="btn ${cancelClass}" data-act="cancel">${esc(cancelText)}</button>`:""}
      <button type="button" class="btn ${confirmClass}" data-act="ok">${esc(confirmText)}</button>
    </div>
  </div>`;
  wrap.addEventListener("click",e=>{
    const act=e.target&&e.target.closest("[data-act]")?.getAttribute("data-act");
    if(e.target===wrap||act==="cancel"){closeModal();if(onCancel)onCancel();return}
    if(act==="ok"){closeModal();if(onConfirm)onConfirm()}
  });
  document.body.appendChild(wrap);
}

// ===== STATISTIKA HISOBLAGICHLARI =====
function calcStats(){
  const entries=Object.entries(S.results||{}).map(([k,v])=>{
    const [r,t]=String(v).split("/").map(Number);
    if(k.startsWith("sertifikat-")){
      const variant=CERTIFICATE_VARIANTS.find(item=>`sertifikat-${item.id}`===k);
      return {key:k,g:"sertifikat",right:r||0,total:t||1,score:v,title:variant?.title||"Milliy sertifikat mashqi",bookTitle:"Milliy sertifikat testlari"};
    }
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
    setBtn(`${ICO.refresh} <span>Yangilanish tekshirilmoqda…</span>`);
    const res=await window.TARIX_UPDATER.update(txt=>setBtn(`${ICO.refresh} <span>${esc(txt)}</span>`));
    if(res.updated){
      setBtn(`${ICO.check} <span>Yangilandi!</span>`);
      setMsg("v"+res.version+" yuklandi"+(res.notes?" ("+res.notes+")":"")+". Ilova qayta ochilmoqda...","ok");
      setTimeout(()=>location.reload(),900);
    }else{
      setBtn(`${ICO.refresh} <span>Yangilash (${verLabel()})</span>`);
      setMsg("Ilova yangilangan ("+verLabel()+").","ok");
    }
  }catch(err){
    setBtn(`${ICO.refresh} <span>Yangilash (${verLabel()})</span>`);
    setMsg(err&&err.message?err.message:"Yangilashda xatolik yuz berdi.","err");
  }finally{
    updating=false;if(btn)btn.disabled=false;
  }
}

// ===== KIRISH / GOOGLE PROFIL =====
function desktopBackup(){
  const data={format:"Tarixbek-1",results:S.results,stats:S.stats};
  const link=document.createElement("a");
  link.download="Tarixbek-natijalar.json";
  link.href=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:"application/json"}));
  link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}
async function desktopRestore(input){
  const file=input.files[0];if(!file)return;
  input.value="";
  try{
    if(file.size>2000000)throw Error();
    const data=JSON.parse(await file.text());
    if(data.format!=="Tarixbek-1"||!data.results||typeof data.results!=="object"||Array.isArray(data.results))throw Error();
    const results={...S.results},stats={...S.stats};
    for(const [key,value] of Object.entries(data.results)){
      if(!/^[a-zA-Z0-9_-]+-[0-9]+$/.test(key)||typeof value!=="string"||!/^\d{1,6}\/\d{1,6}$/.test(value))throw Error();
      const [n,total]=value.split("/").map(Number);if(!total||n>total)throw Error();
      if(!(parseInt(results[key])>=n))results[key]=value;
    }
    for(const key of ["tests","right","answered"]){
      const v=data.stats[key];if(!Number.isSafeInteger(v)||v<0)throw Error();
      stats[key]=Math.max(stats[key],v);
    }
    if(!confirm("Eng yaxshi natijalarni birlashtirasizmi? Tokenlar o‘zgarmaydi."))return;
    localStorage.setItem(STORE_KEY,JSON.stringify({...S,results,stats}));
    S.results=results;S.stats=stats;save();home();alert("Natijalar tiklandi.");
  }catch{alert("Zaxira faylini yoki brauzer xotirasini tekshiring.")}
}
function auth(prefillName=""){
  if(window.TARIX_DESKTOP){
    clearTimers();closeModal();setNav("");
    app.innerHTML=`<div class="welcome"><div class="welcome-card">
      <img width="96" height="96" style="border-radius:24px" src="${document.querySelector('link[rel=icon]').href}" alt="">
      <h1 class="welcome-title">Tarixbek ${verLabel()}</h1>
      <p class="auth-sub">Natijalar shu brauzerda saqlanadi. Testlarni internetsiz ham ishlashingiz mumkin.</p>
      <button id="begin" class="btn btn-primary">Boshlash</button>
      <button id="upd-w" class="upd-link" onclick="checkUpdate('upd-w','upd-w-msg')">Yangilash</button>
      <div id="upd-w-msg" class="upd-msg"></div></div></div>`;
    document.getElementById("begin").onclick=()=>completeSignIn("O‘quvchi","offline@example.invalid","offline");
    window.tarixDesktopNotice();return;
  }
  clearTimers();closeModal();setNav("");
  app.innerHTML=`<div class="welcome"><div class="welcome-card">
    <div class="welcome-ico">${ICO.book}</div>
    <span class="welcome-tag">Tarixbek</span>
    <h1 class="welcome-title">Profilga kirish</h1>
    <p class="auth-sub">Ism yoki taxallusingizni kiriting va saqlangan ilova profilingizga kiring</p>
    <div class="field">
      <label class="field-label" for="auth-name">Ism yoki taxallus</label>
      <input id="auth-name" class="field-input" type="text" maxlength="32" placeholder="Masalan: Sanjarbek yoki @taxallus" value="${esc(prefillName)}">
      <div id="auth-err" class="field-err"></div>
    </div>
    <button type="button" class="btn-google" onclick="openGoogleSheet()">${ICO.navProf}<span>Ilova profiliga kirish</span></button>
    <div class="auth-hint">Yangi foydalanuvchiga boshlang‘ich <b>+${CONFIG.startTokens??10} token</b> beriladi. Avvalgi email va shu ilovaga qo‘ygan parolingiz bilan profilingizni oching.</div>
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
    ${avatarHtml(p,"acct")}
    <span class="acct-info"><div class="acct-name-row"><span class="acct-name">${esc(p.name)}</span>${isProPlus(p)?`<span class="pro-badge sm">PRO+</span>`:""}</div><div class="acct-mail">${esc(p.email)}</div></span>
    ${ICO.chevron}
  </button>`).join("")}</div><div class="auth-divider">yoki boshqa email</div>`:"";

  wrap.innerHTML=`<div class="modal-card left" role="dialog" aria-modal="true">
    <div class="modal-g-head">${ICO.navProf}<h3 class="modal-title">Ilova profiliga kirish</h3></div>
    <p class="modal-msg">${enteredName?`${esc(enteredName)} — profilni saqlash va tiklash uchun e-mail va parolingizni kiriting`:"Saqlangan hisobni tanlang yoki e-mail va parol kiriting"}</p>
    ${acctHtml}
    ${!enteredName?`<div class="field"><label class="field-label" for="g-name">Username / Ism</label><input id="g-name" class="field-input" type="text" maxlength="32" placeholder="Ismingizni kiriting"></div>`:""}
    <div class="field">
      <label class="field-label" for="g-email">E-mail</label>
      <input id="g-email" class="field-input" type="email" inputmode="email" autocomplete="email" placeholder="example@gmail.com">
    </div>
    <div class="field">
      <label class="field-label" for="g-pass">Ilova profilingiz paroli</label>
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
  }else if(!existing.avatar){
    try{
      const remote=await cloudPullProfile(email);
      if(remote&&remote.avatar)existing.avatar=remote.avatar;
    }catch(e){}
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
    S.creditedOrders=Array.isArray(existing.creditedOrders)?existing.creditedOrders:[];
    S.user={
      id:existing.id||makeId(email),
      name:name||existing.name,
      handle:existing.handle||makeHandle(name||existing.name),
      role:existing.role||"Tarix o‘quvchisi",
      email,
      avatar:safeAvatarSrc(existing.avatar),
      plan:isProPlus(email)||existing.plan==="pro_plus"?"pro_plus":"standard",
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
      avatar:"",
      plan:isProPlus(email)?"pro_plus":"standard",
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
    message:"Joriy profil saqlanib qoladi. Keyin email va shu ilovaga qo‘ygan parolingiz bilan qayta kirishingiz mumkin.",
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

function avatarHtml(userObj,sizeCls="lg",showCam=false){
  const u=userObj||{};
  const pro=isProPlus(u);
  const src=safeAvatarSrc(u.avatar);
  const initial=esc((u.name||"T").charAt(0).toUpperCase());
  const inner=src
    ?`<img class="av-img" src="${src}" alt="${esc(u.name||"Profil")}">`
    :`<span class="av-init">${initial}</span>`;
  const cam=showCam?`<span class="av-cam" aria-hidden="true">${ICO.camera}</span>`:"";
  return `<span class="av-shell av-${sizeCls}${pro?" pro":""}${src?" has-img":""}"><span class="av-circle">${inner}</span>${cam}</span>`;
}

// ===== ASOSIY EKRANLAR =====
function bar(back){
  const right=`<div class="bar-right">${!back&&S.user?`<button type="button" class="bar-av-btn" onclick="profile()" title="Sahifam">${avatarHtml(S.user,"sm")}</button>`:""}${tokPill()}</div>`;
  return `<div class="bar">${back?`<button class="back" onclick="${back}">${ICO.back}<span>Orqaga</span></button>`:"<h1>Tarixbek</h1>"}${right}</div>`;
}

function home(){
  if(!S.user){auth();return}
  clearTimers();closeModal();setNav("home");
  reconcileApprovedOrders();
  const pendingLocal=isAdmin()?loadLocalOrders().filter(o=>o.status==="pending").length:0;
  const cachedUsers=isAdmin()?(ADMIN_USERS_CACHE||Object.values(PROFILES||{})):[];
  const cachedCnt=cachedUsers.length;
  const adminBanner=isAdmin()?`<button type="button" id="home-admin-users" class="admin-alert users" onclick="adminUsers()">
    <div><div style="font-weight:800;font-size:14.5px">👥 Admin · Foydalanuvchilar</div><div style="font-size:12.5px;margin-top:2px" id="home-users-sub">${ADMIN_USERS_CACHE?`Jami ${cachedCnt} ta foydalanuvchi`:`Foydalanuvchilar soni va faolligini ko‘rish`}</div></div>
    <span class="admin-badge blue" id="home-users-cnt">${cachedCnt?`${cachedCnt} ta`:"Ochish"}</span>
  </button><button type="button" id="home-admin-alert" class="admin-alert" onclick="adminPayments('pending')">
    <div><div style="font-weight:800;font-size:14.5px">🛡 Admin · To‘lov cheklari</div><div style="font-size:12.5px;margin-top:2px" id="home-admin-sub">${pendingLocal?`${pendingLocal} ta yangi chek tasdiqlashni kutmoqda`:"Yangi to‘lov cheklarini ko‘rish"}</div></div>
    <span class="admin-badge" id="home-admin-cnt">${pendingLocal?`🔔 ${pendingLocal}`:"Ochish"}</span>
  </button>`:"";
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
    const single=isSingleGrade(g);
    const sub=getGradeSubjects(g);
    const book=BOOKS[g];
    const cls=open?"":"lock";
    const meta=open
      ?(single
        ?(book&&book.topics.length>0
          ?`<span class="badge-teal"><span class="dot-teal"></span>${book.topics.length} ta mavzu</span><span>${esc(book.title)}</span>`
          :`<span>${esc(book?.title||"Qadimgi dunyo tarixi")}</span>`)
        :(sub.total>0
          ?`<span class="badge-teal"><span class="dot-teal"></span>${sub.total} ta mavzu</span><span>O‘zbekiston · Jahon · Aralash</span>`
          :`<span>O‘zbekiston · Jahon · Aralash</span>`))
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

  app.innerHTML=bar()+adminBanner+`<div class="card-list">${certificateCard("home")}${specialCard}${cards}<button class="btn btn-secondary" onclick="allTopics()">Barcha mavzu testlari</button></div>`+
    `<div class="upd-box"><button id="upd-h" class="btn upd-btn" onclick="checkUpdate('upd-h','upd-h-msg')">${ICO.refresh}<span>Yangilash (${verLabel()})</span></button><div id="upd-h-msg" class="upd-msg"></div></div>`+
    `<div class="note"><span class="note-ico">${ICO.info}</span><span>6-sinfda Qadimgi dunyo tarixi, 7–11-sinflarda O‘zbekiston tarixi, Jahon tarixi va Aralash quiz mavjud. Faqat 6-sinf bepul; to‘g‘ri javob +${CONFIG.rightTokens}, xato javob -${CONFIG.wrongTokens} token.</span></div>`;
  if(window.TARIX_DESKTOP){
    app.insertAdjacentHTML("beforeend",`<div class="btn-stack"><button class="btn btn-secondary" onclick="desktopBackup()">Natijalarni saqlash</button>
      <button class="btn btn-secondary" onclick="document.getElementById('restore-file').click()">Natijalarni tiklash</button>
      <input hidden type="file" accept=".json" id="restore-file" onchange="desktopRestore(this)"></div>`);
    window.tarixDesktopNotice();
  }
  pingPresence();
  refreshOrderStateAsync();
}

function pingPresence(){
  if(!S.user||!S.user.email)return;
  const now=Date.now();
  if(now-lastPresencePing<180000)return;
  lastPresencePing=now;
  syncLocalProfile();
  cloudPushProfile();
}

async function refreshOrderStateAsync(){
  if(!S.user)return;
  const mySeq=navSeq;
  const orders=await getOrders();
  const added=reconcileApprovedOrders(orders);
  if(added>0){
    const tv=document.getElementById("tok-val");
    if(tv)tv.textContent=S.tokens;
  }
  if(isAdmin()){
    const pending=orders.filter(o=>o.status==="pending").length;
    const sub=document.getElementById("home-admin-sub"),cnt=document.getElementById("home-admin-cnt");
    if(sub)sub.textContent=pending?`${pending} ta yangi chek tasdiqlashni kutmoqda`:"Yangi to‘lov cheklarini ko‘rish";
    if(cnt)cnt.textContent=pending?`🔔 ${pending}`:"Ochish";
    const users=await getAllUsers();
    if(mySeq!==navSeq)return;
    ADMIN_USERS_CACHE=users;
    const now=Date.now();
    const onlineCnt=users.filter(u=>u.updatedAt&&(now-u.updatedAt)<=900000).length;
    const todayCnt=users.filter(u=>u.updatedAt&&(now-u.updatedAt)<=86400000).length;
    const totalTests=users.reduce((s,u)=>s+u.tests,0);
    const uSub=document.getElementById("home-users-sub"),uCnt=document.getElementById("home-users-cnt");
    if(uSub)uSub.textContent=`Bugun ${todayCnt} ta faol${onlineCnt?` (${onlineCnt} ta hozir)`:""} · ${totalTests} ta test`;
    if(uCnt)uCnt.textContent=`${users.length} ta`;
  }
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

const readerStore=(()=>{
  let connection,engine;
  function storage(){
    if(!connection)connection=new Promise((resolve,reject)=>{
      const req=indexedDB.open("tarixbek-books",1);
      req.onupgradeneeded=()=>req.result.createObjectStore("pdf");
      req.onsuccess=()=>resolve(req.result);
      req.onerror=()=>reject(req.error);
    });
    return connection;
  }
  async function entry(key,data){
    const db=await storage();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction("pdf",data===undefined?"readonly":"readwrite"),store=tx.objectStore("pdf");
      const req=data===undefined?store.get(key):data===null?store.delete(key):store.put(data,key);
      tx.oncomplete=()=>resolve(req.result);
      tx.onabort=()=>reject(tx.error);
    });
  }
  async function library(){
    if(engine)return engine;
    const modules=await Promise.all(["pdf","pdf.worker"].map(async (name,i)=>{
      const key=name+"-4.10.38";
      const cached=await entry(key);
      const source=cached||await fetch("https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/"+name+".min.mjs",{credentials:"omit"}).then(r=>{if(!r.ok)throw Error();return r.arrayBuffer()});
      const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",source)),b=>b.toString(16).padStart(2,"0")).join("");
      if(digest!==["27fc2a057a00f92a4334ad06e17dbd7259912954e9fb7f76400bcca5fd190a9c","1baa1844c89c80a5b2797c916e75ab29254be46d8e9cb53cb6364d7aad84be36"][i])throw Error();
      if(!cached)await entry(key,source);
      return URL.createObjectURL(new Blob([source],{type:"text/javascript"}));
    }));
    const pdf=await import(modules[0]);
    pdf.GlobalWorkerOptions.workerSrc=modules[1];
    engine=pdf;return pdf;
  }
  async function openPDF(blob){
    if(!blob||!(await blob.slice(0,1024).text()).includes("%PDF-"))throw Error();
    const pdf=await library();
    return pdf.getDocument({data:new Uint8Array(await blob.arrayBuffer()),isEvalSupported:false,useSystemFonts:true}).promise;
  }
  async function keys(){
    const db=await storage();
    return new Promise((resolve,reject)=>{
      const q=db.transaction("pdf").objectStore("pdf").getAllKeys();
      q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);
    });
  }
  return {entry,openPDF,keys};
})();
function bookStatus(key,saved){
  for(const item of document.querySelectorAll('[data-book="'+key+'"]')){
    item.querySelector(".book-save").hidden=saved;
    item.querySelector(".book-open").hidden=!saved;
    item.querySelector(".book-remove").hidden=!saved;
    item.querySelector(".book-import").hidden=saved;
  }
}
async function refreshBooks(){
  const items=[...document.querySelectorAll("[data-book]")];
  if(!items.length)return;
  try{
    const keys=await readerStore.keys();
    for(const item of items)bookStatus(item.dataset.book,keys.includes(item.dataset.book));
  }catch{}
}
async function bookAction(control,mode){
  const box=control.closest("[data-book]"),key=box.dataset.book,status=box.querySelector(".book-status");
  if(box.dataset.busy)return;
  const file=control.files?.[0];
  if(mode==="import"&&!file)return;
  if(mode==="remove"&&!confirm("Saqlangan PDF qurilmadan o‘chirilsinmi? Test natijalari saqlanadi."))return;
  box.dataset.busy="1";
  let doc;
  try{
    if(mode==="remove"){
      await readerStore.entry(key,null);bookStatus(key,false);status.textContent="";return;
    }
    status.textContent=mode==="open"?"Ochilmoqda…":"Saqlanmoqda…";
    let blob=file||await readerStore.entry(key);
    if(!blob){
      if(mode==="open"){bookStatus(key,false);throw Error()}
      const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),90000);
      try{
        const r=await fetch(box.querySelector(".pdf-source").href,{credentials:"omit",signal:ctl.signal});
        if(!r.ok)throw Error();
        blob=await r.blob();
      }finally{clearTimeout(timer)}
    }
    doc=await readerStore.openPDF(blob);
    if(mode!=="open")await readerStore.entry(key,blob.slice(0,blob.size,"application/pdf"));
    bookStatus(key,true);status.textContent="Qurilmada saqlandi";
    if(box.isConnected){showBook(doc,key,box.dataset.title);doc=null}
  }catch(e){
    status.textContent=e?.name==="QuotaExceededError"?"Qurilmada bo‘sh joy yetarli emas.":mode==="save"?"PDF havolasidan yuklab, «PDF tanlash»ni bosing.":mode==="import"?"PDF va internetni tekshiring. Birinchi saqlashda internet kerak.":"PDF ochilmadi. Faylni qayta saqlang.";
  }finally{delete box.dataset.busy;if(file)control.value="";if(doc)doc.destroy()}
}
function showBook(doc,key,title){
  const wrap=document.createElement("section");
  wrap.id="book-reader";wrap.setAttribute("role","dialog");wrap.setAttribute("aria-label",title);
  wrap.innerHTML=`<div class="reader-toolbar"><button id="reader-close">← Orqaga</button><strong>${esc(title)}</strong><button id="less" aria-label="Kichraytirish">−</button><button id="more" aria-label="Kattalashtirish">+</button></div>
  <div class="paper"><canvas></canvas><div role="status"></div></div>
  <div class="reader-toolbar"><button id="prevPage">Oldingi</button><input type="number" aria-label="Sahifa" min="1" max="${doc.numPages}"> / ${doc.numPages}<button id="nextPage">Keyingi</button></div>`;
  document.body.append(wrap);
  const q=s=>wrap.querySelector(s),paper=q(".paper"),input=q("input"),canvas=q("canvas"),remember="tarix-page-"+key;
  let n=1,zoom=1,rendering=false;
  try{n=Math.min(doc.numPages,Math.max(1,parseInt(localStorage.getItem(remember))||1))}catch{}
  async function draw(page,scale=zoom){
    if(rendering)return;
    n=Math.min(doc.numPages,Math.max(1,Math.floor(page)||1));zoom=Math.min(3,Math.max(1,scale));input.value=n;
    rendering=true;input.disabled=true;
    q("#prevPage").disabled=n===1;q("#nextPage").disabled=n===doc.numPages;
    q("[role=status]").textContent="Yuklanmoqda…";
    try{
      const p=await doc.getPage(n);
      const width=Math.max(120,Math.min(paper.clientWidth-12,940))*zoom;
      const vp=p.getViewport({scale:Math.min(2400,width*Math.min(2,window.devicePixelRatio||1))/p.getViewport({scale:1}).width});
      canvas.width=vp.width;canvas.height=vp.height;canvas.style.width=width+"px";
      await p.render({canvasContext:canvas.getContext("2d"),viewport:vp}).promise;
      paper.scrollTo(0,0);q("[role=status]").textContent="";
      try{localStorage.setItem(remember,String(n))}catch{}
      p.cleanup();
    }catch{q("[role=status]").textContent="Sahifani ko‘rsatib bo‘lmadi."}
    finally{rendering=false;input.disabled=false}
  }
  input.onchange=()=>draw(Number(input.value));
  input.onkeydown=e=>{if(e.key==="Enter")input.blur()};
  q("#prevPage").onclick=()=>draw(n-1);q("#nextPage").onclick=()=>draw(n+1);
  q("#less").onclick=()=>draw(n,zoom-.5);q("#more").onclick=()=>draw(n,zoom+.5);
  const escape=e=>{if(e.key==="Escape")q("#reader-close").click()};
  document.addEventListener("keydown",escape);
  q("#reader-close").onclick=()=>{document.removeEventListener("keydown",escape);wrap.remove();doc.destroy()};
  draw(n);
}

let bookRefreshPending=false;
function scheduleBookRefresh(){
  if(bookRefreshPending)return;
  bookRefreshPending=true;
  queueMicrotask(()=>{bookRefreshPending=false;refreshBooks()});
}
function textbookLink(g,subject){
  if(!Number.isInteger(g)||g<6||g>11||!isGradeOpen(g))return "";
  const slug=g===6?"tarix":subject==="uz"?"ozbekiston-tarixi":"jahon-tarixi";
  const title=g===6?"Qadimgi dunyo tarixi":subject==="uz"?"O‘zbekiston tarixi":"Jahon tarixi";
  const url="https://www.darslik365.uz/uz/textbooks/"+g+"/"+g+"-sinf-"+slug+"/read";
  const target=window.Capacitor?.isNativePlatform?.()?"_self":"_blank";
  const pdf="https://static.oliygoh.uz/uploads/darsliklar/"+g+"/"+slug+"-"+g+"-sinf-uz.pdf";
  queueMicrotask(scheduleBookRefresh);
  return `<section class="book-box" data-title="${g}-sinf · ${title}" data-book="${g}-${slug}">
    <a class="reader-link" href="${url}" target="${target}" rel="noopener noreferrer"
    aria-label="${g}-sinf ${title} darsligini o‘qish, Darslik365">
    ${ICO.book}<span><strong>Darslikni o‘qish</strong>
    <small>Darslik365 · Onlayn</small></span>
    <b aria-hidden="true">↗</b></a>
    <div class="book-tools">
      <button class="book-save" onclick="bookAction(this,'save')">Oflayn saqlash</button>
      <button class="book-open" hidden onclick="bookAction(this,'open')">Oflayn o‘qish</button>
      <button class="book-remove" hidden onclick="bookAction(this,'remove')">O‘chirish</button>
      <a class="pdf-source" href="${pdf}" target="${target}" rel="noopener noreferrer">PDF</a>
      <button class="book-import" onclick="this.nextElementSibling.click()">PDF tanlash</button>
      <input hidden type="file" accept=".pdf,application/pdf" onchange="bookAction(this,'import')">
    </div><div class="book-status" role="status"></div></section>`;
}

function gradeMenu(g){
  if(!S.user){auth();return}
  clearTimers();closeModal();setNav("home");
  if(isSingleGrade(g)){
    const book=BOOKS[g];
    const tList=book&&Array.isArray(book.topics)?book.topics:[];
    const qTotal=tList.reduce((s,t)=>s+(t.qs?t.qs.length:0),0);
    const doneCount=tList.filter((_,i)=>Boolean(S.results[g+"-"+i])).length;
    app.innerHTML=bar("home()")+
      `<h2>${g}-sinf</h2>`+
      `<p class="section-sub">${esc(book?book.title:"Qadimgi dunyo tarixi")}</p>`+
      `<div class="grade-intro">
        <div class="grade-intro-ico">${ICO.book}</div>
        <h3 class="grade-intro-title">${esc(book?book.title:"Qadimgi dunyo tarixi")}</h3>
        <p class="grade-intro-sub">${tList.length} ta mavzu · ${qTotal} ta savol · har bir test ${CONFIG.minutes} daqiqa</p>
        <div class="grade-intro-badges">
          <span class="badge-teal"><span class="dot-teal"></span>Bepul</span>
          ${doneCount?`<span class="badge-best">${doneCount} / ${tList.length} mavzu ishlangan</span>`:""}
        </div>
        ${textbookLink(g,"ancient")}
        <button type="button" class="btn btn-primary grade-start-btn" ${tList.length?"":"disabled"} onclick="topics(${g})">Testni ishlash</button>
      </div>`;
    return;
  }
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
  clearTimers();closeModal();setNav("home");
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
    `<h2>${g}-sinf · ${title}</h2>`+textbookLink(g,subj)+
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
  clearTimers();closeModal();setNav("home");
  const backFn=isSpecialId(g)?"specialSection()":isSingleGrade(g)?`gradeMenu(${Number(g)})`:"home()";
  const gArg=/^\d+$/.test(String(g))?Number(g):`'${esc(g)}'`;
  const list=book.topics.map((t,i)=>{
    const r=S.results[g+"-"+i];
    return `<button class="card" onclick="start(${gArg},${i})">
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
    (isSingleGrade(g)?textbookLink(6,"ancient"):"")+
    `<p class="section-sub">${book.topics.length} ta mavzu mavjud</p>`+
    `<div class="card-list">${list}</div>`;
}

function allTopics(){
  clearTimers();closeModal();setNav("home");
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
    if(isSingleGrade(g)){
      const book=BOOKS[g];
      if(!book||!Array.isArray(book.topics))return "";
      return book.topics.map((t,i)=>{
        const r=S.results[g+"-"+i];
        return `<button class="card" onclick="start(${g},${i})">
          <div class="card-left">
            <div class="grade-badge">${g}</div>
            <div class="card-body">
              <div class="card-title">${esc(t.name)}</div>
              <div class="card-meta"><span>${g}-sinf · ${esc(book.title)} · ${t.qs.length} ta savol</span>${r?`<span class="badge-best">Eng yaxshi: ${esc(r)}</span>`:""}</div>
            </div>
          </div>
          <span class="card-action">${ICO.chevron}</span>
        </button>`;
      }).join("");
    }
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

  const blocks=certificateCard("topics")+spCards+grCards;
  const body=blocks?`<div class="card-list">${blocks}</div>`:`<div class="empty-box">Hozircha ochiq mavzular yo‘q. 6-sinf bepul (savollar tez orada), 7–11-sinflar hamda Maxsus bo‘limni token bilan ochishingiz mumkin.<button class="btn btn-primary" onclick="wallet()">Jamg‘armaga o‘tish</button></div>`;
  app.innerHTML=bar("home()")+`<h2>Mavzu testlari</h2>${body}`;
}

async function personalBooks(){
  if(!S.user){auth();return}
  clearTimers();closeModal();setNav("books");
  const prefix="personal:"+S.user.id+":";
  app.innerHTML=bar("home()")+`<h2>Kitoblar</h2>
    <p class="section-sub">Shu qurilmadagi shaxsiy kutubxonangiz. Birinchi marta PDF ochish uchun internet kerak.</p>
    <button class="btn btn-primary" id="add-pdf">+ Kitob qo‘shish</button>
    <input type="file" hidden accept=".pdf,application/pdf" id="personal-file">
    <p role="status" id="personal-status" class="section-sub"></p>
    <div class="reader-shelf" id="personal-list"></div>`;
  const list=document.getElementById("personal-list"),status=document.getElementById("personal-status");
  const file=document.getElementById("personal-file"),add=document.getElementById("add-pdf");
  const failure=()=>{status.textContent="PDF faylini, internetni va qurilmadagi bo‘sh joyni tekshiring."};
  async function refresh(){
    const keys=(await readerStore.keys()).filter(k=>typeof k==="string"&&k.startsWith(prefix)).sort().reverse();
    list.replaceChildren();
    if(!keys.length)list.innerHTML='<div class="empty-box">Hali kitob qo‘shilmagan.</div>';
    for(const key of keys){
      const title=key.slice(prefix.length).split(":").slice(1).join(":");
      const row=document.createElement("div");
      row.className="personal-row";
      row.innerHTML=`<button class="reader-link" type="button">${ICO.book}<span><strong>${esc(title)}</strong><small>Oflayn o‘qish</small></span></button>
        <button class="personal-delete" type="button">O‘chirish</button>`;
      row.firstElementChild.onclick=async()=>{
        try{
          const doc=await readerStore.openPDF(await readerStore.entry(key));
          if(row.isConnected)showBook(doc,key,title);else doc.destroy();
        }catch{failure()}
      };
      row.lastElementChild.onclick=async()=>{
        if(!confirm("«"+title+"» kitobini kutubxonadan o‘chirasizmi?"))return;
        try{await readerStore.entry(key,null);localStorage.removeItem("tarix-page-"+key);await refresh()}catch{failure()}
      };
      list.append(row);
    }
  }
  add.onclick=()=>file.click();
  file.onchange=async()=>{
    const pdf=file.files[0];if(!pdf)return;
    file.value="";add.disabled=true;status.textContent="Kitob tekshirilmoqda…";
    try{
      const doc=await readerStore.openPDF(pdf);
      await doc.destroy();
      const title=pdf.name.replace(/\.pdf$/i,"").trim()||"Kitob";
      await readerStore.entry(prefix+Date.now()+":"+title,pdf.slice(0,pdf.size,"application/pdf"));
      await refresh();status.textContent="Kitob oflayn o‘qish uchun saqlandi.";
    }catch{failure()}finally{add.disabled=false}
  };
  try{await refresh()}catch{failure()}
}

function certificateCard(origin){
  return `<button type="button" class="card" onclick="certificateSection('${origin}')">
    <div class="card-left">
      <div class="grade-badge">${ICO.navTopics}</div>
      <div class="card-body"><div class="card-title">Milliy sertifikat testlari</div>
        <div class="card-meta"><span>${CERTIFICATE_VARIANTS.filter(variant=>certificateTaskCount(variant)===45).length} ta to‘liq variant</span></div>
      </div>
    </div>
    <span class="card-action">${ICO.chevron}</span>
  </button>`;
}

const CERTIFICATE_MINUTES=90;

function certificateTaskCount(variant){
  return variant.closed.length+variant.matching.items.length+variant.written.length;
}

function certificateMistakeKey(id){
  return `tarix-sertifikat-xato-${S.user?.id||normEmail(S.user?.email)}-${id}`;
}

function certificateMistakes(id){
  try{
    const keys=JSON.parse(localStorage.getItem(certificateMistakeKey(id)));
    return Array.isArray(keys)?keys:[];
  }catch{return []}
}

function certificateSection(origin="topics"){
  if(!S.user){auth();return}
  clearTimers();closeModal();setNav(origin==="topics"?"home":origin);
  const list=CERTIFICATE_VARIANTS.map(variant=>{
    const best=S.results[`sertifikat-${variant.id}`];
    const count=certificateTaskCount(variant);
    const wrong=certificateMistakes(variant.id).length;
    return `<div class="cert-variant"><button type="button" class="card" onclick="startCertificate(${variant.id},'${origin}')">
      <div class="card-left">
        <div class="grade-badge">${ICO.spark}</div>
        <div class="card-body"><div class="card-title">${esc(variant.title)}</div>
          <div class="card-meta"><span>${count} ta topshiriq</span>${best?`<span class="badge-best">Eng yaxshi: ${esc(best)}</span>`:""}</div>
        </div>
      </div>
      <span class="card-action">${ICO.chevron}</span>
    </button>
    <div class="cert-actions">
      ${count===45?`<button type="button" class="btn btn-secondary" onclick="startCertificate(${variant.id},'${origin}','exam')">Vaqtli imtihon · ${CERTIFICATE_MINUTES} daqiqa</button>`:""}
      ${wrong?`<button type="button" class="btn btn-secondary" onclick="startCertificate(${variant.id},'${origin}','retry')">Xatolarni qayta ishlash (${wrong})</button>`:""}
    </div></div>`;
  }).join("");
  app.innerHTML=bar(origin==="home"?"home()":"allTopics()")+
    `<h2>Milliy sertifikat testlari</h2>
    <p class="section-sub">Yopiq, moslashtirish va yozma topshiriqlar. Javoblar tahlili topshirgandan keyin ochiladi.</p>
    <div class="card-list">${list}</div>`;
  window.scrollTo(0,0);
}

function startCertificate(id,origin="topics",mode="practice"){
  const variant=CERTIFICATE_VARIANTS.find(item=>item.id===id);
  if(!variant||!S.user)return;
  clearTimers();closeModal();setNav("");
  const {closed,matching,written}=variant;
  const retry=mode==="retry"?new Set(certificateMistakes(id)):null;
  if(retry&&!retry.size){certificateSection(origin);return}
  const include=key=>!retry||retry.has(key);
  const closedTasks=closed.map((item,i)=>include(`closed-${i}`)?`<fieldset class="cert-task">
    <legend>${i+1}. ${esc(item.prompt)}</legend>
    ${shuffleArr(item.options.map((_,index)=>index)).map((index,letter)=>`<label class="cert-choice">
      <input type="radio" name="closed-${i}" value="${index}"><span>${LETTERS[letter]}. ${esc(item.options[index])}</span>
    </label>`).join("")}
  </fieldset>`:"").join("");
  const matchOrder=shuffleArr(matching.options.map((_,index)=>index));
  const matchList=matchOrder.map(index=>`<li>${esc(matching.options[index])}</li>`).join("");
  const matchTasks=matching.items.map((item,i)=>include(`matching-${i}`)?`<label class="cert-field">
    <span>${closed.length+i+1}. ${esc(item.prompt)}</span>
    <select name="matching-${i}">
      <option value="">Javobni tanlang</option>
      ${matchOrder.map((index,letter)=>`<option value="${index}">${LETTERS[letter]}. ${esc(matching.options[index])}</option>`).join("")}
    </select>
  </label>`:"").join("");
  const writtenStart=closed.length+matching.items.length;
  const writtenTasks=written.map((item,i)=>{
    const fields=item.parts.map((part,j)=>include(`written-${i}-${j}`)?`<label class="cert-field">
      <span>${LETTERS[j].toLowerCase()}) ${esc(part.prompt)}</span>
      <input type="text" name="written-${i}-${j}" autocomplete="off" maxlength="160">
    </label>`:"").join("");
    return fields?`<fieldset class="cert-task">
      <legend>${writtenStart+i+1}. ${esc(item.prompt)}</legend>${fields}
    </fieldset>`:"";
  }).join("");
  const deadline=mode==="exam"?Date.now()+CERTIFICATE_MINUTES*60000:0;
  app.innerHTML=bar(`leaveCertificate('${origin}')`)+
    `<h2>${esc(variant.title)}</h2>
    ${deadline?`<div class="cert-clock"><span>Qolgan vaqt</span><span class="timer" id="certificate-time">${fmt(CERTIFICATE_MINUTES*60)}</span></div>`:""}
    ${retry?`<p class="section-sub">Xato javoblar · ${retry.size} ta javob bandi</p>`:""}
    <form id="certificate-form">
      ${closedTasks?`<h3>Yopiq savollar</h3>${closedTasks}`:""}
      ${matchTasks?`<h3>Moslashtirish</h3>
      <div class="q-card"><ol class="cert-match" type="A">${matchList}</ol>${matchTasks}</div>`:""}
      ${writtenTasks?`<h3>Yozma topshiriqlar</h3>${writtenTasks}`:""}
      <button type="submit" class="btn btn-primary">Testni topshirish</button>
    </form>`;
  window.scrollTo(0,0);
  const form=document.getElementById("certificate-form");
  let submitted=false;
  const submit=()=>{
    if(submitted||!form.isConnected)return;
    submitted=true;
    clearTimers();closeModal();
    finishCertificate(variant,new FormData(form),origin,retry,Boolean(deadline&&Date.now()>=deadline));
  };
  form.addEventListener("submit",event=>{event.preventDefault();submit()});
  if(deadline){
    const clock=document.getElementById("certificate-time");
    timerId=setInterval(()=>{
      const remaining=Math.max(0,Math.ceil((deadline-Date.now())/1000));
      clock.textContent=fmt(remaining);
      clock.classList.toggle("low",remaining<=60);
      if(!remaining)submit();
    },250);
  }
}

function leaveCertificate(origin){
  showModal({
    title:"Testni tark etasizmi?",
    message:"Topshirilmagan javoblar saqlanmaydi.",
    cancelText:"Davom etish",
    confirmText:"Chiqish",
    onConfirm:()=>certificateSection(origin)
  });
}

function normalizeCertificateAnswer(value){
  return value.normalize("NFKC").toLowerCase().replace(/[‘’ʻʼ'`]/g,"")
    .replace(/[^\p{L}\p{N}]+/gu," ").trim();
}

function finishCertificate(variant,values,origin,retry,expired){
  const {closed,matching,written}=variant;
  const entries=[];
  const addChoice=(item,options,number,key)=>{
    if(retry&&!retry.has(key))return;
    const value=values.get(key);
    entries.push({number,key,...item,response:value?options[Number(value)]:"",
      correct:options[item.answer],ok:value===String(item.answer)});
  };
  closed.forEach((item,i)=>addChoice(item,item.options,i+1,`closed-${i}`));
  matching.items.forEach((item,i)=>addChoice(item, matching.options,closed.length+i+1,`matching-${i}`));
  const writtenStart=closed.length+matching.items.length;
  written.forEach((item,i)=>item.parts.forEach((part,j)=>{
    const key=`written-${i}-${j}`;
    if(retry&&!retry.has(key))return;
    const response=String(values.get(key)||"").trim();
    const normalized=normalizeCertificateAnswer(response);
    entries.push({...part,key,number:`${writtenStart+i+1}${LETTERS[j].toLowerCase()}`,
      source:item.source,response,correct:part.answers[0],
      ok:normalized!==""&&part.answers.some(answer=>normalizeCertificateAnswer(answer)===normalized)});
  }));
  const right=entries.filter(item=>item.ok).length;
  const key=`sertifikat-${variant.id}`;
  const pending=new Set(certificateMistakes(variant.id));
  for(const item of entries){
    if(item.ok)pending.delete(item.key);
    else if(item.response)pending.add(item.key);
  }
  const wrong=[...pending];
  try{localStorage.setItem(certificateMistakeKey(variant.id),JSON.stringify(wrong))}catch{}
  if(!retry){
    if(!S.results[key]||right>parseInt(S.results[key],10))S.results[key]=`${right}/${entries.length}`;
    S.stats.tests=(S.stats.tests||0)+1;
    S.stats.right=(S.stats.right||0)+right;
    S.stats.answered=(S.stats.answered||0)+entries.filter(item=>item.response).length;
    save();
  }
  setNav(origin==="topics"?"home":origin);
  app.innerHTML=bar(`certificateSection('${origin}')`)+
    `<h2>Javoblar va tahlil</h2>
    <p class="section-sub"><strong>${right} / ${entries.length} ball</strong> · Har javob bandi 1 ball</p>
    ${expired?`<p class="section-sub" role="status">Vaqt tugadi. Javoblar avtomatik topshirildi.</p>`:""}
    ${wrong.length?`<button type="button" class="btn btn-secondary cert-retry" onclick="startCertificate(${variant.id},'${origin}','retry')">Xatolarni qayta ishlash (${wrong.length})</button>`:""}
    ${entries.map(renderAnswerReview).join("")}
    <button type="button" class="btn btn-primary" onclick="startCertificate(${variant.id},'${origin}')">Qayta ishlash</button>`;
  window.scrollTo(0,0);
}

function renderAnswerReview(item){
  return `<details class="cert-review">
      <summary>${esc(item.number)}. ${esc(item.prompt)} <span>${item.ok?"To‘g‘ri":item.response?"Xato":"Javobsiz"}</span></summary>
      <p>Sizning javobingiz: ${esc(item.response||"Javobsiz")}</p>
      <p><strong>To‘g‘ri javob:</strong> ${esc(item.correct)}</p>
      <p>${esc(item.explanation)}</p>
      ${item.evidence?.map(quote=>`<blockquote class="cert-evidence">«${esc(quote.text)}» <cite>${esc(quote.source)}</cite></blockquote>`).join("")||""}
      <p class="cert-source">${esc(item.source)}</p>
    </details>`;
}

function fmtDate(ts){
  try{return new Date(ts||Date.now()).toLocaleString("uz-UZ",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"})}catch(e){return ""}
}

function copyCardNumber(btn){
  const raw=String(CONFIG.payment?.card||"").replace(/\s+/g,"");
  const done=()=>{if(btn){btn.textContent="✅ Nusxalandi";setTimeout(()=>{if(btn)btn.textContent="Nusxalash"},1800)}};
  if(navigator.clipboard&&navigator.clipboard.writeText){
    navigator.clipboard.writeText(raw).then(done).catch(()=>{
      const ta=document.createElement("textarea");ta.value=raw;document.body.appendChild(ta);ta.select();try{document.execCommand("copy")}catch(e){}ta.remove();done();
    });
  }else{
    const ta=document.createElement("textarea");ta.value=raw;document.body.appendChild(ta);ta.select();try{document.execCommand("copy")}catch(e){}ta.remove();done();
  }
}

function compressReceipt(file){
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onerror=()=>reject(new Error("Faylni o‘qib bo‘lmadi."));
    reader.onload=()=>{
      const img=new Image();
      img.onerror=()=>reject(new Error("Rasm formati noto‘g‘ri."));
      img.onload=()=>{
        const maxSide=720;
        let w=img.width,h=img.height;
        if(w>maxSide||h>maxSide){
          if(w>=h){h=Math.round(h*(maxSide/w));w=maxSide}else{w=Math.round(w*(maxSide/h));h=maxSide}
        }
        const c=document.createElement("canvas");
        c.width=w;c.height=h;
        c.getContext("2d").drawImage(img,0,0,w,h);
        resolve(c.toDataURL("image/jpeg",0.68));
      };
      img.src=reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function previewReceiptImg(src){
  closeModal();
  const wrap=document.createElement("div");
  wrap.id="tarix-modal";
  wrap.className="modal-backdrop";
  wrap.innerHTML=`<div class="modal-card" role="dialog" aria-modal="true">
    <h3 class="modal-title" style="margin-bottom:10px">To‘lov cheki</h3>
    <img src="${src}" alt="Chek" style="width:100%;max-height:65vh;object-fit:contain;border-radius:12px;border:1px solid var(--border)">
    <div class="modal-actions" style="margin-top:12px"><button type="button" class="btn btn-primary" data-act="cancel">Yopish</button></div>
  </div>`;
  wrap.addEventListener("click",e=>{if(e.target===wrap||e.target.closest("[data-act='cancel']"))closeModal()});
  document.body.appendChild(wrap);
}

async function wallet(notice=""){
  if(window.TARIX_DESKTOP){alert("Kompyuterda tokenlarni test ishlash orqali yig‘asiz.");return}
  if(!S.user){auth();return}
  clearTimers();closeModal();setNav("wallet");
  const allOrders=await getOrders();
  const added=reconcileApprovedOrders(allOrders);
  if(added>0&&!notice)notice=`To‘lovingiz tasdiqlandi! Hisobingizga +${added} token qo‘shildi.`;

  const pay=CONFIG.payment||{card:"",holder:""};
  const myOrders=allOrders.filter(o=>normEmail(o.email)===normEmail(S.user.email));
  const pendingAdmin=isAdmin()?allOrders.filter(o=>o.status==="pending").length:0;

  const packs=(CONFIG.packs||[]).map((p,idx)=>`<button type="button" class="pkg-card ${idx===1?"featured":""}" onclick="buyPack(${idx})">
    <div class="card-left">
      <div class="pkg-ico">${ICO.coin}</div>
      <div class="card-body">
        <div class="pkg-title-row">
          <span class="pkg-title">${p.tokens} ta token</span>
          ${p.badge?`<span class="pkg-badge ${idx===2?"teal":""}">${esc(p.badge)}</span>`:""}
        </div>
        <div class="pkg-sub">${esc(p.label)} · Chek yuborish</div>
      </div>
    </div>
    <span class="pkg-buy">${p.sum.toLocaleString("ru-RU")} so‘m</span>
  </button>`).join("");

  const statusLbl=s=>s==="approved"?"Tasdiqlandi":s==="rejected"?"Rad etildi":"Kutilmoqda";
  const myOrdersHtml=myOrders.length?myOrders.map(o=>`<div class="ord-card">
    <div class="ord-head">
      <div>
        <div class="ord-title">${o.tokens} ta token · ${Number(o.sum||0).toLocaleString("ru-RU")} so‘m</div>
        <div class="ord-meta">${esc(fmtDate(o.createdAt))}${o.note?" · "+esc(o.note):""}${o.status==="rejected"&&o.rejectReason?`<br><span style="color:var(--error)">Sabab: ${esc(o.rejectReason)}</span>`:""}</div>
      </div>
      <span class="ord-status ${esc(o.status)}">${statusLbl(o.status)}</span>
    </div>
    ${o.receipt?`<img class="ord-thumb" src="${o.receipt}" alt="Chek" onclick="previewReceiptImg(this.src)">`:""}
  </div>`).join("")
  :`<div class="empty-box" style="padding:16px">Hozircha yuborilgan cheklar yo‘q. Yuqoridagi paketlardan birini tanlab to‘lov chekini yuboring.</div>`;

  app.innerHTML=bar("home()")+
    `<h2>Jamg‘arma</h2><p class="section-sub">Karta orqali to‘lov va chek yuborish</p>`+
    (notice?`<div class="wallet-msg">${esc(notice)}</div>`:"")+
    (isAdmin()?`<button type="button" class="admin-alert" onclick="adminPayments('pending')">
      <div><div style="font-weight:800;font-size:14.5px">🛡 Admin · Kelgan cheklar</div><div style="font-size:12.5px;margin-top:2px">${pendingAdmin?`${pendingAdmin} ta chek tasdiqlashni kutmoqda`:"Barcha cheklarni ko‘rish va tasdiqlash"}</div></div>
      <span class="admin-badge">${pendingAdmin?`🔔 ${pendingAdmin}`:"Ochish"}</span>
    </button>`:"")+
    `<div class="wallet-hero">
      <div class="wallet-top"><span class="wallet-label">Joriy balansingiz</span></div>
      <div class="wallet-bal ${S.tokens<0?"neg":""}">${ICO.coin}<span>${S.tokens} token</span></div>
      ${S.tokens<0?`<div class="wallet-neg-note">Balansingiz manfiyda (${S.tokens}). To‘g‘ri javoblar yoki token paketi orqali hisobni to‘ldiring.</div>`:""}
      <div class="wallet-rules">
        <span class="rule-chip ok">+${CONFIG.rightTokens} token · To‘g‘ri javob</span>
        <span class="rule-chip bad">-${CONFIG.wrongTokens} token · Xato javob</span>
      </div>
    </div>`+
    `<div class="pay-card-box">
      <div class="pay-card-label">To‘lov uchun karta (Uzcard / Humo)</div>
      <div class="pay-card-row">
        <span class="pay-card-num">${esc(pay.card)}</span>
        <button type="button" class="pay-copy-btn" onclick="copyCardNumber(this)">Nusxalash</button>
      </div>
      <div class="pay-card-holder">Karta egasi: ${esc(pay.holder)}</div>
    </div>`+
    `<div class="pkg-list">${packs}</div>`+
    `<button type="button" class="btn btn-primary" style="margin-top:12px" onclick="buyPack(1)">📤 Chek yuborish (maxsus qism)</button>`+
    `<div class="wallet-sec-head"><h3>Mening cheklarim</h3><button type="button" class="mini-btn" onclick="wallet()">🔄 Tekshirish</button></div>`+
    `<div class="ord-list">${myOrdersHtml}</div>`;
}

function buyPack(idx=0){
  const packs=CONFIG.packs||[];
  if(!packs.length)return;
  const selIdx=packs[idx]?idx:0;
  const pay=CONFIG.payment||{card:"",holder:""};
  closeModal();
  const wrap=document.createElement("div");
  wrap.id="tarix-modal";
  wrap.className="modal-backdrop";
  const opts=packs.map((p,i)=>`<option value="${i}" ${i===selIdx?"selected":""}>${p.tokens} ta token — ${p.sum.toLocaleString("ru-RU")} so‘m</option>`).join("");
  wrap.innerHTML=`<div class="modal-card left" role="dialog" aria-modal="true">
    <h3 class="modal-title" style="margin-bottom:8px">To‘lov va chek yuborish</h3>
    <p class="modal-msg" style="margin-bottom:10px">1) Kartaga pul o‘tkazing · 2) Chek rasmini yuklab yuboring. Admin tekshirib tasdiqlaydi.</p>
    <div class="pay-card-box" style="padding:12px;margin-bottom:12px">
      <div class="pay-card-row" style="margin:0 0 4px">
        <span class="pay-card-num" style="font-size:15.5px">${esc(pay.card)}</span>
        <button type="button" class="pay-copy-btn" id="m-copy">Nusxalash</button>
      </div>
      <div class="pay-card-holder" style="font-size:12px">${esc(pay.holder)}</div>
    </div>
    <div class="field">
      <label class="field-label" for="rcpt-pack">Tanlangan paket</label>
      <select id="rcpt-pack" class="field-input">${opts}</select>
    </div>
    <div class="field">
      <label class="field-label">Chek rasmi (skrinshot)</label>
      <label class="rcpt-drop" for="rcpt-file">
        <span id="rcpt-file-lbl">📷 Chek rasmini tanlang</span>
        <span style="font-size:12px;color:var(--text-secondary);font-weight:500">PNG, JPG yoki telefon skrinshoti</span>
        <input id="rcpt-file" type="file" accept="image/*">
      </label>
      <img id="rcpt-prev" class="rcpt-preview" style="display:none" alt="Chek ko‘rinishi">
    </div>
    <div class="field">
      <label class="field-label" for="rcpt-note">Izoh (ixtiyoriy)</label>
      <input id="rcpt-note" class="field-input" type="text" maxlength="80" placeholder="Masalan: Click orqali yubordim">
      <div id="rcpt-err" class="field-err"></div>
    </div>
    <div class="modal-actions">
      <button type="button" class="btn btn-secondary" data-act="cancel">Bekor qilish</button>
      <button type="button" class="btn btn-primary" id="rcpt-send">Chekni yuborish</button>
    </div>
  </div>`;

  let compressed="";
  wrap.addEventListener("click",async e=>{
    if(e.target&&e.target.id==="m-copy"){copyCardNumber(e.target);return}
    const act=e.target&&e.target.closest("[data-act]")?.getAttribute("data-act");
    if(e.target===wrap||act==="cancel"){closeModal();return}
    if(e.target&&e.target.id==="rcpt-send"){
      const err=document.getElementById("rcpt-err");
      if(!compressed){if(err)err.textContent="Iltimos, avval to‘lov cheki rasmini tanlang.";return}
      const pIdx=Number(document.getElementById("rcpt-pack")?.value||0);
      const pack=packs[pIdx]||packs[0];
      const note=(document.getElementById("rcpt-note")?.value||"").trim();
      const btn=document.getElementById("rcpt-send");
      if(btn){btn.disabled=true;btn.textContent="Yuborilmoqda..."}
      const ord={
        id:"ord_"+Date.now()+"_"+Math.random().toString(36).slice(2,6),
        email:normEmail(S.user.email),
        userName:S.user.name,
        userHandle:S.user.handle,
        userId:S.user.id,
        tokens:pack.tokens,
        sum:pack.sum,
        packLabel:pack.label,
        note,
        receipt:compressed,
        status:"pending",
        rejectReason:"",
        createdAt:Date.now(),
        reviewedAt:0,
        reviewedBy:""
      };
      upsertLocalOrder(ord);
      await cloudPushOrder(ord);
      closeModal();
      wallet("Chekingiz adminga yuborildi! Tasdiqlangandan so‘ng tokenlar hisobingizga qo‘shiladi.");
    }
  });
  document.body.appendChild(wrap);
  const fileInp=document.getElementById("rcpt-file");
  if(fileInp)fileInp.addEventListener("change",async ev=>{
    const f=ev.target.files&&ev.target.files[0];
    const err=document.getElementById("rcpt-err"),prev=document.getElementById("rcpt-prev"),lbl=document.getElementById("rcpt-file-lbl");
    if(!f)return;
    if(err)err.textContent="";
    if(lbl)lbl.textContent="⏳ Rasm tayyorlanmoqda...";
    try{
      compressed=await compressReceipt(f);
      if(prev){prev.src=compressed;prev.style.display="block"}
      if(lbl)lbl.textContent="✅ "+f.name;
    }catch(ex){
      compressed="";
      if(err)err.textContent=ex.message||"Rasmni yuklab bo‘lmadi.";
      if(lbl)lbl.textContent="📷 Chek rasmini tanlang";
    }
  });
}

async function adminPayments(tab="pending"){
  if(!S.user||!isAdmin()){home();return}
  clearTimers();closeModal();setNav("wallet");
  const all=await getOrders();
  const counts={
    pending:all.filter(o=>o.status==="pending").length,
    approved:all.filter(o=>o.status==="approved").length,
    rejected:all.filter(o=>o.status==="rejected").length,
    all:all.length
  };
  const filtered=tab==="all"?all:all.filter(o=>o.status===tab);
  const hasCloud=Boolean(CONFIG.firebase&&CONFIG.firebase.projectId&&CONFIG.firebase.apiKey);
  const statusLbl=s=>s==="approved"?"Tasdiqlandi":s==="rejected"?"Rad etildi":"Kutilmoqda";

  const cardsHtml=filtered.length?filtered.map(o=>`<div class="ord-card">
    <div class="ord-head">
      <div>
        <div class="ord-title">${esc(o.userName||"Foydalanuvchi")} (@${esc(o.userHandle||"user")})</div>
        <div class="ord-meta">
          ${esc(o.email)} · ID: ${esc(o.userId||"-")}<br>
          <b>${o.tokens} ta token</b> (${Number(o.sum||0).toLocaleString("ru-RU")} so‘m) · ${esc(fmtDate(o.createdAt))}
          ${o.note?`<br>Izoh: ${esc(o.note)}`:""}
          ${o.status==="rejected"&&o.rejectReason?`<br><span style="color:var(--error)">Rad etish sababi: ${esc(o.rejectReason)}</span>`:""}
        </div>
      </div>
      <span class="ord-status ${esc(o.status)}">${statusLbl(o.status)}</span>
    </div>
    ${o.receipt?`<img class="ord-thumb" src="${o.receipt}" alt="Chek" onclick="previewReceiptImg(this.src)">`:""}
    ${o.status==="pending"?`<div class="ord-actions">
      <button type="button" class="btn btn-primary" style="margin-top:0;padding:10px" onclick="reviewOrder('${esc(o.id)}','approved')">✅ Tasdiqlash (+${o.tokens})</button>
      <button type="button" class="btn btn-danger" style="margin-top:0;padding:10px" onclick="reviewOrder('${esc(o.id)}','rejected')">❌ Rad etish</button>
    </div>`:""}
  </div>`).join("")
  :`<div class="empty-box" style="padding:18px">Bu bo‘limda hozircha cheklar yo‘q.</div>`;

  app.innerHTML=bar("wallet()")+
    `<h2>🛡 Admin paneli</h2>`+
    `<p class="section-sub">Foydalanuvchilar yuborgan to‘lov cheklarini tekshirish</p>`+
    `<div class="adm-switch">
      <button type="button" class="adm-switch-btn" onclick="adminUsers()">👥 Foydalanuvchilar</button>
      <button type="button" class="adm-switch-btn active" onclick="adminPayments('${esc(tab)}')">🧾 To‘lov cheklari (${counts.pending})</button>
    </div>`+
    (!hasCloud?`<div class="note" style="margin-top:0;margin-bottom:12px"><span class="note-ico">${ICO.info}</span><span>Hozir lokal rejimda (faqat shu qurilmadagi cheklar ko‘rinadi). Barcha telefonlardan cheklar kelishi uchun <b>config.js</b> ga Firebase ulanishi kerak.</span></div>`:"")+
    `<div class="prof-tabs" style="margin-bottom:12px">
      <button type="button" class="prof-tab ${tab==="pending"?"active":""}" onclick="adminPayments('pending')">Yangi (${counts.pending})</button>
      <button type="button" class="prof-tab ${tab==="approved"?"active":""}" onclick="adminPayments('approved')">Tasdiqlangan (${counts.approved})</button>
      <button type="button" class="prof-tab ${tab==="rejected"?"active":""}" onclick="adminPayments('rejected')">Rad (${counts.rejected})</button>
      <button type="button" class="prof-tab ${tab==="all"?"active":""}" onclick="adminPayments('all')">Barchasi (${counts.all})</button>
    </div>`+
    `<div class="ord-list">${cardsHtml}</div>`;
}

function fmtRelTime(ts){
  if(!ts)return "Noma’lum";
  const diff=Math.max(0,Date.now()-ts);
  const mins=Math.floor(diff/60000);
  if(mins<15)return "Hozir faol";
  if(mins<60)return `${mins} daqiqa oldin`;
  const hrs=Math.floor(mins/60);
  if(hrs<24)return `${hrs} soat oldin`;
  const days=Math.floor(hrs/24);
  if(days===1)return "Kecha";
  if(days<7)return `${days} kun oldin`;
  return fmtDate(ts);
}

function renderAdminUsersList(users,filter,query){
  const now=Date.now();
  const q=String(query||"").trim().toLowerCase();
  let list=users||[];
  if(filter==="today")list=list.filter(u=>u.updatedAt&&(now-u.updatedAt)<=86400000);
  else if(filter==="pro")list=list.filter(u=>isProPlus(u));
  else if(filter==="tested")list=list.filter(u=>u.tests>0);
  if(q)list=list.filter(u=>u.name.toLowerCase().includes(q)||u.email.includes(q)||u.handle.toLowerCase().includes(q)||String(u.id).includes(q));
  const adminSet=new Set((CONFIG.payment?.adminEmails||[]).map(normEmail));

  if(!list.length){
    return `<div class="empty-box" style="padding:18px">Mos keluvchi foydalanuvchi topilmadi.</div>`;
  }
  return `<div class="adm-user-list">`+list.map(u=>{
    const isLive=u.updatedAt&&(now-u.updatedAt)<=900000;
    const isAdm=adminSet.has(u.email);
    const pro=isProPlus(u);
    const acc=u.answered>0?Math.round((u.right/u.answered)*100):null;
    return `<div class="adm-user-card">
      <div class="adm-user-top">
        ${avatarHtml(u,"md")}
        <div class="adm-user-info">
          <div class="adm-user-head">
            <div class="adm-user-name-row">
              <span class="adm-user-name">${esc(u.name)}</span>
              ${pro?`<span class="pro-badge sm">✦ PRO+</span>`:""}
              ${isAdm?`<span class="adm-role-chip">Admin</span>`:""}
            </div>
          </div>
          <div class="adm-user-mail">${esc(u.email)} · @${esc(u.handle)}</div>
        </div>
      </div>
      <div class="adm-user-meta">
        <span class="adm-chip ${isLive?"live":""}">${isLive?`<span class="adm-live-dot"></span>`:""}${esc(fmtRelTime(u.updatedAt))}</span>
        <span class="adm-chip">🪙 ${u.tokens} token</span>
        <span class="adm-chip">📝 ${u.tests} ta test${acc!==null?` (${acc}%)`:""}</span>
      </div>
    </div>`;
  }).join("")+`</div>`;
}

async function adminUsers(filter="all",query="",forceRefresh=false){
  if(!S.user||!isAdmin()){home();return}
  clearTimers();closeModal();setNav("home");
  const mySeq=navSeq;
  const hasCloud=Boolean(CONFIG.firebase&&CONFIG.firebase.projectId&&CONFIG.firebase.apiKey);

  const draw=(users,loading)=>{
    const now=Date.now();
    const list=users||[];
    const onlineCnt=list.filter(u=>u.updatedAt&&(now-u.updatedAt)<=900000).length;
    const todayCnt=list.filter(u=>u.updatedAt&&(now-u.updatedAt)<=86400000).length;
    const weekCnt=list.filter(u=>u.updatedAt&&(now-u.updatedAt)<=604800000).length;
    const totalTests=list.reduce((s,u)=>s+u.tests,0);
    const proCnt=list.filter(u=>isProPlus(u)).length;
    const testedCnt=list.filter(u=>u.tests>0).length;

    app.innerHTML=bar("home()")+
      `<h2>🛡 Admin paneli</h2>`+
      `<p class="section-sub">Ilovadan foydalanayotganlar soni va faolligi</p>`+
      `<div class="adm-switch">
        <button type="button" class="adm-switch-btn active" onclick="adminUsers('${esc(filter)}')">👥 Foydalanuvchilar (${list.length})</button>
        <button type="button" class="adm-switch-btn" onclick="adminPayments('pending')">🧾 To‘lov cheklari</button>
      </div>`+
      (!hasCloud?`<div class="note" style="margin-top:0;margin-bottom:12px"><span class="note-ico">${ICO.info}</span><span>Bulut (Firebase) ulanmagan — faqat shu qurilmadagi profillar ko‘rinmoqda.</span></div>`:"")+
      `<div class="prof-stats">
        <div class="pstat">
          <div class="pstat-label">Jami foydalanuvchi</div>
          <div class="pstat-val"><span>👥</span><span>${loading&&!list.length?"...":list.length+" ta"}</span></div>
        </div>
        <div class="pstat">
          <div class="pstat-label">Bugun faol (24s)</div>
          <div class="pstat-val"><span style="color:var(--success)">●</span><span>${loading&&!list.length?"...":todayCnt+" ta"}</span></div>
          ${onlineCnt?`<div class="adm-online-sub">${onlineCnt} ta hozir faol</div>`:""}
        </div>
        <div class="pstat">
          <div class="pstat-label">7 kunda faol</div>
          <div class="pstat-val"><span style="color:var(--primary-blue)">${ICO.clock}</span><span>${loading&&!list.length?"...":weekCnt+" ta"}</span></div>
        </div>
        <div class="pstat">
          <div class="pstat-label">Ishlangan testlar</div>
          <div class="pstat-val"><span style="color:var(--gold)">${ICO.trophy}</span><span>${loading&&!list.length?"...":totalTests+" ta"}</span></div>
        </div>
      </div>`+
      `<div class="adm-search-row">
        <input id="adm-user-search" class="field-input" type="search" placeholder="Ism, @taxallus yoki email qidirish..." value="${esc(query)}">
        <button type="button" class="mini-btn" onclick="adminUsers('${esc(filter)}',document.getElementById('adm-user-search')?.value||'',true)">🔄 Yangilash</button>
      </div>`+
      `<div class="prof-tabs" style="margin-bottom:12px">
        <button type="button" class="prof-tab ${filter==="all"?"active":""}" onclick="adminUsers('all',document.getElementById('adm-user-search')?.value||'')">Barchasi (${list.length})</button>
        <button type="button" class="prof-tab ${filter==="today"?"active":""}" onclick="adminUsers('today',document.getElementById('adm-user-search')?.value||'')">Bugun (${todayCnt})</button>
        <button type="button" class="prof-tab ${filter==="pro"?"active":""}" onclick="adminUsers('pro',document.getElementById('adm-user-search')?.value||'')">Pro+ (${proCnt})</button>
        <button type="button" class="prof-tab ${filter==="tested"?"active":""}" onclick="adminUsers('tested',document.getElementById('adm-user-search')?.value||'')">Test (${testedCnt})</button>
      </div>`+
      `<div id="adm-users-list-wrap">${loading&&!list.length?`<div class="empty-box" style="padding:18px">⏳ Foydalanuvchilar yuklanmoqda...</div>`:renderAdminUsersList(list,filter,query)}</div>`;

    const inp=document.getElementById("adm-user-search");
    if(inp){
      inp.addEventListener("input",()=>{
        const wrap=document.getElementById("adm-users-list-wrap");
        if(wrap)wrap.innerHTML=renderAdminUsersList(ADMIN_USERS_CACHE||list,filter,inp.value);
      });
    }
  };

  draw(ADMIN_USERS_CACHE||[],!ADMIN_USERS_CACHE||forceRefresh);
  const fresh=await getAllUsers();
  if(mySeq!==navSeq)return;
  ADMIN_USERS_CACHE=fresh;
  const curQ=document.getElementById("adm-user-search")?.value||query;
  draw(fresh,false);
}

async function reviewOrder(id,status){
  if(!isAdmin())return;
  const all=await getOrders();
  const ord=all.find(o=>o.id===id);
  if(!ord)return;
  let reason="";
  if(status==="rejected"){
    reason=prompt("Rad etish sababini yozing (ixtiyoriy):","Chek tasdiqlanmadi");
    if(reason===null)return;
  }
  ord.status=status;
  ord.rejectReason=reason||"";
  ord.reviewedAt=Date.now();
  ord.reviewedBy=normEmail(S.user.email);
  upsertLocalOrder(ord);
  await cloudPushOrder(ord);
  adminPayments(status==="approved"?"pending":"pending");
}

function openResultEntry(key){
  if(key.startsWith("sertifikat-")){
    startCertificate(Number(key.slice("sertifikat-".length)));
    return;
  }
  if(key.startsWith("mix-")){
    const g=Number(key.slice(4));
    isSingleGrade(g)?gradeMenu(g):mixedSetup(g);
    return;
  }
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
        <div class="grade-badge">${isSpecialId(e.g)||e.mixed||e.g==="sertifikat"?ICO.spark:e.g}</div>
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
function compressAvatar(file){
  return new Promise((resolve,reject)=>{
    if(!file){reject(new Error("Rasm tanlanmadi."));return}
    if(file.type&&!String(file.type).startsWith("image/")){
      reject(new Error("Faqat rasm faylini tanlang (JPG, PNG, WEBP)."));
      return;
    }
    const reader=new FileReader();
    reader.onerror=()=>reject(new Error("Rasm faylini o‘qib bo‘lmadi."));
    reader.onload=()=>{
      const img=new Image();
      img.onerror=()=>reject(new Error("Bu rasm formatini ochib bo‘lmadi."));
      img.onload=()=>{
        const size=256;
        const side=Math.min(img.width,img.height);
        const sx=Math.max(0,Math.floor((img.width-side)/2));
        const sy=Math.max(0,Math.floor((img.height-side)/2));
        const c=document.createElement("canvas");
        c.width=size;c.height=size;
        const ctx2=c.getContext("2d");
        ctx2.fillStyle="#FFFFFF";
        ctx2.fillRect(0,0,size,size);
        ctx2.drawImage(img,sx,sy,side,side,0,0,size,size);
        let out=c.toDataURL("image/jpeg",0.80);
        if(out.length>45000)out=c.toDataURL("image/jpeg",0.65);
        resolve(out);
      };
      img.src=reader.result;
    };
    reader.readAsDataURL(file);
  });
}

async function handleQuickAvatarChange(inp){
  const f=inp&&inp.files&&inp.files[0];
  if(!f||!S.user)return;
  const msgEl=document.getElementById("acc-av-msg");
  if(msgEl){msgEl.className="av-msg";msgEl.textContent="⏳ Rasm tayyorlanmoqda..."}
  try{
    const dataUrl=await compressAvatar(f);
    S.user.avatar=dataUrl;
    save();
    profile("account","Profil rasmi yangilandi!","ok");
  }catch(ex){
    if(msgEl){msgEl.className="av-msg err";msgEl.textContent=ex.message||"Rasmni yuklab bo‘lmadi."}
  }finally{
    if(inp)inp.value="";
  }
}

function removeAvatar(confirmFirst=true){
  if(!S.user||!safeAvatarSrc(S.user.avatar))return;
  const run=()=>{
    S.user.avatar="";
    save();
    profile("account","Profil rasmi o‘chirildi.","ok");
  };
  if(!confirmFirst){run();return}
  showModal({
    icon:ICO.camera,
    tone:"warn",
    title:"Profil rasmini o‘chirish",
    message:"Joriy profil rasmingiz o‘chirilib, o‘rniga bosh harfingiz ko‘rsatiladi.",
    cancelText:"Bekor qilish",
    confirmText:"O‘chirish",
    confirmClass:"btn-danger",
    onConfirm:run
  });
}

function openAvatarModal(){
  if(!S.user)return;
  closeModal();
  const u=S.user,curAv=safeAvatarSrc(u.avatar);
  let pendingAv=curAv,dirty=false;
  const wrap=document.createElement("div");
  wrap.id="tarix-modal";
  wrap.className="modal-backdrop";
  wrap.innerHTML=`<div class="modal-card" role="dialog" aria-modal="true">
    <h3 class="modal-title" style="margin-bottom:4px">Profil rasmi</h3>
    <p class="modal-msg" style="margin-bottom:10px">Galereyadan rasm tanlang — u avtomatik aylana shaklga moslanadi</p>
    <div id="av-mod-prev" class="av-modal-preview">${avatarHtml({...u,avatar:pendingAv},"xl")}</div>
    <label class="rcpt-drop" for="av-mod-file">
      <span id="av-mod-lbl">📷 Galereyadan rasm tanlash</span>
      <span style="font-size:12px;color:var(--text-secondary);font-weight:500">JPG, PNG yoki WEBP rasm</span>
      <input id="av-mod-file" type="file" accept="image/*" style="display:none">
    </label>
    <div id="av-mod-err" class="field-err" style="text-align:center;margin-top:8px"></div>
    <div class="modal-actions" style="margin-top:12px">
      <button type="button" class="btn btn-secondary" data-act="cancel">Bekor qilish</button>
      <button type="button" class="btn btn-primary" id="av-mod-save" disabled>Saqlash</button>
    </div>
    ${curAv?`<button type="button" class="btn btn-danger-text" id="av-mod-del" style="margin-top:8px;padding:10px 14px;font-size:14px">Rasmni o‘chirish</button>`:""}
  </div>`;

  wrap.addEventListener("click",e=>{
    const act=e.target&&e.target.closest("[data-act]")?.getAttribute("data-act");
    if(e.target===wrap||act==="cancel"){closeModal();return}
    if(e.target&&e.target.id==="av-mod-save"){
      if(!dirty)return;
      S.user.avatar=pendingAv;
      save();closeModal();profile();
      return;
    }
    if(e.target&&e.target.id==="av-mod-del"){
      S.user.avatar="";
      save();closeModal();profile();
    }
  });
  document.body.appendChild(wrap);

  const fileInp=document.getElementById("av-mod-file");
  if(fileInp)fileInp.addEventListener("change",async ev=>{
    const f=ev.target.files&&ev.target.files[0];
    const err=document.getElementById("av-mod-err"),lbl=document.getElementById("av-mod-lbl"),prev=document.getElementById("av-mod-prev"),saveBtn=document.getElementById("av-mod-save");
    if(!f)return;
    if(err)err.textContent="";
    if(lbl)lbl.textContent="⏳ Rasm tayyorlanmoqda...";
    try{
      pendingAv=await compressAvatar(f);
      dirty=true;
      if(prev)prev.innerHTML=avatarHtml({...u,avatar:pendingAv},"xl");
      if(lbl)lbl.textContent="✅ "+f.name;
      if(saveBtn)saveBtn.disabled=false;
    }catch(ex){
      if(err)err.textContent=ex.message||"Rasmni yuklab bo‘lmadi.";
      if(lbl)lbl.textContent="📷 Galereyadan rasm tanlash";
    }
  });
}

function profile(tab,notice="",noticeTone="ok"){
  if(!S.user){auth();return}
  if(tab)profTab=tab;
  clearTimers();closeModal();setNav("profile");
  const u=S.user,st=calcStats(),isPro=isProPlus(u),hasAv=Boolean(safeAvatarSrc(u.avatar));
  const unlockedCount=[6,7,8,9,10,11].filter(g=>isGradeOpen(g)).length;
  const totalTopics=[6,7,8,9,10,11].reduce((a,g)=>a+getGradeSubjects(g).total,0);

  let panelHtml="";
  if(profTab==="results"){
    panelHtml=st.entries.length?st.entries.map(e=>{
      const pct=e.total>0?Math.round((e.right/e.total)*100):0;
      return `<button class="card" onclick="openResultEntry('${esc(e.key)}')">
        <div class="card-left">
          <div class="grade-badge">${isSpecialId(e.g)||e.mixed||e.g==="sertifikat"?ICO.spark:e.g}</div>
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
    panelHtml=`<div class="av-card">
        <div class="av-card-top">
          ${avatarHtml(u,"md")}
          <div class="av-card-info">
            <div class="card-title">Profil rasmi</div>
            <div class="av-card-sub">${hasAv?"Rasm profilingiz va yuqori panelda ko‘rinadi":"Galereyadan JPG yoki PNG rasm tanlang"}</div>
          </div>
        </div>
        <div class="av-card-actions">
          <label class="av-pick-label" for="acc-av-file">${ICO.camera}<span>${hasAv?"Rasmni almashtirish":"Rasm yuklash"}</span><input id="acc-av-file" type="file" accept="image/*" onchange="handleQuickAvatarChange(this)"></label>
          ${hasAv?`<button type="button" class="av-del-btn" onclick="removeAvatar(true)">O‘chirish</button>`:""}
        </div>
        <div id="acc-av-msg" class="av-msg${notice?" "+noticeTone:""}">${esc(notice)}</div>
      </div>
      <div class="card" style="display:block;cursor:default">
        <div class="card-title">Ilova hisobi va zaxira</div>
        <div class="card-meta" style="margin-top:6px">${ICO.navProf}<span>${esc(u.email)}</span></div>
        ${isPro?`<div class="card-meta" style="margin-top:6px"><span class="pro-badge sm">✦ PRO PLUS</span><span>Yaltiroq xalqa · Barcha sinflar ochiq</span></div>`:""}
        <div class="card-meta" style="margin-top:6px">${hasCloud?`<span class="badge-best">Bulut sinxronizatsiyasi yoqilgan</span>`:`<span>Qurilmada saqlangan · Bulut (Firebase) keyin ulanadi</span>`}</div>
      </div>
      ${isAdmin()?`<button type="button" class="admin-alert users" style="margin-bottom:0" onclick="adminUsers()">
        <div><div style="font-weight:800;font-size:14.5px">👥 Admin paneli · Foydalanuvchilar</div><div style="font-size:12.5px;margin-top:2px">Jami foydalanuvchilar soni va faolligini ko‘rish</div></div>
        <span class="admin-badge blue">Ochish</span>
      </button>`:""}
      <button id="upd-p" class="btn upd-btn" onclick="checkUpdate('upd-p','upd-p-msg')">${ICO.refresh}<span>Yangilash (${verLabel()})</span></button>
      <div id="upd-p-msg" class="upd-msg"></div>
      <button class="btn btn-secondary" onclick="signOut()">${ICO.logout}<span>Boshqa akkauntga kirish / Chiqish</span></button>`;
  }

  app.innerHTML=`
    <div class="prof-hero${isPro?" pro":""}">
      <div class="prof-cover${isPro?" pro":""}">
        ${isPro?`<span class="pro-cover-pill">${ICO.spark}<span>PRO PLUS</span></span>`:""}
        <button type="button" class="prof-cover-btn" onclick="profile('account')" title="Hisob sozlamalari">${ICO.menu}</button>
      </div>
      <div class="prof-body">
        <div class="prof-top-row">
          <button type="button" class="prof-av-btn" onclick="openAvatarModal()" title="Profil rasmini yuklash">${avatarHtml(u,"lg",true)}</button>
          <div class="prof-actions">
            <button type="button" class="prof-edit-btn" onclick="openEditProfile()">Profilni tahrirlash</button>
            <button type="button" class="prof-icon-btn" onclick="signOut()" title="Chiqish">${ICO.logout}</button>
          </div>
        </div>
        <div class="prof-name-row">
          <h1 class="prof-name">${esc(u.name)}</h1>
          ${isPro?`<span class="pro-badge">✦ PRO+</span>`:""}
        </div>
        <div class="prof-id">ID: ${esc(u.id)} &nbsp;|&nbsp; @${esc(u.handle)}</div>
        <div class="prof-meta-row">
          <span class="prof-meta-item">${ICO.cap}<span>${esc(u.role||"Tarix o‘quvchisi")}</span></span>
          <span class="prof-meta-item">${ICO.calendar}<span>${esc(u.joinedYear||2026)}-yilda qo‘shilgan</span></span>
        </div>
        <div class="prof-mail-chip">${ICO.navProf}<span>${esc(u.email)}</span></div>
        <div class="prof-follow"><b>${st.testsTaken}</b> ta test &nbsp;|&nbsp; <b>${st.avgPct}%</b> o‘rtacha natija</div>
      </div>
    </div>

    <div class="prof-banner">
      <div class="prof-banner-left">
        <div class="prof-banner-ico">${ICO.spark}</div>
        <div>
          <div class="prof-banner-title">Tarixbek</div>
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
  let pendingAv=safeAvatarSrc(u.avatar);
  wrap.id="tarix-modal";
  wrap.className="modal-backdrop";
  wrap.innerHTML=`<div class="modal-card left" role="dialog" aria-modal="true">
    <h3 class="modal-title" style="margin-bottom:14px">Profilni tahrirlash</h3>
    <div class="ed-av-row">
      <div id="ed-av-prev">${avatarHtml({...u,avatar:pendingAv},"md")}</div>
      <div style="flex:1;min-width:0">
        <div style="font-size:13.5px;font-weight:700;color:var(--primary-dark)">Profil rasmi</div>
        <div class="ed-av-acts">
          <label class="ed-av-pick" for="ed-av-file">${ICO.camera}<span>Rasm tanlash</span><input id="ed-av-file" type="file" accept="image/*"></label>
          <button type="button" class="ed-av-pick" id="ed-av-del" style="color:var(--error);${pendingAv?"":"display:none"}">O‘chirish</button>
        </div>
      </div>
    </div>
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
    if(e.target&&e.target.id==="ed-av-del"){
      pendingAv="";
      const prev=document.getElementById("ed-av-prev"),del=document.getElementById("ed-av-del");
      if(prev)prev.innerHTML=avatarHtml({...u,avatar:""},"md");
      if(del)del.style.display="none";
      return;
    }
    if(e.target&&e.target.id==="ed-save"){
      const nm=(document.getElementById("ed-name")?.value||"").trim();
      const hd=makeHandle(document.getElementById("ed-handle")?.value||nm);
      const rl=(document.getElementById("ed-role")?.value||"").trim()||"Tarix o‘quvchisi";
      if(!nm){const er=document.getElementById("ed-err");if(er)er.textContent="Ism bo‘sh bo‘lishi mumkin emas";return}
      S.user.name=nm;S.user.handle=hd;S.user.role=rl;S.user.avatar=pendingAv;
      save();closeModal();profile();
    }
  });
  document.body.appendChild(wrap);
  const avInp=document.getElementById("ed-av-file");
  if(avInp)avInp.addEventListener("change",async ev=>{
    const f=ev.target.files&&ev.target.files[0];
    const er=document.getElementById("ed-err"),prev=document.getElementById("ed-av-prev"),del=document.getElementById("ed-av-del");
    if(!f)return;
    if(er)er.textContent="";
    try{
      pendingAv=await compressAvatar(f);
      if(prev)prev.innerHTML=avatarHtml({...u,avatar:pendingAv},"md");
      if(del)del.style.display="inline-flex";
    }catch(ex){
      if(er)er.textContent=ex.message||"Rasmni yuklab bo‘lmadi.";
    }finally{
      ev.target.value="";
    }
  });
}

// ===== TEST JARAYONI =====
let T;
function shuffleQuestionOpts(qs){
  return (qs||[]).map(item=>{
    if(!item||!Array.isArray(item.o))return item;
    const order=shuffleArr(item.o.map((_,idx)=>idx));
    return {...item,o:order.map(idx=>item.o[idx]),a:order.indexOf(item.a)};
  });
}
function runQuiz(state){
  T=Object.assign({},state,{qs:shuffleQuestionOpts(state.qs),responses:new Map()});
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
  const label=isSpecialId(g)?book.title:`${g}-sinf · ${book.title}`;
  runQuiz({g,i,label,rKey:g+"-"+i,n:0,right:0,wrong:0,left:CONFIG.minutes*60,done:false,qs:book.topics[i].qs});
}

function startSubject(g,subj,idx){
  const sub=getGradeSubjects(g);
  const item=(subj==="uz"?sub.uz:sub.jahon)[idx];
  if(!item)return;
  runQuiz({g,i:idx,subj,rKey:item.rKey,label:`${g}-sinf · ${subj==="uz"?"O‘zbekiston tarixi":"Jahon tarixi"}`,topicName:item.t.name,n:0,right:0,wrong:0,left:CONFIG.minutes*60,done:false,qs:item.t.qs});
}

function startMixed(g,qs){
  if(!qs||!qs.length)return;
  runQuiz({g,i:"mix",mixed:true,rKey:"mix-"+g,label:`${g}-sinf · Aralash quiz`,topicName:`Aralash quiz (${qs.length} ta savol)`,n:0,right:0,wrong:0,left:CONFIG.minutes*60,done:false,qs});
}

const fmt=s=>String(Math.floor(s/60)).padStart(2,"0")+":"+String(s%60).padStart(2,"0");

function confirmFinish(){
  showModal({
    icon:ICO.logout,
    tone:"warn",
    title:"Testni yakunlaysizmi?",
    message:"Testni hozir tark etsangiz, hozirgacha berilgan javoblar va to‘g‘ri javoblar uchun tokenlaringiz saqlanadi.",
    cancelText:"Yo‘q",
    cancelClass:"btn-danger-text",
    confirmText:"Ha",
    confirmClass:"btn-secondary",
    onConfirm:finish
  });
}

function confirmExitApp(){
  showModal({
    icon:ICO.logout,
    tone:"warn",
    title:"Ilovadan chiqish",
    message:"Ilovadan chiqishni tasdiqlaysizmi?",
    cancelText:"Yo‘q",
    cancelClass:"btn-danger-text",
    confirmText:"Ha",
    confirmClass:"btn-secondary",
    onConfirm:()=>{
      if(window.TarixNative&&typeof window.TarixNative.exitApp==="function"){window.TarixNative.exitApp();return}
      if(window.Capacitor&&window.Capacitor.Plugins&&window.Capacitor.Plugins.App&&typeof window.Capacitor.Plugins.App.exitApp==="function"){
        window.Capacitor.Plugins.App.exitApp();return;
      }
      allowBrowserBack=true;
      if(history.length>1)history.back();
    }
  });
}

function handleBackAction(){
  const readerClose=document.getElementById("reader-close");
  if(readerClose){readerClose.click();return true}
  if(document.getElementById("tarix-modal")){closeModal();return true}
  if(T&&!T.done){confirmFinish();return true}
  const backBtn=S.user&&document.querySelector(".bar .back");
  if(backBtn){backBtn.click();return true}
  if(S.user&&(navTab!=="home"||document.querySelector(".res-card"))){home();return true}
  confirmExitApp();
  return true;
}

function show(){
  const q=T.qs[T.n];
  const answered=T.responses.has(T.n), selected=T.responses.get(T.n);
  const pct=Math.round((T.responses.size/T.qs.length)*100);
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
    <div class="opts">${q.o.map((o,k)=>`<button type="button" class="opt${answered?(k===q.a?" ok":k===selected?" bad":""):""}" onclick="pick(${k})" ${answered?"disabled":""}>
      <span class="opt-key">${LETTERS[k]||k+1}</span>
      <span class="opt-txt">${esc(o)}</span>
      <span class="opt-mark">${answered?(k===q.a?ICO.check:k===selected?ICO.x:""):""}</span>
    </button>`).join("")}</div>
    <div class="quiz-nav">
      <button type="button" class="btn btn-secondary" onclick="moveQuiz(-1)" ${T.n===0?"disabled":""}>← Oldingi</button>
      <button type="button" class="btn btn-primary" onclick="moveQuiz(1)">${T.n===T.qs.length-1?"Yakunlash":"Keyingi →"}</button>
    </div>`;
}

function pick(k){
  if(!T||T.done||T.responses.has(T.n))return;
  const q=T.qs[T.n];
  if(!Number.isInteger(k)||k<0||k>=q.o.length)return;
  const ok=k===q.a;
  T.responses.set(T.n,k);
  if(ok){T.right++;S.tokens+=CONFIG.rightTokens}else{T.wrong++;S.tokens-=CONFIG.wrongTokens}
  save();
  show();
  beep(ok);
}

function moveQuiz(step){
  if(!T||T.done||(step!==1&&step!==-1))return;
  const next=T.n+step;
  if(next<0)return;
  if(next>=T.qs.length){
    if(T.responses.size===T.qs.length){finish();return}
    showModal({
      icon:ICO.info,tone:"warn",title:"Testni yakunlash",
      message:"Javobsiz savollar: "+(T.qs.length-T.responses.size)+". Testni yakunlaysizmi?",
      cancelText:"Davom etish",confirmText:"Yakunlash",onConfirm:finish
    });
    return;
  }
  T.n=next;
  show();
  window.scrollTo(0,0);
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
  const gArg=/^\d+$/.test(String(T.g))?Number(T.g):`'${esc(T.g)}'`;
  const retryFn=T.mixed?"launchMixed()":T.subj?`startSubject(${T.g},'${T.subj}',${T.i})`:`start(${gArg},${T.i})`;
  const backFn=T.mixed?`mixedSetup(${T.g})`:T.subj?`subjectTopics(${T.g},'${T.subj}')`:`topics(${gArg})`;
  const backLbl=T.mixed?"Aralash quiz sozlamalari":"Mavzular";

  const review=T.qs.map((q,i)=>{
    if(!q.source)return "";
    const index=T.responses.get(i);
    return renderAnswerReview({...q,number:i+1,prompt:q.q,response:q.o[index]||"",correct:q.o[q.a],ok:index===q.a});
  }).join("");

  app.innerHTML=bar(backFn)+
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
    </div>
    ${review?`<h3>Javoblar va tahlil</h3>${review}`:""}`;
}

window.__tarixHandleBack=handleBackAction;
try{
  if(window.history&&history.pushState){
    if(!history.state||!history.state.tarixGuard)history.pushState({tarixGuard:1},"");
    window.addEventListener("popstate",()=>{
      if(allowBrowserBack){allowBrowserBack=false;return}
      if(handleBackAction())history.pushState({tarixGuard:1},"");
    });
  }
  if(window.Capacitor&&window.Capacitor.Plugins&&window.Capacitor.Plugins.App&&typeof window.Capacitor.Plugins.App.addListener==="function"){
    window.Capacitor.Plugins.App.addListener("backButton",()=>{handleBackAction()});
  }
}catch(e){}
window.__TARIX_READY__=true;
S.user?home():auth();
