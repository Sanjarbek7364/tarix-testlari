// Integration test of the shipped REST client against the real rules emulator.
// Only the transport origin and emulator credentials are substituted; all cloud.js
// request bodies, server timestamps, queries and preconditions run unchanged.
const {test,before,beforeEach,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {initializeTestEnvironment}=require('@firebase/rules-unit-testing');
const {doc,setDoc}=require('firebase/firestore');

const projectId='demo-tarix-testlari',emulator='127.0.0.1:8088';
const uid='rest-learner',email='rest-learner@example.com',adminEmail='sanjarbek7364@gmail.com';
const source=fs.readFileSync(path.join(__dirname,'../www/cloud.js'),'utf8');
let env;
before(async()=>{
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST,emulator,'Run through npm test; production access is prohibited');
  env=await initializeTestEnvironment({projectId,firestore:{host:'127.0.0.1',port:8088,rules:fs.readFileSync(path.join(__dirname,'firestore.rules'),'utf8')}});
});
beforeEach(async()=>{await env.clearFirestore();});
after(async()=>{if(env)await env.cleanup();});
function client({admin=false,claimedAdmin=false}={}){
  const identity={uid:admin?'rest-admin':uid,email:admin?adminEmail:email,emailVerified:true};
  const now=Math.floor(Date.now()/1000);
  // Emulator accepts unsigned tokens. This value never leaves localhost and is
  // never accepted by production Firebase; nonempty signature tests the client's
  // normal Bearer-header syntax without a special production code path.
  const token=Buffer.from(JSON.stringify({alg:'none',typ:'JWT'})).toString('base64url')+'.'+Buffer.from(JSON.stringify({
    iss:'https://securetoken.google.com/'+projectId,aud:projectId,auth_time:now,sub:identity.uid,user_id:identity.uid,iat:now,exp:now+3600,
    email:identity.email,email_verified:true,firebase:{identities:{'google.com':[identity.uid]},sign_in_provider:'google.com'}
  })).toString('base64url')+'.emulator';
  const auth={getSession:()=>identity,isAdmin:()=>admin||claimedAdmin,getAuthHeaders:async()=>({Authorization:'Bearer '+token})};
  const window={TarixAuth:auth};
  const transport=async(url,options)=>{
    const productionPrefix='https://firestore.googleapis.com/v1/projects/'+projectId+'/';
    assert.equal(url.startsWith(productionPrefix),true,'Only the fixed demo project can be contacted');
    return fetch(url.replace('https://firestore.googleapis.com','http://'+emulator),options);
  };
  vm.runInNewContext(source,{window,fetch:transport,AbortController,setTimeout,clearTimeout,Date,console},{filename:'cloud.js'});
  window.TarixCloud.configure({enabled:true,projectId,auth});
  return window.TarixCloud;
}
const receipt={id:'rest-receipt',packId:'standard',receipt:'data:image/png;base64,YQ==',note:'Integration receipt',userName:'Learner',userHandle:'learner',userId:uid};

test('shipped REST profile and progress clients satisfy deployed schema rules and retain signed practice balance',async()=>{
  const cloud=client();
  assert.equal(await cloud.getProfile(),null);
  await cloud.saveProfile({name:'REST Learner',handle:'rest_learner',avatar:'',joinedYear:2026});
  await cloud.saveProgress({practiceTokens:-25,results:{'6-0':'8/10'},stats:{tests:1,right:8,answered:10},unlocked:[6,7]});
  const profile=await cloud.getProfile(),progress=await cloud.getProgress();
  assert.equal(profile.email,email);assert.equal(profile.name,'REST Learner');assert.ok(profile.updatedAt>0);
  assert.equal(progress.practiceTokens,-25);assert.equal(progress.results['6-0'],'8/10');assert.ok(progress.updatedAt>0);
  assert.equal((await cloud.getWallet()).purchasedCredits,0);
  const users=await client({admin:true}).listUsers();assert.equal(users.length,1);assert.equal(users[0].tokens,-25);
});

test('real REST atomic review, timestamp transforms, owner query and idempotent receipt retry work together',async()=>{
  const cloud=client(),admin=client({admin:true});
  const submitted=await cloud.submitOrder(receipt);assert.equal(submitted.status,'pending');assert.ok(submitted.createdAt>0);
  const listed=await cloud.listOrders();assert.equal(listed.length,1);assert.equal(listed[0].id,receipt.id);
  await assert.rejects(client({claimedAdmin:true}).reviewOrder(receipt.id,'approved'),{status:403});
  assert.equal((await admin.listOrders()).length,1);
  const reviewed=await admin.reviewOrder(receipt.id,'approved');assert.equal(reviewed.status,'approved');assert.ok(reviewed.reviewedAt>0);
  assert.equal((await cloud.getWallet()).purchasedCredits,100);
  assert.equal((await admin.reviewOrder(receipt.id,'approved')).status,'approved');
  assert.equal((await cloud.submitOrder(receipt)).status,'approved');
  assert.equal((await cloud.getWallet()).purchasedCredits,100);
  await assert.rejects(admin.reviewOrder(receipt.id,'rejected'),{code:'cloud/already-reviewed'});
});

test('REST legacy import and migration remain claims until a verified administrator reviews the grant',async()=>{
  await env.withSecurityRulesDisabled(async context=>{
    await setDoc(doc(context.firestore(),'profiles',email),{json:JSON.stringify({email,name:'Legacy',handle:'legacy',tokens:300,plan:'pro_plus',passHash:'never-return-this',results:{'6-0':'9/10'},stats:{tests:1,right:9,answered:10},unlocked:[6,7]})});
  });
  const cloud=client(),admin=client({admin:true}),legacy=await cloud.getLegacyProfile();
  assert.equal(legacy.claimedTokens,300);assert.equal(legacy.claimedProPlus,true);assert.equal(legacy.practiceTokens,0);assert.equal('passHash' in legacy,false);
  await cloud.requestMigration({claimedTokens:legacy.claimedTokens,claimedProPlus:legacy.claimedProPlus,note:'Reviewed old account'});
  assert.equal((await cloud.getWallet()).proPlus,false);
  assert.equal((await admin.listMigrations()).length,1);
  const reviewed=await admin.reviewMigration(uid,'approved',{awardedCredits:200,grantedProPlus:true});assert.equal(reviewed.awardedCredits,200);
  const wallet=await cloud.getWallet();assert.equal(wallet.purchasedCredits,200);assert.equal(wallet.proPlus,true);
  assert.equal((await cloud.requestMigration({claimedTokens:9999})).awardedCredits,200);
  assert.equal((await cloud.getWallet()).purchasedCredits,200);
});
