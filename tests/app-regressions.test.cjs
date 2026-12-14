const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const clone = value => JSON.parse(JSON.stringify(value));
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const settle = () => new Promise(resolve => setImmediate(resolve));
const identity = (email = 'learner@example.test', options = {}) => ({
  uid: 'uid_' + email.replace(/[^a-z0-9]/g, '_'), email,
  displayName: 'Learner', emailVerified: true, provider: 'google.com',
  admin: false, proPlus: false, ...options,
});

// Exercise the shipped app and its startup through the authenticated module
// boundary. The real REST/rules protocol is tested separately by cloud tests.
// Any direct network request from app.js is a test failure.
function appRuntime({ cloud = {}, auth = {}, saved = {}, configured = false,
  restoredSession = null } = {}) {
  const storage = new Map(Object.entries(saved));
  const nodes = new Map(), cloudCalls = [], authCalls = [], requests = [];
  let session = null;
  const classList = () => ({ add() {}, remove() {}, toggle() {}, contains() { return false; } });
  function element(tagName = 'div') {
    return {
      tagName, id: '', innerHTML: '', textContent: '', value: '', style: {},
      classList: classList(), disabled: false, listeners: {},
      addEventListener(event, listener) { this.listeners[event] = listener; },
      remove() { if (nodes.get(this.id) === this) nodes.delete(this.id); },
      appendChild(child) { if (child.id) nodes.set(child.id, child); return child; },
      querySelector() { return null; }, querySelectorAll() { return []; },
      closest() { return null; },
      setAttribute(name, value) { this[name] = value; },
      removeAttribute(name) { delete this[name]; },
      getAttribute(name) { return this[name] || null; },
      focus() {}, scrollIntoView() {}, click() {},
    };
  }
  const app = element();
  app.id = 'app';
  nodes.set('app', app);
  const defaults = {
    getProfile: async () => null,
    getProgress: async () => null,
    getWallet: async ({ session: active }) => ({ uid: active.uid, purchasedCredits: 0, proPlus: false }),
    getMigration: async () => null,
    getLegacyProfile: async () => null,
    saveProfile: async (value, { session: active }) => ({ ...value, uid: active.uid }),
    saveProgress: async value => value,
    listOrders: async () => [],
    listUsers: async () => [],
    listMigrations: async () => [],
    submitOrder: async (order, { session: active }) => ({ ...order, uid: active.uid, status: 'pending' }),
    reviewOrder: async () => { throw new Error('No review fixture'); },
    requestMigration: async (claim, { session: active }) => ({ ...claim, uid: active.uid, status: 'pending' }),
    reviewMigration: async () => { throw new Error('No migration fixture'); },
  };
  const TarixCloud = { configure(value) { this.configuration = value; } };
  for (const name of Object.keys(defaults)) {
    TarixCloud[name] = async (...args) => {
      const current = session && { ...session };
      cloudCalls.push({ name, args: clone(args), uid: current?.uid });
      if (!current) throw new Error('Authenticated cloud boundary requires a session');
      return (cloud[name] || defaults[name])(...args, { session: current });
    };
  }
  const TarixAuth = {
    configure(value) { this.configuration = value; },
    getSession: () => session,
    isAdmin: () => Boolean(session?.admin),
    getConfiguration: async () => ({ available: true, configured,
      projectId: 'isolated-test-project' }),
    restore: async () => { authCalls.push('restore'); session = restoredSession; return session; },
    signIn: async () => { authCalls.push('signIn'); session = auth.signIn ? await auth.signIn() : identity(); return session; },
    signOut: async () => { authCalls.push('signOut'); session = null; if (auth.signOut) await auth.signOut(); },
  };
  const context = vm.createContext({
    console, setTimeout, clearTimeout, setInterval, clearInterval,
    AbortController, TextEncoder, URL, Blob,
    TarixCloud, TarixAuth,
    navigator: {}, location: { reload() {} },
    document: {
      getElementById: id => nodes.get(id) || null,
      createElement: element, querySelectorAll: () => [],
      body: element('body'), head: element('head'),
      addEventListener() {},
    },
    localStorage: {
      getItem: key => storage.has(key) ? storage.get(key) : null,
      setItem: (key, value) => storage.set(key, String(value)),
      removeItem: key => storage.delete(key),
    },
    fetch: async (...args) => { requests.push(args); throw new Error('Unexpected direct network request from app.js'); },
    addEventListener() {}, prompt: () => 'Test reason', confirm: () => false,
  });
  context.window = context;
  vm.runInContext(`
    const CONFIG = {
      startTokens:10,rightTokens:3,wrongTokens:1,minutes:25,
      price:{6:0,7:50},specialPrice:100,freeEmails:[],proPlusEmails:[],
      packs:[{id:'token50',tokens:50,sum:5000,label:'Test',badge:''}],
      payment:{card:'',holder:'Test',adminEmails:['admin@example.test']},
      firebase:{projectId:'isolated-test-project',apiKey:'not-a-real-key'}
    };
    const BOOKS = {6:{title:'Tarix',topics:[]}};
  `, context);
  vm.runInContext(fs.readFileSync(path.join(root, 'www/app.js'), 'utf8'), context, { filename: 'www/app.js' });
  const run = source => vm.runInContext(source, context);
  return {
    run, context, requests, app, nodes, storage, cloudCalls, authCalls,
    ready: run('identitySetupTask'),
    node(id) { const value = element(); value.id = id; nodes.set(id, value); return value; },
    setSession(value) { session = value; },
    user(email = 'learner@example.test', { verified = true, admin = false, uid } = {}) {
      const active = identity(email, { admin, ...(uid ? { uid } : {}) });
      session = verified ? active : null;
      context.testUser = { email, uid: verified ? active.uid : '', name: 'Learner',
        handle: 'learner', id: '12345', plan: 'standard', joinedYear: 2026 };
      run(`authGeneration++; S=defaultState(); S.user=testUser;
        CLOUD_READY_UID=TarixAuth.getSession()?.uid||''; CLOUD_STATUS='synced';
        CLOUD_ERROR=''; walletSnapshot=null;`);
      return active;
    },
    adopt(value = identity()) {
      session = value;
      context.nextIdentity = value;
      return run('adoptGoogleSession(nextIdentity, ++authGeneration)');
    },
    state: () => clone(run('S')),
  };
}

