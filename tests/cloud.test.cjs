const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source=fs.readFileSync(path.join(__dirname,'../www/cloud.js'),'utf8');
const uid='learner-1',email='learner@example.com',adminEmail='sanjarbek7364@gmail.com';
const created='2026-12-11T12:00:00.000Z',revision='2026-12-11T12:01:00.123456Z';
const plain=value=>JSON.parse(JSON.stringify(value));
function val(value,key=''){
  if(value===null)return {nullValue:null};
  if(typeof value==='boolean')return {booleanValue:value};
  if(typeof value==='number')return {integerValue:String(value)};
  if(typeof value==='string')return /^(createdAt|updatedAt|reviewedAt)$/.test(key)?{timestampValue:value}:{stringValue:value};
  if(Array.isArray(value))return {arrayValue:{values:value.map(item=>val(item))}};
  return {mapValue:{fields:fields(value)}};
}
function fields(value){return Object.fromEntries(Object.entries(value).map(([key,v])=>[key,val(v,key)]));}
function document(collection,id,data,updateTime=revision){return {name:`projects/tarix-testlari/databases/(default)/documents/${collection}/${id}`,fields:fields(data),updateTime};}
const order=(changes={})=>({id:'receipt-1',uid,email,packId:'starter',tokens:50,sum:5000,packLabel:'Starter',userName:'Learner',userHandle:'learner',userId:uid,
  receipt:'data:image/png;base64,YQ==',note:'',status:'pending',createdAt:created,reviewedAt:null,reviewedBy:'',rejectReason:'',...changes});
const migration=(changes={})=>({uid,email,claimedTokens:200,claimedProPlus:true,note:'Old account',status:'pending',createdAt:created,reviewedAt:null,reviewedBy:'',awardedCredits:0,grantedProPlus:false,rejectReason:'',...changes});
const response=(body={},status=200)=>({status,ok:status>=200&&status<300,json:async()=>body});
const missing=()=>response({error:{status:'NOT_FOUND'}},404);
const conflict=()=>response({error:{status:'FAILED_PRECONDITION'}},400);
function create({admin=false,enabled=true}={}){
  const state={user:{uid:admin?'admin-1':uid,email:admin?adminEmail:email,emailVerified:true},admin,token:'Bearer header.payload.signature'},calls=[],queue=[];
  let handler;
  const auth={getSession:()=>state.user,isAdmin:()=>state.admin,getAuthHeaders:async()=>({Authorization:state.token})};
  const window={TarixAuth:auth};
  const fetch=async(url,options)=>{
    const call={url,options,body:options.body?JSON.parse(options.body):undefined};calls.push(call);
    if(handler)return handler(call);
    if(!queue.length)throw new Error('Unexpected request '+url);
    const next=queue.shift();if(next instanceof Error)throw next;return typeof next==='function'?next(call):next;
  };
  vm.runInNewContext(source,{window,fetch,AbortController,setTimeout,clearTimeout,Date,console},{filename:'cloud.js'});
  const cloud=window.TarixCloud;
  cloud.configure({enabled,projectId:'tarix-testlari',auth});
  return {cloud,auth,state,calls,queue,setHandler:fn=>{handler=fn;}};
}
const commitCalls=calls=>calls.filter(c=>c.url.endsWith(':commit'));

test('disabled cloud, invalid configuration and missing verified identity never issue requests',async()=>{
  const {cloud,calls,state}=create({enabled:false});
  await assert.rejects(cloud.getWallet(),{code:'cloud/disabled'});
  assert.throws(()=>cloud.configure({enabled:true,projectId:'bad/path'}),{code:'cloud/config'});
  assert.equal(cloud.isEnabled(),false);
  cloud.configure({enabled:true,projectId:'tarix-testlari'});
  state.user.emailVerified=false;
  await assert.rejects(cloud.getProfile(),{code:'cloud/sign-in-required'});
  state.user=null;
  await assert.rejects(cloud.getProfile(),{code:'cloud/sign-in-required'});
  assert.equal(calls.length,0);
});

