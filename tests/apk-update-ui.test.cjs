const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const crypto=require('node:crypto');
const path=require('node:path');
const app=fs.readFileSync(path.join(__dirname,'../www/app.js'),'utf8');
const block=app.slice(app.indexOf('// ===== YANGILASH ====='),app.indexOf('// ===== KIRISH / ILOVA PROFILI ====='));
const {privateKey,publicKey}=crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'});
const jwk=publicKey.export({format:'jwk'});
const release={format:1,kind:'android-apk',keyId:'tarix-ota-p256-20261212',packageName:'uz.tarix.test.preview',channel:'preview',versionName:'2.0.1-preview',versionCode:4,bytes:7200000,sha256:'a'.repeat(64),url:'https://raw.githubusercontent.com/Sanjarbek7364/tarix-testlari/'+ 'b'.repeat(40)+'/releases/apk/4/Tarix-testlari-2.0.1-preview.apk',minSdk:26,notes:'Update'};
function envelope(payload=release){const bytes=Buffer.from(JSON.stringify(payload));return {algorithm:'ECDSA-P256-SHA256',keyId:payload.keyId,payload:bytes.toString('base64url'),signature:crypto.sign('sha256',bytes,{key:privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url')};}
function runtime({plugin,native=!!plugin,remote=envelope(),networkError,ota={updated:false,version:'2.0.1'}}={}){
 const button={disabled:false,innerHTML:'Yangilash'},message={textContent:'',innerHTML:'',className:''};
 const events={otaCalls:0,modals:[],removed:0,reloaded:0,requests:[]};
 const context=vm.createContext({console,crypto:crypto.webcrypto,TextEncoder,TextDecoder,Uint8Array,AbortController,URL,setTimeout,clearTimeout,atob,btoa,
  document:{getElementById:id=>id==='btn'?button:message},location:{href:'https://localhost',reload(){events.reloaded++}},
  Capacitor:{isNativePlatform:()=>native,isPluginAvailable:()=>!!plugin,Plugins:{TarixApkUpdater:plugin}},
  TARIX_UPDATER:{async update(){events.otaCalls++;return ota}},
  fetch:async url=>{events.requests.push(url);if(networkError)throw networkError;return {ok:true,text:async()=>JSON.stringify(remote)}},
  showModal:options=>events.modals.push(options),esc:value=>String(value),verLabel:()=> 'v2.0.1',ICO:{refresh:'R',check:'OK'}});
 context.window=context;
 vm.runInContext('let updating=false;'+block.replace(/const APK_RELEASE_PUBLIC_KEY=\{[^;]+;/,'const APK_RELEASE_PUBLIC_KEY='+JSON.stringify(jwk)+';'),context);
 return {run:source=>vm.runInContext(source,context),context,events,button,message};
}
function nativePlugin(overrides={}){
 const calls=[];let listener;
 return {calls,async checkStatus(){calls.push('check');return {status:'available',versionCode:5}},
  async addListener(name,handler){calls.push(name);listener=handler;return {async remove(){calls.push('remove')}}},
  async downloadAndInstall(){calls.push('download');listener?.({phase:'downloading',percent:50});return {status:'installerOpened'}},
  async requestInstallPermission(){calls.push('permission');return {allowed:true}},async cancel(){calls.push('cancel')},...overrides};
}
test('native update opens Android installer and never announces completed installation',async()=>{
 const plugin=nativePlugin(),r=runtime({plugin});await r.run("checkUpdate('btn','msg')");
 assert.deepEqual(plugin.calls,['check','updateProgress','download','remove']);assert.equal(r.events.otaCalls,0);assert.match(r.message.textContent,/Android o‘rnatish oynasi ochildi/);assert.doesNotMatch(r.message.textContent,/o‘rnatildi|Yangilandi!/);assert.equal(r.button.disabled,false);
});
test('current native APK still checks the signed web update',async()=>{
 const plugin=nativePlugin({async checkStatus(){return {status:'current'}}}),r=runtime({plugin});await r.run("checkUpdate('btn','msg')");assert.equal(r.events.otaCalls,1);assert.match(r.message.textContent,/eng so‘nggi/);
});
test('install permission is requested only after explicit confirmation and download resumes',async()=>{
 let allowed=false;const plugin=nativePlugin({async downloadAndInstall(){this.calls.push('download');return {status:allowed?'installerOpened':'permissionRequired'}},async requestInstallPermission(){this.calls.push('permission');allowed=true;return {allowed:true}}});
 const r=runtime({plugin});await r.run("checkUpdate('btn','msg')");assert.equal(r.events.modals.length,1);assert(!plugin.calls.includes('permission'));await r.events.modals[0].onConfirm();assert.equal(plugin.calls.filter(x=>x==='download').length,2);assert.match(r.message.textContent,/o‘rnatish oynasi ochildi/);
});
test('denied install permission preserves the action without claiming an update',async()=>{
 const plugin=nativePlugin({async requestInstallPermission(){return {allowed:false}}}),r=runtime({plugin});await r.run("allowApkUpdates('btn','msg')");assert.match(r.message.textContent,/ruxsat berilmadi/);assert(!plugin.calls.includes('download'));assert.equal(r.button.disabled,false);
});
test('failed native verification never falls back to web success or claims an install',async()=>{
 const plugin=nativePlugin({async downloadAndInstall(){throw new Error('APK imzosi mos emas')}}),r=runtime({plugin});await r.run("checkUpdate('btn','msg')");assert.match(r.message.textContent,/imzosi mos emas/);assert.equal(r.events.otaCalls,0);assert.equal(r.button.disabled,false);assert(plugin.calls.includes('remove'));
});
test('cancellation keeps the app usable and never continues to a web success message',async()=>{
 let rejectDownload;const pending=new Promise((_resolve,reject)=>{rejectDownload=reject});
 const plugin=nativePlugin({async downloadAndInstall(){return pending},async cancel(){const e=new Error('Yangilash bekor qilindi');e.code='apk-update/cancelled';rejectDownload(e)}}),r=runtime({plugin});
 const task=r.run("checkUpdate('btn','msg')");await new Promise(resolve=>setImmediate(resolve));await r.run('cancelApkUpdate()');await task;assert.match(r.message.textContent,/bekor qilindi/);assert.equal(r.events.otaCalls,0);assert.equal(r.button.disabled,false);
});
test('rapid repeated update clicks share the active native operation',async()=>{
 let finish;const pending=new Promise(resolve=>{finish=resolve});let checks=0;
 const plugin=nativePlugin({async checkStatus(){checks++;return pending}}),r=runtime({plugin});const first=r.run("checkUpdate('btn','msg')");await r.run("checkUpdate('btn','msg')");assert.equal(checks,1);finish({status:'current'});await first;assert.equal(r.events.otaCalls,1);
});
test('older native APK opens only the verified immutable bootstrap APK URL',async()=>{
 const r=runtime({native:true});await r.run("checkUpdate('btn','msg')");assert.equal(r.context.location.href,release.url);assert.equal(r.events.otaCalls,0);assert.match(r.message.textContent,/APK yuklash oynasi/);
});
test('a tampered bootstrap manifest cannot navigate the old APK to a download',async()=>{
 const bad=envelope();bad.signature=(bad.signature[0]==='A'?'B':'A')+bad.signature.slice(1);
 const r=runtime({native:true,remote:bad});await r.run("checkUpdate('btn','msg')");assert.equal(r.context.location.href,'https://localhost');assert.match(r.message.textContent,/tasdiqlanmadi/);
});
test('wrong application, mutable URL, alternate host and mismatched URL code are rejected even with a valid signature',async()=>{
 for(const change of [{packageName:'uz.other.app'},{kind:'web-ota'},{url:release.url.replace('b'.repeat(40),'main')},{url:release.url.replace('raw.githubusercontent.com','example.com')},{url:release.url.replace('/apk/4/','/apk/5/')}]){
  const r=runtime({native:true,remote:envelope({...release,...change})});await r.run("checkUpdate('btn','msg')");assert.equal(r.context.location.href,'https://localhost');assert.equal(r.events.otaCalls,0);
 }
});
test('bootstrap network failure leaves the current application and version usable',async()=>{
 const r=runtime({native:true,networkError:new Error('Internet unavailable')});await r.run("checkUpdate('btn','msg')");assert.equal(r.context.location.href,'https://localhost');assert.equal(r.button.disabled,false);assert.equal(r.events.reloaded,0);assert.match(r.message.textContent,/Internet/);
});
test('browser usage keeps the normal web updater and makes no APK request',async()=>{
 const r=runtime();await r.run("checkUpdate('btn','msg')");assert.equal(r.events.requests.length,0);assert.equal(r.events.otaCalls,1);
});

test('permission confirmation is not exposed until listener cleanup releases the update lock',async()=>{
 let finishRemoval,allowed=false;const removal=new Promise(resolve=>{finishRemoval=resolve});
 const plugin=nativePlugin({async addListener(){return {remove:()=>removal}},async downloadAndInstall(){return {status:allowed?'installerOpened':'permissionRequired'}},async requestInstallPermission(){allowed=true;this.calls.push('permission');return {allowed:true}}});
 const r=runtime({plugin}),task=r.run("checkUpdate('btn','msg')");await new Promise(resolve=>setImmediate(resolve));assert.equal(r.events.modals.length,0);finishRemoval();await task;assert.equal(r.events.modals.length,1);await r.events.modals[0].onConfirm();assert(plugin.calls.includes('permission'));assert.match(r.message.textContent,/o‘rnatish oynasi ochildi/);
});