function pendingOrder(overrides = {}) {
  return { id: 'ord_1000_abcd', email: 'learner@example.test', userName: 'Learner',
    userHandle: 'learner', userId: '12345', tokens: 50, sum: 5000, packId: 'token50',
    packLabel: 'Test', note: '', receipt: 'data:image/png;base64,YQ==',
    status: 'pending', rejectReason: '', createdAt: 1000, reviewedAt: 0, reviewedBy: '',
    ...overrides };
}

function savedProfile(overrides = {}) {
  return { schemaVersion: 2, email: 'learner@example.test', name: 'Learner', id: '12345',
    handle: 'learner', plan: 'standard', tokens: 10, appliedPurchasedCredits: 50,
    unlocked: [6, 7], results: { '6-0': '9/10' },
    stats: { tests: 2, right: 9, answered: 10 }, updatedAt: 2000, ...overrides };
}

function installReceiptNodes(runtime) {
  for (const id of ['rcpt-file', 'rcpt-file-lbl', 'rcpt-prev', 'rcpt-pack',
    'rcpt-note', 'rcpt-err', 'rcpt-send']) runtime.node(id);
}

test('typed admin email and a local PRO+ claim never grant verified privileges', async () => {
  const runtime = appRuntime();
  await runtime.ready;
  runtime.user('admin@example.test', { verified: false });
  runtime.run(`S.user.plan='pro_plus'; CONFIG.proPlusEmails=['admin@example.test'];`);
  assert.equal(runtime.run('isAdmin()'), false);
  assert.equal(runtime.run('isProPlus()'), false);
  await runtime.run('wallet()');
  assert.match(runtime.app.innerHTML, /Google hisobingiz/);
  assert.equal(runtime.cloudCalls.length, 0);
  runtime.context.order = pendingOrder({ email: 'admin@example.test' });
  await assert.rejects(runtime.run('cloudPushOrder(order)'), /Google/);
  assert.equal(runtime.requests.length, 0);
});

test('cloud access requires both the matching verified user and initialized cloud state', async () => {
  const runtime = appRuntime();
  await runtime.ready;
  runtime.user();
  runtime.context.order = pendingOrder();
  runtime.setSession(identity('other@example.test'));
  await assert.rejects(runtime.run('cloudPushOrder(order)'), /Google/);
  runtime.setSession(identity());
  runtime.run('CLOUD_READY_UID="";');
  await assert.rejects(runtime.run('cloudPushOrder(order)'), /Bulutga/);
  assert.equal(runtime.cloudCalls.length, 0);
});

test('order upload failure keeps the outbox receipt pending and retryable', async () => {
  for (const message of ['PERMISSION_DENIED', 'Network unavailable']) {
    const runtime = appRuntime({ cloud: { submitOrder: async () => { throw new Error(message); } } });
    await runtime.ready;
    runtime.user();
    runtime.context.order = pendingOrder({ deliveryState: 'unsent' });
    runtime.run('upsertLocalOrder(order); wallet=async()=>{};');
    const button = runtime.node('retry');
    runtime.context.retryButton = button;
    await runtime.run("retryOrderUpload('ord_1000_abcd',retryButton)");
    const stored = JSON.parse(runtime.storage.get('tarix_orders'))[0];
    assert.equal(stored.status, 'pending');
    assert.equal(stored.deliveryState, 'unsent');
    assert.equal(button.disabled, false);
    assert.match(button.textContent, /Yuborilmadi/);
  }
});

