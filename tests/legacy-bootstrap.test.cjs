const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'www/app.js'), 'utf8');
const block = source.slice(source.indexOf('// ===== APK BOOTSTRAP'), source.indexOf('// ===== KIRISH / GOOGLE PROFIL'));
const keys = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const publicJwk = keys.publicKey.export({ format: 'jwk' });
const keyId = 'tarix-ota-p256-20261212';
const payload = overrides => ({
  format: 1, kind: 'android-apk', keyId, packageName: 'uz.tarix.test.preview', channel: 'preview',
  versionCode: 4, versionName: '2.0.1-preview', bytes: 7238281, sha256: 'a'.repeat(64),
  url: 'https://raw.githubusercontent.com/Sanjarbek7364/tarix-testlari/' + 'a'.repeat(40) + '/releases/apk/4/Tarix-testlari-2.0.1-preview.apk',
  minSdk: 26, notes: 'Android yangilanishlari', ...overrides,
});
function envelope(data = payload(), privateKey = keys.privateKey) {
  const bytes = Buffer.from(JSON.stringify(data));
  return { algorithm: 'ECDSA-P256-SHA256', keyId, payload: bytes.toString('base64url'),
    signature: crypto.sign('sha256', bytes, { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url') };
}
function runtime({ response = envelope(), status = 200, cryptoAvailable = true, clipboard, execCommand = false, native = true } = {}) {
  const nodes = new Map(), requests = [], navigations = [], timers = [], storage = new Map();
  const element = tag => {
    const node = { tagName: tag, id: '', textContent: '', value: '', className: '', disabled: false, listeners: {},
      focus() {}, select() { this.selected = true; }, addEventListener(type, fn) { this.listeners[type] = fn; },
      appendChild(child) { if (child.id) nodes.set(child.id, child); return child; },
      remove() { nodes.delete(this.id); },
    };
    Object.defineProperty(node, 'innerHTML', { set(value) { this.html = value; for (const match of value.matchAll(/id="([^"]+)"/g)) { const item = element('input'); item.id = match[1]; nodes.set(item.id, item); } }, get() { return this.html || ''; } });
    return node;
  };
  ['upd-h', 'upd-h-msg', 'upd-w', 'upd-w-msg'].forEach(id => { const n = element('div'); n.id = id; nodes.set(id, n); });
  const context = vm.createContext({
    crypto: cryptoAvailable ? crypto.webcrypto : {}, Uint8Array, TextDecoder, AbortController, URL,
    atob: value => Buffer.from(value, 'base64').toString('binary'),
    document: { createElement: element, getElementById: id => nodes.get(id), body: element('body'), execCommand: () => execCommand },
    navigator: { clipboard },
    location: { assign: url => navigations.push(url), reload() { navigations.push('reload'); } },
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)) },
    fetch: async (url, options) => { requests.push({ url, options }); return { status, ok: status >= 200 && status < 300, text: async () => JSON.stringify(response) }; },
    setTimeout: (fn, ms) => { const item = { fn, ms }; timers.push(item); return item; }, clearTimeout() {},
    S: { user: { email: 'learner@example.test', name: 'Learner', handle: 'learner', passHash: 'LOCAL-SECRET', role: 'admin', plan: 'pro_plus' }, tokens: 123, results: { '6-0': '9/10' }, unlocked: [6, 7], stats: { tests: 1, right: 9, answered: 10 } },
    normEmail: value => String(value || '').trim().toLowerCase(), safeAvatarSrc: () => '', isProPlus: () => true,
    esc: value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char])),
    ICO: { refresh: 'refresh', check: 'check' }, verLabel: () => 'v1.10.1', updating: false,
    closeModal() { nodes.delete('tarix-modal'); }, showModal(options) { context.lastModal = options; },
    Capacitor: { isNativePlatform: () => native, isPluginAvailable: () => false },
    TARIX_UPDATER: { update: async () => { context.webCalls++; return { updated: false, version: '1.10.1' }; } },
    webCalls: 0,
  });
  context.window = context;
  vm.runInContext(block.replace(/const LEGACY_APK_PUBLIC_KEY=\{[^;]+\};/, 'const LEGACY_APK_PUBLIC_KEY=' + JSON.stringify(publicJwk) + ';'), context);
  return { context, nodes, navigations, requests, timers, storage, run: code => vm.runInContext(code, context) };
}

test('a valid signed APK offer takes priority without pretending Android installed it', async () => {
  const r = runtime();
  await r.run("checkUpdate('upd-h','upd-h-msg')");
  assert.equal(r.context.webCalls, 0);
  assert.match(r.nodes.get('tarix-modal').innerHTML, /2\.0\.1-preview/);
  assert.match(r.nodes.get('tarix-modal').innerHTML, /Eski .*yoniga .*o‘rnatiladi/);
  assert.deepEqual(r.navigations, [], 'Displaying an offer must not launch a browser without another user action');
  assert.equal(r.requests[0].options.redirect, 'error');
  assert.equal(r.nodes.get('upd-h').disabled, false);
  const previous = JSON.stringify(r.context.S);
  r.run('legacyOpenApk()');
  assert.deepEqual(r.navigations, [payload().url]);
  assert.equal(JSON.stringify(r.context.S), previous, 'Opening the APK must not clear the original account, results or balance');
});

