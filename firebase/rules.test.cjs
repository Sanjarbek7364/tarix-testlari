const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing');
const { doc, collection, getDoc, getDocs, setDoc, updateDoc, deleteDoc, query, where, orderBy, writeBatch, serverTimestamp, Timestamp } = require('firebase/firestore');

let env;
const uid = 'learner-1', email = 'learner@example.com';
const adminEmail = 'sanjarbek7364@gmail.com';
const google = (mail=email, extra={}) => ({email:mail,email_verified:true,firebase:{sign_in_provider:'google.com'},...extra});
const userDb = () => env.authenticatedContext(uid,google()).firestore();
const adminDb = (mail=adminEmail) => env.authenticatedContext('admin-1',google(mail)).firestore();
const sampleProfile = () => ({uid,email,name:'Learner',handle:'learner',avatar:'',joinedYear:2026,updatedAt:serverTimestamp()});
const sampleProgress = () => ({uid,email,practiceTokens:-30,results:{'6-0':'8/10'},stats:{tests:1,right:8,answered:10},unlocked:[6,7],updatedAt:serverTimestamp()});
const sampleOrder = (id='receipt-1', changes={}) => ({id,uid,email,packId:'starter',tokens:50,sum:5000,packLabel:'Starter',userName:'Learner',userHandle:'learner',userId:uid,
  receipt:'data:image/png;base64,YQ==',note:'',status:'pending',createdAt:serverTimestamp(),reviewedAt:null,reviewedBy:'',rejectReason:'',...changes});
const sampleMigration = () => ({uid,email,claimedTokens:500,claimedProPlus:true,note:'Old APK backup',status:'pending',createdAt:serverTimestamp(),reviewedAt:null,reviewedBy:'',awardedCredits:0,grantedProPlus:false,rejectReason:''});

before(async () => {
  env = await initializeTestEnvironment({projectId:'demo-tarix-testlari',firestore:{host:'127.0.0.1',port:8088,rules:fs.readFileSync(path.join(__dirname,'firestore.rules'),'utf8')}});
});
beforeEach(async () => { await env.clearFirestore(); });
after(async () => { if(env)await env.cleanup(); });

async function seed(records) {
  await env.withSecurityRulesDisabled(async context => {
    const db=context.firestore(),batch=writeBatch(db);
    for(const [name,data] of Object.entries(records))batch.set(doc(db,name),data);
    await batch.commit();
  });
}
async function pendingOrder(id='receipt-1', changes={}) {
  await assertSucceeds(setDoc(doc(userDb(),'orders_v2',id),sampleOrder(id,changes)));
}
function approvalBatch(db,id='receipt-1',{credits=50,total=50,proPlus=false,kind='order',awardPro=false,walletUid=uid,eventUid=uid,sourceStatus='approved'}={}) {
  const batch=writeBatch(db),eventId=kind+'_'+id;
  const change={status:sourceStatus,reviewedAt:serverTimestamp(),reviewedBy:adminEmail,rejectReason:''};
  if(kind==='migration')Object.assign(change,{awardedCredits:credits,grantedProPlus:awardPro});
  batch.update(doc(db,kind==='order'?'orders_v2':'migration_requests_v2',id),change);
  batch.set(doc(db,'ledger_v2',eventId),{eventId,kind,referenceId:id,uid:eventUid,email,credits,proPlus:awardPro,createdAt:serverTimestamp(),reviewedBy:adminEmail});
  batch.set(doc(db,'wallets_v2',walletUid),{uid:walletUid,email,purchasedCredits:total,proPlus,lastEventId:eventId,updatedAt:serverTimestamp()});
  return batch;
}

