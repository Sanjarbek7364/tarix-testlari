'use strict';
const crypto = require('node:crypto');
const {RELEASE_KEY_ID, RELEASE_PUBLIC_KEY, ALGORITHM} = require('./release-format.cjs');

// The key can sign both protocols. The signed kind, package and channel prevent
// an OTA envelope from being interpreted as an Android installation authority.
const KIND = 'android-apk';
const MAX_APK_BYTES = 100 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 65536;
const CHANNELS = Object.freeze({'uz.tarix.test.preview':'preview','uz.tarix.test':'stable'});
const VERSION_NAME_RE = /^\d+\.\d+\.\d+(?:-[A-Za-z0-9][A-Za-z0-9.-]{0,31})?$/;
const PAYLOAD_KEYS = Object.freeze(['format','kind','keyId','packageName','channel','versionName','versionCode','bytes','sha256','url','minSdk','notes']);
const ENVELOPE_KEYS = Object.freeze(['algorithm','keyId','payload','signature']);

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value,key));
}
function positiveInteger(value, maximum) {
  return Number.isSafeInteger(value) && value >= 1 && value <= maximum;
}
function validateApkUrl(url, versionCode) {
  if (typeof url !== 'string' || url.length > 1000) throw new Error('Invalid APK download URL');
  // Raw commit URLs require no cross-host redirects or bearer credentials.
  const match = url.match(/^https:\/\/raw\.githubusercontent\.com\/Sanjarbek7364\/tarix-testlari\/([a-f0-9]{40})\/releases\/apk\/([1-9][0-9]*)\/([A-Za-z0-9][A-Za-z0-9._-]{0,160}\.apk)$/);
  if (!match || Number(match[2]) !== versionCode || String(versionCode) !== match[2]) {
    throw new Error('APK URL must bind the declared version code to this repository and an immutable commit');
  }
  return url;
}
function validatePayload(payload) {
  if (!exactKeys(payload,PAYLOAD_KEYS) || payload.format !== 1 || payload.kind !== KIND
      || payload.keyId !== RELEASE_KEY_ID || !Object.hasOwn(CHANNELS,payload.packageName)
      || payload.channel !== CHANNELS[payload.packageName]
      || typeof payload.versionName !== 'string' || payload.versionName.length > 64 || !VERSION_NAME_RE.test(payload.versionName)
      || !positiveInteger(payload.versionCode,2147483647)
      || !positiveInteger(payload.bytes,MAX_APK_BYTES)
      || typeof payload.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(payload.sha256)
      || !Number.isSafeInteger(payload.minSdk) || payload.minSdk < 26 || payload.minSdk > 100
      || typeof payload.notes !== 'string' || payload.notes.length > 4000) {
    throw new Error('Invalid signed APK payload');
  }
  validateApkUrl(payload.url,payload.versionCode);
  return payload;
}
function createPayload({apk,packageName,versionName,versionCode,minSdk,url,notes=''}) {
  if (!Buffer.isBuffer(apk) || !apk.length || apk.length > MAX_APK_BYTES) throw new Error('Invalid APK bytes');
  return validatePayload({format:1,kind:KIND,keyId:RELEASE_KEY_ID,packageName,
    channel:CHANNELS[packageName],versionName,versionCode,bytes:apk.length,
    sha256:crypto.createHash('sha256').update(apk).digest('hex'),url,minSdk,notes});
}
function signPayload(payload,privateKey) {
  validatePayload(payload);
  const bytes = Buffer.from(JSON.stringify(payload),'utf8');
  if (bytes.length > MAX_MANIFEST_BYTES) throw new Error('APK manifest is too large');
  const signature = crypto.sign('sha256',bytes,{key:privateKey,dsaEncoding:'ieee-p1363'});
  return {algorithm:ALGORITHM,keyId:RELEASE_KEY_ID,payload:bytes.toString('base64url'),signature:signature.toString('base64url')};
}
function decodeBase64Url(value,maximum) {
  if (typeof value !== 'string' || !value || value.length > Math.ceil(maximum * 4 / 3)
      || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Invalid APK signature encoding');
  const bytes = Buffer.from(value,'base64url');
  if (!bytes.length || bytes.length > maximum || bytes.toString('base64url') !== value) {
    throw new Error('Invalid APK signature encoding');
  }
  return bytes;
}
function verifyEnvelope(envelope,publicKey=RELEASE_PUBLIC_KEY) {
  if (!exactKeys(envelope,ENVELOPE_KEYS) || envelope.algorithm !== ALGORITHM || envelope.keyId !== RELEASE_KEY_ID) {
    throw new Error('Invalid signed APK envelope');
  }
  const bytes = decodeBase64Url(envelope.payload,MAX_MANIFEST_BYTES);
  const signature = decodeBase64Url(envelope.signature,64);
  if (signature.length !== 64 || !crypto.verify('sha256',bytes,
      {key:crypto.createPublicKey({key:publicKey,format:'jwk'}),dsaEncoding:'ieee-p1363'},signature)) {
    throw new Error('Invalid APK release signature');
  }
  const json = new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  return validatePayload(JSON.parse(json));
}
function verifyApk(payload,apk,metadata) {
  validatePayload(payload);
  if (!Buffer.isBuffer(apk) || apk.length !== payload.bytes
      || crypto.createHash('sha256').update(apk).digest('hex') !== payload.sha256) {
    throw new Error('APK size or SHA-256 does not match its signed manifest');
  }
  if (metadata && ['packageName','versionName','versionCode','minSdk'].some(key=>metadata[key]!==payload[key])) {
    throw new Error('The APK metadata does not match its signed manifest');
  }
  return true;
}
function requireUpdateFor(payload,{packageName,versionCode,sdk}) {
  validatePayload(payload);
  if (packageName !== payload.packageName) throw new Error('APK belongs to a different application');
  if (!Number.isSafeInteger(versionCode) || payload.versionCode <= versionCode) throw new Error('APK is not a newer version');
  if (!Number.isSafeInteger(sdk) || sdk < payload.minSdk) throw new Error('Android version is too old for this APK');
  return true;
}
module.exports={KIND,MAX_APK_BYTES,MAX_MANIFEST_BYTES,CHANNELS,PAYLOAD_KEYS,ENVELOPE_KEYS,
  RELEASE_KEY_ID,RELEASE_PUBLIC_KEY,ALGORITHM,validateApkUrl,validatePayload,createPayload,
  signPayload,verifyEnvelope,verifyApk,requireUpdateFor};