test('tampered or wrong-key metadata cannot produce a download offer', async () => {
  const valid = envelope();
  const tampered = { ...valid, payload: Buffer.from(JSON.stringify(payload({ versionCode: 8 }))).toString('base64url') };
  const wrong = envelope(payload(), crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey);
  for (const response of [tampered, wrong, { ...valid, algorithm: 'none' }, { ...valid, keyId: 'other-key' }]) {
    const r = runtime({ response });
    await assert.rejects(r.run('legacyReadApkRelease()'));
    r.run('legacyOpenApk()');
    assert.deepEqual(r.navigations, []);
  }
});

test('signed wrong kind, package, mutable host/path, credentials, query or fragment is rejected', async () => {
  const values = [
    { kind: 'web-ota' }, { packageName: 'different.app' }, { versionCode: 3 }, { versionCode: 4.5 }, { bytes: 0 },
    { channel: 'stable' }, { minSdk: 40 }, { url: payload().url.replace('raw.githubusercontent.com', 'example.test') },
    { url: payload().url.replace('a'.repeat(40), 'main') }, { url: payload().url + '?fake=1' }, { url: payload().url + '#other' },
    { url: payload().url.replace('https://', 'https://user@') }, { url: payload().url.replace('/apk/4/', '/apk/5/') },
  ];
  for (const override of values) {
    const r = runtime({ response: envelope(payload(override)) });
    await assert.rejects(r.run('legacyReadApkRelease()'), JSON.stringify(override));
    assert.deepEqual(r.navigations, []);
  }
});

test('missing crypto fails safely while missing APK publication keeps legacy WebOTA available', async () => {
  const absentCrypto = runtime({ cryptoAvailable: false });
  await assert.rejects(absentCrypto.run('legacyReadApkRelease()'));
  const r = runtime({ status: 404 });
  r.context.TARIX_UPDATER.update = async () => { r.context.webCalls++; return { updated: true, version: '1.10.2', notes: 'Legacy update' }; };
  await r.run("checkUpdate('upd-h','upd-h-msg')");
  assert.equal(r.context.webCalls, 1);
  assert.equal(r.timers.filter(x => x.ms === 900).length, 1);
  assert.match(r.nodes.get('upd-h-msg').textContent, /1\.10\.2/);
});

test('invalid APK metadata does not falsely report that the Android app is current', async () => {
  const r = runtime({ response: { algorithm: 'none' } });
  await r.run("checkUpdate('upd-h','upd-h-msg')");
  assert.equal(r.context.webCalls, 1);
  assert.match(r.nodes.get('upd-h-msg').className, /err/);
  assert.match(r.nodes.get('upd-h-msg').textContent, /tasdiqlanmadi/);
  assert.deepEqual(r.navigations, []);
});

test('legacy backup preserves learning and old claims without credentials or automatic paid grants', () => {
  const r = runtime();
  r.context.S.results.constructor = '99/99';
  r.context.S.results.bad = '21/10';
  const backup = JSON.parse(r.run('JSON.stringify(legacyBackupPayload())'));
  assert.equal(backup.format, 'tarix-testlari-backup');
  assert.equal(backup.version, 2);
  assert.deepEqual(backup.learning.results, { '6-0': '9/10' });
  assert.deepEqual(backup.learning.unlocked, [6, 7]);
  assert.equal(backup.learning.practiceTokens, 0);
  assert.equal(backup.legacyClaim.claimedTokens, 123);
  assert.equal(backup.legacyClaim.claimedProPlus, true);
  assert.doesNotMatch(JSON.stringify(backup), /LOCAL-SECRET|passHash|"role"|"plan"|purchasedCredits/);
});

test('clipboard rejection leaves selectable backup text and reports manual copy honestly', async () => {
  const r = runtime({ clipboard: { writeText: async () => { throw new Error('Denied'); } } });
  r.run('legacyShowBackup()');
  const field = r.nodes.get('legacy-backup-text');
  assert.match(field.value, /tarix-testlari-backup/);
  await r.run('legacyCopyBackup()');
  assert.equal(field.selected, true);
  assert.match(r.nodes.get('legacy-backup-status').textContent, /Avtomatik nusxalanmadi/);
});

test('bootstrap introduction is shown once only in the old native shell', () => {
  const r = runtime();
  r.run('legacyAnnounceBootstrap()');
  assert.equal(r.context.lastModal.confirmText, 'Yangilanishni tekshirish');
  r.context.lastModal = null;
  r.run('legacyAnnounceBootstrap()');
  assert.equal(r.context.lastModal, null);
  const web = runtime({ native: false });
  web.run('legacyAnnounceBootstrap()');
  assert.equal(web.context.lastModal, undefined);
});

test('legacy metadata stays usable by the original APK code1 and does not advertise a completed v2', () => {
  const version = JSON.parse(fs.readFileSync(path.join(root, 'www/version.json'), 'utf8'));
  assert.match(version.version, /^1\.\d+\.\d+$/);
  assert.equal(version.minApkCode, 1);
  assert.doesNotMatch(source, /Continue with Google/);
  new vm.Script(source);
});