test('only verified Google identities can read or write private profiles',async () => {
  await assertSucceeds(setDoc(doc(userDb(),'profiles_v2',uid),sampleProfile()));
  await assertSucceeds(getDoc(doc(userDb(),'profiles_v2',uid)));
  const denied=[env.unauthenticatedContext().firestore(),env.authenticatedContext(uid,google(email,{email_verified:false})).firestore(),
    env.authenticatedContext(uid,google(email,{firebase:{sign_in_provider:'password'}})).firestore(),env.authenticatedContext('other',google('other@example.com')).firestore()];
  for(const db of denied){
    await assertFails(getDoc(doc(db,'profiles_v2',uid)));
    await assertFails(setDoc(doc(db,'profiles_v2',uid),sampleProfile()));
  }
  await assertFails(getDocs(collection(userDb(),'profiles_v2')));
});

test('typed profiles cannot carry paid state or spoof another identity',async () => {
  await assertFails(setDoc(doc(userDb(),'profiles_v2',uid),{...sampleProfile(),plan:'pro_plus',tokens:999999}));
  await assertFails(setDoc(doc(userDb(),'profiles_v2',uid),{...sampleProfile(),email:adminEmail}));
  await assertFails(setDoc(doc(userDb(),'profiles_v2',uid),{...sampleProfile(),handle:'<script>'}));
  await assertSucceeds(setDoc(doc(userDb(),'profiles_v2',uid),sampleProfile()));
  await assertFails(deleteDoc(doc(userDb(),'profiles_v2',uid)));
  await assertFails(updateDoc(doc(userDb(),'profiles_v2',uid),{email:'different@example.com',updatedAt:serverTimestamp()}));
});

test('learning progress accepts signed net practice balance and denies entitlement fields',async () => {
  await assertSucceeds(setDoc(doc(userDb(),'progress_v2',uid),sampleProgress()));
  assert.equal((await getDoc(doc(userDb(),'progress_v2',uid))).data().practiceTokens,-30);
  await assertFails(setDoc(doc(userDb(),'progress_v2',uid),{...sampleProgress(),proPlus:true}));
  await assertFails(setDoc(doc(userDb(),'progress_v2',uid),{...sampleProgress(),practiceTokens:1000000001}));
  await assertFails(setDoc(doc(userDb(),'progress_v2',uid),{...sampleProgress(),stats:{tests:1,right:11,answered:10}}));
  await assertFails(getDoc(doc(env.authenticatedContext('other',google('other@example.com')).firestore(),'progress_v2',uid)));
});

test('receipts are owner-bound pending orders with fixed server-defined packages',async () => {
  await pendingOrder();
  const db=userDb();
  for(const [id,changes] of [['cheap',{sum:1}],['free-tokens',{tokens:1000}],['already-approved',{status:'approved'}],['spoof-owner',{uid:'someone-else'}],['spoof-email',{email:adminEmail}],['bad-image',{receipt:'javascript:alert(1)'}],['extra-field',{admin:true}]]){
    await assertFails(setDoc(doc(db,'orders_v2',id),sampleOrder(id,changes)));
  }
  await assertFails(updateDoc(doc(db,'orders_v2','receipt-1'),{note:'changed later'}));
  await assertFails(deleteDoc(doc(db,'orders_v2','receipt-1')));
});

test('user order queries must constrain UID; all three verified admin emails can list',async () => {
  await pendingOrder();
  await assertSucceeds(getDocs(query(collection(userDb(),'orders_v2'),where('uid','==',uid),orderBy('createdAt','desc'))));
  await assertFails(getDocs(collection(userDb(),'orders_v2')));
  await assertFails(getDoc(doc(env.authenticatedContext('other',google('other@example.com')).firestore(),'orders_v2','receipt-1')));
  for(const mail of [adminEmail,'d.habibullayev@gmail.com','dxabibilloyev@gmail.com']){
    await assertSucceeds(getDocs(collection(adminDb(mail),'orders_v2')));
  }
  await assertFails(getDocs(collection(env.authenticatedContext('attacker',google('attacker@example.com',{admin:true})).firestore(),'orders_v2')));
  await assertFails(getDocs(collection(env.authenticatedContext('admin-1',google(adminEmail,{email_verified:false})).firestore(),'orders_v2')));
});

