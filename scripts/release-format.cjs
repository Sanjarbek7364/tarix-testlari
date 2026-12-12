'use strict';
const crypto = require('node:crypto');
const RELEASE_KEY_ID = 'tarix-ota-p256-20261212';
const RELEASE_PUBLIC_KEY = Object.freeze({kty:'EC',crv:'P-256',x:'D1I1c2eDTyK3KA6NMabnje_HZihaI-aGybnW4MuPHho',y:'sB2wD6kTnv0VDlxbveHnCc1fA8EP4_gdDAepfJ3nXWg'});
const RELEASE_FILES = Object.freeze(['style.css','data/config.js','data/books.js','app.js']);
const ALGORITHM = 'ECDSA-P256-SHA256';
const VERSION_RE = /^\d+\.\d+\.\d+$/;
function createPayload({version,minApkCode,commit,notes='',files}) {
  if(!VERSION_RE.test(version)||!Number.isSafeInteger(minApkCode)||minApkCode<1||!/^[a-f0-9]{40}$/.test(commit))throw new Error('Invalid release identity');
  return {format:1,keyId:RELEASE_KEY_ID,appId:'uz.tarix.test',channel:'stable',version,minApkCode,commit,notes:String(notes).slice(0,4000),files:RELEASE_FILES.map(path=>{
    const bytes=Buffer.isBuffer(files[path])?files[path]:Buffer.from(files[path],'utf8');
    if(!bytes.length||bytes.length>5*1024*1024)throw new Error('Invalid asset size: '+path);
    return {path,bytes:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex')};
  })};
}
function signPayload(payload,privateKey) {
  const data=Buffer.from(JSON.stringify(payload),'utf8');
  const signature=crypto.sign('sha256',data,{key:privateKey,dsaEncoding:'ieee-p1363'});
  return {algorithm:ALGORITHM,keyId:RELEASE_KEY_ID,payload:data.toString('base64url'),signature:signature.toString('base64url')};
}
function verifyEnvelope(envelope,publicKey=RELEASE_PUBLIC_KEY) {
  if(!envelope||envelope.algorithm!==ALGORITHM||envelope.keyId!==RELEASE_KEY_ID||typeof envelope.payload!=='string'||!envelope.payload.length||envelope.payload.length>65536||!/^[A-Za-z0-9_-]+$/.test(envelope.payload)||typeof envelope.signature!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(envelope.signature))throw new Error('Invalid signed envelope');
  const data=Buffer.from(envelope.payload,'base64url'),signature=Buffer.from(envelope.signature,'base64url');
  if(signature.length!==64||!crypto.verify('sha256',data,{key:crypto.createPublicKey({key:publicKey,format:'jwk'}),dsaEncoding:'ieee-p1363'},signature))throw new Error('Invalid release signature');
  const payload=JSON.parse(data.toString('utf8'));
  if(payload.format!==1||payload.keyId!==RELEASE_KEY_ID||payload.appId!=='uz.tarix.test'||payload.channel!=='stable'||!VERSION_RE.test(payload.version)||!Number.isSafeInteger(payload.minApkCode)||payload.minApkCode<1||!/^[a-f0-9]{40}$/.test(payload.commit)||typeof payload.notes!=='string'||payload.notes.length>4000||!Array.isArray(payload.files)||payload.files.length!==RELEASE_FILES.length)throw new Error('Invalid release payload');
  payload.files.forEach((file,index)=>{if(file.path!==RELEASE_FILES[index]||!Number.isSafeInteger(file.bytes)||file.bytes<1||file.bytes>5*1024*1024||!/^[a-f0-9]{64}$/.test(file.sha256))throw new Error('Invalid signed asset');});
  return payload;
}
module.exports={RELEASE_KEY_ID,RELEASE_PUBLIC_KEY,RELEASE_FILES,ALGORITHM,createPayload,signPayload,verifyEnvelope};
