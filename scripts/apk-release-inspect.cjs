'use strict';
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const {MAX_APK_BYTES} = require('./apk-release-format.cjs');

// Metadata is extracted from AndroidManifest.xml, not inferred from a filename
// or supplied release flags. The installer still verifies Android signatures.
function inspectApk(apkPath,python=process.env.TARIX_APK_PYTHON || 'python3') {
  const stat = fs.statSync(apkPath);
  if (!stat.isFile() || stat.size < 1 || stat.size > MAX_APK_BYTES) throw new Error('Invalid APK file size');
  const source = [
    'import sys,json,hashlib',
    'from loguru import logger',
    'logger.remove()',
    'from androguard.core.apk import APK',
    'apk=APK(sys.argv[1])',
    'assert apk.is_valid_APK(), "Not a valid Android APK"',
    'assert apk.is_signed_v2() or apk.is_signed_v3(), "A signed APK is required"',
    'certificates=apk.get_certificates_der_v3() if apk.is_signed_v3() else apk.get_certificates_der_v2()',
    'assert certificates, "APK signing certificate missing"',
    'print(json.dumps({"packageName":apk.get_package(),"versionName":apk.get_androidversion_name(),"versionCode":int(apk.get_androidversion_code()),"minSdk":int(apk.get_min_sdk_version()),"certificateSha256":[hashlib.sha256(c).hexdigest() for c in certificates]}))'
  ].join('\n');
  let raw;
  try { raw = execFileSync(python,['-c',source,apkPath],{encoding:'utf8',maxBuffer:1024*1024,timeout:60000,stdio:['ignore','pipe','pipe']}); }
  catch (error) {
    const detail = String(error.stderr || error.message || '').split('\n').filter(Boolean).slice(-2).join(' ');
    throw new Error('Could not inspect the APK. Use Python with androguard 4.1.4 installed. '+detail);
  }
  const data = JSON.parse(raw);
  if (typeof data.packageName!=='string' || typeof data.versionName!=='string'
      || !Number.isSafeInteger(data.versionCode) || !Number.isSafeInteger(data.minSdk)) {
    throw new Error('APK inspection returned invalid metadata');
  }
  return data;
}
module.exports={inspectApk};
