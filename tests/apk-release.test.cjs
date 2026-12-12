'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const format=require('../scripts/apk-release-format.cjs');
const ota=require('../scripts/release-format.cjs');
const keys=crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'});
const publicKey=keys.publicKey.export({format:'jwk'});
const apk=Buffer.from('isolated APK fixture bytes; Android metadata verification is a separate boundary');
const url='https://raw.githubusercontent.com/Sanjarbek7364/tarix-testlari/'+('a'.repeat(40))+'/releases/apk/4/Tarix-testlari-2.0.1-preview.apk';
const input=overrides=>({apk,packageName:'uz.tarix.test.preview',versionName:'2.0.1-preview',versionCode:4,minSdk:26,url,notes:'Yangilash sinovi',...overrides});
const payload=overrides=>({...format.createPayload(input()),...overrides});
function rawSign(value,key=keys.privateKey){
  const bytes=Buffer.isBuffer(value)?value:Buffer.from(JSON.stringify(value));
  return {algorithm:format.ALGORITHM,keyId:format.RELEASE_KEY_ID,payload:bytes.toString('base64url'),
    signature:crypto.sign('sha256',bytes,{key,dsaEncoding:'ieee-p1363'}).toString('base64url')};
}
function verify(envelope){return format.verifyEnvelope(envelope,publicKey);}
function derFromP1363(signature){
  const encodeInteger=buffer=>{
    let bytes=buffer;while(bytes.length>1&&bytes[0]===0)bytes=bytes.subarray(1);
    if(bytes[0]&128)bytes=Buffer.concat([Buffer.from([0]),bytes]);
    return Buffer.concat([Buffer.from([2,bytes.length]),bytes]);
  };
  const body=Buffer.concat([encodeInteger(signature.subarray(0,32)),encodeInteger(signature.subarray(32))]);
  return Buffer.concat([Buffer.from([0x30,body.length]),body]);
}

test('APK manifest binds exact package, version, immutable URL, size and SHA-256',()=>{
  const value=format.createPayload(input());
  const envelope=format.signPayload(value,keys.privateKey);
  assert.deepEqual(verify(envelope),value);
  assert.equal(Buffer.from(envelope.signature,'base64url').length,64);
  assert.equal(format.verifyApk(value,apk,{packageName:value.packageName,versionName:value.versionName,versionCode:4,minSdk:26}),true);
  assert.equal(value.sha256,crypto.createHash('sha256').update(apk).digest('hex'));
});

test('P1363 release signatures interoperate with native-style SHA256withECDSA DER verification',()=>{
  const envelope=format.signPayload(payload(),keys.privateKey);
  const signature=Buffer.from(envelope.signature,'base64url');
  assert.equal(crypto.verify('sha256',Buffer.from(envelope.payload,'base64url'),keys.publicKey,derFromP1363(signature)),true);
});

test('APK and web OTA protocols reject each other even when signed by the same key',()=>{
  const web=ota.createPayload({version:'2.0.1',minApkCode:4,commit:'b'.repeat(40),files:Object.fromEntries(ota.RELEASE_FILES.map(name=>[name,'fixture']))});
  assert.throws(()=>verify(ota.signPayload(web,keys.privateKey)),/payload/);
  assert.throws(()=>ota.verifyEnvelope(format.signPayload(payload(),keys.privateKey),publicKey),/payload/);
  assert.throws(()=>verify(rawSign(payload({kind:'tarix-ota'}))),/payload/);
});

test('wrong key, algorithm, tampered payload and signature fail before release metadata is trusted',()=>{
  const valid=format.signPayload(payload(),keys.privateKey);
  const other=crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  assert.throws(()=>format.verifyEnvelope(valid,other.publicKey.export({format:'jwk'})),/signature/);
  assert.throws(()=>verify({...valid,algorithm:'none'}),/envelope/);
  assert.throws(()=>verify({...valid,keyId:'unknown'}),/envelope/);
  assert.throws(()=>verify({...valid,payload:Buffer.from(JSON.stringify(payload({versionCode:8}))).toString('base64url')}),/signature/);
  const bytes=Buffer.from(valid.signature,'base64url');bytes[20]^=1;
  assert.throws(()=>verify({...valid,signature:bytes.toString('base64url')}),/signature/);
});