test('successful order upload accepts the authenticated boundary canonical response', async () => {
  const runtime = appRuntime({ cloud: { submitOrder: async order => ({ ...order,
    status: 'approved', reviewedAt: 9000, reviewedBy: 'admin@example.test' }) } });
  await runtime.ready;
  runtime.user();
  runtime.context.order = pendingOrder();
  assert.equal(await runtime.run('cloudPushOrder(order)'), true);
  assert.equal(runtime.context.order.status, 'approved');
  assert.equal(runtime.context.order.deliveryState, 'sent');
  assert.equal(runtime.cloudCalls[0].name, 'submitOrder');
  assert.equal(runtime.cloudCalls[0].args[0].packId, 'token50');
  assert.equal(runtime.requests.length, 0);
});

test('retry recovers an already rejected receipt without resetting the server review', async () => {
  const existing = pendingOrder({ status: 'rejected', rejectReason: 'Invalid receipt',
    reviewedAt: 9000, reviewedBy: 'admin@example.test' });
  const runtime = appRuntime({ cloud: { submitOrder: async () => existing } });
  await runtime.ready;
  runtime.user();
  runtime.context.order = pendingOrder({ deliveryState: 'unsent' });
  runtime.run('upsertLocalOrder(order); wallet=async()=>{};');
  await runtime.run("retryOrderUpload('ord_1000_abcd')");
  const stored = JSON.parse(runtime.storage.get('tarix_orders'))[0];
  assert.equal(stored.status, 'rejected');
  assert.equal(stored.rejectReason, 'Invalid receipt');
  assert.equal(stored.reviewedAt, 9000);
  assert.equal(stored.deliveryState, 'sent');
  assert.equal(runtime.cloudCalls.filter(call => call.name === 'submitOrder').length, 1);
});

test('a lost upload response can be retried from the dialog with the same submission identity', async () => {
  let remote = null;
  const runtime = appRuntime({ cloud: { submitOrder: async order => {
    if (remote) return remote;
    remote = { ...order };
    throw new Error('Response lost after commit');
  } } });
  await runtime.ready;
  runtime.user();
  installReceiptNodes(runtime);
  runtime.run("compressReceipt=async()=> 'data:image/png;base64,YQ=='; wallet=async()=>{}; buyPack(0);");
  await runtime.nodes.get('rcpt-file').listeners.change({ target: { files: [{ name: 'receipt.png' }] } });
  const modal = runtime.nodes.get('tarix-modal'), button = runtime.nodes.get('rcpt-send');
  await modal.listeners.click({ target: button });
  assert.equal(JSON.parse(runtime.storage.get('tarix_orders'))[0].deliveryState, 'unsent');
  assert.equal(button.disabled, false);
  const originalId = remote.id;
  remote = { ...remote, status: 'approved', reviewedAt: 9000, reviewedBy: 'admin@example.test' };
  await modal.listeners.click({ target: button });
  const saved = JSON.parse(runtime.storage.get('tarix_orders'));
  assert.equal(saved.length, 1);
  assert.equal(saved[0].id, originalId);
  assert.equal(saved[0].status, 'approved');
  assert.equal(saved[0].deliveryState, 'sent');
  assert.equal(saved[0].reviewedAt, 9000);
});

test('changing account during an upload cannot confirm or show the previous account receipt', async () => {
  const response = deferred();
  const runtime = appRuntime({ cloud: { submitOrder: () => response.promise } });
  await runtime.ready;
  runtime.user();
  runtime.context.order = pendingOrder({ deliveryState: 'unsent' });
  const sending = runtime.run('cloudPushOrder(order)');
  runtime.user('other@example.test');
  response.resolve(pendingOrder({ status: 'approved' }));
  await assert.rejects(sending, /Hisob o‘zgardi/);
  assert.equal(runtime.context.order.status, 'pending');
  assert.equal(runtime.context.order.deliveryState, 'unsent');
  assert.equal(runtime.state().user.email, 'other@example.test');
});

test('a stale remote receipt cannot undo a newer confirmed local review', async () => {
  const runtime = appRuntime({ cloud: { listOrders: async () => [pendingOrder()] } });
  await runtime.ready;
  runtime.user();
  runtime.context.confirmed = pendingOrder({ status: 'approved', reviewedAt: 5000 });
  runtime.run('upsertLocalOrder(confirmed);');
  const orders = await runtime.run('getOrders()');
  assert.equal(orders[0].status, 'approved');
  assert.equal(JSON.parse(runtime.storage.get('tarix_orders'))[0].status, 'approved');
});

test('admin receipt listing never caches another person receipt on a shared device', async () => {
  const runtime = appRuntime({ cloud: { listOrders: async () => [pendingOrder()] } });
  await runtime.ready;
  runtime.user('admin@example.test', { admin: true });
  const rows = await runtime.run('getOrders()');
  assert.equal(rows.length, 1);
  assert.equal(runtime.storage.has('tarix_orders'), false);
  runtime.user('other@example.test');
  assert.equal((await runtime.run('getOrders()')).length, 0);
});

