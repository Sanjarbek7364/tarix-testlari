const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const json = file => JSON.parse(read(file));

function javascriptFiles(directory) {
  return fs.readdirSync(path.join(root, directory), { withFileTypes: true })
    .flatMap(entry => entry.isDirectory()
      ? javascriptFiles(path.join(directory, entry.name))
      : entry.name.endsWith('.js') ? [path.join(directory, entry.name)] : []);
}

const sourceFiles = javascriptFiles('www');
for (const file of sourceFiles) new vm.Script(read(file), { filename: file });
console.log(`Syntax OK: ${sourceFiles.length} shipped JavaScript files`);

const version = json('www/version.json');
const pkg = json('package.json');
const lock = json('package-lock.json');
const capacitor = json('capacitor.config.json');
const gradle = read('android/app/build.gradle');
const boot = read('www/boot.js');
const numericVersion = /^\d+\.\d+\.\d+$/;

assert.match(version.version, numericVersion, 'OTA version must have three numeric components');
assert(Number.isSafeInteger(version.minApkCode) && version.minApkCode > 0,
  'minApkCode must be a positive safe integer');

const nativeCodeMatch = gradle.match(/\bversionCode\s*(?:=\s*)?(\d+)/);
const nativeNameMatch = gradle.match(/\bversionName\s*(?:=\s*)?["']([^"']+)["']/);
const bundledCodeMatch = boot.match(/\bAPK_CODE\s*=\s*(\d+)/);
assert(nativeCodeMatch && nativeNameMatch, 'Android versionCode and versionName are required');
assert(bundledCodeMatch, 'OTA compatibility must declare the bundled APK_CODE');
const nativeCode = Number(nativeCodeMatch[1]);
const nativeName = nativeNameMatch[1];
assert(Number.isSafeInteger(nativeCode) && nativeCode > 0, 'Invalid Android versionCode');
assert(nativeCode >= version.minApkCode, 'This APK is below the minimum required by its web bundle');
assert.equal(Number(bundledCodeMatch[1]), nativeCode,
  'boot.js APK_CODE must match Android versionCode; otherwise OTA compatibility checks are wrong');

assert.equal(lock.name, pkg.name, 'package-lock name must match package.json');
assert.equal(lock.version, pkg.version, 'package-lock version must match package.json');
assert.equal(lock.packages?.['']?.version, pkg.version, 'Lockfile root package version is out of sync');
assert.deepEqual(lock.packages?.['']?.dependencies || {}, pkg.dependencies || {},
  'Lockfile dependencies are out of sync; regenerate before running npm ci');
assert.equal(capacitor.webDir, 'www', 'The Android build must package the verified www directory');
const applicationId = gradle.match(/\bapplicationId\s*(?:=\s*)?["']([^"']+)["']/);
assert(applicationId, 'Android applicationId is required');
assert.equal(applicationId[1], capacitor.appId,
  'Changing the Android identity accidentally would prevent an in-place update');

const versions = `web=${version.version}, Android=${nativeName}, package=${pkg.version}`;
const aligned = version.version === nativeName && nativeName === pkg.version;
if (process.argv.includes('--strict-versions')) {
  assert(aligned, `Release version labels must be aligned: ${versions}`);
} else if (!aligned) {
  console.warn(`Version labels are not aligned (${versions}); this is not a coordinated release. Run with --strict-versions before release.`);
}
console.log(`Release compatibility OK: APK code ${nativeCode}, minimum ${version.minApkCode}`);

const testDirectory = path.join(root, 'tests');
if (fs.existsSync(testDirectory)) {
  const tests = fs.readdirSync(testDirectory)
    .filter(file => file.endsWith('.test.cjs'))
    .sort()
    .map(file => path.join('tests', file));
  if (tests.length) {
    const result = spawnSync(process.execPath, ['--test', '--test-reporter=spec', ...tests], {
      cwd: root, stdio: 'inherit', timeout: 120000,
    });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(result.status || 1);
  }
}
