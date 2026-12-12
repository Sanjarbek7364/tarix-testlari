#!/usr/bin/env node
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {verifyEnvelope}=require('./release-format.cjs');
const root=path.resolve(__dirname,'..');
try{
 const file=path.resolve(root,process.argv[2]||'www/release-manifest.json');
 const payload=verifyEnvelope(JSON.parse(fs.readFileSync(file,'utf8')));
 const git=(...args)=>execFileSync('git',args,{cwd:root,maxBuffer:20*1024*1024});
 const version=JSON.parse(git('show',payload.commit+':www/version.json').toString());
 if(version.version!==payload.version||version.minApkCode!==payload.minApkCode)throw new Error('Manifest metadata does not match signed source commit');
 for(const asset of payload.files){
  const bytes=git('show',payload.commit+':www/'+asset.path);
  if(bytes.length!==asset.bytes||crypto.createHash('sha256').update(bytes).digest('hex')!==asset.sha256)throw new Error('Asset mismatch: '+asset.path);
 }
 console.log('Verified signed release '+payload.version+' from '+payload.commit);
}catch(error){console.error(error.message);process.exitCode=1;}
