// ===== HOLAT VA PROFILLAR =====
const STORE_KEY="tarix",PROFILES_KEY="tarix_profiles",ORDERS_KEY="tarix_orders";
const defaultState=()=>({schemaVersion:2,tokens:0,appliedPurchasedCredits:0,unlocked:[6],results:{},stats:{tests:0,right:0,answered:0},creditedOrders:[],updatedAt:0,legacyClaim:null,user:null});
let S;try{S=JSON.parse(localStorage.getItem(STORE_KEY))}catch(e){}
const legacyState=Boolean(S&&S.user&&S.schemaVersion!==2);
S=Object.assign(defaultState(),S||{});
if(legacyState)S.schemaVersion=1;
S.tokens=Number.isSafeInteger(S.tokens)?S.tokens:0;
S.appliedPurchasedCredits=Number.isSafeInteger(S.appliedPurchasedCredits)&&S.appliedPurchasedCredits>=0?S.appliedPurchasedCredits:0;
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
    plan:S.schemaVersion!==2?(S.user.plan||PROFILES[key]?.plan||"standard"):(isProPlus(S.user)?"pro_plus":"standard"),
    passHash:S.user.passHash||(PROFILES[key]&&PROFILES[key].passHash)||"",
    joinedYear:S.user.joinedYear,
    schemaVersion:S.schemaVersion,
    tokens:S.tokens,
    appliedPurchasedCredits:S.appliedPurchasedCredits,
    legacyClaim:S.legacyClaim,
    uid:S.user.uid||"",
    unlocked:[...S.unlocked],
    results:{...S.results},
    stats:{...S.stats},
    creditedOrders:[...(S.creditedOrders||[])],
    updatedAt:S.updatedAt||0
  };
  try{localStorage.setItem(PROFILES_KEY,JSON.stringify(PROFILES))}catch(e){}
}

function loadLocalOrders(){
  try{const a=JSON.parse(localStorage.getItem(ORDERS_KEY));return Array.isArray(a)?a:[]}catch(e){return []}
}
function saveLocalOrders(list){
  try{localStorage.setItem(ORDERS_KEY,JSON.stringify(list));return true}catch(e){return false}
}
function upsertLocalOrder(ord){
  const list=loadLocalOrders();
  const idx=list.findIndex(x=>x.id===ord.id);
  if(idx>=0)list[idx]=ord;else list.unshift(ord);
  return saveLocalOrders(list);
}
let ORDER_SYNC_ERROR="",CLOUD_ERROR="",CLOUD_STATUS="local",CLOUD_READY_UID="";
let AUTH_CONFIGURATION={available:false,configured:false},walletSnapshot=null,migrationSnapshot=null;
let authGeneration=0,cloudWriteTask=null,cloudWriteQueued=false,identitySetupTask=null;
const validOrderId=id=>typeof id==="string"&&/^[A-Za-z0-9_-]{1,100}$/.test(id);
const verifiedSession=()=>{
  const session=window.TarixAuth?.getSession();
  return session&&S.user&&normEmail(session.email)===normEmail(S.user.email)?session:null;
};
const cloudReady=()=>Boolean(verifiedSession()&&CLOUD_READY_UID===verifiedSession().uid&&window.TarixCloud);
function persistLocal(){
  syncLocalProfile();
  try{localStorage.setItem(STORE_KEY,JSON.stringify(S))}catch(e){}
}
function requireCloud(){
  if(!verifiedSession())throw new Error("Bu amal uchun Google hisobingiz bilan kiring.");
  if(!cloudReady())throw new Error(CLOUD_ERROR||"Bulutga ulanish yakunlanmadi. Hisob bo‘limidan qayta ulang.");
  return window.TarixCloud;
}
function accountStillCurrent(uid,email){
  const session=verifiedSession();
  return Boolean(session&&session.uid===uid&&normEmail(S.user.email)===email);
}
function syncStatusText(){
  if(!verifiedSession())return "Qurilmada saqlangan · Google hisob ulanmagan";
  if(CLOUD_STATUS==="syncing"||CLOUD_STATUS==="loading")return "Bulut bilan sinxronlanmoqda…";
  if(CLOUD_STATUS==="synced")return "Google hisob tasdiqlangan · Bulutga saqlandi";
  return CLOUD_ERROR||"Qurilmada saqlangan · Internet bo‘lganda qayta ulang";
}
function repaintSyncStatus(){
  const label=document.getElementById("cloud-status");
  if(label)label.textContent=syncStatusText();
}
async function cloudPushOrder(ord){
  const cloud=requireCloud(),session=verifiedSession(),email=normEmail(S.user.email);
  if(!ord||!validOrderId(ord.id)||normEmail(ord.email)!==email||(ord.status||"pending")!=="pending")throw new Error("Chek ma’lumoti yoki hisob mos kelmadi.");
  const pack=(CONFIG.packs||[]).find(p=>p.tokens===ord.tokens&&p.sum===ord.sum);
  if(!pack)throw new Error("Tanlangan paket topilmadi.");
  const current=await cloud.submitOrder({...ord,packId:pack.id||ord.packId});
  if(!accountStillCurrent(session.uid,email))throw new Error("Hisob o‘zgardi. Amalni qayta bajaring.");
  Object.assign(ord,current,{deliveryState:"sent"});
  return true;
}
async function cloudFetchOrders(){
  ORDER_SYNC_ERROR="";
  if(!cloudReady())return [];
  const session=verifiedSession(),email=normEmail(S.user.email);
  try{
    const list=await window.TarixCloud.listOrders();
    if(!accountStillCurrent(session.uid,email))return [];
    return list.filter(o=>o&&validOrderId(o.id)).map(o=>({...o,deliveryState:"sent"}));
  }catch(e){ORDER_SYNC_ERROR=e.message||"Cheklar yangilanmadi. Saqlangan ma’lumotlar ko‘rsatilmoqda.";return []}
}
async function getOrders(emailFilter=""){
  if(!S.user)return [];
  const email=normEmail(S.user.email),session=verifiedSession(),admin=isAdmin();
  const local=loadLocalOrders().filter(o=>o&&normEmail(o.email)===email);
  const remote=await cloudFetchOrders();
  if(!S.user||normEmail(S.user.email)!==email||(session&&!accountStillCurrent(session.uid,email)))return [];
  const map=new Map();
  local.forEach(o=>{if(validOrderId(o.id))map.set(o.id,o)});
  remote.forEach(o=>{
    if(!o||!validOrderId(o.id)||(!admin&&normEmail(o.email)!==email))return;
    const prev=map.get(o.id);
    if(!prev||(o.reviewedAt||0)>=(prev.reviewedAt||0)){
      map.set(o.id,o);
      // Do not leave other people's receipt images in a shared device cache.
      if(normEmail(o.email)===email)upsertLocalOrder(o);
    }
  });
  let list=[...map.values()].sort((a,b)=>(b.createdAt||0)-(a.createdAt||0));
  if(emailFilter){const em=normEmail(emailFilter);list=list.filter(o=>normEmail(o.email)===em)}
  return list;
}
function reconcileApprovedOrders(){
  // Legacy receipt JSON is not an authority for paid credits. Only getWallet()
  // can change the applied purchased-credit total after a verified request.
  return 0;
}
async function syncPurchasedCredits(){
  if(!cloudReady())return 0;
  const session=verifiedSession(),email=normEmail(S.user.email);
  try{
    const wallet=await window.TarixCloud.getWallet();
    if(!accountStillCurrent(session.uid,email))return 0;
    const total=wallet?.purchasedCredits;
    if(wallet?.uid!==session.uid||!Number.isSafeInteger(total)||total<0)throw new Error("Token hisobini tekshirib bo‘lmadi.");
    if(total<S.appliedPurchasedCredits)return 0;
    const added=total-S.appliedPurchasedCredits;
    if(!Number.isSafeInteger(S.tokens+added))throw new Error("Token hisobi noto‘g‘ri.");
    walletSnapshot=wallet;
    S.tokens+=added;
    S.appliedPurchasedCredits=total;
    persistLocal();
    return added;
  }catch(e){if(accountStillCurrent(session.uid,email)){CLOUD_STATUS="error";CLOUD_ERROR=e.message||"Token hisobini yangilab bo‘lmadi.";repaintSyncStatus()}return 0}
}
async function cloudPushProfile(){
  if(!cloudReady())return;
  cloudWriteQueued=true;
  if(cloudWriteTask)return cloudWriteTask;
  const task=(async()=>{
    while(cloudWriteQueued&&cloudReady()){
      cloudWriteQueued=false;
      const session=verifiedSession(),email=normEmail(S.user.email),generation=authGeneration;
      const profile={name:S.user.name,handle:S.user.handle,avatar:safeAvatarSrc(S.user.avatar),joinedYear:S.user.joinedYear};
      const progress={practiceTokens:S.tokens-S.appliedPurchasedCredits,results:{...S.results},stats:{...S.stats},unlocked:[...S.unlocked]};
      CLOUD_STATUS="syncing";repaintSyncStatus();
      try{
        await window.TarixCloud.saveProfile(profile);
        if(generation!==authGeneration||!accountStillCurrent(session.uid,email))return;
        const stored=await window.TarixCloud.saveProgress(progress,mergeLearning);
        if(generation!==authGeneration||!accountStillCurrent(session.uid,email))return;
        if(stored){
          Object.assign(S,mergeLearning(S,stored));
          persistLocal();
        }
        CLOUD_STATUS="synced";CLOUD_ERROR="";
      }catch(e){
        if(generation===authGeneration&&accountStillCurrent(session.uid,email)){CLOUD_STATUS="error";CLOUD_ERROR=e.message||"Bulutga saqlanmadi. Ma’lumotlar qurilmada saqlangan.";cloudWriteQueued=false}
        else return;
      }
      repaintSyncStatus();
    }
  })();
  cloudWriteTask=task;
  try{await task}finally{
    if(cloudWriteTask===task){cloudWriteTask=null;if(cloudWriteQueued&&cloudReady())await cloudPushProfile()}
  }
}
async function cloudPullProfile(){
  return cloudReady()?window.TarixCloud.getProfile():null;
}
async function cloudFetchProfiles(){
  if(!isAdmin()||!cloudReady())return [];
  const session=verifiedSession(),email=normEmail(S.user.email),generation=authGeneration;
  try{
    const rows=await window.TarixCloud.listUsers();
    return generation===authGeneration&&accountStillCurrent(session.uid,email)&&isAdmin()?rows:[];
  }catch(e){if(generation===authGeneration&&accountStillCurrent(session.uid,email)){CLOUD_STATUS="error";CLOUD_ERROR=e.message}return []}
}