test('legacy approved receipts never grant paid credits, including duplicate or malformed receipts', () => {
  const runtime = appRuntime();
  runtime.user();
  runtime.context.orders = [
    pendingOrder({ status: 'approved' }), pendingOrder({ status: 'approved' }),
    pendingOrder({ id: 'ord_other', email: 'other@example.test', status: 'approved' }),
    pendingOrder({ id: '', status: 'approved' }),
    pendingOrder({ id: 'ord_negative', tokens: -5, status: 'approved' }),
    pendingOrder({ id: 'ord_nan', tokens: NaN, status: 'approved' }),
  ];
  runtime.run('S.tokens=-3;');
  assert.equal(runtime.run('reconcileApprovedOrders(orders)'), 0);
  assert.equal(runtime.state().tokens, -3);
  assert.equal(runtime.state().appliedPurchasedCredits, 0);
  assert.deepEqual(runtime.state().creditedOrders, []);
});

test('server cumulative purchased credits are applied once and preserve the practice balance', async () => {
  const active = identity();
  let total = 50;
  const runtime = appRuntime({ cloud: { getWallet: async () => ({ uid: active.uid, purchasedCredits: total, proPlus: false }) } });
  await runtime.ready;
  runtime.user();
  runtime.run('S.tokens=-3;');
  const deltas = await Promise.all([runtime.run('syncPurchasedCredits()'), runtime.run('syncPurchasedCredits()')]);
  assert.equal(deltas.reduce((sum, value) => sum + value, 0), 50);
  assert.equal(runtime.state().tokens, 47);
  assert.equal(runtime.state().appliedPurchasedCredits, 50);
  assert.equal(await runtime.run('syncPurchasedCredits()'), 0);
  total = 100;
  assert.equal(await runtime.run('syncPurchasedCredits()'), 50);
  assert.equal(runtime.state().tokens, 97);
  assert.equal(runtime.run('S.tokens-S.appliedPurchasedCredits'), -3);
});

test('an out-of-order older wallet response cannot roll back already applied purchased credits', async () => {
  const older = deferred(), newer = deferred();
  let calls = 0;
  const runtime = appRuntime({ cloud: { getWallet: () => ++calls === 1 ? older.promise : newer.promise } });
  await runtime.ready;
  const active = runtime.user();
  const first = runtime.run('syncPurchasedCredits()'), second = runtime.run('syncPurchasedCredits()');
  newer.resolve({ uid: active.uid, purchasedCredits: 100 });
  await second;
  older.resolve({ uid: active.uid, purchasedCredits: 50 });
  await first;
  assert.equal(runtime.state().tokens, 100);
  assert.equal(runtime.state().appliedPurchasedCredits, 100);
});

test('invalid wallet ownership or amounts cannot corrupt a balance', async () => {
  for (const wallet of [{ uid: 'other_uid', purchasedCredits: 50 },
    { uid: identity().uid, purchasedCredits: -1 },
    { uid: identity().uid, purchasedCredits: 1.5 },
    { uid: identity().uid, purchasedCredits: '50' }]) {
    const runtime = appRuntime({ cloud: { getWallet: async () => wallet } });
    await runtime.ready;
    runtime.user();
    runtime.run('S.tokens=7;');
    await runtime.run('syncPurchasedCredits()');
    assert.equal(runtime.state().tokens, 7);
    assert.equal(runtime.state().appliedPurchasedCredits, 0);
    assert.equal(runtime.run('CLOUD_STATUS'), 'error');
  }
});

test('wallet failure preserves the balance and displays that refresh failed', async () => {
  const runtime = appRuntime({ cloud: { getWallet: async () => { throw new Error('Wallet temporarily unavailable'); } } });
  await runtime.ready;
  runtime.user();
  runtime.run('S.tokens=37;S.appliedPurchasedCredits=50;CLOUD_STATUS="synced";');
  await runtime.run('wallet()');
  assert.equal(runtime.state().tokens, 37);
  assert.equal(runtime.state().appliedPurchasedCredits, 50);
  assert.equal(runtime.run('CLOUD_STATUS'), 'error');
  assert.match(runtime.run('syncStatusText()'), /Wallet temporarily unavailable/);
  assert.match(runtime.app.innerHTML, /Wallet temporarily unavailable/);
});

