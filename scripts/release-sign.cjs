#!/usr/bin/env node
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {RELEASE_PUBLIC_KEY,RELEASE_FILES,createPayload,signPayload,verifyEnvelope}=require('./release-format.cjs');
const root=path.resolve(__dirname,'..');
const args=process.argv.slice(2);
function argument(name,fallback){const i=args.indexOf(name);if(i===-1)return fallback;if(!args[i+1]||args[i+1].startsWith('--'))throw new Error('Missing '+name);return args[i+1];}
try{
 const keyPath=argument('--key');
 if(!keyPath)throw new Error('Usage: node scripts/release-sign.cjs --key /private/ota-signing-private.pem [--ref HEAD] [--output www/release-manifest.json]');
 const resolvedKey=fs.realpathSync(path.resolve(keyPath));
 if(resolvedKey===root||resolvedKey.startsWith(root+path.sep))throw new Error('The private signing key must stay outside the repository');
 const git=(...command)=>execFileSync('git',command,{cwd:root,maxBuffer:20*1024*1024});
 if(git('status','--porcelain').toString().trim())throw new Error('Commit and verify all changes before signing a release');
 const ref=argument('--ref','HEAD');
 const commit=git('rev-parse','--verify',ref+'^{commit}').toString().trim();
 if(!/^[a-f0-9]{40}$/.test(commit))throw new Error('Invalid immutable source commit');
 const version=JSON.parse(git('show',commit+':www/version.json').toString());
 const privateKey=crypto.createPrivateKey(fs.readFileSync(resolvedKey));
 const actual=crypto.createPublicKey(privateKey).export({format:'jwk'});
 if(actual.kty!==RELEASE_PUBLIC_KEY.kty||actual.crv!==RELEASE_PUBLIC_KEY.crv||actual.x!==RELEASE_PUBLIC_KEY.x||actual.y!==RELEASE_PUBLIC_KEY.y)throw new Error('The supplied key does not match the public key pinned in the APK');
 const files=Object.fromEntries(RELEASE_FILES.map(name=>[name,git('show',commit+':www/'+name)]));
 const envelope=signPayload(createPayload({...version,commit,files}),privateKey);
 verifyEnvelope(envelope);
 const target=path.resolve(root,argument('--output','www/release-manifest.json'));
 fs.mkdirSync(path.dirname(target),{recursive:true});
 fs.writeFileSync(target,JSON.stringify(envelope,null,2)+'\n');
 console.log('Signed release '+version.version+' from '+commit+'; manifest: '+target);
}catch(error){console.error(error.message);process.exitCode=1;}