test('admin approval atomically creates one immutable ledger entry and exact cumulative credits',async () => {
  await pendingOrder();
  const db=adminDb();
  await assertSucceeds(approvalBatch(db).commit());
  const wallet=(await getDoc(doc(userDb(),'wallets_v2',uid))).data();
  assert.equal(wallet.purchasedCredits,50);assert.equal(wallet.proPlus,false);
  assert.equal((await getDoc(doc(db,'orders_v2','receipt-1'))).data().status,'approved');
  assert.equal((await getDoc(doc(userDb(),'ledger_v2','order_receipt-1'))).data().credits,50);
  await assertFails(approvalBatch(db, 'receipt-1',{total:100}).commit());
  await assertFails(updateDoc(doc(db,'ledger_v2','order_receipt-1'),{credits:100}));
  await assertFails(deleteDoc(doc(db,'ledger_v2','order_receipt-1')));
  assert.equal((await getDoc(doc(db,'wallets_v2',uid))).data().purchasedCredits,50);
});

test('neither owner nor admin can approve alone or write a wallet without its matching source and ledger',async () => {
  await pendingOrder();
  const db=adminDb();
  await assertFails(updateDoc(doc(db,'orders_v2','receipt-1'),{status:'approved',reviewedAt:serverTimestamp(),reviewedBy:adminEmail}));
  await assertFails(approvalBatch(userDb()).commit());
  await assertFails(setDoc(doc(db,'wallets_v2',uid),{uid,email,purchasedCredits:50,proPlus:false,lastEventId:'order_receipt-1',updatedAt:serverTimestamp()}));
  await assertFails(approvalBatch(db,'receipt-1',{total:5000}).commit());
  await assertFails(approvalBatch(db,'receipt-1',{credits:5000,total:5000}).commit());
  await assertFails(approvalBatch(db,'receipt-1',{proPlus:true}).commit());
  assert.equal((await getDoc(doc(db,'orders_v2','receipt-1'))).data().status,'pending');
  assert.equal((await getDoc(doc(db,'wallets_v2',uid))).exists(),false);
});

test('an approval cannot duplicate or redirect its credit into a different wallet',async () => {
  await pendingOrder();const db=adminDb();
  await assertFails(approvalBatch(db,'receipt-1',{walletUid:'other-user'}).commit());
  await assertFails(approvalBatch(db,'receipt-1',{eventUid:'other-user',walletUid:'other-user'}).commit());
  const batch=approvalBatch(db);
  batch.set(doc(db,'wallets_v2','other-user'),{uid:'other-user',email,purchasedCredits:50,proPlus:false,lastEventId:'order_receipt-1',updatedAt:serverTimestamp()});
  await assertFails(batch.commit());
  assert.equal((await getDoc(doc(db,'wallets_v2','other-user'))).exists(),false);
});