test('spending purchased credits is saved as net practice balance and survives a fresh restore', async () => {
  let progress = null;
  const active = identity();
  const cloud = {
    getWallet: async () => ({ uid: active.uid, purchasedCredits: 50, proPlus: false }),
    getProgress: async () => progress,
    saveProgress: async value => { progress = { ...clone(value), updatedAt: 3000 }; return progress; },
  };
  const first = appRuntime({ cloud });
  await first.ready;
  first.user();
  first.run('S.tokens=10;');
  await first.run('syncPurchasedCredits()');
  first.run("showModal=options=>options.onConfirm?.(); promptUnlock(7,'7-sinf',50,()=>{});");
  await first.run('cloudPushProfile()');
  assert.equal(first.state().tokens, 10);
  assert.equal(first.state().appliedPurchasedCredits, 50);
  assert.equal(progress.practiceTokens, -40);
  assert(first.state().unlocked.includes(7));
  const second = appRuntime({ cloud });
  await second.ready;
  await second.adopt(active);
  assert.equal(second.state().tokens, 10);
  assert.equal(second.state().appliedPurchasedCredits, 50);
  assert(second.state().unlocked.includes(7));
  assert.equal(await second.run('syncPurchasedCredits()'), 0);
  assert.equal(second.state().tokens, 10);
});

test('newer offline spending is not replaced by an older cloud snapshot on reconnect', async () => {
  const profile = savedProfile();
  const runtime = appRuntime({ saved: { tarix_profiles: JSON.stringify({ [profile.email]: profile }) },
    cloud: { getWallet: async () => ({ uid: identity().uid, purchasedCredits: 50 }),
      getProgress: async () => ({ practiceTokens: 10, results: { '6-0': '8/10', '6-1': '4/5' },
        stats: { tests: 1, right: 4, answered: 5 }, unlocked: [6], updatedAt: 1000 }) } });
  await runtime.ready;
  await runtime.adopt();
  assert.equal(runtime.state().tokens, 10);
  assert.equal(runtime.state().appliedPurchasedCredits, 50);
  assert.equal(runtime.state().results['6-0'], '9/10');
  assert.equal(runtime.state().results['6-1'], '4/5');
  assert(runtime.state().unlocked.includes(7));
});

test('verified native restoration initializes cloud progress without requiring a local password', async () => {
  const runtime = appRuntime({ configured: true, restoredSession: identity(), cloud: {
    getProgress: async () => ({ practiceTokens: -12, results: { '6-0': '3/4' },
      stats: { tests: 1, right: 3, answered: 4 }, unlocked: [6, 7], updatedAt: 1000 }),
    getWallet: async () => ({ uid: identity().uid, purchasedCredits: 50 }),
  } });
  await runtime.ready;
  assert.equal(runtime.state().user.uid, identity().uid);
  assert.equal(runtime.state().tokens, 38);
  assert.equal(runtime.state().results['6-0'], '3/4');
  assert.equal(runtime.run('cloudReady()'), true);
});

test('native restoration of a different account does not overwrite the current local profile', async () => {
  const existing = { ...savedProfile({ tokens: 17, appliedPurchasedCredits: 0 }),
    user: { email: 'learner@example.test', name: 'Local Learner', plan: 'standard' } };
  const runtime = appRuntime({ configured: true, restoredSession: identity('other@example.test'),
    saved: { tarix: JSON.stringify(existing) } });
  await runtime.ready;
  assert.equal(runtime.state().user.email, 'learner@example.test');
  assert.equal(runtime.state().tokens, 17);
  assert(runtime.authCalls.includes('signOut'));
  assert.equal(runtime.cloudCalls.length, 0);
});

test('a Google-only local record cannot be taken over by choosing a new device password', async () => {
  const profile = savedProfile({ uid: identity().uid, passHash: '' });
  const runtime = appRuntime({ saved: { tarix_profiles: JSON.stringify({ [profile.email]: profile }) } });
  await runtime.ready;
  const result = await runtime.run("completeSignIn('Impostor','learner@example.test','new-password')");
  assert.match(result, /Google/);
  assert.equal(runtime.state().user, null);
  assert.equal(runtime.cloudCalls.length, 0);
  assert.equal(JSON.parse(runtime.storage.get('tarix_profiles'))[profile.email].passHash, '');
});

test('verified migration preserves legacy learning but archives unverified balance and PRO+', async () => {
  const old = savedProfile({ schemaVersion: 1, tokens: 750, appliedPurchasedCredits: 0, plan: 'pro_plus' });
  const runtime = appRuntime({ saved: { tarix_profiles: JSON.stringify({ [old.email]: old }) } });
  await runtime.ready;
  await runtime.adopt();
  const state = runtime.state();
  assert.equal(state.schemaVersion, 2);
  assert.equal(state.tokens, 0);
  assert.equal(state.appliedPurchasedCredits, 0);
  assert.equal(state.legacyClaim.claimedTokens, 750);
  assert.equal(state.legacyClaim.claimedProPlus, true);
  assert.equal(state.results['6-0'], '9/10');
  assert.deepEqual(state.stats, old.stats);
  assert(state.unlocked.includes(7));
  assert.equal(runtime.run('isProPlus()'), false);
  assert.equal(runtime.cloudCalls.find(call => call.name === 'saveProgress').args[0].practiceTokens, 0);
});