test('unsigned, extra-field, malformed and noncanonical envelopes are rejected',()=>{
  const valid=rawSign(payload());
  for(const candidate of [payload(),{},null,{...valid,extra:true},{...valid,signature:valid.signature+'='},
    {...valid,payload:valid.payload+'='},{...valid,payload:'a'},{...valid,signature:'A'.repeat(86)}]){
    assert.throws(()=>verify(candidate));
  }
  assert.throws(()=>verify(rawSign(payload({extra:true}))),/payload/);
  assert.throws(()=>verify(rawSign(Buffer.from([0xff,0xfe,0xfd]))));
});

test('only the exact repository and immutable raw commit path can authorize an APK download',()=>{
  const invalid=[url.replace('https:','http:'),url.replace('raw.githubusercontent.com','raw.githubusercontent.com.evil.test'),
    url.replace('https://','https://user@'),url.replace('/Sanjarbek7364/','/another-owner/'),
    url.replace('a'.repeat(40),'main'),url.replace('/apk/4/','/apk/3/'),url.replace('/apk/4/','/apk/04/'),
    url.replace('/apk/4/','/apk/4/../'),url+'?download=1',url+'#fragment',url.replace('.com/','.com:443/'),
    url.replace('Tarix-testlari-2.0.1-preview.apk','%2e%2e%2fevil.apk')];
  for(const value of invalid)assert.throws(()=>verify(rawSign(payload({url:value}))),/URL/);
});

test('schema bounds, version identity and package/channel pairing cannot be bypassed by a valid signature',()=>{
  const invalid=[{packageName:'com.attacker.app'},{channel:'stable'},{versionCode:0},{versionCode:1.5},
    {versionCode:2147483648},{versionName:'latest'},{versionName:'2.0.1-'+('a'.repeat(70))},{bytes:0},
    {bytes:format.MAX_APK_BYTES+1},{sha256:'f'.repeat(63)},{sha256:'F'.repeat(64)},
    {minSdk:25},{minSdk:101},{minSdk:26.5},{notes:'x'.repeat(4001)}];
  for(const change of invalid)assert.throws(()=>verify(rawSign(payload(change))),/payload/);
  const production=payload({packageName:'uz.tarix.test',channel:'stable'});
  assert.deepEqual(verify(rawSign(production)),production);
});

test('equal-length APK tampering and metadata mismatch are rejected',()=>{
  const value=payload(),tampered=Buffer.from(apk);tampered[0]^=1;
  assert.throws(()=>format.verifyApk(value,tampered),/SHA-256/);
  assert.throws(()=>format.verifyApk(value,apk.subarray(1)),/size/);
  for(const change of [{packageName:'uz.tarix.test'},{versionCode:5},{versionName:'2.0.2-preview'},{minSdk:27}]){
    assert.throws(()=>format.verifyApk(value,apk,{packageName:value.packageName,versionCode:4,versionName:value.versionName,minSdk:26,...change}),/metadata/);
  }
});

test('an installation decision requires the same package, a higher version code and supported Android SDK',()=>{
  const value=payload();
  assert.equal(format.requireUpdateFor(value,{packageName:value.packageName,versionCode:3,sdk:26}),true);
  for(const state of [{packageName:value.packageName,versionCode:4,sdk:37},{packageName:value.packageName,versionCode:5,sdk:37},
    {packageName:'uz.tarix.test',versionCode:1,sdk:37},{packageName:value.packageName,versionCode:3,sdk:25}]){
    assert.throws(()=>format.requireUpdateFor(value,state));
  }
});

test('signing CLI refuses private keys in the repository and keys that differ from the APK pin',()=>{
  const root=path.resolve(__dirname,'..');
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'tarix-apk-sign-test-'));
  const external=path.join(directory,'wrong-key.pem');
  fs.writeFileSync(external,keys.privateKey.export({format:'pem',type:'pkcs8'}),{mode:0o600});
  try{
    const inside=spawnSync(process.execPath,['scripts/apk-release-sign.cjs','--key','scripts/release-format.cjs','--apk','missing.apk','--url',url],{cwd:root,encoding:'utf8'});
    assert.notEqual(inside.status,0);assert.match(inside.stderr,/outside the repository/);
    const wrong=spawnSync(process.execPath,['scripts/apk-release-sign.cjs','--key',external,'--apk','missing.apk','--url',url],{cwd:root,encoding:'utf8'});
    assert.notEqual(wrong.status,0);assert.match(wrong.stderr,/does not match/);
  }finally{fs.rmSync(directory,{recursive:true,force:true});}
});