test('Firestore requests require the native Firebase Bearer token and fail closed on permission errors',async()=>{
  const {cloud,state,calls,queue}=create();
  state.token='Bearer invalid\r\nX-Injected: true';
  await assert.rejects(cloud.getWallet(),{code:'cloud/sign-in-required'});assert.equal(calls.length,0);
  state.token='Bearer header.payload.signature';
  queue.push(response({error:{status:'PERMISSION_DENIED'}},403));
  await assert.rejects(cloud.getWallet(),{status:403,code:'cloud/request-failed'});
  assert.equal(calls[0].options.headers.Authorization,state.token);
  assert.equal(calls[0].options.cache,'no-store');
});

test('results from a previous account cannot be applied after account switch or cloud reconfiguration',async()=>{
  for(const transition of ['account','configuration']){
    const {cloud,state,setHandler}=create();
    setHandler(async()=>{
      if(transition==='account')state.user={uid:'other',email:'other@example.com',emailVerified:true};
      else cloud.configure({enabled:false});
      return documentResponse('wallets_v2',uid,{uid,email,purchasedCredits:999,proPlus:true});
    });
    await assert.rejects(cloud.getWallet(),{code:'cloud/session-changed'});
  }
});
function documentResponse(collection,id,data,rev){return response(document(collection,id,data,rev));}

test('a missing wallet is empty but a failed fetch is never converted into a confirmed empty wallet',async()=>{
  const {cloud,queue}=create();queue.push(missing());
  assert.deepEqual(plain(await cloud.getWallet()),{uid,email,purchasedCredits:0,proPlus:false,lastEventId:'',updatedAt:0});
  queue.push(new Error('offline'));
  await assert.rejects(cloud.getWallet(),/offline/);
});

test('profile writes bind verified identity and discard caller-supplied roles and entitlements',async()=>{
  const {cloud,queue,calls}=create();queue.push(response());
  const saved=await cloud.saveProfile({uid:'spoof',email:adminEmail,name:'Learner',handle:'learner',joinedYear:2026,avatar:'javascript:evil',plan:'pro_plus',admin:true,tokens:5000});
  assert.equal(saved.uid,uid);assert.equal(saved.email,email);
  const write=commitCalls(calls)[0].body.writes[0];
  assert.equal(write.update.name.endsWith('/profiles_v2/'+uid),true);
  assert.deepEqual(Object.keys(write.update.fields).sort(),['avatar','email','handle','joinedYear','name','uid']);
  assert.deepEqual(write.updateTransforms,[{fieldPath:'updatedAt',setToServerValue:'REQUEST_TIME'}]);
  assert.equal(write.update.fields.avatar.stringValue,'');
});

test('progress persists signed net practice tokens while stripping unsafe or malformed learning entries',async()=>{
  const {cloud,queue,calls}=create();queue.push(response());
  const results=JSON.parse('{"6-0":"8/10","6-1":"20/10","<img>":"1/1","__proto__":"1/1","empty":"0/0"}');
  const saved=await cloud.saveProgress({practiceTokens:-30,purchasedCredits:5000,proPlus:true,results,stats:{tests:1,right:50,answered:10},unlocked:[6,7,7,'sp-ancient','javascript:evil',99]});
  assert.deepEqual(plain(saved.results),{'6-0':'8/10'});assert.equal(saved.practiceTokens,-30);
  assert.deepEqual(plain(saved.stats),{tests:1,right:10,answered:10});
  assert.deepEqual(plain(saved.unlocked),[6,7,'sp-ancient']);
  const f=commitCalls(calls)[0].body.writes[0].update.fields;
  assert.equal(f.practiceTokens.integerValue,'-30');assert.equal('purchasedCredits' in f,false);assert.equal('proPlus' in f,false);
});