test('legacy cloud learning is preserved without turning a claimed balance into spendable credit', async () => {
  const runtime = appRuntime({ cloud: { getLegacyProfile: async () => ({
    name: 'Previous Name', claimedTokens: 900, claimedProPlus: true,
    results: { '6-0': '7/10' }, stats: { tests: 1, right: 7, answered: 10 }, unlocked: [6, 7],
  }) } });
  await runtime.ready;
  await runtime.adopt();
  assert.equal(runtime.state().tokens, 0);
  assert.equal(runtime.state().user.name, 'Previous Name');
  assert.equal(runtime.state().legacyClaim.claimedTokens, 900);
  assert.equal(runtime.state().results['6-0'], '7/10');
  assert.equal(runtime.run('isProPlus()'), false);
});

test('an old account restoration response cannot replace the newly selected account data', async () => {
  const oldWallet = deferred(), firstIdentity = identity(), secondIdentity = identity('other@example.test');
  const runtime = appRuntime({ cloud: {
    getWallet: ({ session }) => session.uid === firstIdentity.uid ? oldWallet.promise : Promise.resolve({ uid: session.uid, purchasedCredits: 0 }),
    getProfile: async ({ session }) => ({ name: session.email, handle: 'user', joinedYear: 2026 }),
  } });
  await runtime.ready;
  const loading = runtime.adopt(firstIdentity);
  await settle();
  await runtime.adopt(secondIdentity);
  oldWallet.resolve({ uid: firstIdentity.uid, purchasedCredits: 999 });
  await loading;
  assert.equal(runtime.state().user.email, secondIdentity.email);
  assert.equal(runtime.state().user.uid, secondIdentity.uid);
  assert.equal(runtime.state().tokens, 10);
  assert.equal(runtime.state().appliedPurchasedCredits, 0);
  assert(!runtime.cloudCalls.some(call => call.name === 'saveProgress' && call.uid === firstIdentity.uid));
});

test('switching accounts while a save finishes or fails still saves the new account only', async () => {
  for (const failOldWrite of [false, true]) {
    const previousWrite = deferred();
    const firstIdentity = identity(), secondIdentity = identity('other@example.test');
    let blocked = false;
    const runtime = appRuntime({ cloud: {
      saveProfile: async (profile, { session }) => {
        if (session.uid === firstIdentity.uid && !blocked) { blocked = true; return previousWrite.promise; }
        return profile;
      },
    } });
    await runtime.ready;
    runtime.user();
    runtime.run('S.tokens=37;');
    const saving = runtime.run('cloudPushProfile()');
    const switching = runtime.adopt(secondIdentity);
    if (failOldWrite) previousWrite.reject(new Error('Old account write failed'));
    else previousWrite.resolve({});
    await Promise.all([saving, switching]);
    const progressCalls = runtime.cloudCalls.filter(call => call.name === 'saveProgress');
    assert.equal(progressCalls.length, 1);
    assert.equal(progressCalls[0].uid, secondIdentity.uid);
    assert.equal(progressCalls[0].args[0].practiceTokens, 10);
    assert.equal(runtime.state().user.email, secondIdentity.email);
    assert.equal(runtime.run('CLOUD_STATUS'), 'synced');
  }
});

test('backup import merges learning while ignoring paid grants, credentials and identity changes', async () => {
  const runtime = appRuntime();
  await runtime.ready;
  runtime.user();
  runtime.run(`S.tokens=17;S.appliedPurchasedCredits=50;S.user.passHash='private-local-hash';
    S.results={'6-0':'9/10'};`);
  runtime.context.backup = {
    format: 'tarix-testlari-backup', version: 2,
    profile: { email: 'learner@example.test', uid: 'attacker_uid', name: 'Changed',
      plan: 'pro_plus', admin: true, passHash: 'attacker' },
    learning: { practiceTokens: 999999, tokens: 999999, results: { '6-0': '8/10', '6-1': '4/5', bad: '<script>' },
      stats: { tests: 3, right: 15, answered: 20 }, unlocked: [6, 7] },
    wallet: { purchasedCredits: 999999, proPlus: true },
    legacyClaim: { claimedTokens: 999, claimedProPlus: true },
  };
  runtime.run('importBackupData(backup)');
  await runtime.run('cloudPushProfile()');
  const state = runtime.state();
  assert.equal(state.tokens, 17);
  assert.equal(state.appliedPurchasedCredits, 50);
  assert.equal(state.user.uid, identity().uid);
  assert.equal(state.user.passHash, 'private-local-hash');
  assert.equal(state.user.name, 'Learner');
  assert.equal(runtime.run('isProPlus()'), false);
  assert.equal(runtime.run('isAdmin()'), false);
  assert.deepEqual(state.results, { '6-0': '9/10', '6-1': '4/5' });
  assert(state.unlocked.includes(7));
  assert.equal(state.legacyClaim.claimedTokens, 999, 'An imported claim still needs an administrator review');
});