async function getAllUsers(){
  if(!isAdmin()||!cloudReady())return [];
  const session=verifiedSession(),email=normEmail(S.user.email),generation=authGeneration;
  const remote=await cloudFetchProfiles();
  if(generation!==authGeneration||!accountStillCurrent(session.uid,email)||!isAdmin())return [];
  const map=new Map(remote.filter(p=>p&&p.email).map(p=>[normEmail(p.email),p]));
  const users=[...map.values()].map(p=>({
    id:p.id||makeId(p.email),
    name:p.name||"Foydalanuvchi",
    handle:p.handle||makeHandle(p.name||"user"),
    role:p.role||"Tarix o‘quvchisi",
    email:normEmail(p.email),
    avatar:safeAvatarSrc(p.avatar),
    plan:p.plan==="pro_plus"||(CONFIG.proPlusEmails||[]).map(normEmail).includes(normEmail(p.email))?"pro_plus":"standard",
    tokens:Number(p.tokens??p.practiceTokens)||0,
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
  S.updatedAt=Date.now();
  persistLocal();
  cloudPushProfile();
};

const app=document.getElementById("app");
let timerId=null,updating=false,profTab="results",navTab="home",allowBrowserBack=false,navSeq=0,lastPresencePing=0,ADMIN_USERS_CACHE=null;
const verLabel=()=>"v"+((window.OTA_INFO&&window.OTA_INFO.version)||"2.0.1");
const isSingleGrade=g=>Number(g)===6;
const isProPlus=uOrEmail=>{
  const u=typeof uOrEmail==="string"?{email:uOrEmail}:(uOrEmail||S.user);
  const session=verifiedSession();
  if(!session||!u||normEmail(u.email)!==session.email)return false;
  return session.proPlus===true||Boolean(walletSnapshot&&walletSnapshot.uid===session.uid&&walletSnapshot.proPlus===true)||
    Boolean(Array.isArray(CONFIG.proPlusEmails)&&CONFIG.proPlusEmails.map(normEmail).includes(session.email));
};
const isFreeUser=()=>isProPlus();
const isAdmin=()=>Boolean(verifiedSession()&&window.TarixAuth?.isAdmin());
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
    <button type="button" class="bnav-item ${tab==="home"?"active":""}" onclick="home()"><span class="bnav-ico">${ICO.navHome}</span><span>Asosiy</span></button>
    <button type="button" class="bnav-item ${tab==="topics"?"active":""}" onclick="allTopics()"><span class="bnav-ico">${ICO.navTopics}</span><span>Mavzular</span></button>
    <button type="button" class="bnav-item ${tab==="results"?"active":""}" onclick="resultsOverview()"><span class="bnav-ico">${ICO.navRes}</span><span>Natijalar</span></button>
    <button type="button" class="bnav-item ${tab==="profile"?"active":""}" onclick="profile()"><span class="bnav-ico">${ICO.navProf}</span><span>Sahifam</span></button>
    <button type="button" class="bnav-item ${tab==="wallet"?"active":""}" onclick="wallet()"><span class="bnav-ico">${ICO.navWallet}</span><span>Jamg‘arma</span></button>
  </div>`;
  document.body.appendChild(nav);
}

function showModal({icon=ICO.info,tone="",title,message,confirmText="Tushunarli",cancelText="",confirmClass="btn-primary",cancelClass="btn-secondary",actionsClass="",onConfirm=null,onCancel=null}){
  closeModal();
  const wrap=document.createElement("div");
  wrap.id="tarix-modal";
  wrap.className="modal-backdrop";
  wrap.innerHTML=`<div class="modal-card" role="dialog" aria-modal="true">
    <div class="modal-ico ${tone}">${icon}</div>
    <h3 class="modal-title">${esc(title)}</h3>
    <p class="modal-msg">${esc(message)}</p>
    <div class="modal-actions${actionsClass?" "+actionsClass:""}">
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
const APK_RELEASE_URL="https://raw.githubusercontent.com/Sanjarbek7364/tarix-testlari/main/www/apk-release.json";
const APK_RELEASE_KEY_ID="tarix-ota-p256-20261212";
const APK_RELEASE_PUBLIC_KEY={kty:"EC",crv:"P-256",x:"D1I1c2eDTyK3KA6NMabnje_HZihaI-aGybnW4MuPHho",y:"sB2wD6kTnv0VDlxbveHnCc1fA8EP4_gdDAepfJ3nXWg"};
let activeApkUpdater=null;
function nativeApkUpdater(){
  const cap=window.Capacitor;
  if(!cap?.isNativePlatform?.()||!cap.isPluginAvailable?.("TarixApkUpdater"))return null;
  return cap.Plugins?.TarixApkUpdater||cap.registerPlugin?.("TarixApkUpdater")||null;
}
async function fetchVerifiedApkRelease(){
  if(!window.crypto?.subtle)throw new Error("Yangilanish imzosini tekshirib bo‘lmadi.");
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
  try{
    const response=await fetch(APK_RELEASE_URL+"?t="+Date.now(),{cache:"no-store",redirect:"error",signal:controller.signal});
    if(!response.ok)throw new Error("APK yangilanishini tekshirib bo‘lmadi. Internetni tekshirib qayta urining.");
    const text=await response.text();
    if(text.length>65536)throw new Error("Yangilanish ma’lumoti noto‘g‘ri.");
    const envelope=JSON.parse(text);
    const decode=value=>{
      if(typeof value!=="string"||!value.length||!/^[A-Za-z0-9_-]+$/.test(value))throw new Error("Yangilanish imzosi noto‘g‘ri.");
      const raw=atob(value.replace(/-/g,"+").replace(/_/g,"/")+"=".repeat((4-value.length%4)%4));
      if(btoa(raw).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"")!==value)throw new Error("Yangilanish imzosi noto‘g‘ri.");
      return Uint8Array.from(raw,c=>c.charCodeAt(0));
    };
    if(!envelope||Array.isArray(envelope)||Object.keys(envelope).length!==4||envelope.algorithm!=="ECDSA-P256-SHA256"||envelope.keyId!==APK_RELEASE_KEY_ID||typeof envelope.payload!=="string"||envelope.payload.length>65536||typeof envelope.signature!=="string"||envelope.signature.length!==86)throw new Error("APK yangilanishi tasdiqlanmadi.");
    const payload=decode(envelope.payload),signature=decode(envelope.signature);
    if(signature.length!==64)throw new Error("APK yangilanishi tasdiqlanmadi.");
    const key=await crypto.subtle.importKey("jwk",APK_RELEASE_PUBLIC_KEY,{name:"ECDSA",namedCurve:"P-256"},false,["verify"]);
    if(!await crypto.subtle.verify({name:"ECDSA",hash:"SHA-256"},key,signature,payload))throw new Error("APK yangilanishi tasdiqlanmadi.");
    const release=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(payload));
    const keys=["format","kind","keyId","packageName","channel","versionName","versionCode","bytes","sha256","url","minSdk","notes"];
    if(!release||Array.isArray(release)||Object.keys(release).length!==keys.length||!keys.every(k=>Object.hasOwn(release,k))||release.format!==1||release.kind!=="android-apk"||release.keyId!==APK_RELEASE_KEY_ID||release.packageName!=="uz.tarix.test.preview"||release.channel!=="preview"||
      !Number.isSafeInteger(release.versionCode)||release.versionCode<4||release.versionCode>2147483647||typeof release.versionName!=="string"||release.versionName.length>64||!/^[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9][A-Za-z0-9.-]{0,31})?$/.test(release.versionName)||
      !Number.isSafeInteger(release.bytes)||release.bytes<1||release.bytes>100*1024*1024||typeof release.sha256!=="string"||!/^[a-f0-9]{64}$/.test(release.sha256)||
      !Number.isSafeInteger(release.minSdk)||release.minSdk<26||release.minSdk>100||typeof release.notes!=="string"||release.notes.length>4000||
      typeof release.url!=="string"||release.url.length>1000||!/^https:\/\/raw\.githubusercontent\.com\/Sanjarbek7364\/tarix-testlari\/[a-f0-9]{40}\/releases\/apk\/[1-9][0-9]*\/[A-Za-z0-9][A-Za-z0-9._-]{0,160}\.apk$/.test(release.url))throw new Error("APK yangilanishi ushbu ilovaga mos emas.");
    const pathCode=release.url.match(/\/releases\/apk\/([1-9][0-9]*)\//)?.[1];
    if(pathCode!==String(release.versionCode))throw new Error("APK manzili versiyaga mos emas.");
    return Object.freeze(release);
  }catch(e){if(e.name==="AbortError")throw new Error("Yangilanish serveri javob bermadi. Qayta urinib ko‘ring.");throw e}
  finally{clearTimeout(timer)}
}
async function cancelApkUpdate(){
  if(activeApkUpdater)await activeApkUpdater.cancel().catch(()=>{});
}
async function allowApkUpdates(btnId,msgId){
  const plugin=nativeApkUpdater();if(!plugin||updating)return;
  const button=document.getElementById(btnId),message=document.getElementById(msgId);
  updating=true;if(button)button.disabled=true;
  let allowed=false;
  try{
    const result=await plugin.requestInstallPermission();allowed=result?.allowed===true;
    if(!allowed&&message){message.textContent="Yangilashga ruxsat berilmadi. Qayta urinish uchun «Yangilash»ni bosing.";message.className="upd-msg"}
  }catch(e){if(message){message.textContent=e.message||"Ruxsat sozlamasini ochib bo‘lmadi.";message.className="upd-msg err"}}
  finally{updating=false;if(button)button.disabled=false}
  if(allowed)await checkUpdate(btnId,msgId);
}
async function checkUpdate(btnId,msgId){
  if(updating)return;
  const btn=document.getElementById(btnId),msg=document.getElementById(msgId);
  updating=true;if(btn)btn.disabled=true;
  const setMsg=(txt,cls)=>{if(msg){msg.textContent=txt;msg.className="upd-msg"+(cls?" "+cls:"")}};
  const setBtn=(html)=>{if(btn)btn.innerHTML=html};
  let listener=null,permissionPrompt=null;
  try{
    setMsg("Yangilanish tekshirilmoqda…");
    const plugin=nativeApkUpdater();
    if(plugin){
      const available=await plugin.checkStatus();
      if(available.status==="available"){
        activeApkUpdater=plugin;
        if(typeof plugin.addListener==="function")listener=await plugin.addListener("updateProgress",event=>{
          const percentage=Number.isFinite(event?.percent)?Math.max(0,Math.min(100,Math.floor(event.percent))):0;
          const phase=event?.phase==="verifying"?"Fayl tekshirilmoqda…":"APK yuklanmoqda: "+percentage+"%";
          setBtn(`${ICO.refresh}<span>${esc(phase)}</span>`);
          if(msg){msg.innerHTML=`${esc(phase)} <button type="button" class="mini-btn" onclick="cancelApkUpdate()">Bekor qilish</button>`;msg.className="upd-msg"}
        });
        const result=await plugin.downloadAndInstall();
        if(result.status==="permissionRequired"){
          setMsg("Android yangilanish o‘rnatishga ruxsat so‘raydi. Ruxsatdan so‘ng shu oynaga qayting.");
          permissionPrompt={title:"Ilovani yangilashga ruxsat",message:"Android sozlamasida shu ilovaga yangilanish o‘rnatishga ruxsat bering. Keyin orqaga qayting — APK yuklanadi, tekshiriladi va o‘rnatish oynasi ochiladi.",confirmText:"Ruxsat berish",cancelText:"Keyinroq",onConfirm:()=>allowApkUpdates(btnId,msgId)};
          return;
        }
        if(result.status==="installerOpened"){
          setMsg("Android o‘rnatish oynasi ochildi. Yangilashni o‘sha oynada tasdiqlang. Natijalar saqlanib qoladi.","ok");
          return;
        }
        if(result.status!=="current")throw new Error("APK o‘rnatish oynasini ochib bo‘lmadi.");
      }else if(available.status!=="current")throw new Error("Yangilanish holatini aniqlab bo‘lmadi.");
    }else if(window.Capacitor?.isNativePlatform?.()){
      // APK code3 has no download bridge. This signed bootstrap is deliberately
      // kept inside app.js so code3 can receive it through its existing WebOTA.
      const release=await fetchVerifiedApkRelease();
      setMsg("v"+release.versionName+" APK yuklash oynasi ochilmoqda. Fayl yuklangach, uni ochib Androidda yangilashni tasdiqlang.","ok");
      window.location.href=release.url;
      return;
    }
    if(!window.TARIX_UPDATER)throw new Error("Yangilash xizmati ochilmadi. Ilovani qayta oching.");
    const res=await window.TARIX_UPDATER.update(txt=>setBtn(`${ICO.refresh} <span>${esc(txt)}</span>`));
    if(res.updated){
      setBtn(`${ICO.check} <span>Yangilandi!</span>`);
      setMsg("v"+res.version+" yuklandi"+(res.notes?" ("+res.notes+")":"")+". Ilova qayta ochilmoqda...","ok");
      setTimeout(()=>location.reload(),900);
    }else setMsg("Sizda eng so‘nggi versiya ("+verLabel()+") o‘rnatilgan.","ok");
  }catch(err){
    setMsg(err&&err.message?err.message:"Yangilashda xatolik yuz berdi.",/cancelled/i.test(err?.code||"")?"":"err");
  }finally{
    if(listener&&typeof listener.remove==="function"){try{await listener.remove()}catch(e){}}
    activeApkUpdater=null;updating=false;if(btn){btn.disabled=false;setBtn(`${ICO.refresh} <span>Yangilash (${verLabel()})</span>`)}
    if(permissionPrompt)showModal(permissionPrompt);
  }
}

// ===== KIRISH / ILOVA PROFILI =====
function safeLearning(input={}){
  const results={};
  for(const [key,value] of Object.entries(input.results||{}).slice(0,2000)){
    if(!/^[A-Za-z0-9_-]{1,100}$/.test(key)||["__proto__","constructor","prototype"].includes(key))continue;
    const match=String(value).match(/^(\d{1,6})\/(\d{1,6})$/);
    if(match&&Number(match[2])>0&&Number(match[1])<=Number(match[2]))results[key]=match[1]+"/"+match[2];
  }
  const count=x=>Number.isSafeInteger(Number(x))&&Number(x)>=0&&Number(x)<=1000000000?Number(x):0;
  const answered=count(input.stats?.answered),right=Math.min(answered,count(input.stats?.right));
  const unlocked=[...new Set([6,...(Array.isArray(input.unlocked)?input.unlocked:[])])].filter(v=>Number.isInteger(v)&&v>=6&&v<=11||typeof v==="string"&&/^(sp-|mix-)[A-Za-z0-9_-]{1,80}$/.test(v)).slice(0,1000);
  const amount=Number(input.practiceTokens??input.tokens??0);
  return {practiceTokens:Number.isSafeInteger(amount)&&Math.abs(amount)<=1000000000?amount:0,results,unlocked,stats:{tests:count(input.stats?.tests),right,answered}};
}
function mergeLearning(first,second){
  const a=safeLearning(first),b=safeLearning(second),results={...a.results};
  for(const [key,value] of Object.entries(b.results)){
    const [right,total]=value.split("/").map(Number),old=results[key]?.split("/").map(Number);
    if(!old||right*old[1]>old[0]*total)results[key]=value;
  }
  return {results,unlocked:[...new Set([...a.unlocked,...b.unlocked])],stats:{tests:Math.max(a.stats.tests,b.stats.tests),right:Math.max(a.stats.right,b.stats.right),answered:Math.max(a.stats.answered,b.stats.answered)}};
}
async function initializeIdentity(){
  if(!window.TarixAuth||!window.TarixCloud)return;
  try{
    AUTH_CONFIGURATION=await window.TarixAuth.getConfiguration(CONFIG.firebase);
    const enabled=AUTH_CONFIGURATION.configured===true&&AUTH_CONFIGURATION.projectId===CONFIG.firebase?.projectId;
    window.TarixAuth.configure({enabled,projectId:CONFIG.firebase?.projectId||"",firebase:CONFIG.firebase,adminEmails:CONFIG.payment?.adminEmails||[]});
    window.TarixCloud.configure({enabled,projectId:CONFIG.firebase?.projectId||"",apiKey:CONFIG.firebase?.apiKey||"",auth:window.TarixAuth});
    if(!enabled)return;
    const generation=authGeneration,sequence=navSeq;
    const session=await window.TarixAuth.restore();
    if(!session||generation!==authGeneration)return;
    if(S.user&&normEmail(S.user.email)!==session.email){await window.TarixAuth.signOut();return}
    await adoptGoogleSession(session,generation);
    if(generation===authGeneration&&sequence===navSeq){navTab==="profile"?profile(profTab):home()}
  }catch(e){CLOUD_STATUS="error";CLOUD_ERROR=e.message||"Google hisobini tiklab bo‘lmadi.";repaintSyncStatus()}
}
async function adoptGoogleSession(session,generation){
  CLOUD_READY_UID="";cloudWriteQueued=false;
  if(cloudWriteTask)await cloudWriteTask;
  if(generation!==authGeneration||window.TarixAuth?.getSession()?.uid!==session.uid)return;
  syncLocalProfile();
  const email=normEmail(session.email),existing=PROFILES[email]||null;
  const prior=existing?safeLearning(existing):safeLearning({tokens:CONFIG.startTokens??10});
  const legacy=Boolean(existing&&existing.schemaVersion!==2);
  S=Object.assign(defaultState(),prior,{tokens:legacy?0:prior.practiceTokens,updatedAt:existing?.updatedAt||0,
    appliedPurchasedCredits:legacy?0:(existing?.appliedPurchasedCredits||0),legacyClaim:existing?.legacyClaim||null});
  delete S.practiceTokens;
  if(legacy)S.legacyClaim={claimedTokens:prior.practiceTokens,claimedProPlus:existing.plan==="pro_plus",source:"previous-local-profile"};
  S.user={uid:session.uid,id:existing?.id||makeId(email),email,name:existing?.name||session.displayName||"Foydalanuvchi",
    handle:existing?.handle||makeHandle(existing?.name||session.displayName),role:existing?.role||"Tarix o‘quvchisi",
    avatar:safeAvatarSrc(existing?.avatar),joinedYear:existing?.joinedYear||new Date().getFullYear(),passHash:existing?.passHash||"",plan:"standard"};
  CLOUD_READY_UID="";walletSnapshot=null;migrationSnapshot=null;CLOUD_STATUS="loading";CLOUD_ERROR="";
  persistLocal();repaintSyncStatus();
  try{
    const [remote,progress,wallet,migration]=await Promise.all([
      window.TarixCloud.getProfile(),window.TarixCloud.getProgress(),window.TarixCloud.getWallet(),window.TarixCloud.getMigration()
    ]);
    if(generation!==authGeneration||!accountStillCurrent(session.uid,email))return;
    if(!remote){
      const old=await window.TarixCloud.getLegacyProfile();
      if(generation!==authGeneration||!accountStillCurrent(session.uid,email))return;
      if(old){
        Object.assign(S,mergeLearning(S,old));
        if(!S.legacyClaim)S.legacyClaim={claimedTokens:old.claimedTokens||0,claimedProPlus:old.claimedProPlus===true,source:"previous-cloud-profile"};
        if(!existing){S.tokens=0;S.user.name=old.name||S.user.name;S.user.handle=old.handle||S.user.handle;S.user.avatar=safeAvatarSrc(old.avatar)}
      }
    }else if(!existing||(remote.updatedAt||0)>(existing.updatedAt||0)){
      Object.assign(S.user,{name:remote.name,handle:remote.handle,avatar:safeAvatarSrc(remote.avatar),joinedYear:remote.joinedYear});
    }
    let net=S.tokens-S.appliedPurchasedCredits;
    if(progress){
      if(!existing||legacy||(progress.updatedAt||0)>(existing.updatedAt||0))net=safeLearning(progress).practiceTokens;
      Object.assign(S,mergeLearning(S,progress));
      S.updatedAt=Math.max(S.updatedAt,progress.updatedAt||0);
    }
    if(wallet.uid!==session.uid||!Number.isSafeInteger(wallet.purchasedCredits)||wallet.purchasedCredits<0)throw new Error("Token hisobini tekshirib bo‘lmadi.");
    S.tokens=net+wallet.purchasedCredits;S.appliedPurchasedCredits=wallet.purchasedCredits;
    walletSnapshot=wallet;migrationSnapshot=migration;CLOUD_READY_UID=session.uid;
    persistLocal();await cloudPushProfile();
  }catch(e){
    if(generation!==authGeneration||!accountStillCurrent(session.uid,email))return;
    CLOUD_STATUS="error";CLOUD_ERROR=e.message||"Bulutga ulanib bo‘lmadi. Profil qurilmada saqlangan.";persistLocal();repaintSyncStatus();
  }
}
async function connectGoogle(button){
  if(button){button.disabled=true;button.textContent="Google hisobi ochilmoqda…"}
  const sequence=navSeq;
  try{
    if(identitySetupTask)await identitySetupTask;
    if(!AUTH_CONFIGURATION.configured||AUTH_CONFIGURATION.projectId!==CONFIG.firebase?.projectId)throw new Error("Google orqali kirish hali sozlanmagan. Qurilmadagi profil bilan mashq qilishingiz mumkin.");
    const generation=++authGeneration;
    CLOUD_READY_UID="";walletSnapshot=null;ADMIN_USERS_CACHE=null;
    const session=await window.TarixAuth.signIn();
    if(generation!==authGeneration)return;
    await adoptGoogleSession(session,generation);
    if(generation===authGeneration&&sequence===navSeq){
      if(navTab==="results")resultsOverview();
      else if(navTab==="profile")profile("account");
      else home();
    }
  }catch(e){
    const target=document.getElementById("auth-err");
    if(target)target.textContent=e.message;else showModal({title:"Google hisobiga kirish",message:e.message||"Hisobga kirib bo‘lmadi."});
  }finally{if(button){button.disabled=false;button.textContent="Google orqali kirish"}}
}
async function retryCloudConnection(button){
  if(!verifiedSession()){connectGoogle(button);return}
  if(button){button.disabled=true;button.textContent="Sinxronlanmoqda…"}
  const generation=authGeneration,sequence=navSeq,session=verifiedSession();
  await adoptGoogleSession(session,generation);
  if(generation===authGeneration&&sequence===navSeq){
    if(navTab==="results")resultsOverview();
    else profile("account");
  }
}

let installPrompt=null;
window.addEventListener("beforeinstallprompt",event=>{
  event.preventDefault();
  installPrompt=event;
});
window.addEventListener("appinstalled",()=>{
  installPrompt=null;
  document.getElementById("desktop-install")?.remove();
});

function desktopInstallButton(){
  if(window.Capacitor?.isNativePlatform?.()||!window.matchMedia||
    window.matchMedia("(display-mode: standalone)").matches||
    !window.matchMedia("(any-pointer: fine)").matches)return "";
  return `<button type="button" id="desktop-install" class="btn btn-secondary" onclick="installDesktop()">Kompyuterga o‘rnatish</button>`;
}

async function installDesktop(){
  const prompt=installPrompt;
  installPrompt=null;
  if(prompt){
    try{await prompt.prompt();return}catch(e){}
  }
  showModal({
    title:"Kompyuterga o‘rnatish",
    message:"Sahifani Chrome yoki Edge’da oching. Manzil satridagi o‘rnatish belgisini bosing. Belgini ko‘rmasangiz, brauzer menyusidan «Ilovani o‘rnatish» bandini tanlang."
  });
}
function backupPayload(){
  if(!S.user)throw new Error("Avval profilingizga kiring.");
  const learning=safeLearning({...S,practiceTokens:S.schemaVersion===2?S.tokens-S.appliedPurchasedCredits:0});
  return {format:"tarix-testlari-backup",version:2,exportedAt:new Date().toISOString(),
    profile:{email:normEmail(S.user.email),name:S.user.name,handle:S.user.handle,avatar:safeAvatarSrc(S.user.avatar),joinedYear:S.user.joinedYear},
    learning,legacyClaim:S.legacyClaim||(S.schemaVersion!==2?{claimedTokens:S.tokens,claimedProPlus:S.user.plan==="pro_plus",source:"backup"}:null)};
}
async function exportBackup(){
  try{
    const content=JSON.stringify(backupPayload(),null,2);
    const cap=window.Capacitor;
    if(cap?.isNativePlatform?.()&&cap.isPluginAvailable?.("TarixBackup")){
      const plugin=cap.Plugins?.TarixBackup||cap.registerPlugin?.("TarixBackup");
      await plugin.saveBackup({contents:content});
      profile("account","Zaxira fayli saqlandi.");return;
    }
    const blob=new Blob([content],{type:"application/json"});
    const file=typeof File==="function"?new File([blob],"Tarix-testlari-zaxira.json",{type:"application/json"}):null;
    if(file&&navigator.canShare?.({files:[file]})&&navigator.share){await navigator.share({files:[file],title:"Tarix testlari zaxirasi"});return}
    const link=document.createElement("a"),url=URL.createObjectURL(blob);
    link.href=url;link.download="Tarix-testlari-zaxira.json";document.body.appendChild(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }catch(e){if(e.name!=="AbortError"&&e.code!=="backup/cancelled")showModal({title:"Zaxira saqlanmadi",message:e.message||"Faylni saqlab bo‘lmadi."})}
}
function importBackupData(data){
  if(!S.user||!data||data.format!=="tarix-testlari-backup"||data.version!==2||normEmail(data.profile?.email)!==normEmail(S.user.email))throw new Error("Zaxira fayli joriy profilingizga tegishli emas.");
  const learning=safeLearning(data.learning);
  Object.assign(S,mergeLearning(S,learning));
  // Import merges learning history. It never changes current token balances,
  // paid entitlements, credentials, account identity or server review status.
  if(!S.legacyClaim&&data.legacyClaim&&typeof data.legacyClaim==="object"){
    const amount=Number(data.legacyClaim.claimedTokens);
    if(Number.isSafeInteger(amount)&&Math.abs(amount)<=1000000000)S.legacyClaim={claimedTokens:amount,claimedProPlus:data.legacyClaim.claimedProPlus===true,source:"imported-backup"};
  }
  save();
}
function openBackupTextImport(){
  if(!S.user){auth();return}
  closeModal();
  const wrap=document.createElement("div");wrap.id="tarix-modal";wrap.className="modal-backdrop";
  wrap.innerHTML=`<div class="modal-card left" role="dialog" aria-modal="true"><h3 class="modal-title">Avvalgi natijalarni tiklash</h3><p class="modal-msg">Eski ilovada nusxalangan zaxira matnini shu yerga joylang. Joriy profilingizning emaili avvalgi profilingiz bilan bir xil bo‘lishi kerak.</p><textarea id="backup-paste" class="field-input" rows="7" maxlength="3000000" placeholder="Zaxira matni"></textarea><div id="backup-paste-error" class="field-err"></div><div class="modal-actions"><button class="btn btn-secondary" data-act="cancel">Bekor qilish</button><button class="btn btn-primary" data-act="import">Natijalarni tiklash</button></div></div>`;
  wrap.addEventListener("click",event=>{
    const action=event.target?.closest("[data-act]")?.getAttribute("data-act");
    if(event.target===wrap||action==="cancel"){closeModal();return}
    if(action!=="import")return;
    try{
      const value=document.getElementById("backup-paste")?.value||"";
      if(value.length>3000000)throw new Error("Zaxira matni juda katta.");
      importBackupData(JSON.parse(value));closeModal();profile("account","Avvalgi test natijalari va ochilgan bo‘limlar tiklandi.");
    }catch(e){const target=document.getElementById("backup-paste-error");if(target)target.textContent=e.message||"Zaxira matni noto‘g‘ri."}
  });
  document.body.appendChild(wrap);
}
async function importBackup(input){
  const file=input?.files?.[0];if(!file)return;
  try{
    if(file.size>3000000)throw new Error("Zaxira fayli juda katta.");
    const data=JSON.parse(await file.text());importBackupData(data);
    profile("account","Natijalar va ochilgan bo‘limlar zaxiradan tiklandi.");
  }catch(e){showModal({title:"Zaxira tiklanmadi",message:e.message||"Fayl formati noto‘g‘ri."})}
  finally{if(input)input.value=""}
}
async function requestLegacyMigration(button){
  try{
    const cloud=requireCloud(),session=verifiedSession(),email=normEmail(S.user.email);
    if(!S.legacyClaim)throw new Error("Avvalgi profil ma’lumoti topilmadi.");
    if(button){button.disabled=true;button.textContent="Yuborilmoqda…"}
    const request=await cloud.requestMigration({...S.legacyClaim,note:"Avvalgi profilni ko‘chirish. Manba: "+S.legacyClaim.source});
    if(!accountStillCurrent(session.uid,email))return;
    migrationSnapshot=request;profile("account","Avvalgi token va PRO+ ma’lumotlari tekshirishga yuborildi.");
  }catch(e){showModal({title:"So‘rov yuborilmadi",message:e.message});if(button)button.disabled=false}
}

function auth(prefillName=""){
  clearTimers();closeModal();setNav("");
  app.innerHTML=`<div class="welcome"><div class="welcome-card">
    <div class="welcome-ico">${ICO.book}</div>
    <span class="welcome-tag">Tarix testlari</span>
    <h1 class="welcome-title">Profilga kirish</h1>
    <p class="auth-sub">Tarix bilimlaringizni sinang. Davom etish uchun profilingizga kiring.</p>
    <div class="field">
      <label class="field-label" for="auth-name">Ism yoki taxallus</label>
      <input id="auth-name" class="field-input" type="text" autocomplete="nickname" maxlength="32" placeholder="Ismingiz yoki taxallusingiz" value="${esc(prefillName)}">
      <div id="auth-err" class="field-err"></div>
    </div>
    <button type="button" class="btn-google" onclick="connectGoogle(this)">${ICO.google}<span>Google orqali kirish</span></button>
    <button type="button" class="btn btn-secondary" style="margin-top:10px" onclick="openGoogleSheet()">${ICO.navProf}<span>Qurilmadagi profil bilan davom etish</span></button>
    ${desktopInstallButton()}
    <div class="auth-hint">Yangi foydalanuvchiga boshlang‘ich <b>+${CONFIG.startTokens??10} token</b> beriladi. Google hisob bilan natijalar bulutga saqlanadi. Qurilma profili internet bo‘lmaganda ham ishlaydi.</div>
    <button id="upd-w" class="upd-link" onclick="checkUpdate('upd-w','upd-w-msg')">${ICO.refresh}<span>Yangilash (${verLabel()})</span></button>
    <div id="upd-w-msg" class="upd-msg" role="status" aria-live="polite"></div>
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
    <div class="modal-g-head">${ICO.navProf}<h3 class="modal-title">Qurilmadagi profil</h3></div>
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
      <div class="auth-hint">Bu faqat shu qurilmadagi profil uchun parol. Google hisobingiz parolini kiritmang.</div>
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
  const existing=PROFILES[email]||null;
  if(existing?.uid&&!existing.passHash)return "Bu profil Google hisobiga bog‘langan. Google orqali kiring.";
  if(existing&&existing.passHash&&existing.passHash!==passHash){
    return "Parol noto‘g‘ri. Qayta urinib ko‘ring.";
  }
  authGeneration++;
  CLOUD_READY_UID="";walletSnapshot=null;migrationSnapshot=null;ADMIN_USERS_CACHE=null;
  CLOUD_STATUS="local";CLOUD_ERROR="";cloudWriteQueued=false;
  if(window.TarixAuth)await window.TarixAuth.signOut().catch(()=>{});
  const hasLegacyGuest=!Object.keys(PROFILES).length&&(S.tokens>0||Object.keys(S.results).length>0);

  if(existing){
    S.schemaVersion=existing.schemaVersion===2?2:1;
    S.tokens=Number.isSafeInteger(existing.tokens)?existing.tokens:0;
    S.appliedPurchasedCredits=existing.appliedPurchasedCredits||0;
    S.legacyClaim=existing.legacyClaim||null;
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
      plan:existing.plan==="pro_plus"?"pro_plus":"standard",
      passHash:existing.passHash||passHash,
      joinedYear:existing.joinedYear||new Date().getFullYear()
    };
  }else{
    const startTok=CONFIG.startTokens??10;
    const guestTokens=hasLegacyGuest?Math.max(S.tokens,startTok):startTok;
    const guestUnlocked=hasLegacyGuest?S.unlocked:[6];
    const guestResults=hasLegacyGuest?S.results:{};
    const guestStats=hasLegacyGuest?S.stats:{tests:0,right:0,answered:0};
    S.schemaVersion=2;S.appliedPurchasedCredits=0;S.legacyClaim=null;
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
      plan:"standard",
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
    message:"Natijalar shu qurilmada saqlanadi. Google hisobingiz yoki qurilma profilingiz bilan qayta kirishingiz mumkin.",
    cancelText:"Bekor qilish",
    confirmText:"Chiqish",
    confirmClass:"btn-danger",
    onConfirm:async()=>{
      syncLocalProfile();
      const generation=++authGeneration;CLOUD_READY_UID="";walletSnapshot=null;migrationSnapshot=null;ADMIN_USERS_CACHE=null;cloudWriteQueued=false;
      CLOUD_STATUS="local";CLOUD_ERROR="";
      if(window.TarixAuth)await window.TarixAuth.signOut().catch(()=>{});
      if(generation!==authGeneration)return;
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
  return `<div class="bar">${back?`<button class="back" onclick="${back}">${ICO.back}<span>Orqaga</span></button>`:"<h1>Tarix testlari</h1>"}${right}</div>`;
}

function home(){
  if(!S.user){auth();return}
  clearTimers();closeModal();setNav("home");
  reconcileApprovedOrders();
  const pendingLocal=isAdmin()?loadLocalOrders().filter(o=>o.status==="pending").length:0;
  const cachedUsers=isAdmin()?(ADMIN_USERS_CACHE||[]):[];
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

  app.innerHTML=bar()+adminBanner+`<div class="card-list">${specialCard}${cards}</div>`+
    `<div class="upd-box"><button id="upd-h" class="btn upd-btn" onclick="checkUpdate('upd-h','upd-h-msg')">${ICO.refresh}<span>Yangilash (${verLabel()})</span></button><div id="upd-h-msg" class="upd-msg"></div></div>`+
    `<div class="note"><span class="note-ico">${ICO.info}</span><span>6-sinfda Qadimgi dunyo tarixi, 7–11-sinflarda O‘zbekiston tarixi, Jahon tarixi va Aralash quiz mavjud. Faqat 6-sinf bepul; to‘g‘ri javob +${CONFIG.rightTokens}, xato javob -${CONFIG.wrongTokens} token.</span></div>`;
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
  const mySeq=navSeq,email=normEmail(S.user.email),generation=authGeneration;
  const orders=await getOrders();
  const added=await syncPurchasedCredits();
  if(mySeq!==navSeq||generation!==authGeneration||!S.user||normEmail(S.user.email)!==email)return;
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
    if(mySeq!==navSeq||generation!==authGeneration||!S.user||normEmail(S.user.email)!==email||!isAdmin())return;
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

  const blocks=spCards+grCards;
  const body=blocks?`<div class="card-list">${blocks}</div>`:`<div class="empty-box">Hozircha ochiq mavzular yo‘q. 6-sinf bepul (savollar tez orada), 7–11-sinflar hamda Maxsus bo‘limni token bilan ochishingiz mumkin.<button class="btn btn-primary" onclick="wallet()">Jamg‘armaga o‘tish</button></div>`;
  app.innerHTML=bar("home()")+`<h2>Ochiq mavzular</h2><p class="section-sub">Hozircha yechish uchun tayyor mavzular</p>${body}`;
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
  src=safeAvatarSrc(src);
  if(!src)return;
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
  if(!S.user){auth();return}
  if(!cloudReady()){
    clearTimers();closeModal();setNav("wallet");
    app.innerHTML=bar("home()")+`<h2>Jamg‘arma</h2><div class="empty-box"><p>To‘lovlar va sotib olingan tokenlar Google hisobingizga biriktiriladi.</p><p>${esc(syncStatusText())}</p><button class="btn btn-primary" onclick="retryCloudConnection(this)">${verifiedSession()?"Bulutga qayta ulanish":"Google orqali kirish"}</button><button class="btn btn-secondary" style="margin-top:10px" onclick="home()">Mashqlarni davom ettirish</button></div>`;
    return;
  }
  clearTimers();closeModal();setNav("wallet");
  const mySeq=navSeq,email=normEmail(S.user.email);
  const allOrders=await getOrders();
  if(mySeq!==navSeq||!S.user||normEmail(S.user.email)!==email)return;
  const added=await syncPurchasedCredits();
  if(mySeq!==navSeq||!S.user||normEmail(S.user.email)!==email)return;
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
        <div class="ord-title">${esc(o.tokens)} ta token · ${Number(o.sum||0).toLocaleString("ru-RU")} so‘m</div>
        <div class="ord-meta">${esc(fmtDate(o.createdAt))}${o.note?" · "+esc(o.note):""}${o.status==="rejected"&&o.rejectReason?`<br><span style="color:var(--error)">Sabab: ${esc(o.rejectReason)}</span>`:""}</div>
      </div>
      <span class="ord-status ${esc(o.status)}">${o.deliveryState==="unsent"?"Yuborilmadi":statusLbl(o.status)}</span>
    </div>
    ${safeAvatarSrc(o.receipt)?`<img class="ord-thumb" src="${safeAvatarSrc(o.receipt)}" alt="Chek" onclick="previewReceiptImg(this.src)">`:""}
    ${o.deliveryState==="unsent"?`<button type="button" class="mini-btn" data-order-id="${esc(o.id)}" onclick="retryOrderUpload(this.dataset.orderId,this)">Qayta yuborish</button>`:""}
  </div>`).join("")
  :`<div class="empty-box" style="padding:16px">Hozircha yuborilgan cheklar yo‘q. Yuqoridagi paketlardan birini tanlab to‘lov chekini yuboring.</div>`;

  app.innerHTML=bar("home()")+
    `<h2>Jamg‘arma</h2><p class="section-sub">Karta orqali to‘lov va chek yuborish</p>`+
    (notice?`<div class="wallet-msg">${esc(notice)}</div>`:"")+
    (ORDER_SYNC_ERROR||CLOUD_STATUS==="error"?`<div class="wallet-msg" role="status">${esc(ORDER_SYNC_ERROR||CLOUD_ERROR)}</div>`:"")+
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
  if(!S.user){auth();return}
  try{requireCloud()}catch(e){showModal({title:"Google hisobini ulang",message:e.message});return}
  const owner={...S.user},mySeq=navSeq;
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

  let compressed="",submission=null,sending=false,receiptRevision=0;
  wrap.addEventListener("click",async e=>{
    if(e.target&&e.target.id==="m-copy"){copyCardNumber(e.target);return}
    const act=e.target&&e.target.closest("[data-act]")?.getAttribute("data-act");
    if(e.target===wrap||act==="cancel"){closeModal();return}
    if(e.target&&e.target.id==="rcpt-send"){
      if(sending)return;
      const err=document.getElementById("rcpt-err");
      if(!S.user||normEmail(S.user.email)!==normEmail(owner.email)){closeModal();return}
      if(!compressed){if(err)err.textContent="Iltimos, avval to‘lov cheki rasmini tanlang.";return}
      const pIdx=Number(document.getElementById("rcpt-pack")?.value||0);
      const pack=packs[pIdx]||packs[0];
      const note=(document.getElementById("rcpt-note")?.value||"").trim();
      const btn=document.getElementById("rcpt-send");
      sending=true;
      if(btn){btn.disabled=true;btn.textContent="Yuborilmoqda..."}
      const ord=submission||{
        id:"ord_"+Date.now()+"_"+Math.random().toString(36).slice(2,6),
        email:normEmail(owner.email),
        userName:owner.name,
        userHandle:owner.handle,
        userId:owner.id,
        packId:pack.id,
        tokens:pack.tokens,
        sum:pack.sum,
        packLabel:pack.label,
        note,
        receipt:compressed,
        status:"pending",
        rejectReason:"",
        createdAt:Date.now(),
        reviewedAt:0,
        reviewedBy:"",
        deliveryState:"unsent"
      };
      submission=ord;
      for(const id of ["rcpt-pack","rcpt-note","rcpt-file"]){const input=document.getElementById(id);if(input)input.disabled=true}
      const savedLocally=upsertLocalOrder(ord);
      try{
        await cloudPushOrder(ord);
        ord.deliveryState="sent";
        upsertLocalOrder(ord);
        if(mySeq===navSeq&&S.user&&normEmail(S.user.email)===normEmail(owner.email)&&document.getElementById("tarix-modal")===wrap){
          closeModal();
          wallet("Chekingiz adminga yuborildi! Tasdiqlangandan so‘ng tokenlar hisobingizga qo‘shiladi.");
        }
      }catch(error){
        if(err)err.textContent="Chek yuborilmadi. Internetni tekshirib, «Qayta yuborish»ni bosing. "+(savedLocally?"Chek shu qurilmada saqlandi.":"Qurilma xotirasiga ham saqlanmadi. Ushbu oynani yopmay, qayta urinib ko‘ring.");
        if(btn){btn.disabled=false;btn.textContent="Qayta yuborish"}
      }finally{sending=false}
    }
  });
  document.body.appendChild(wrap);
  const fileInp=document.getElementById("rcpt-file");
  if(fileInp)fileInp.addEventListener("change",async ev=>{
    if(sending||submission)return;
    const f=ev.target.files&&ev.target.files[0];
    const err=document.getElementById("rcpt-err"),prev=document.getElementById("rcpt-prev"),lbl=document.getElementById("rcpt-file-lbl");
    if(!f)return;
    const revision=++receiptRevision;
    compressed="";
    if(prev){prev.removeAttribute("src");prev.style.display="none"}
    if(err)err.textContent="";
    if(lbl)lbl.textContent="⏳ Rasm tayyorlanmoqda...";
    try{
      const prepared=await compressReceipt(f);
      if(revision!==receiptRevision)return;
      compressed=prepared;
      if(prev){prev.src=compressed;prev.style.display="block"}
      if(lbl)lbl.textContent="✅ "+f.name;
    }catch(ex){
      if(revision!==receiptRevision)return;
      compressed="";
      if(err)err.textContent=ex.message||"Rasmni yuklab bo‘lmadi.";
      if(lbl)lbl.textContent="📷 Chek rasmini tanlang";
    }
  });
}

async function retryOrderUpload(id,button){
  if(!S.user||!validOrderId(id))return;
  const email=normEmail(S.user.email),mySeq=navSeq;
  const ord=loadLocalOrders().find(o=>o.id===id&&normEmail(o.email)===email&&o.status==="pending"&&o.deliveryState==="unsent");
  if(!ord)return;
  if(button){button.disabled=true;button.textContent="Yuborilmoqda..."}
  try{
    await cloudPushOrder(ord);
    ord.deliveryState="sent";
    upsertLocalOrder(ord);
    if(mySeq===navSeq&&S.user&&normEmail(S.user.email)===email)wallet("Chekingiz adminga yuborildi. Javob shu yerda ko‘rinadi.");
  }catch(error){
    if(button){button.disabled=false;button.textContent="Yuborilmadi — qayta urinish"}
  }
}

async function adminPayments(tab="pending"){
  if(!S.user||!isAdmin()){home();return}
  clearTimers();closeModal();setNav("wallet");
  const mySeq=navSeq,email=normEmail(S.user.email);
  const all=await getOrders();
  if(mySeq!==navSeq||!S.user||normEmail(S.user.email)!==email||!isAdmin())return;
  const counts={
    pending:all.filter(o=>o.status==="pending").length,
    approved:all.filter(o=>o.status==="approved").length,
    rejected:all.filter(o=>o.status==="rejected").length,
    all:all.length
  };
  const filtered=tab==="all"?all:all.filter(o=>o.status===tab);
  const hasCloud=cloudReady();
  const statusLbl=s=>s==="approved"?"Tasdiqlandi":s==="rejected"?"Rad etildi":"Kutilmoqda";

  const cardsHtml=filtered.length?filtered.map(o=>`<div class="ord-card">
    <div class="ord-head">
      <div>
        <div class="ord-title">${esc(o.userName||"Foydalanuvchi")} (@${esc(o.userHandle||"user")})</div>
        <div class="ord-meta">
          ${esc(o.email)} · ID: ${esc(o.userId||"-")}<br>
          <b>${esc(o.tokens)} ta token</b> (${Number(o.sum||0).toLocaleString("ru-RU")} so‘m) · ${esc(fmtDate(o.createdAt))}
          ${o.note?`<br>Izoh: ${esc(o.note)}`:""}
          ${o.status==="rejected"&&o.rejectReason?`<br><span style="color:var(--error)">Rad etish sababi: ${esc(o.rejectReason)}</span>`:""}
        </div>
      </div>
      <span class="ord-status ${esc(o.status)}">${statusLbl(o.status)}</span>
    </div>
    ${safeAvatarSrc(o.receipt)?`<img class="ord-thumb" src="${safeAvatarSrc(o.receipt)}" alt="Chek" onclick="previewReceiptImg(this.src)">`:""}
    ${o.status==="pending"&&o.deliveryState!=="unsent"?`<div class="ord-actions">
      <button type="button" class="btn btn-primary" style="margin-top:0;padding:10px" data-order-id="${esc(o.id)}" onclick="reviewOrder(this.dataset.orderId,'approved')">✅ Tasdiqlash (+${esc(o.tokens)})</button>
      <button type="button" class="btn btn-danger" style="margin-top:0;padding:10px" data-order-id="${esc(o.id)}" onclick="reviewOrder(this.dataset.orderId,'rejected')">❌ Rad etish</button>
    </div>`:""}
  </div>`).join("")
  :`<div class="empty-box" style="padding:18px">Bu bo‘limda hozircha cheklar yo‘q.</div>`;

  app.innerHTML=bar("wallet()")+
    `<h2>🛡 Admin paneli</h2>`+
    `<p class="section-sub">Foydalanuvchilar yuborgan to‘lov cheklarini tekshirish</p>`+
    (ORDER_SYNC_ERROR?`<div class="wallet-msg" role="status">${esc(ORDER_SYNC_ERROR)}</div>`:"")+
    `<div class="adm-switch">
      <button type="button" class="adm-switch-btn" onclick="adminUsers()">👥 Foydalanuvchilar</button>
      <button type="button" class="adm-switch-btn active" onclick="adminPayments('${esc(tab)}')">🧾 To‘lov cheklari (${counts.pending})</button>
    </div>`+
    (!hasCloud?`<div class="note" style="margin-top:0;margin-bottom:12px"><span class="note-ico">${ICO.info}</span><span>Serverga ulanish tugallanmagan. Hisob bo‘limidan qayta ulang.</span></div>`:"")+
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
  if(!isAdmin())return `<div class="empty-box">Administrator hisobiga qayta kiring.</div>`;
  const now=Date.now();
  const q=String(query||"").trim().toLowerCase();
  let list=users||[];
  if(filter==="today")list=list.filter(u=>u.updatedAt&&(now-u.updatedAt)<=86400000);
  else if(filter==="pro")list=list.filter(u=>u.plan==="pro_plus");
  else if(filter==="tested")list=list.filter(u=>u.tests>0);
  if(q)list=list.filter(u=>String(u.name||"").toLowerCase().includes(q)||String(u.email||"").toLowerCase().includes(q)||String(u.handle||"").toLowerCase().includes(q)||String(u.id).includes(q));
  const adminSet=new Set((CONFIG.payment?.adminEmails||[]).map(normEmail));

  if(!list.length){
    return `<div class="empty-box" style="padding:18px">Mos keluvchi foydalanuvchi topilmadi.</div>`;
  }
  return `<div class="adm-user-list">`+list.map(u=>{
    const isLive=u.updatedAt&&(now-u.updatedAt)<=900000;
    const isAdm=adminSet.has(u.email);
    const pro=u.plan==="pro_plus";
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
  const mySeq=navSeq,session=verifiedSession(),email=normEmail(S.user.email),generation=authGeneration;
  const hasCloud=cloudReady();

  const draw=(users,loading)=>{
    if(generation!==authGeneration||!accountStillCurrent(session.uid,email)||!isAdmin())return;
    const now=Date.now();
    const list=users||[];
    const onlineCnt=list.filter(u=>u.updatedAt&&(now-u.updatedAt)<=900000).length;
    const todayCnt=list.filter(u=>u.updatedAt&&(now-u.updatedAt)<=86400000).length;
    const weekCnt=list.filter(u=>u.updatedAt&&(now-u.updatedAt)<=604800000).length;
    const totalTests=list.reduce((s,u)=>s+u.tests,0);
    const proCnt=list.filter(u=>u.plan==="pro_plus").length;
    const testedCnt=list.filter(u=>u.tests>0).length;

    app.innerHTML=bar("home()")+
      `<h2>🛡 Admin paneli</h2>`+
      `<p class="section-sub">Ilovadan foydalanayotganlar soni va faolligi</p>`+
      `<div class="adm-switch">
        <button type="button" class="adm-switch-btn active" onclick="adminUsers('${esc(filter)}')">👥 Foydalanuvchilar (${list.length})</button>
        <button type="button" class="adm-switch-btn" onclick="adminPayments('pending')">🧾 To‘lov cheklari</button>
      </div>`+
      (!hasCloud?`<div class="note" style="margin-top:0;margin-bottom:12px"><span class="note-ico">${ICO.info}</span><span>Serverga ulanish tugallanmagan. Hisob bo‘limidan qayta ulang.</span></div>`:"")+
      `<div class="prof-stats">
        <div class="pstat">
          <div class="pstat-label">Jami foydalanuvchi</div>
          <div class="pstat-val"><span>👥</span><span>${loading&&!list.length?"...":list.length+" ta"}</span></div>
        </div>
        <div class="pstat">
          <div class="pstat-label">Bugun faol (24 soat)</div>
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
        if(wrap&&isAdmin()&&accountStillCurrent(session.uid,email))wrap.innerHTML=renderAdminUsersList(ADMIN_USERS_CACHE||list,filter,inp.value);
      });
    }
  };

  draw(ADMIN_USERS_CACHE||[],!ADMIN_USERS_CACHE||forceRefresh);
  const fresh=await getAllUsers();
  if(mySeq!==navSeq||generation!==authGeneration||!accountStillCurrent(session.uid,email)||!isAdmin())return;
  ADMIN_USERS_CACHE=fresh;
  query=document.getElementById("adm-user-search")?.value??query;
  draw(fresh,false);
}

const reviewingOrders=new Set();
async function reviewOrder(id,status){
  if(!isAdmin()||!validOrderId(id)||!["approved","rejected"].includes(status)||reviewingOrders.has(id))return;
  const email=normEmail(S.user.email),mySeq=navSeq;
  reviewingOrders.add(id);
  try{
    const all=await getOrders();
    if(!S.user||normEmail(S.user.email)!==email||!isAdmin()||mySeq!==navSeq)return;
    const existing=all.find(o=>o.id===id);
    if(!existing||existing.status!=="pending"||existing.deliveryState==="unsent")return;
    let reason="";
    if(status==="rejected"){
      reason=prompt("Rad etish sababini yozing (ixtiyoriy):","Chek tasdiqlanmadi");
      if(reason===null)return;
    }
    const ord=await requireCloud().reviewOrder(id,status,reason||"");
    if(!S.user||normEmail(S.user.email)!==email||!isAdmin())return;
    if(normEmail(ord.email)===email)upsertLocalOrder(ord);
    if(mySeq===navSeq&&S.user&&normEmail(S.user.email)===email&&isAdmin())await adminPayments("pending");
  }catch(error){
    if(mySeq===navSeq&&S.user&&normEmail(S.user.email)===email)showModal({title:"O‘zgarish saqlanmadi",message:"Server tasdiqlamadi. Chekning avvalgi holati saqlandi. Internetni tekshirib, qayta urinib ko‘ring."});
  }finally{reviewingOrders.delete(id)}
}

async function adminMigrations(){
  if(!isAdmin()){home();return}
  clearTimers();closeModal();setNav("profile");
  const sequence=navSeq,session=verifiedSession(),email=normEmail(S.user.email);
  app.innerHTML=bar("profile('account')")+`<h2>Avvalgi hisoblar</h2><p role="status">So‘rovlar yuklanmoqda…</p>`;
  try{
    const rows=await requireCloud().listMigrations();
    if(sequence!==navSeq||!accountStillCurrent(session.uid,email)||!isAdmin())return;
    app.innerHTML=bar("profile('account')")+`<h2>Avvalgi hisoblar</h2><p class="section-sub">Avvalgi tokenlar va PRO+ uchun foydalanuvchi yuborgan ma’lumotlarni tekshiring.</p><div class="card-list">${rows.length?rows.map(row=>`<div class="card account-card"><div class="card-title">${esc(row.email)}</div><p>So‘ralgan: ${Number(row.claimedTokens)||0} token${row.claimedProPlus?" · PRO+":""}</p><p>${esc(row.note||"")}</p><p>${row.status==="pending"?"Tekshirish kutilmoqda":row.status==="approved"?"Tasdiqlangan":"Rad etilgan"}</p>${row.status==="pending"?`<div class="btn-stack"><button class="btn btn-primary" data-uid="${esc(row.uid)}" onclick="reviewLegacyMigration(this.dataset.uid,'approved')">Tekshirib tasdiqlash</button><button class="btn btn-secondary" data-uid="${esc(row.uid)}" onclick="reviewLegacyMigration(this.dataset.uid,'rejected')">Rad etish</button></div>`:""}</div>`).join(""):"<div class='empty-box'>Hozircha ko‘chirish so‘rovlari yo‘q.</div>"}</div>`;
  }catch(e){if(sequence===navSeq)app.innerHTML=bar("profile('account')")+`<div class="empty-box">${esc(e.message)}<button class="btn btn-secondary" onclick="adminMigrations()">Qayta urinish</button></div>`}
}
const reviewingMigrations=new Set();
async function reviewLegacyMigration(uid,status){
  if(!isAdmin()||reviewingMigrations.has(uid)||!['approved','rejected'].includes(status))return;
  const session=verifiedSession(),email=normEmail(S.user.email),sequence=navSeq;
  reviewingMigrations.add(uid);
  try{
    const rows=await requireCloud().listMigrations();
    if(!accountStillCurrent(session.uid,email)||!isAdmin()||sequence!==navSeq)return;
    const row=rows.find(r=>r.uid===uid);if(!row||row.status!=="pending")return;
    let awardedCredits=0,grantedProPlus=false,reason="";
    if(status==="approved"){
      const value=prompt("Tekshirilgan token miqdori. Faqat tasdiqlangan miqdorni kiriting:",String(Math.max(0,Number(row.claimedTokens)||0)));
      if(value===null)return;
      awardedCredits=Number(value);
      if(!Number.isSafeInteger(awardedCredits)||awardedCredits<0||awardedCredits>1000000000)throw new Error("Token miqdori noto‘g‘ri.");
      if(row.claimedProPlus)grantedProPlus=window.confirm("Avvalgi PRO+ huquqini tekshirdingizmi va ko‘chirishni tasdiqlaysizmi?");
    }else{reason=prompt("Rad etish sababi:","");if(reason===null)return}
    await requireCloud().reviewMigration(uid,status,{awardedCredits,grantedProPlus,reason});
    if(accountStillCurrent(session.uid,email)&&sequence===navSeq)await adminMigrations();
  }catch(e){if(accountStillCurrent(session.uid,email))showModal({title:"So‘rov saqlanmadi",message:e.message})}
  finally{reviewingMigrations.delete(uid)}
}

function openResultEntry(key){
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

  app.innerHTML=bar("home()")+`<h2>Natijalarim</h2><p class="section-sub">${st.testsTaken} ta test · o‘rtacha ${st.avgPct}%</p>
    <div class="card account-card">
      <div class="card-title">Natijalarni sinxronlash</div>
      <p>Telefon va kompyuterda bir xil Google hisobidan foydalaning.</p>
      <p id="cloud-status" role="status" aria-live="polite">${esc(syncStatusText())}</p>
      <button type="button" class="btn btn-secondary" onclick="retryCloudConnection(this)">${verifiedSession()?"Hozir sinxronlash":"Google hisobini ulash"}</button>
    </div><div class="card-list">${list}</div>`;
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
    const hasCloud=cloudReady();
    const claim=S.legacyClaim;
    const migrationState=migrationSnapshot?.status;
    const migrationHtml=claim?`<div class="card account-card"><div class="card-title">Avvalgi profilni ko‘chirish</div><p>Saqlangan ma’lumot: ${Number(claim.claimedTokens)||0} token${claim.claimedProPlus?" va PRO+":""}. Natijalar saqlangan; avvalgi token va PRO+ hisobini admin tekshiradi.</p><p>${migrationState==="approved"?"Ko‘chirish tasdiqlangan.":migrationState==="rejected"?"Ko‘chirish rad etilgan: "+esc(migrationSnapshot.rejectReason||"Admin bilan bog‘laning."):migrationState==="pending"?"Tekshirish kutilmoqda.":"Tekshirish so‘rovini yuboring."}</p>${!migrationState?`<button class="btn btn-secondary" onclick="requestLegacyMigration(this)">Ko‘chirishga so‘rov yuborish</button>`:""}</div>`:"";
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
        <div class="card-title">Hisob va zaxira</div>
        <div class="card-meta" style="margin-top:6px">${verifiedSession()?ICO.google:ICO.navProf}<span>${esc(u.email)}</span></div>
        ${isPro?`<div class="card-meta" style="margin-top:6px"><span class="pro-badge sm">✦ PRO PLUS</span><span>Yaltiroq xalqa · Barcha sinflar ochiq</span></div>`:""}
        <div class="card-meta" style="margin-top:6px"><span id="cloud-status" role="status" aria-live="polite">${esc(syncStatusText())}</span></div>
        <button type="button" class="btn btn-secondary" style="margin-top:12px" onclick="retryCloudConnection(this)">${hasCloud?"Hisobni sinxronlash":verifiedSession()?"Bulutga qayta ulanish":"Google hisobini ulash"}</button>
      </div>
      ${migrationHtml}
      ${desktopInstallButton()}
      <div class="card account-card"><div class="card-title">Natijalar zaxirasi</div><p>Natijalar va ochilgan bo‘limlarni faylga saqlang. Sotib olingan tokenlar va PRO+ Google hisobingiz orqali tiklanadi.</p><div class="btn-stack"><button class="btn btn-secondary" onclick="exportBackup()">Zaxira faylini saqlash</button><label class="btn btn-secondary backup-import">Zaxiradan tiklash<input type="file" accept="application/json,.json" onchange="importBackup(this)"></label><button class="btn btn-secondary" onclick="openBackupTextImport()">Zaxira matnini joylash</button></div></div>
      ${isAdmin()?`<button type="button" class="btn btn-secondary" style="margin-bottom:10px" onclick="adminMigrations()">Avvalgi hisoblarni ko‘chirish</button><button type="button" class="admin-alert users" style="margin-bottom:0" onclick="adminUsers()">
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
        <div class="prof-mail-chip">${verifiedSession()?ICO.google:ICO.navProf}<span>${esc(u.email)}</span></div>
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
    return {q:item.q,o:order.map(idx=>item.o[idx]),a:order.indexOf(item.a)};
  });
}
function runQuiz(state){
  T={...state,qs:shuffleQuestionOpts(state.qs),answers:new Array(state.qs.length).fill(null)};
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
  if(!T||T.done)return;
  const unanswered=T.qs.length-T.right-T.wrong;
  showModal({
    icon:ICO.logout,
    tone:"warn",
    title:"Testni yakunlaysizmi?",
    message:unanswered>0?`${unanswered} ta savol javobsiz. Hozirgacha berilgan javoblar natijaga qo‘shiladi.`:"Natijangiz saqlanadi.",
    cancelText:"Testga qaytish",
    confirmText:"Yakunlash",
    onConfirm:finish
  });
}

function confirmExitApp(){
  showModal({
    icon:ICO.logout,
    tone:"warn",
    title:"Ilovani tark etmoqchimisiz?",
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
  if(document.getElementById("tarix-modal")){closeModal();return true}
  if(T&&!T.done){confirmFinish();return true}
  const backBtn=S.user&&document.querySelector(".bar .back");
  if(backBtn){backBtn.click();return true}
  if(S.user&&(navTab!=="home"||document.querySelector(".res-card"))){home();return true}
  confirmExitApp();
  return true;
}

function show(focusQuestion=false){
  const q=T.qs[T.n],selected=T.answers[T.n],answered=selected!==null;
  const pct=Math.round(((T.right+T.wrong)/T.qs.length)*100);
  const last=T.n===T.qs.length-1;
  app.innerHTML=`<div class="bar">
      <button class="back back-danger" onclick="confirmFinish()">${ICO.close}<span>Tugatish</span></button>
      <span id="tm-pill" class="timer ${T.left<=60?"low":""}">${ICO.clock}<span id="tm">${fmt(T.left)}</span></span>
      ${tokPill()}
    </div>
    <div class="prog-head">
      <span class="prog-label">Savol ${T.n+1} / ${T.qs.length}</span>
      <span class="prog-pct">${T.right+T.wrong} ta javob berildi</span>
    </div>
    <div class="prog"><i style="width:${pct}%"></i></div>
    <div class="q-card">
      <span class="q-eyebrow">${esc(T.label||sectionLabel(T.g))} · ${T.n+1}-savol</span>
      <p class="q" id="quiz-question" tabindex="-1">${esc(q.q)}</p>
    </div>
    <div class="opts">${q.o.map((o,k)=>{
      const correct=answered&&k===q.a,incorrect=k===selected&&k!==q.a;
      const style=correct?" ok":incorrect?" bad":"";
      const label=correct?"To‘g‘ri javob":incorrect?"Tanlangan noto‘g‘ri javob":"";
      return `<button type="button" class="opt${style}" ${answered?"disabled":`onclick="pick(${k})"`}>
        <span class="opt-key">${LETTERS[k]||k+1}</span>
        <span class="opt-txt">${esc(o)}</span>
        <span class="opt-mark" aria-hidden="true">${correct?ICO.check:incorrect?ICO.x:""}</span>
        ${label?`<span class="quiz-answer-label">${label}</span>`:""}
      </button>`;
    }).join("")}</div>
    <div class="quiz-nav">
      <button type="button" class="btn btn-secondary" onclick="moveQuiz(-1)" ${T.n===0?"disabled":""}>Oldingi savol</button>
      <button type="button" id="quiz-next" class="btn btn-primary" onclick="${last?"confirmFinish()":"moveQuiz(1)"}">${last?"Testni yakunlash":"Keyingi savol"}</button>
    </div>`;
  if(focusQuestion)document.getElementById("quiz-question")?.focus();
}

function moveQuiz(offset){
  if(!T||T.done)return;
  const next=T.n+offset;
  if(next<0||next>=T.qs.length)return;
  T.n=next;
  show(true);
}

function pick(k){
  if(!T||T.done||T.answers[T.n]!==null)return;
  const q=T.qs[T.n];
  if(!Number.isInteger(k)||k<0||k>=q.o.length)return;
  T.answers[T.n]=k;
  const ok=k===q.a;
  if(ok){T.right++;S.tokens+=CONFIG.rightTokens}else{T.wrong++;S.tokens-=CONFIG.wrongTokens}
  save();
  show();
  document.getElementById("quiz-next")?.focus();
  beep(ok);
}

function finish(){
  if(T.done)return;
  T.done=true;
  clearTimers();closeModal();setNav("home");
  const key=T.rKey||(T.g+"-"+T.i),sc=T.right+"/"+T.qs.length,delta=T.right*CONFIG.rightTokens-T.wrong*CONFIG.wrongTokens;
  const best=String(S.results[key]||"").match(/^(\d+)\/(\d+)$/);
  const bestRight=best?Number(best[1]):NaN,bestTotal=best?Number(best[2]):0;
  if(!best||bestTotal<=0||bestRight>bestTotal||T.right/T.qs.length>bestRight/bestTotal){S.results[key]=sc}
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
    </div>`;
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
S.user?home():auth();
window.__TARIX_READY__=true;
identitySetupTask=initializeIdentity();
