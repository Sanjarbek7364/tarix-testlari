// Authenticated Firestore v2 boundary. Payment authority is enforced by
// firebase/firestore.rules, including atomic order/wallet/ledger transitions.
(function (global) {
  'use strict';
  const PACKS = Object.freeze({
    starter: {tokens:50,sum:5000,label:'Boshlang‘ich paket'},
    standard: {tokens:100,sum:10000,label:'O‘quvchi tanlovi'},
    large: {tokens:300,sum:20000,label:'Katta jamg‘arma'}
  });
  const blockedKeys = new Set(['__proto__','constructor','prototype']);
  let settings = {enabled:false,projectId:'',apiKey:'',auth:null};
  let configurationGeneration = 0;
  const text = (value, max=80) => String(value == null ? '' : value).slice(0,max);
  const integer = (value, fallback=0, low=0, high=1000000000) => {
    const n=Number(value); return Number.isSafeInteger(n)&&n>=low&&n<=high?n:fallback;
  };
  const validId = id => typeof id==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(id);
  const image = (value, max=300000) => typeof value==='string'&&value.length<=max&&/^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/.test(value)?value:'';
  function error(code, message, status=0, serverCode='') {
    const e=new Error(message); e.code=code; e.status=status; e.serverCode=serverCode; return e;
  }
  function context(admin=false) {
    if(!settings.enabled||!settings.auth||!settings.projectId)throw error('cloud/disabled','Bulut xizmati hali sozlanmagan.');
    const user=settings.auth.getSession();
    if(!user||!validId(user.uid)||user.emailVerified!==true||typeof user.email!=='string'||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user.email))throw error('cloud/sign-in-required','Google hisobingizga qayta kiring.');
    if(admin&&!settings.auth.isAdmin())throw error('cloud/admin-required','Bu amal uchun administrator huquqi kerak.');
    return {uid:user.uid,email:String(user.email).toLowerCase(),admin:settings.auth.isAdmin(),generation:configurationGeneration};
  }
  function assertContext(ctx) {
    const active=settings.auth&&settings.auth.getSession();
    if(!settings.enabled||ctx.generation!==configurationGeneration||!active||active.emailVerified!==true||active.uid!==ctx.uid||String(active.email).toLowerCase()!==ctx.email) {
      throw error('cloud/session-changed','Hisob o‘zgardi. Amalni qayta bajaring.');
    }
  }
  function documentName(collection,id) {
    return 'projects/'+settings.projectId+'/databases/(default)/documents/'+collection+'/'+id;
  }
  async function request(path, options={}, ctx=context()) {
    assertContext(ctx);
    const headers=await settings.auth.getAuthHeaders();
    assertContext(ctx);
    if(!headers||!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(headers.Authorization||'')) {
      throw error('cloud/sign-in-required','Google hisobingizga qayta kiring.');
    }
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),20000);
    try {
      const url='https://firestore.googleapis.com/v1/projects/'+encodeURIComponent(settings.projectId)+'/databases/(default)/documents'+path;
      const response=await fetch(url,{method:options.method||'GET',headers:{'Content-Type':'application/json',...headers},
        ...(options.body===undefined?{}:{body:JSON.stringify(options.body)}),cache:'no-store',signal:controller.signal});
      assertContext(ctx);
      if(response.status===404&&options.missing)return null;
      let data;try{data=await response.json();}catch(e){data=null;}
      assertContext(ctx);
      if(!response.ok)throw error('cloud/request-failed',response.status===401||response.status===403
        ?'Server ruxsat bermadi. Google hisobingizni va xizmat sozlamalarini tekshiring.'
        :'Server so‘rovni qabul qilmadi. Qayta urinib ko‘ring.',response.status,data&&data.error&&data.error.status||'');
      if(data===null)throw error('cloud/invalid-response','Server javobini o‘qib bo‘lmadi.');
      return data;
    }catch(e){
      if(e.name==='AbortError')throw error('cloud/timeout','Serverdan javob kelmadi. Internetni tekshirib, qayta urinib ko‘ring.');
      throw e;
    }finally{clearTimeout(timer);}
  }
  function encode(value) {
    if(value===null)return {nullValue:null};
    if(typeof value==='boolean')return {booleanValue:value};
    if(typeof value==='string')return {stringValue:value};
    if(typeof value==='number'&&Number.isSafeInteger(value))return {integerValue:String(value)};
    if(Array.isArray(value))return {arrayValue:{values:value.map(encode)}};
    if(value&&typeof value==='object')return {mapValue:{fields:fields(value)}};
    throw error('cloud/invalid-data','Ma’lumot formati noto‘g‘ri.');
  }
  function fields(data) {
    const result={};
    for(const [key,value] of Object.entries(data)){if(!blockedKeys.has(key))result[key]=encode(value);}
    return result;
  }
  function decode(value) {
    if('stringValue' in value)return value.stringValue;
    if('integerValue' in value)return Number(value.integerValue);
    if('doubleValue' in value)return Number(value.doubleValue);
    if('booleanValue' in value)return value.booleanValue;
    if('nullValue' in value)return null;
    if('timestampValue' in value)return Date.parse(value.timestampValue);
    if('arrayValue' in value)return (value.arrayValue.values||[]).map(decode);
    if('mapValue' in value)return decodeFields(value.mapValue.fields||{});
    return null;
  }
  function decodeFields(data) {
    const result={};
    for(const [key,value] of Object.entries(data)){if(!blockedKeys.has(key)&&value&&typeof value==='object')result[key]=decode(value);}
    return result;
  }
  async function record(collection,id,ctx) {
    const raw=await request('/'+collection+'/'+encodeURIComponent(id),{missing:true},ctx);
    return raw?{data:decodeFields(raw.fields||{}),revision:raw.updateTime,raw}:null;
  }
  function write(collection,id,data,{mask,revision,create=false,timestamps=[]}={}) {
    const w={update:{name:documentName(collection,id),fields:fields(data)}};
    if(mask)w.updateMask={fieldPaths:mask};
    if(revision)w.currentDocument={updateTime:revision};
    else if(create)w.currentDocument={exists:false};
    if(timestamps.length)w.updateTransforms=timestamps.map(fieldPath=>({fieldPath,setToServerValue:'REQUEST_TIME'}));
    return w;
  }
  const commit=(writes,ctx)=>request(':commit',{method:'POST',body:{writes}},ctx);
  async function collectionRecords(collection,ctx) {
    const documents=[];let token='';const seen=new Set();
    do {
      const response=await request('/'+collection+'?pageSize=100'+(token?'&pageToken='+encodeURIComponent(token):''),{},ctx);
      documents.push(...(response.documents||[]));
      token=response.nextPageToken||'';
      if(token&&seen.has(token))throw error('cloud/pagination','Ro‘yxatni to‘liq yuklab bo‘lmadi.');
      seen.add(token);
    }while(token);
    return documents.map(d=>decodeFields(d.fields||{}));
  }
  function normalizeProfile(p,ctx) {
    const name=text(p.name||p.displayName||'Foydalanuvchi');
    return {uid:ctx.uid,email:ctx.email,name,
      handle:text(p.handle||name.toLowerCase().replace(/[^a-z0-9_]+/g,'_').replace(/^_+|_+$/g,'')||'foydalanuvchi',24),
      avatar:image(p.avatar),joinedYear:integer(p.joinedYear,new Date().getFullYear(),1900,2100)};
  }
  function normalizeProgress(p={}) {
    const results={};
    for(const [key,value] of Object.entries(p.results||{}).slice(0,2000)){
      if(blockedKeys.has(key)||!/^[A-Za-z0-9_-]{1,100}$/.test(key))continue;
      const match=String(value).match(/^(\d{1,6})\/(\d{1,6})$/);
      if(match&&Number(match[2])>0&&Number(match[1])<=Number(match[2]))results[key]=match[1]+'/'+match[2];
    }
    const answered=integer(p.stats&&p.stats.answered),right=Math.min(answered,integer(p.stats&&p.stats.right));
    const unlocked=[...new Set([6,...(Array.isArray(p.unlocked)?p.unlocked:[])])]
      .filter(v=>Number.isInteger(v)&&v>=6&&v<=11||typeof v==='string'&&/^(sp-|mix-)[A-Za-z0-9_-]{1,80}$/.test(v)).slice(0,1000);
    return {practiceTokens:integer(p.practiceTokens,0,-1000000000),results,unlocked,
      stats:{tests:integer(p.stats&&p.stats.tests,0,0,10000000),right,answered}};
  }
  async function getProfile() {
    const ctx=context(),p=await record('profiles_v2',ctx.uid,ctx);
    return p?{...normalizeProfile(p.data,ctx),updatedAt:p.data.updatedAt||0}:null;
  }
  async function saveProfile(profile) {
    const ctx=context(),data=normalizeProfile(profile,ctx);
    if(!/^[a-z0-9_]{1,24}$/.test(data.handle))throw error('cloud/invalid-handle','Taxallusda faqat lotin harflari, raqamlar va _ ishlating.');
    await commit([write('profiles_v2',ctx.uid,data,{timestamps:['updatedAt']})],ctx);
    return data;
  }
  async function getProgress() {
    const ctx=context(),p=await record('progress_v2',ctx.uid,ctx);
    return p?{uid:ctx.uid,email:ctx.email,...normalizeProgress(p.data),updatedAt:p.data.updatedAt||0}:null;
  }
  async function saveProgress(progress,merge) {
    const ctx=context();
    const collection='progress_v2';
    for(let attempt=0;;attempt++){
      const current=merge?await record(collection,ctx.uid,ctx):null;
      const learning=current?{...progress,...merge(progress,current.data)}:progress;
      const data={uid:ctx.uid,email:ctx.email,...normalizeProgress(learning)};
      const precondition=merge?{revision:current?.revision,create:!current}:{};
      try{
        await commit([write(collection,ctx.uid,data,{...precondition,timestamps:['updatedAt']})],ctx);
        return data;
      }catch(e){
        if(!merge||attempt>=3||!isConflict(e))throw e;
      }
    }
  }
  const normalizeWallet=(p,ctx)=>({uid:ctx.uid,email:ctx.email,purchasedCredits:integer(p&&p.purchasedCredits),
    proPlus:!!(p&&p.proPlus===true),lastEventId:text(p&&p.lastEventId,150),updatedAt:integer(p&&p.updatedAt,0,0,Number.MAX_SAFE_INTEGER)});
  async function getWallet() {
    const ctx=context(),r=await record('wallets_v2',ctx.uid,ctx);
    return normalizeWallet(r&&r.data,ctx);
  }
  function normalizeOrder(data) {
    return {id:text(data.id,128),uid:text(data.uid,128),email:text(data.email,254),packId:text(data.packId,20),
      tokens:integer(data.tokens),sum:integer(data.sum),packLabel:text(data.packLabel),userName:text(data.userName),
      userHandle:text(data.userHandle,24),userId:text(data.userId,128),receipt:image(data.receipt,750000),note:text(data.note,500),
      status:['pending','approved','rejected'].includes(data.status)?data.status:'pending',createdAt:integer(data.createdAt,0,0,Number.MAX_SAFE_INTEGER),
      reviewedAt:integer(data.reviewedAt,0,0,Number.MAX_SAFE_INTEGER),reviewedBy:text(data.reviewedBy,254),rejectReason:text(data.rejectReason,500),deliveryState:'sent'};
  }
  async function submitOrder(input) {
    const ctx=context();
    if(!validId(input.id))throw error('cloud/invalid-order','Chek raqami noto‘g‘ri.');
    const packId=input.packId||Object.keys(PACKS).find(k=>PACKS[k].tokens===input.tokens&&PACKS[k].sum===input.sum);
    const pack=PACKS[packId],receipt=image(input.receipt,750000);
    if(!pack||!receipt)throw error('cloud/invalid-order','To‘lov paketi yoki chek rasmi noto‘g‘ri.');
    const data={id:input.id,uid:ctx.uid,email:ctx.email,packId,tokens:pack.tokens,sum:pack.sum,packLabel:pack.label,
      userName:text(input.userName),userHandle:text(input.userHandle,24),userId:text(input.userId||ctx.uid,128),receipt,
      note:text(input.note,500),status:'pending',reviewedAt:null,reviewedBy:'',rejectReason:''};
    try{await commit([write('orders_v2',input.id,data,{create:true,timestamps:['createdAt']})],ctx);}
    catch(e){if(!isConflict(e))throw e;
      const existing=await record('orders_v2',input.id,ctx);
      if(!existing||['uid','email','packId','tokens','sum','receipt','note'].some(k=>existing.data[k]!==data[k]))throw error('cloud/duplicate-order','Bu raqam boshqa chekda ishlatilgan.');
      return normalizeOrder(existing.data);
    }
    const saved=await record('orders_v2',input.id,ctx);
    if(!saved)throw error('cloud/unconfirmed','Chek holatini tasdiqlab bo‘lmadi. Shu chekni qayta tekshiring.');
    return normalizeOrder(saved.data);
  }
  async function listOrders() {
    const ctx=context();let rows=[];
    if(ctx.admin)rows=await collectionRecords('orders_v2',ctx);
    else {
      let cursor=null;const seen=new Set();
      do {
        const structuredQuery={from:[{collectionId:'orders_v2'}],where:{fieldFilter:{field:{fieldPath:'uid'},op:'EQUAL',value:{stringValue:ctx.uid}}},
          orderBy:[{field:{fieldPath:'createdAt'},direction:'DESCENDING'},{field:{fieldPath:'__name__'},direction:'DESCENDING'}],limit:100};
        if(cursor)structuredQuery.startAt={values:[cursor.fields.createdAt,{referenceValue:cursor.name}],before:false};
        const response=await request(':runQuery',{method:'POST',body:{structuredQuery}},ctx);
        const docs=response.filter(item=>item.document).map(item=>item.document);
        rows.push(...docs.map(d=>decodeFields(d.fields||{})));
        cursor=docs.length===100?docs[docs.length-1]:null;
        if(cursor&&seen.has(cursor.name))throw error('cloud/pagination','Ro‘yxatni to‘liq yuklab bo‘lmadi.');
        if(cursor)seen.add(cursor.name);
      }while(cursor);
    }
    return rows.filter(o=>ctx.admin||o.uid===ctx.uid).map(normalizeOrder).sort((a,b)=>b.createdAt-a.createdAt);
  }
  function isConflict(e) {
    return e.status===409||e.status===412||e.status===400&&['FAILED_PRECONDITION','ABORTED','ALREADY_EXISTS'].includes(e.serverCode);
  }
  async function review(kind,id,status,options={}) {
    if(!validId(id)||!['approved','rejected'].includes(status))throw error('cloud/invalid-review','Tekshiruv ma’lumoti noto‘g‘ri.');
    const ctx=context(true),collection=kind==='order'?'orders_v2':'migration_requests_v2';
    for(let attempt=0;attempt<3;attempt++){
      const source=await record(collection,id,ctx);
      if(!source)throw error('cloud/not-found','So‘rov topilmadi.');
      if(source.data.status!=='pending'){
        if(source.data.status===status)return kind==='order'?normalizeOrder(source.data):source.data;
        throw error('cloud/already-reviewed','Bu so‘rov allaqachon ko‘rib chiqilgan.');
      }
      const change={status,reviewedBy:ctx.email,rejectReason:status==='rejected'?text(options.reason,500):''};
      if(kind==='migration'){
        const value=Number(options.awardedCredits||0);
        if(!Number.isSafeInteger(value)||value<0||value>1000000000)throw error('cloud/invalid-amount','Token miqdori noto‘g‘ri.');
        change.awardedCredits=status==='approved'?value:0;change.grantedProPlus=status==='approved'&&options.grantedProPlus===true;
      }
      const writes=[write(collection,id,change,{mask:Object.keys(change),revision:source.revision,timestamps:['reviewedAt']})];
      if(status==='approved'){
        const uid=source.data.uid,email=source.data.email;
        if(!validId(uid))throw error('cloud/invalid-order','Hisob ma’lumoti noto‘g‘ri.');
        if(kind==='order'&&(!PACKS[source.data.packId]||PACKS[source.data.packId].tokens!==source.data.tokens||PACKS[source.data.packId].sum!==source.data.sum))throw error('cloud/invalid-amount','Paket miqdori mos kelmadi.');
        const credits=kind==='order'?source.data.tokens:change.awardedCredits,proPlus=kind==='migration'&&change.grantedProPlus;
        const wallet=await record('wallets_v2',uid,ctx),old=normalizeWallet(wallet&&wallet.data,{uid,email});
        if(old.purchasedCredits+credits>1000000000)throw error('cloud/invalid-amount','Hisob limiti oshib ketdi.');
        const eventId=kind+'_'+id;
        writes.push(write('ledger_v2',eventId,{eventId,kind,referenceId:id,uid,email,credits,proPlus,reviewedBy:ctx.email},{create:true,timestamps:['createdAt']}));
        writes.push(write('wallets_v2',uid,{uid,email,purchasedCredits:old.purchasedCredits+credits,proPlus:old.proPlus||proPlus,lastEventId:eventId},
          {revision:wallet&&wallet.revision,create:!wallet,timestamps:['updatedAt']}));
      }
      try{await commit(writes,ctx);}
      catch(e){if(isConflict(e)&&attempt<2)continue;throw e;}
      const saved=await record(collection,id,ctx);
      if(!saved)throw error('cloud/unconfirmed','Yakuniy holatni tasdiqlab bo‘lmadi. Ro‘yxatni yangilang.');
      return kind==='order'?normalizeOrder(saved.data):saved.data;
    }
    throw error('cloud/conflict','So‘rov bir vaqtda o‘zgardi. Ro‘yxatni yangilang.');
  }
  async function listUsers() {
    const ctx=context(true),profiles=await collectionRecords('profiles_v2',ctx),progress=await collectionRecords('progress_v2',ctx),wallets=await collectionRecords('wallets_v2',ctx);
    const progressMap=new Map(progress.map(p=>[p.uid,p])),walletMap=new Map(wallets.map(p=>[p.uid,p]));
    return profiles.map(p=>{
      const identity={uid:p.uid,email:p.email},learning=normalizeProgress(progressMap.get(p.uid)||{}),wallet=normalizeWallet(walletMap.get(p.uid),identity);
      return {...normalizeProfile(p,identity),id:p.uid,role:'Tarix o‘quvchisi',...learning,tests:learning.stats.tests,right:learning.stats.right,
        answered:learning.stats.answered,unlockedCount:learning.unlocked.length,tokens:learning.practiceTokens+wallet.purchasedCredits,
        purchasedCredits:wallet.purchasedCredits,plan:wallet.proPlus?'pro_plus':'standard',updatedAt:p.updatedAt||0};
    }).sort((a,b)=>b.updatedAt-a.updatedAt);
  }
  async function getLegacyProfile() {
    const ctx=context(),legacy=await record('profiles',ctx.email,ctx);
    if(!legacy||typeof legacy.data.json!=='string')return null;
    let data;try{data=JSON.parse(legacy.data.json);}catch(e){return null;}
    if(!data||typeof data!=='object'||String(data.email||'').trim().toLowerCase()!==ctx.email)return null;
    return {...normalizeProfile(data,ctx),...normalizeProgress({...data,practiceTokens:0}),
      claimedTokens:integer(data.tokens,0,-1000000000),claimedProPlus:data.plan==='pro_plus',legacy:true};
  }
  async function getMigration(){const ctx=context(),r=await record('migration_requests_v2',ctx.uid,ctx);return r?r.data:null;}
  async function requestMigration(input) {
    const ctx=context(),data={uid:ctx.uid,email:ctx.email,claimedTokens:integer(input.claimedTokens,0,-1000000000),
      claimedProPlus:input.claimedProPlus===true,note:text(input.note,2000),status:'pending',reviewedAt:null,reviewedBy:'',awardedCredits:0,grantedProPlus:false,rejectReason:''};
    try{await commit([write('migration_requests_v2',ctx.uid,data,{create:true,timestamps:['createdAt']})],ctx);}
    catch(e){if(!isConflict(e))throw e;}
    const saved=await record('migration_requests_v2',ctx.uid,ctx);
    if(!saved)throw error('cloud/unconfirmed','Ko‘chirish so‘rovini tasdiqlab bo‘lmadi. Qayta tekshiring.');
    return saved.data;
  }
  global.TarixCloud=Object.freeze({
    configure(options={}) {
      configurationGeneration++;
      const next={enabled:options.enabled===true,projectId:text(options.projectId,60),apiKey:text(options.apiKey,100),auth:options.auth||global.TarixAuth};
      settings={enabled:false,projectId:'',apiKey:'',auth:null};
      if(next.enabled&&!/^[a-z][a-z0-9-]{4,59}$/.test(next.projectId))throw error('cloud/config','Firebase loyihasi noto‘g‘ri.');
      settings=next;
    },
    isEnabled:()=>settings.enabled,getProfile,saveProfile,getProgress,saveProgress,getWallet,listOrders,submitOrder,
    reviewOrder:(id,status,reason='')=>review('order',id,status,{reason}),listUsers,getLegacyProfile,getMigration,requestMigration,
    listMigrations:()=>collectionRecords('migration_requests_v2',context(true)),
    reviewMigration:(uid,status,options={})=>review('migration',uid,status,options)
  });
})(window);