test('simultaneous progress writes re-read and merge other devices’ results',async()=>{
  const {cloud,queue,calls}=create();
  queue.push(missing(),conflict(),documentResponse('progress_v2',uid,{results:{'6-0':'8/10'}}),response());
  const saved=await cloud.saveProgress({results:{'6-1':'7/10'}},
    (local,remote)=>({results:{...remote.results,...local.results}}));
  assert.deepEqual(plain(saved.results),{'6-0':'8/10','6-1':'7/10'});
  const writes=commitCalls(calls).map(call=>call.body.writes[0]);
  assert.deepEqual(writes[0].currentDocument,{exists:false});
  assert.deepEqual(writes[1].currentDocument,{updateTime:revision});
});

test('receipt creation derives fixed package amounts and uses a create-only precondition',async()=>{
  const {cloud,queue,calls}=create();queue.push(response(),documentResponse('orders_v2','receipt-1',order()));
  const saved=await cloud.submitOrder({...order(),tokens:999,sum:1,uid:'spoof',email:adminEmail});
  assert.equal(saved.status,'pending');assert.equal(saved.deliveryState,'sent');
  const write=commitCalls(calls)[0].body.writes[0];
  assert.deepEqual(write.currentDocument,{exists:false});
  assert.equal(write.update.fields.uid.stringValue,uid);assert.equal(write.update.fields.email.stringValue,email);
  assert.equal(write.update.fields.tokens.integerValue,'50');assert.equal(write.update.fields.sum.integerValue,'5000');
  assert.equal(write.update.fields.status.stringValue,'pending');
  assert.deepEqual(write.updateTransforms,[{fieldPath:'createdAt',setToServerValue:'REQUEST_TIME'}]);
});

test('retrying the same receipt returns its canonical approved status without resetting or duplicating it',async()=>{
  const {cloud,queue,calls}=create();queue.push(conflict(),documentResponse('orders_v2','receipt-1',order({status:'approved',reviewedAt:created,reviewedBy:adminEmail})));
  const saved=await cloud.submitOrder(order());assert.equal(saved.status,'approved');assert.equal(commitCalls(calls).length,1);
});

test('a reused receipt ID with different evidence is rejected, and an unconfirmed create is not reported sent',async()=>{
  const first=create();first.queue.push(conflict(),documentResponse('orders_v2','receipt-1',order({note:'different payment'})));
  await assert.rejects(first.cloud.submitOrder(order()),{code:'cloud/duplicate-order'});
  const second=create();second.queue.push(response(),new Error('offline after commit'));
  await assert.rejects(second.cloud.submitOrder(order()),/offline after commit/);
  assert.equal(commitCalls(second.calls).length,1);
});

test('ordinary users cannot call admin mutations and admin approval uses one atomic source-ledger-wallet commit',async()=>{
  const ordinary=create();await assert.rejects(ordinary.cloud.reviewOrder('receipt-1','approved'),{code:'cloud/admin-required'});assert.equal(ordinary.calls.length,0);
  const {cloud,queue,calls}=create({admin:true});
  queue.push(documentResponse('orders_v2','receipt-1',order()),documentResponse('wallets_v2',uid,{uid,email,purchasedCredits:100,proPlus:true,lastEventId:'order_old',updatedAt:created},'2026-12-11T13:00:00.000Z'),
    response(),documentResponse('orders_v2','receipt-1',order({status:'approved',reviewedAt:created,reviewedBy:adminEmail})));
  assert.equal((await cloud.reviewOrder('receipt-1','approved')).status,'approved');
  const writes=commitCalls(calls)[0].body.writes;assert.equal(writes.length,3);
  assert.deepEqual(writes[0].currentDocument,{updateTime:revision});
  assert.equal(writes[0].update.name.endsWith('/orders_v2/receipt-1'),true);
  assert.deepEqual(writes[0].updateMask.fieldPaths,['status','reviewedBy','rejectReason']);
  assert.equal(writes[1].update.name.endsWith('/ledger_v2/order_receipt-1'),true);assert.deepEqual(writes[1].currentDocument,{exists:false});
  assert.equal(writes[1].update.fields.credits.integerValue,'50');assert.equal(writes[1].update.fields.proPlus.booleanValue,false);
  assert.equal(writes[2].update.fields.purchasedCredits.integerValue,'150');assert.equal(writes[2].update.fields.proPlus.booleanValue,true);
  assert.deepEqual(writes[2].currentDocument,{updateTime:'2026-12-11T13:00:00.000Z'});
});

