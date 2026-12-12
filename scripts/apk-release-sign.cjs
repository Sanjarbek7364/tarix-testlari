#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {createPayload,signPayload,verifyEnvelope,verifyApk,RELEASE_PUBLIC_KEY} = require('./apk-release-format.cjs');
const {inspectApk} = require('./apk-release-inspect.cjs');
const root = path.resolve(__dirname,'..');
const args = process.argv.slice(2);
function argument(name,fallback) {
  const index = args.indexOf(name);
  if (index === -1) return fallback;
  if (!args[index+1] || args[index+1].startsWith('--')) throw new Error('Missing '+name);
  return args[index+1];
}
try {
  const keyPath=argument('--key'),apkPath=argument('--apk'),url=argument('--url');
  if (!keyPath || !apkPath || !url) throw new Error('Usage: node scripts/apk-release-sign.cjs --key /private/key.pem --apk /audited/app.apk --url https://raw.githubusercontent.com/.../<commit>/releases/apk/<code>/<file>.apk [--output www/apk-release.json]');
  const resolvedKey=fs.realpathSync(path.resolve(keyPath)),resolvedRoot=fs.realpathSync(root);
  if (resolvedKey===resolvedRoot || resolvedKey.startsWith(resolvedRoot+path.sep)) throw new Error('The private signing key must stay outside the repository');
  const privateKey=crypto.createPrivateKey(fs.readFileSync(resolvedKey));
  const publicKey=crypto.createPublicKey(privateKey).export({format:'jwk'});
  if (['kty','crv','x','y'].some(key=>publicKey[key]!==RELEASE_PUBLIC_KEY[key])) throw new Error('The key does not match the APK-pinned release public key');
  const resolvedApk=fs.realpathSync(path.resolve(apkPath));
  const metadata=inspectApk(resolvedApk,argument('--python'));
  for (const [flag,field] of [['--package-name','packageName'],['--version-name','versionName'],['--version-code','versionCode'],['--min-sdk','minSdk']]) {
    const claimed=argument(flag);
    if (claimed!==undefined && String(metadata[field])!==claimed) throw new Error(flag+' differs from the actual APK');
  }
  const apk=fs.readFileSync(resolvedApk);
  const payload=createPayload({...metadata,apk,url,notes:argument('--notes','')});
  const envelope=signPayload(payload,privateKey);
  verifyApk(verifyEnvelope(envelope),apk,metadata);
  const output=path.resolve(root,argument('--output','www/apk-release.json'));
  fs.mkdirSync(path.dirname(output),{recursive:true});
  fs.writeFileSync(output,JSON.stringify(envelope,null,2)+'\n');
  console.log(JSON.stringify({manifest:output,packageName:payload.packageName,versionName:payload.versionName,
    versionCode:payload.versionCode,bytes:payload.bytes,sha256:payload.sha256,certificateSha256:metadata.certificateSha256},null,2));
} catch (error) { console.error(error.message);process.exitCode=1; }