test('backup export excludes credentials and paid balance while wrong-account imports are rejected', () => {
  const runtime = appRuntime();
  runtime.user();
  runtime.run("S.tokens=17;S.appliedPurchasedCredits=50;S.user.passHash='private-local-hash';");
  const backup = clone(runtime.run('backupPayload()'));
  assert.equal(backup.learning.practiceTokens, -33);
  assert.equal(backup.profile.passHash, undefined);
  assert.equal(backup.profile.uid, undefined);
  assert.equal(backup.wallet, undefined);
  assert(!JSON.stringify(backup).includes('private-local-hash'));
  const before = runtime.state();
  runtime.context.backup = { ...backup, profile: { email: 'other@example.test' } };
  assert.throws(() => runtime.run('importBackupData(backup)'), /joriy profilingizga/);
  assert.deepEqual(runtime.state(), before);
});

test('Android backup export uses the native file picker and reports success only after saving', async () => {
  const runtime = appRuntime();
  await runtime.ready;
  runtime.user();
  const saving = deferred();
  let captured, notice;
  runtime.context.Capacitor = {
    isNativePlatform: () => true,
    isPluginAvailable: name => name === 'TarixBackup',
    Plugins: { TarixBackup: { saveBackup: value => { captured = value; return saving.promise; } } },
  };
  runtime.context.captureNotice = (...args) => { notice = args; };
  runtime.run('profile=captureNotice;');
  const exporting = runtime.run('exportBackup()');
  assert.equal(JSON.parse(captured.contents).format, 'tarix-testlari-backup');
  assert.equal(notice, undefined);
  saving.resolve({ saved: true });
  await exporting;
  assert.equal(notice[0], 'account');
  assert.match(notice[1], /saqlandi/);
});

test('cancelling the Android backup picker does not falsely report saved data or an error', async () => {
  const runtime = appRuntime();
  await runtime.ready;
  runtime.user();
  runtime.context.Capacitor = {
    isNativePlatform: () => true, isPluginAvailable: () => true,
    Plugins: { TarixBackup: { saveBackup: async () => {
      throw Object.assign(new Error('Cancelled'), { code: 'backup/cancelled' });
    } } },
  };
  runtime.run("profile=()=>{throw new Error('Should not report success');};");
  await runtime.run('exportBackup()');
  assert.equal(runtime.nodes.has('tarix-modal'), false);
});

test('an older sign-out completion cannot erase a newer successful login', async () => {
  const signingOut = deferred();
  const runtime = appRuntime({ auth: { signOut: () => signingOut.promise } });
  await runtime.ready;
  runtime.user();
  runtime.run('S.tokens=37; showModal=options=>window.confirmSignOut=options.onConfirm; signOut();');
  const leaving = runtime.context.confirmSignOut();
  await runtime.adopt(identity('other@example.test'));
  signingOut.resolve();
  await leaving;
  assert.equal(runtime.state().user.email, 'other@example.test');
  assert.equal(runtime.run('cloudReady()'), true);
  const profiles = JSON.parse(runtime.storage.get('tarix_profiles'));
  assert.equal(profiles['learner@example.test'].tokens, 37);
});

test('failed admin review leaves the receipt pending and never pretends approval succeeded', async () => {
  const pending = pendingOrder({ deliveryState: 'sent' });
  const runtime = appRuntime({ cloud: { listOrders: async () => [pending],
    reviewOrder: async () => { throw new Error('FAILED_PRECONDITION'); } } });
  await runtime.ready;
  runtime.user('admin@example.test', { admin: true });
  runtime.run('adminPayments=async()=>{};');
  await runtime.run("reviewOrder('ord_1000_abcd','approved')");
  assert.equal(pending.status, 'pending');
  assert.equal(runtime.storage.has('tarix_orders'), false);
  assert.match(runtime.nodes.get('tarix-modal').innerHTML, /Server tasdiqlamadi/);
  assert.equal(runtime.cloudCalls.filter(call => call.name === 'reviewOrder').length, 1);
});

test('already reviewed payments cannot be approved a second time', async () => {
  const runtime = appRuntime({ cloud: { listOrders: async () => [pendingOrder({ status: 'approved', reviewedAt: 1234 })] } });
  await runtime.ready;
  runtime.user('admin@example.test', { admin: true });
  await runtime.run("reviewOrder('ord_1000_abcd','approved')");
  assert.equal(runtime.cloudCalls.filter(call => call.name === 'reviewOrder').length, 0);
});

test('leaving the wallet during loading preserves the newer screen', async () => {
  const response = deferred();
  const runtime = appRuntime({ cloud: { listOrders: () => response.promise } });
  await runtime.ready;
  runtime.user();
  const loading = runtime.run('wallet()');
  runtime.run("setNav('profile'); app.innerHTML='PROFILE SCREEN';");
  response.resolve([]);
  await loading;
  assert.equal(runtime.app.innerHTML, 'PROFILE SCREEN');
});