test('already approved or rejected orders are idempotent and conflicting decisions cannot change them',async()=>{
  const {cloud,queue,calls}=create({admin:true});
  queue.push(documentResponse('orders_v2','receipt-1',order({status:'approved'})));
  assert.equal((await cloud.reviewOrder('receipt-1','approved')).status,'approved');assert.equal(commitCalls(calls).length,0);
  queue.push(documentResponse('orders_v2','receipt-1',order({status:'approved'})));
  await assert.rejects(cloud.reviewOrder('receipt-1','rejected'),{code:'cloud/already-reviewed'});
});

test('wallet precondition conflict triggers a fresh read and recalculates cumulative credits',async()=>{
  const {cloud,queue,calls}=create({admin:true});
  queue.push(documentResponse('orders_v2','receipt-1',order()),missing(),conflict(),
    documentResponse('orders_v2','receipt-1',order()),documentResponse('wallets_v2',uid,{uid,email,purchasedCredits:300,proPlus:false,updatedAt:created}),
    response(),documentResponse('orders_v2','receipt-1',order({status:'approved'})));
  await cloud.reviewOrder('receipt-1','approved');
  const commits=commitCalls(calls);assert.equal(commits.length,2);
  assert.deepEqual(commits[0].body.writes[2].currentDocument,{exists:false});
  assert.equal(commits[1].body.writes[2].update.fields.purchasedCredits.integerValue,'350');
  assert.deepEqual(commits[1].body.writes[2].currentDocument,{updateTime:revision});
});

test('a network error during approval never claims success or retries an uncertain commit blindly',async()=>{
  const {cloud,queue,calls}=create({admin:true});
  queue.push(documentResponse('orders_v2','receipt-1',order()),missing(),new Error('connection lost'));
  await assert.rejects(cloud.reviewOrder('receipt-1','approved'),/connection lost/);
  assert.equal(commitCalls(calls).length,1);
});

test('rejection writes only the final review fields and never changes a wallet',async()=>{
  const {cloud,queue,calls}=create({admin:true});queue.push(documentResponse('orders_v2','receipt-1',order()),response(),documentResponse('orders_v2','receipt-1',order({status:'rejected',rejectReason:'Not found'})));
  const result=await cloud.reviewOrder('receipt-1','rejected','Not found');assert.equal(result.status,'rejected');
  const writes=commitCalls(calls)[0].body.writes;assert.equal(writes.length,1);assert.equal(writes[0].update.fields.rejectReason.stringValue,'Not found');
});

test('user order pagination retains the UID rule constraint and starts after the last timestamp/name pair',async()=>{
  const {cloud,queue,calls}=create();
  const first=Array.from({length:100},(_,i)=>({document:document('orders_v2','id-'+i,order({id:'id-'+i}))}));
  queue.push(response(first),response([{document:document('orders_v2','last',order({id:'last'}))}]));
  const orders=await cloud.listOrders();assert.equal(orders.length,101);
  for(const call of calls){assert.equal(call.body.structuredQuery.where.fieldFilter.value.stringValue,uid);assert.equal(call.body.structuredQuery.limit,100);}
  const cursor=calls[1].body.structuredQuery.startAt;
  assert.equal(cursor.before,false);assert.deepEqual(cursor.values[0],{timestampValue:created});
  assert.equal(cursor.values[1].referenceValue.endsWith('/orders_v2/id-99'),true);
});

