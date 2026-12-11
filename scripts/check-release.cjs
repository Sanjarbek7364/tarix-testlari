const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
for (const file of ['www/boot.js','www/app.js','www/data/config.js','www/data/books.js','www/sw.js']) {
  new vm.Script(fs.readFileSync(file,'utf8'), {filename:file});
  console.log('Syntax OK:',file);
}
const version = JSON.parse(fs.readFileSync('www/version.json','utf8'));
assert.match(version.version,/^\d+\.\d+\.\d+$/);
assert(Number.isInteger(version.minApkCode) && version.minApkCode > 0);
const gradle = fs.readFileSync('android/app/build.gradle','utf8');
assert(Number(gradle.match(/versionCode\s+(\d+)/)[1]) >= version.minApkCode);
console.log('Release metadata OK');