test('signing out while the wallet loads neither crashes nor restores private content', async () => {
  const response = deferred();
  const runtime = appRuntime({ cloud: { listOrders: () => response.promise } });
  await runtime.ready;
  runtime.user();
  const loading = runtime.run('wallet()');
  runtime.setSession(null);
  runtime.run('S.user=null; auth();');
  const loginScreen = runtime.app.innerHTML;
  response.resolve([pendingOrder()]);
  await loading;
  assert.equal(runtime.app.innerHTML, loginScreen);
});

test('leaving admin payments while they load preserves the newer screen', async () => {
  const response = deferred();
  const runtime = appRuntime({ cloud: { listOrders: () => response.promise } });
  await runtime.ready;
  runtime.user('admin@example.test', { admin: true });
  const loading = runtime.run('adminPayments()');
  runtime.run("setNav('profile'); app.innerHTML='PROFILE SCREEN';");
  response.resolve([pendingOrder()]);
  await loading;
  assert.equal(runtime.app.innerHTML, 'PROFILE SCREEN');
});

test('admin user responses are discarded if the verified account changes without navigation', async () => {
  const response = deferred();
  const runtime = appRuntime({ cloud: { listUsers: () => response.promise } });
  await runtime.ready;
  runtime.user('admin@example.test', { admin: true });
  const loading = runtime.run('adminUsers()');
  runtime.user('other@example.test');
  runtime.app.innerHTML = 'CURRENT ACCOUNT SCREEN';
  response.resolve([{ email: 'private@example.test', name: 'Private person', practiceTokens: 7 }]);
  await loading;
  assert.equal(runtime.app.innerHTML, 'CURRENT ACCOUNT SCREEN');
  assert.equal(runtime.run('ADMIN_USERS_CACHE'), null);
});

test('remote receipt strings cannot inject HTML attributes into wallet or admin views', async () => {
  const runtime = appRuntime({ cloud: { listOrders: async () => [pendingOrder({
    receipt: 'x" onerror="globalThis.receiptInjected=true' })] } });
  await runtime.ready;
  runtime.user();
  await runtime.run('wallet()');
  assert.doesNotMatch(runtime.app.innerHTML, /onerror\s*=/i);
  runtime.user('admin@example.test', { admin: true });
  await runtime.run('adminPayments()');
  assert.doesNotMatch(runtime.app.innerHTML, /onerror\s*=/i);
});

test('receipt preview rejects executable or attribute-breaking image sources', () => {
  const runtime = appRuntime();
  runtime.context.badReceipt = 'x" onerror="globalThis.receiptInjected=true';
  runtime.run('previewReceiptImg(badReceipt)');
  const modal = runtime.nodes.get('tarix-modal');
  assert.doesNotMatch(modal ? modal.innerHTML : '', /onerror\s*=/i);
});

test('a quiz waits for navigation and remembers a graded answer without crediting it twice', () => {
  const runtime = appRuntime();
  runtime.user('learner@example.test', { verified: false });
  runtime.run(`runQuiz({g:6,rKey:'6-0',n:0,right:0,wrong:0,left:60,
    qs:[{q:'Savol A',o:['To‘g‘ri','Xato'],a:0},{q:'Savol B',o:['B'],a:0}]})`);
  assert.match(runtime.app.innerHTML, /Oldingi savol<\/button>/);
  runtime.run('pick(T.qs[0].a)');
  assert.equal(runtime.run('T.n'), 0);
  assert.equal(runtime.state().tokens, 3);
  runtime.run('moveQuiz(1); moveQuiz(-1)');
  assert.match(runtime.app.innerHTML, /To‘g‘ri javob/);
  assert.match(runtime.app.innerHTML, /class="opt ok" disabled/);
  runtime.run('pick(T.qs[0].a); moveQuiz(1)');
  assert.equal(runtime.state().tokens, 3);
  assert.match(runtime.app.innerHTML, /Testni yakunlash/);
  runtime.run('finish(); finish()');
  assert.equal(runtime.state().results['6-0'], '1/2');
  assert.equal(runtime.state().stats.tests, 1);
});

test('a lower percentage does not replace the best result when quiz length changes', () => {
  const runtime = appRuntime();
  runtime.user('learner@example.test', { verified: false });
  runtime.run(`
    S.results['mix-6']='9/10';
    T={g:6,i:0,rKey:'mix-6',mixed:true,right:10,wrong:20,done:false,
      qs:Array.from({length:30},()=>({q:'Question',o:['A','B'],a:0}))};
    finish();
  `);
  assert.equal(runtime.state().results['mix-6'], '9/10');
  assert.equal(runtime.state().stats.tests, 1);
  runtime.run(`T={...T,done:false,right:10,wrong:0,qs:T.qs.slice(0,10)}; finish();`);
  assert.equal(runtime.state().results['mix-6'], '10/10');
  assert.equal(runtime.state().stats.tests, 2);
});
