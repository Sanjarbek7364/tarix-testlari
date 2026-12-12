const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../www/auth.js'), 'utf8');

function create(overrides = {}) {
  const calls = [];
  const state = {
    user: { uid: 'uid-123', email: 'Learner@example.com', emailVerified: true, displayName: 'Learner' },
    result: {
      expirationTime: Date.now() + 60_000,
      signInProvider: 'google.com',
      claims: {
        sub: 'uid-123', email: 'learner@example.com', email_verified: true,
        aud: 'tarix-testlari', iss: 'https://securetoken.google.com/tarix-testlari', admin: true
      }
    }
  };
  let listener;
  const native = {
    async getCurrentUser() { calls.push('getCurrentUser'); return { user: state.user }; },
    async getIdTokenResult(options) { calls.push(['getIdTokenResult', options.forceRefresh]); return state.result; },
    async getIdToken() { calls.push('getIdToken'); return { token: 'header.payload.signature' }; },
    async signInWithGoogle() { calls.push('signInWithGoogle'); return { user: state.user }; },
    async signOut() { calls.push('signOut'); state.user = null; },
    async addListener(name, callback) { listener = callback; return { remove: async () => {} }; },
    ...overrides
  };
  const window = {
    Capacitor: {
      isNativePlatform: () => true,
      isPluginAvailable: () => true,
      Plugins: { FirebaseAuthentication: native }
    }
  };
  Object.defineProperty(window, 'localStorage', { get() { throw new Error('Credentials must not be persisted by JavaScript'); } });
  vm.runInNewContext(source, { window, Date, Promise, console }, { filename: 'auth.js' });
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
  const { auth, calls } = create();
  configure(auth);
  const user = await auth.signIn();
  assert.equal(user.uid, 'uid-123');
  assert.equal(user.email, 'learner@example.com');
  assert.equal(auth.isVerifiedFor(' LEARNER@example.com '), true);
  assert.equal(auth.isVerifiedFor('admin@example.com'), false);
  assert.equal(auth.isAdmin(), true);
  assert.equal((await auth.getAuthHeaders()).Authorization, 'Bearer header.payload.signature');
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
    return { token: 'header.payload.signature' };
  };
  await assert.rejects(auth.getAuthHeaders(), { code: 'auth/session-changed' });
  assert.equal(auth.getSession(), null);
});

test('a pending sign-in cannot restore identity after sign-out', async () => {
  let release;
  const { auth, native } = create({ signInWithGoogle: () => new Promise(resolve => { release = resolve; }) });
  configure(auth);
  const pending = auth.signIn();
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