test('a stale concurrent approval cannot overwrite purchased credits; retry adds only the remaining order',async () => {
  await pendingOrder('first');await pendingOrder('second');const db=adminDb();
  const batches=[approvalBatch(db,'first'),approvalBatch(db,'second')];
  const settled=await Promise.allSettled(batches.map(batch=>batch.commit()));
  assert.equal(settled.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(settled.filter(r=>r.status==='rejected').length,1);
  const remaining=(await getDoc(doc(db,'orders_v2','first'))).data().status==='pending'?'first':'second';
  await assertSucceeds(approvalBatch(db,remaining,{total:100}).commit());
  assert.equal((await getDoc(doc(db,'wallets_v2',uid))).data().purchasedCredits,100);
  assert.equal((await getDocs(collection(db,'ledger_v2'))).size,2);
});

test('rejection changes no wallet and is final; owner cannot rewrite or resubmit its identifier',async () => {
  await pendingOrder();const db=adminDb();
  await assertSucceeds(updateDoc(doc(db,'orders_v2','receipt-1'),{status:'rejected',reviewedAt:serverTimestamp(),reviewedBy:adminEmail,rejectReason:'Payment not found'}));
  assert.equal((await getDoc(doc(db,'wallets_v2',uid))).exists(),false);
  await assertFails(approvalBatch(db).commit());
  await assertFails(setDoc(doc(userDb(),'orders_v2','receipt-1'),sampleOrder()));
});

test('legacy claims alone grant no wallet or PRO+; approved migration grants exactly the reviewed amount once',async () => {
  await assertSucceeds(setDoc(doc(userDb(),'migration_requests_v2',uid),sampleMigration()));
  assert.equal((await getDoc(doc(userDb(),'wallets_v2',uid))).exists(),false);
  await assertFails(setDoc(doc(userDb(),'migration_requests_v2',uid),{...sampleMigration(),awardedCredits:500,grantedProPlus:true}));
  await assertFails(updateDoc(doc(adminDb(),'migration_requests_v2',uid),{status:'approved',reviewedAt:serverTimestamp(),reviewedBy:adminEmail,awardedCredits:200,grantedProPlus:true}));
  await assertSucceeds(approvalBatch(adminDb(),uid,{kind:'migration',credits:200,total:200,proPlus:true,awardPro:true}).commit());
  const wallet=(await getDoc(doc(userDb(),'wallets_v2',uid))).data();
  assert.equal(wallet.purchasedCredits,200);assert.equal(wallet.proPlus,true);
  await assertFails(approvalBatch(adminDb(),uid,{kind:'migration',credits:200,total:400,proPlus:true,awardPro:true}).commit());
  await pendingOrder();await assertSucceeds(approvalBatch(adminDb(),'receipt-1',{total:250,proPlus:true}).commit());
  assert.equal((await getDoc(doc(userDb(),'wallets_v2',uid))).data().proPlus,true);
});

test('migration rejection cannot hide credits or grant PRO+ and cannot be replaced by the owner',async () => {
  await assertSucceeds(setDoc(doc(userDb(),'migration_requests_v2',uid),sampleMigration()));
  const rejection={status:'rejected',reviewedAt:serverTimestamp(),reviewedBy:adminEmail,awardedCredits:0,grantedProPlus:false,rejectReason:'No evidence'};
  await assertFails(updateDoc(doc(adminDb(),'migration_requests_v2',uid),{...rejection,grantedProPlus:true}));
  await assertSucceeds(updateDoc(doc(adminDb(),'migration_requests_v2',uid),rejection));
  await assertFails(setDoc(doc(userDb(),'migration_requests_v2',uid),sampleMigration()));
});

test('legacy data is read-only and restricted to the verified owner email or allowlisted admin',async () => {
  await seed({['profiles/'+email]:{json:JSON.stringify({email,tokens:100,plan:'pro_plus',passHash:'old-hash'})},'orders/old-order':{email}});
  await assertSucceeds(getDoc(doc(userDb(),'profiles',email)));
  await assertSucceeds(getDoc(doc(adminDb(),'profiles',email)));
  await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(),'profiles',email)));
  await assertFails(getDoc(doc(env.authenticatedContext('other',google('other@example.com')).firestore(),'profiles',email)));
  await assertFails(getDocs(collection(userDb(),'profiles')));
  await assertFails(setDoc(doc(userDb(),'profiles',email),{json:'{}'}));
  await assertFails(setDoc(doc(adminDb(),'profiles',email),{json:'{}'}));
  await assertFails(getDoc(doc(userDb(),'orders','old-order')));
  await assertSucceeds(getDoc(doc(adminDb(),'orders','old-order')));
});

test('forged ledger entries and unrecognized collections remain denied',async () => {
  const db=adminDb();
  await assertFails(setDoc(doc(db,'ledger_v2','order_fake'),{eventId:'order_fake',kind:'order',referenceId:'fake',uid,email,credits:50,proPlus:false,createdAt:serverTimestamp(),reviewedBy:adminEmail}));
  await assertFails(setDoc(doc(db,'settings','admin'),{enabled:true}));
  await assertFails(getDocs(collection(userDb(),'wallets_v2')));
  await assertFails(getDocs(collection(userDb(),'ledger_v2')));
});
