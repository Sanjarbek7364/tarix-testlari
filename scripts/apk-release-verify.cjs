#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {verifyEnvelope,verifyApk} = require('./apk-release-format.cjs');
const {inspectApk} = require('./apk-release-inspect.cjs');
const args = process.argv.slice(2),root=path.resolve(__dirname,'..');
function argument(name,fallback) {
  const i=args.indexOf(name);if(i===-1)return fallback;
  if(!args[i+1]||args[i+1].startsWith('--'))throw new Error('Missing '+name);return args[i+1];
}
try {
  const file=path.resolve(root,argument('--manifest','www/apk-release.json'));
  if(fs.statSync(file).size>100000)throw new Error('Signed APK envelope is too large');
  const payload=verifyEnvelope(JSON.parse(fs.readFileSync(file,'utf8')));
  const apk=argument('--apk');
  if(apk){const resolved=fs.realpathSync(path.resolve(apk));verifyApk(payload,fs.readFileSync(resolved),inspectApk(resolved,argument('--python')));}
  console.log('Verified APK release '+payload.versionName+' (code '+payload.versionCode+') for '+payload.packageName+(apk?' with exact APK bytes and metadata':''));
} catch(error){console.error(error.message);process.exitCode=1;}
