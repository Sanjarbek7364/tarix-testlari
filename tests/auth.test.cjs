const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../www/auth.js'), 'utf8');
const cloudSource = fs.readFileSync(path.join(__dirname, '../www/cloud.js'), 'utf8');

function tokenFor(result, changes = {}) {
  const payload = { ...result.claims, firebase: { sign_in_provider: result.signInProvider },
    exp: result.expirationTime / 1000, ...changes };
  // Fixture only: signature authenticity is provided by the mocked native SDK.
  return Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url') + '.' +
    Buffer.from(JSON.stringify(payload)).toString('base64url') + '.c2lnbmF0dXJl';
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

const tick = () => new Promise(resolve => setImmediate(resolve));

function create(overrides = {}, clock = Date) {
  const calls = [];
  const state = {
    user: { uid: 'uid-123', email: 'Learner@example.com', emailVerified: true, displayName: 'Learner' },
    result: {
      expirationTime: (Math.floor(Date.now() / 1000) + 60) * 1000,
      signInProvider: 'google.com',
      claims: {
        sub: 'uid-123', email: 'learner@example.com', email_verified: true,
        aud: 'tarix-testlari', iss: 'https://securetoken.google.com/tarix-testlari', admin: true
      }
    }
  };
  let listener;
  const native = {
    async getConfiguration() {
      calls.push('getConfiguration');
      return { configured: true, projectId: 'tarix-testlari', packageName: 'uz.tarix.test.preview' };
    },
    async getCurrentUser() { calls.push('getCurrentUser'); return { user: state.user }; },
    async getIdTokenResult(options) { calls.push(['getIdTokenResult', options.forceRefresh]); return state.result; },
    async getIdToken() { calls.push('getIdToken'); return { token: tokenFor(state.result) }; },
    async signInWithGoogle() { calls.push('signInWithGoogle'); return { user: state.user }; },
    async signOut() { calls.push('signOut'); state.user = null; },
    async addListener(name, callback) { listener = callback; return { remove: async () => {} }; },
    ...overrides
  };
  const window = {
    atob,
    Capacitor: {
      isNativePlatform: () => true,
      isPluginAvailable: () => true,
      Plugins: { FirebaseAuthentication: native }
    }
  };
  Object.defineProperty(window, 'localStorage', { get() { throw new Error('Credentials must not be persisted by JavaScript'); } });
  vm.runInNewContext(source, { window, Date: clock, Promise, console }, { filename: 'auth.js' });
  const auth = window.TarixAuth;
  return { auth, window, native, calls, state, notify: user => listener({ user }) };
}

const configure = auth => auth.configure({ enabled: true, projectId: 'tarix-testlari' });

test('disabled auth never contacts native SDK and refuses authenticated requests', async () => {
  const { auth, calls } = create();
  assert.equal(await auth.restore(), null);
  await assert.rejects(auth.getAuthHeaders(), { code: 'auth/disabled' });
  await assert.rejects(auth.signIn(), { code: 'auth/disabled' });
  assert.deepEqual(calls, []);
  assert.equal(auth.isAdmin(), false);
});

test('missing native plugin fails closed with no legacy-login fallback', async () => {
  const { auth, window, calls } = create();
  window.Capacitor.isPluginAvailable = () => false;
  configure(auth);
  await assert.rejects(auth.signIn(), { code: 'auth/unavailable' });
  assert.equal(auth.getSession(), null);
  assert.deepEqual(calls, []);
});

test('native Google session yields verified identity and a Firebase bearer token', async () => {
  const { auth, calls, state } = create();
  configure(auth);
  const user = await auth.signIn();
  assert.equal(user.uid, 'uid-123');
  assert.equal(user.email, 'learner@example.com');
  assert.equal(auth.isVerifiedFor(' LEARNER@example.com '), true);
  assert.equal(auth.isVerifiedFor('admin@example.com'), false);
  assert.equal(auth.isAdmin(), true);
  assert.equal((await auth.getAuthHeaders()).Authorization, 'Bearer ' + tokenFor(state.result));
  assert.ok(calls.some(call => Array.isArray(call) && call[0] === 'getIdTokenResult' && call[1] === true));
  assert.equal(Object.isFrozen(user), true);
});

test('self-claimed email and truthy admin strings cannot grant administrator status', async () => {
  const { auth, state } = create();
  configure(auth);
  state.result.claims.admin = 'true';
  await auth.restore();
  assert.equal(auth.isAdmin(), false);
  assert.equal(auth.isVerifiedFor('owner@example.com'), false);
});

for (const [label, change] of [
  ['unverified email', state => { state.result.claims.email_verified = false; }],
  ['wrong project', state => { state.result.claims.aud = 'other-project'; }],
  ['wrong issuer', state => { state.result.claims.iss = 'https://attacker.invalid'; }],
  ['different UID', state => { state.result.claims.sub = 'another-user'; }],
  ['expired token', state => { state.result.expirationTime = Date.now() - 1000; }],
  ['non-Google provider', state => { state.result.signInProvider = 'password'; }]
]) {
  test(`${label} cannot become an authenticated session`, async () => {
    const { auth, state, calls } = create();
    configure(auth);
    change(state);
    await assert.rejects(auth.getAuthHeaders(), { code: 'auth/unverified' });
    assert.equal(auth.getSession(), null);
    assert.equal(auth.isAdmin(), false);
    assert.equal(calls.includes('getIdToken'), false);
  });
}

test('failed refresh removes previously verified administrator privileges', async () => {
  const { auth, native } = create();
  configure(auth);
  await auth.restore();
  assert.equal(auth.isAdmin(), true);
  native.getIdTokenResult = async () => { throw new Error('network error'); };
  await assert.rejects(auth.getAuthHeaders(true), { code: 'auth/failed' });
  assert.equal(auth.getSession(), null);
  assert.equal(auth.isAdmin(), false);
});

test('native sign-out invalidates cached identity without deleting local practice data', async () => {
  const { auth, notify } = create();
  configure(auth);
  await auth.restore();
  notify(null);
  assert.equal(auth.getSession(), null);
  assert.equal(auth.isAdmin(), false);
});

test('an account switch during token acquisition returns no authorization header', async () => {
  const { auth, native, state } = create();
  configure(auth);
  native.getIdToken = async () => {
    state.user = { ...state.user, uid: 'different-uid' };
    return { token: tokenFor(state.result) };
  };
  await assert.rejects(auth.getAuthHeaders(), { code: 'auth/session-changed' });
  assert.equal(auth.getSession(), null);
});

test('a pending sign-in cannot restore identity after sign-out', async () => {
  let release;
  const { auth, native } = create({ signInWithGoogle: () => new Promise(resolve => { release = resolve; }) });
  configure(auth);
  const pending = auth.signIn();
  await new Promise(resolve => setImmediate(resolve));
  await auth.signOut();
  release({ user: { uid: 'late-user' } });
  await assert.rejects(pending, { code: 'auth/session-changed' });
  assert.equal(auth.getSession(), null);
});

test('a non-JWT credential is never returned as a bearer token', async () => {
  const { auth } = create({ getIdToken: async () => ({ token: 'anything\r\nX-Evil: header' }) });
  configure(auth);
  await assert.rejects(auth.getAuthHeaders(), { code: 'auth/unverified' });
  assert.equal(auth.isAdmin(), false);
});

test('configuration can be inspected before enabling authentication without reading credentials', async () => {
  const { auth, calls } = create();
  const configuration = await auth.getConfiguration();
  assert.equal(configuration.configured, true);
  assert.equal(configuration.projectId, 'tarix-testlari');
  assert.equal(configuration.packageName, 'uz.tarix.test.preview');
  assert.equal(auth.isEnabled(), false);
  assert.equal(auth.getSession(), null);
  assert.deepEqual(calls, ['getConfiguration']);
});

test('browser and unconfigured APK expose a safe offline configuration result', async () => {
  const browser = create();
  browser.window.Capacitor.isNativePlatform = () => false;
  assert.equal((await browser.auth.getConfiguration()).configured, false);
  assert.deepEqual(browser.calls, []);
  const offline = create({ getConfiguration: async () => ({ configured: false, projectId: '' }) });
  assert.equal((await offline.auth.getConfiguration()).configured, false);
  configure(offline.auth);
  await assert.rejects(offline.auth.signIn(), { code: 'auth/setup-required' });
  assert.equal(offline.calls.includes('signInWithGoogle'), false);
});

test('a different native Firebase project cannot initiate Google sign-in', async () => {
  const { auth, calls } = create({ getConfiguration: async () => ({ configured: true, projectId: 'other-project' }) });
  configure(auth);
  await assert.rejects(auth.signIn(), { code: 'auth/setup-required' });
  assert.equal(calls.includes('signInWithGoogle'), false);
  assert.equal(auth.getSession(), null);
});

test('allowlisted verified Google email can enable administrator UI without a custom claim', async () => {
  const { auth, state } = create();
  delete state.result.claims.admin;
  auth.configure({ enabled: true, projectId: 'tarix-testlari', adminEmails: [' LEARNER@example.com '] });
  await auth.restore();
  assert.equal(auth.isAdmin(), true);
});

test('allowlisted email cannot bypass Firebase identity verification', async () => {
  const { auth, state } = create();
  delete state.result.claims.admin;
  state.result.claims.email_verified = false;
  auth.configure({ enabled: true, projectId: 'tarix-testlari', adminEmails: ['learner@example.com'] });
  await assert.rejects(auth.restore(), { code: 'auth/unverified' });
  assert.equal(auth.isAdmin(), false);
});

test('changing configuration immediately removes earlier allowlist privileges', async () => {
  const { auth, state } = create();
  delete state.result.claims.admin;
  auth.configure({ enabled: true, projectId: 'tarix-testlari', adminEmails: ['learner@example.com'] });
  await auth.restore();
  assert.equal(auth.isAdmin(), true);
  configure(auth);
  assert.equal(auth.isAdmin(), false);
  await auth.restore();
  assert.equal(auth.isAdmin(), false);
});

test('sign-out while configuration is loading never starts a late Google sign-in', async () => {
  let release;
  const { auth, calls } = create({ getConfiguration: () => new Promise(resolve => { release = resolve; }) });
  configure(auth);
  const pending = auth.signIn();
  await auth.signOut();
  release({ configured: true, projectId: 'tarix-testlari' });
  await assert.rejects(pending, { code: 'auth/session-changed' });
  assert.equal(calls.includes('signInWithGoogle'), false);
});

test('native error codes are shown using the localized message', async () => {
  const { auth } = create({ signInWithGoogle: async () => { throw { code: 'auth/cancelled', message: 'SDK internals' }; } });
  configure(auth);
  await assert.rejects(auth.signIn(), error => error.code === 'auth/cancelled' && /bekor qilindi/.test(error.message));
});

test('concurrent cloud profile, progress and wallet reads share one token acquisition', async () => {
  const { auth, window, native, calls, state } = create();
  configure(auth);
  await auth.restore();
  calls.length = 0;
  const gate = deferred();
  native.getIdTokenResult = async options => {
    calls.push(['getIdTokenResult', options.forceRefresh]);
    await gate.promise;
    return state.result;
  };
  const requests = [];
  const fetch = async (url, options) => {
    requests.push({ url, authorization: options.headers.Authorization });
    return { ok: true, status: 200, json: async () => ({ fields: {
      name: { stringValue: 'Learner' }, practiceTokens: { integerValue: '7' },
      purchasedCredits: { integerValue: '50' }
    } }) };
  };
  vm.runInNewContext(cloudSource, { window, fetch, AbortController, setTimeout, clearTimeout }, { filename: 'cloud.js' });
  const cloud = window.TarixCloud;
  cloud.configure({ enabled: true, projectId: 'tarix-testlari', auth });
  const profile = cloud.getProfile();
  await tick();
  assert.equal(auth.getSession().uid, 'uid-123');
  const progress = cloud.getProgress(), wallet = cloud.getWallet();
  gate.resolve();
  const results = await Promise.all([profile, progress, wallet]);
  assert.equal(results[0].name, 'Learner');
  assert.equal(results[1].practiceTokens, 7);
  assert.equal(results[2].purchasedCredits, 50);
  assert.equal(requests.length, 3);
  assert.equal(new Set(requests.map(request => request.authorization)).size, 1);
  assert.equal(calls.filter(call => Array.isArray(call) && call[0] === 'getIdTokenResult').length, 1);
  assert.equal(calls.filter(call => call === 'getIdToken').length, 1);
});

test('a failed shared refresh rejects every waiter and clears administrator privileges', async () => {
  const { auth, native } = create();
  configure(auth);
  await auth.restore();
  const gate = deferred();
  let reads = 0;
  native.getIdTokenResult = async () => { reads++; return gate.promise; };
  const pending = Promise.allSettled([auth.getAuthHeaders(true), auth.getAuthHeaders(), auth.getAuthHeaders(true)]);
  await tick();
  assert.equal(auth.isAdmin(), true);
  gate.reject(new Error('offline'));
  const results = await pending;
  assert.equal(reads, 1);
  assert.ok(results.every(result => result.status === 'rejected' && result.reason.code === 'auth/failed'));
  assert.equal(auth.getSession(), null);
  assert.equal(auth.isAdmin(), false);
});

test('forced callers share one refresh after an in-flight cached-token read', async () => {
  const { auth, native, state } = create();
  configure(auth);
  await auth.restore();
  const gate = deferred(), modes = [];
  native.getIdTokenResult = async options => {
    modes.push(options.forceRefresh);
    if (!options.forceRefresh) await gate.promise;
    return state.result;
  };
  const cached = auth.getAuthHeaders();
  await tick();
  const forcedOne = auth.getAuthHeaders(true), forcedTwo = auth.getAuthHeaders(true);
  gate.resolve();
  await Promise.all([cached, forcedOne, forcedTwo]);
  assert.deepEqual(modes, [false, true]);
});

for (const [label, changes] of [
  ['another UID', { sub: 'other-user' }],
  ['another project', { aud: 'other-project' }],
  ['changed administrator claims', { admin: false }],
  ['changed Pro+ claims', { pro_plus: true }]
]) {
  test(`a bearer token with ${label} is rejected even if the native user is unchanged`, async () => {
    const { auth, native, state } = create();
    configure(auth);
    await auth.restore();
    native.getIdToken = async () => ({ token: tokenFor(state.result, changes) });
    await assert.rejects(auth.getAuthHeaders(), { code: 'auth/unverified' });
    assert.equal(auth.getSession(), null);
    assert.equal(auth.isAdmin(), false);
  });
}

test('a failed header read prevents a concurrent restore from resurrecting stale privileges', async () => {
  const { auth, native, state } = create();
  configure(auth);
  await auth.restore();
  const restoreGate = deferred();
  let reads = 0;
  native.getIdTokenResult = async () => {
    reads++;
    if (reads === 1) return restoreGate.promise;
    throw new Error('refresh failed');
  };
  const restore = auth.restore();
  await tick();
  await assert.rejects(auth.getAuthHeaders(), { code: 'auth/failed' });
  restoreGate.resolve(state.result);
  await assert.rejects(restore, { code: 'auth/session-changed' });
  assert.equal(auth.isAdmin(), false);
});

test('a shared token request cannot finish after an account-switch event', async () => {
  const { auth, native, state, notify } = create();
  configure(auth);
  await auth.restore();
  const gate = deferred();
  native.getIdToken = async () => gate.promise;
  const pending = Promise.allSettled([auth.getAuthHeaders(), auth.getAuthHeaders()]);
  await tick();
  notify({ ...state.user, uid: 'another-user' });
  gate.resolve({ token: tokenFor(state.result) });
  const results = await pending;
  assert.ok(results.every(result => result.status === 'rejected' && result.reason.code === 'auth/session-changed'));
  assert.equal(auth.getSession(), null);
});

test('cached administrator privileges expire even while a shared refresh is pending', async () => {
  let now = Date.now();
  const { auth, native, state } = create({}, { now: () => now });
  configure(auth);
  await auth.restore();
  const gate = deferred();
  native.getIdTokenResult = async () => gate.promise;
  const pending = auth.getAuthHeaders(true);
  await tick();
  now = state.result.expirationTime + 1;
  assert.equal(auth.getSession(), null);
  assert.equal(auth.isAdmin(), false);
  state.result = { ...state.result, expirationTime: (Math.floor(now / 1000) + 60) * 1000 };
  gate.resolve(state.result);
  await pending;
  assert.equal(auth.getSession().expiresAt, state.result.expirationTime);
  assert.equal(auth.isAdmin(), true);
});