test('legacy import requires matching verified email, excludes secrets and returns claims without paid entitlement',async()=>{
  const {cloud,queue,calls}=create();const old={email,name:'Old name',handle:'old_name',tokens:500,plan:'pro_plus',passHash:'secret',role:'admin',results:{'6-0':'8/10'},stats:{tests:1,right:8,answered:10},unlocked:[6,7]};
  queue.push(documentResponse('profiles',email,{json:JSON.stringify(old)}));
  const result=await cloud.getLegacyProfile();assert.equal(result.claimedTokens,500);assert.equal(result.claimedProPlus,true);assert.equal(result.practiceTokens,0);
  for(const forbidden of ['passHash','password','plan','proPlus','role','admin','tokens'])assert.equal(forbidden in result,false);
  assert.deepEqual(plain(result.results),{'6-0':'8/10'});assert.equal(result.legacy,true);
  assert.equal(calls[0].url.endsWith('/profiles/'+encodeURIComponent(email)),true);
  queue.push(documentResponse('profiles',email,{json:JSON.stringify({...old,email:'other@example.com'})}));
  assert.equal(await cloud.getLegacyProfile(),null);
});

test('migration requests are create-only claims with no user-awarded credits and canonical conflict recovery',async()=>{
  const {cloud,queue,calls}=create();queue.push(response(),documentResponse('migration_requests_v2',uid,migration()));
  const result=await cloud.requestMigration({claimedTokens:200,claimedProPlus:true,note:'Old account',awardedCredits:999,grantedProPlus:true});
  assert.equal(result.status,'pending');const w=commitCalls(calls)[0].body.writes[0];
  assert.deepEqual(w.currentDocument,{exists:false});assert.equal(w.update.fields.awardedCredits.integerValue,'0');assert.equal(w.update.fields.grantedProPlus.booleanValue,false);
  queue.push(conflict(),documentResponse('migration_requests_v2',uid,migration({status:'approved',awardedCredits:150,grantedProPlus:true})));
  assert.equal((await cloud.requestMigration({claimedTokens:999})).awardedCredits,150);
});

test('admin migration approval records the reviewed grant rather than trusting claimed amounts',async()=>{
  const {cloud,queue,calls}=create({admin:true});queue.push(documentResponse('migration_requests_v2',uid,migration()),missing(),response(),documentResponse('migration_requests_v2',uid,migration({status:'approved',awardedCredits:150,grantedProPlus:true})));
  await cloud.reviewMigration(uid,'approved',{awardedCredits:150,grantedProPlus:true});
  const writes=commitCalls(calls)[0].body.writes;assert.equal(writes.length,3);
  assert.equal(writes[0].update.fields.awardedCredits.integerValue,'150');assert.equal(writes[1].update.fields.kind.stringValue,'migration');
  assert.equal(writes[1].update.fields.credits.integerValue,'150');assert.equal(writes[1].update.fields.proPlus.booleanValue,true);
  assert.equal(writes[2].update.fields.purchasedCredits.integerValue,'150');assert.equal(writes[2].update.fields.proPlus.booleanValue,true);
});

test('admin user list derives rights only from wallet and combines signed net practice with cumulative credits',async()=>{
  const {cloud,queue}=create({admin:true});
  queue.push(response({documents:[document('profiles_v2',uid,{uid,email,name:'Learner',handle:'learner',joinedYear:2026,avatar:'',updatedAt:created})]}),
    response({documents:[document('progress_v2',uid,{uid,email,practiceTokens:-30,results:{},stats:{tests:1,right:8,answered:10},unlocked:[6,7],plan:'pro_plus'})]}),
    response({documents:[document('wallets_v2',uid,{uid,email,purchasedCredits:100,proPlus:false})]}));
  const users=await cloud.listUsers();assert.equal(users.length,1);assert.equal(users[0].tokens,70);assert.equal(users[0].plan,'standard');assert.equal(users[0].purchasedCredits,100);
});
