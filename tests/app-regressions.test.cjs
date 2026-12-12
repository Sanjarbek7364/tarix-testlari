const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');

// Run the complete shipped script, including its startup, with isolated browser
// boundaries. Network requests can never leave this test process.
function appRuntime({ fetch: fetchImpl, saved = {} } = {}) {
  const storage = new Map(Object.entries(saved));
  const nodes = new Map();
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
      focus() {}, scrollIntoView() {},
    };
  }
  const app = element();
  app.id = 'app';
  nodes.set('app', app);
  const requests = [];
  const context = vm.createContext({
    console, setTimeout, clearTimeout, setInterval, clearInterval,
    AbortController, TextEncoder, URL,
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
    fetch: async (...args) => {
      requests.push(args);
      if (fetchImpl) return fetchImpl(...args);
      return { ok: true, status: 200, json: async () => ({}), text: async () => '{}' };
    },
    addEventListener() {}, prompt: () => 'Test reason',
  });
  context.window = context;
  vm.runInContext(`
    const CONFIG = {
      startTokens:10,rightTokens:3,wrongTokens:1,minutes:25,
      price:{6:0},specialPrice:100,freeEmails:[],proPlusEmails:[],
      packs:[{tokens:50,sum:5000,label:'Test',badge:''}],
      payment:{card:'',holder:'Test',adminEmails:['admin@example.test']},
      firebase:{projectId:'isolated-test-project',apiKey:'not-a-real-key'}
    };
    const BOOKS = {6:{title:'Tarix',topics:[]}};
  `, context);
  vm.runInContext(fs.readFileSync(path.join(root, 'www/app.js'), 'utf8'), context, { filename: 'www/app.js' });
  return {
    run: source => vm.runInContext(source, context), context, requests, app, nodes, storage,
    node(id) { const node = element(); node.id = id; nodes.set(id, node); return node; },
    user(email = 'learner@example.test') {
      context.testEmail = email;
      vm.runInContext(`S.user={email:testEmail,name:'Learner',handle:'learner',id:'12345',plan:'standard'};`, context);
    },
    state: () => JSON.parse(vm.runInContext('JSON.stringify(S)', context)),
  };
}

function pendingOrder(overrides = {}) {
  return { id: 'ord_1000_abcd', email: 'learner@example.test', userName: 'Learner',
    userHandle: 'learner', userId: '12345', tokens: 50, sum: 5000,
    packLabel: 'Test', note: '', receipt: 'data:image/png;base64,YQ==',
    status: 'pending', rejectReason: '', createdAt: 1000, reviewedAt: 0, reviewedBy: '',
    ...overrides };
}

test('order uploads report server rejection instead of confirming delivery', async () => {
  const runtime = appRuntime({ fetch: async () => ({ ok: false, status: 403,
    json: async () => ({ error: { message: 'PERMISSION_DENIED' } }), text: async () => 'PERMISSION_DENIED' }) });
  runtime.context.order = pendingOrder();
  await assert.rejects(runtime.run('cloudPushOrder(order)'));
});

test('order uploads report unavailable network and missing configuration', async () => {
  const runtime = appRuntime({ fetch: async () => { throw new TypeError('Network unavailable'); } });
  runtime.context.order = pendingOrder();
  await assert.rejects(runtime.run('cloudPushOrder(order)'));
  runtime.run('CONFIG.firebase=null;');
  await assert.rejects(runtime.run('cloudPushOrder(order)'));
});

test('successful order upload is confirmed only after an accepted PATCH', async () => {
  const runtime = appRuntime();
  runtime.context.order = pendingOrder();
  assert.equal(await runtime.run('cloudPushOrder(order)'), true);
  assert.equal(runtime.requests.length, 1);
  const [url, options] = runtime.requests[0];
  assert.match(url, /\/documents\/orders\/ord_1000_abcd\?/);
  assert.equal(new URL(url).searchParams.get('currentDocument.exists'), 'false',
    'Pending receipt submissions must create once, never overwrite an existing review');
  assert.equal(options.method, 'PATCH');
  assert.equal(JSON.parse(options.body).fields.email.stringValue, 'learner@example.test');
});

const firestoreDocument = (order, updateTime = '2026-12-12T10:00:00.000001Z') => ({
  name: `projects/isolated-test-project/databases/(default)/documents/orders/${order.id}`,
  fields: { json: { stringValue: JSON.stringify(order) },
    email: { stringValue: order.email }, status: { stringValue: order.status },
    createdAt: { integerValue: String(order.createdAt) } },
  updateTime,
});
const response = (status, data) => ({
  ok: status >= 200 && status < 300, status,
  json: async () => data, text: async () => JSON.stringify(data),
});

test('retry recovers a rejected receipt without overwriting the server review', async () => {
  const existing = pendingOrder({ status: 'rejected', rejectReason: 'Invalid receipt',
    reviewedAt: 9000, reviewedBy: 'admin@example.test' });
  let writes = 0;
  const runtime = appRuntime({ fetch: async (url, options = {}) => {
    if (options.method === 'PATCH') {
      writes++;
      assert.equal(new URL(url).searchParams.get('currentDocument.exists'), 'false');
      return response(409, { error: { status: 'ALREADY_EXISTS' } });
    }
    assert.match(url, /\/orders\/ord_1000_abcd\?/);
    return response(200, firestoreDocument(existing));
  } });
  runtime.user();
  runtime.context.order = pendingOrder({ deliveryState: 'unsent' });
  runtime.run('upsertLocalOrder(order); wallet=async()=>{};');
  await runtime.run("retryOrderUpload('ord_1000_abcd')");
  const stored = JSON.parse(runtime.storage.get('tarix_orders'))[0];
  assert.equal(stored.status, 'rejected');
  assert.equal(stored.rejectReason, 'Invalid receipt');
  assert.equal(stored.reviewedAt, 9000);
  assert.equal(stored.deliveryState, 'sent');
  assert.equal(writes, 1, 'Recover an existing submission with a read, not a second write');
});

test('a duplicate ID with different payment details is not silently treated as delivered', async () => {
  const runtime = appRuntime({ fetch: async (_url, options = {}) => options.method === 'PATCH'
    ? response(409, { error: { status: 'ALREADY_EXISTS' } })
    : response(200, firestoreDocument(pendingOrder({ tokens: 300, sum: 20000 }))) });
  runtime.user();
  runtime.context.order = pendingOrder({ deliveryState: 'unsent' });
  runtime.run('upsertLocalOrder(order); wallet=async()=>{};');
  const button = runtime.node('retry');
  runtime.context.retryButton = button;
  await runtime.run("retryOrderUpload('ord_1000_abcd',retryButton)");
  const stored = JSON.parse(runtime.storage.get('tarix_orders'))[0];
  assert.equal(stored.deliveryState, 'unsent');
  assert.equal(stored.tokens, 50);
  assert.equal(button.disabled, false);
  assert.match(button.textContent, /Yuborilmadi/);
  assert.equal(runtime.requests.filter(([, options]) => options?.method === 'PATCH').length, 1);
});

test('a lost upload response can be retried from the purchase dialog without resetting approval', async () => {
  let remote = null;
  const runtime = appRuntime({ fetch: async (url, options = {}) => {
    if (options.method === 'PATCH') {
      assert.equal(new URL(url).searchParams.get('currentDocument.exists'), 'false');
      if (remote) return response(409, { error: { status: 'ALREADY_EXISTS' } });
      remote = JSON.parse(JSON.parse(options.body).fields.json.stringValue);
      throw new TypeError('Connection lost after the server committed the receipt');
    }
    return response(200, firestoreDocument(remote));
  } });
  runtime.user();
  for (const id of ['rcpt-file', 'rcpt-file-lbl', 'rcpt-prev', 'rcpt-pack', 'rcpt-note', 'rcpt-err', 'rcpt-send']) {
    runtime.node(id);
  }
  runtime.run("compressReceipt=async()=> 'data:image/png;base64,YQ=='; wallet=async()=>{}; buyPack(0);");
  const file = runtime.nodes.get('rcpt-file');
  await file.listeners.change({ target: { files: [{ name: 'receipt.png' }] } });
  const modal = runtime.nodes.get('tarix-modal');
  const button = runtime.nodes.get('rcpt-send');
  await modal.listeners.click({ target: button });
  assert.equal(JSON.parse(runtime.storage.get('tarix_orders'))[0].deliveryState, 'unsent');
  assert.equal(button.disabled, false);
  const originalId = remote.id;
  remote = { ...remote, status: 'approved', reviewedAt: 9000, reviewedBy: 'admin@example.test' };
  await modal.listeners.click({ target: button });
  const saved = JSON.parse(runtime.storage.get('tarix_orders'));
  assert.equal(saved.length, 1);
  assert.equal(saved[0].id, originalId, 'A retry must keep the same submission identity');
  assert.equal(saved[0].status, 'approved');
  assert.equal(saved[0].deliveryState, 'sent');
  assert.equal(saved[0].reviewedAt, 9000);
});

test('concurrent admin review uses a server revision precondition and cannot undo another review', async () => {
  const pending = pendingOrder();
  const revision = '2026-12-12T10:00:00.000001Z';
  let remote = pending;
  let reviewAttempts = 0;
  const runtime = appRuntime({ fetch: async (url, options = {}) => {
    if (options.method === 'PATCH') {
      reviewAttempts++;
      assert.equal(new URL(url).searchParams.get('currentDocument.updateTime'), revision);
      const uploaded = JSON.parse(JSON.parse(options.body).fields.json.stringValue);
      assert.equal(uploaded.cloudUpdateTime, undefined, 'Local revision metadata must not be stored as order data');
      assert.equal(uploaded.deliveryState, undefined);
      remote = { ...pending, status: 'rejected', rejectReason: 'Already reviewed elsewhere', reviewedAt: 9000 };
      return response(412, { error: { status: 'FAILED_PRECONDITION' } });
    }
    if (new URL(url).pathname.endsWith('/orders')) {
      return response(200, { documents: [firestoreDocument(remote, revision)] });
    }
    return response(200, firestoreDocument(remote, revision));
  } });
  runtime.user('admin@example.test');
  runtime.context.order = pending;
  runtime.run('upsertLocalOrder(order); adminPayments=async()=>{};');
  await runtime.run("reviewOrder('ord_1000_abcd','approved')");
  assert.equal(reviewAttempts, 1);
  assert.equal(remote.status, 'rejected');
  assert.notEqual(JSON.parse(runtime.storage.get('tarix_orders'))[0].status, 'approved');
});

test('order listing follows Firestore pages so older payments remain available', async () => {
  const first = pendingOrder();
  const second = pendingOrder({ id: 'ord_1001_efgh', status: 'approved' });
  let page = 0;
  const runtime = appRuntime({ fetch: async () => {
    page++;
    const value = page === 1 ? first : second;
    return { ok: true, status: 200, json: async () => ({
      documents: [{ fields: { json: { stringValue: JSON.stringify(value) } } }],
      ...(page === 1 ? { nextPageToken: 'page/2+=' } : {}),
    }) };
  } });
  const orders = await runtime.run('cloudFetchOrders()');
  assert.deepEqual(Array.from(orders, order => order.id), [first.id, second.id]);
  assert.equal(runtime.requests.length, 2);
  assert.match(runtime.requests[1][0], /pageToken=page%2F2%2B%3D/);
});

test('a stale cloud response cannot undo a locally confirmed payment', async () => {
  const runtime = appRuntime();
  runtime.context.confirmed = pendingOrder({ status: 'approved', reviewedAt: 5000 });
  runtime.context.stale = pendingOrder();
  runtime.run('upsertLocalOrder(confirmed); cloudFetchOrders=async()=>[stale];');
  const orders = await runtime.run('getOrders()');
  assert.equal(orders[0].status, 'approved');
  assert.equal(JSON.parse(runtime.storage.get('tarix_orders'))[0].status, 'approved');
});

test('approved payment is credited once and only to its owner', () => {
  const runtime = appRuntime();
  runtime.user();
  runtime.context.orders = [
    pendingOrder({ status: 'approved' }), pendingOrder({ status: 'approved' }),
    pendingOrder({ id: 'ord_1001_efgh', email: 'other@example.test', status: 'approved' }),
    pendingOrder({ id: 'ord_1002_ijkl', status: 'pending' }),
    pendingOrder({ id: 'ord_1003_mnop', status: 'rejected' }),
  ];
  runtime.run('S.tokens=-3;');
  assert.equal(runtime.run('reconcileApprovedOrders(orders)'), 50);
  assert.equal(runtime.state().tokens, 47);
  assert.deepEqual(runtime.state().creditedOrders, ['ord_1000_abcd']);
  assert.equal(runtime.run('reconcileApprovedOrders(orders)'), 0);
  assert.equal(runtime.state().tokens, 47);
});

test('malformed approved orders cannot corrupt a balance or consume an order ID', () => {
  const runtime = appRuntime();
  runtime.user();
  runtime.context.orders = [
    pendingOrder({ id: '', status: 'approved' }),
    pendingOrder({ id: undefined, status: 'approved' }),
    pendingOrder({ id: 'ord_negative', tokens: -5, status: 'approved' }),
    pendingOrder({ id: 'ord_float', tokens: 1.5, status: 'approved' }),
    pendingOrder({ id: 'ord_infinite', tokens: Infinity, status: 'approved' }),
    pendingOrder({ id: 'ord_overflow', tokens: Number.MAX_SAFE_INTEGER + 1, status: 'approved' }),
    pendingOrder({ id: 'ord_nan', tokens: 'not a number', status: 'approved' }),
  ];
  runtime.run('S.tokens=-3;');
  assert.equal(runtime.run('reconcileApprovedOrders(orders)'), 0);
  assert.equal(runtime.state().tokens, -3);
  assert.deepEqual(runtime.state().creditedOrders, []);
});

test('failed approval leaves the saved payment pending', async () => {
  const runtime = appRuntime({ fetch: async () => { throw new Error('Offline'); } });
  runtime.user('admin@example.test');
  runtime.context.order = pendingOrder();
  runtime.run(`upsertLocalOrder(order); getOrders=async()=>loadLocalOrders(); adminPayments=async()=>{};`);
  await runtime.run("reviewOrder('ord_1000_abcd','approved')").catch(() => {});
  const saved = JSON.parse(runtime.storage.get('tarix_orders'));
  assert.equal(saved[0].status, 'pending');
  assert.equal(saved[0].reviewedAt, 0);
});

test('already reviewed payments cannot be approved a second time', async () => {
  const runtime = appRuntime();
  runtime.user('admin@example.test');
  runtime.context.order = pendingOrder({ status: 'approved', reviewedAt: 1234 });
  runtime.run(`upsertLocalOrder(order); getOrders=async()=>loadLocalOrders(); adminPayments=async()=>{};`);
  await runtime.run("reviewOrder('ord_1000_abcd','approved')");
  assert.equal(runtime.requests.length, 0);
  assert.equal(JSON.parse(runtime.storage.get('tarix_orders'))[0].reviewedAt, 1234);
});

test('leaving the wallet while it loads does not overwrite the newer screen', async () => {
  const runtime = appRuntime();
  runtime.user();
  let resolveOrders;
  runtime.context.ordersReady = new Promise(resolve => { resolveOrders = resolve; });
  runtime.run('getOrders=()=>ordersReady;');
  const loading = runtime.run('wallet()');
  runtime.run("setNav('profile'); app.innerHTML='PROFILE SCREEN';");
  resolveOrders([]);
  await loading;
  assert.equal(runtime.app.innerHTML, 'PROFILE SCREEN');
});

test('signing out during wallet load neither crashes nor restores private content', async () => {
  const runtime = appRuntime();
  runtime.user();
  let resolveOrders;
  runtime.context.ordersReady = new Promise(resolve => { resolveOrders = resolve; });
  runtime.run('getOrders=()=>ordersReady;');
  const loading = runtime.run('wallet()');
  runtime.run('S.user=null; auth();');
  const loginScreen = runtime.app.innerHTML;
  resolveOrders([pendingOrder()]);
  await loading;
  assert.equal(runtime.app.innerHTML, loginScreen);
});

test('leaving the admin payments screen while it loads preserves the new screen', async () => {
  const runtime = appRuntime();
  runtime.user('admin@example.test');
  let resolveOrders;
  runtime.context.ordersReady = new Promise(resolve => { resolveOrders = resolve; });
  runtime.run('getOrders=()=>ordersReady;');
  const loading = runtime.run('adminPayments()');
  runtime.run("setNav('profile'); app.innerHTML='PROFILE SCREEN';");
  resolveOrders([pendingOrder()]);
  await loading;
  assert.equal(runtime.app.innerHTML, 'PROFILE SCREEN');
});

test('remote receipt values cannot create HTML attributes in wallet or admin views', async () => {
  const runtime = appRuntime();
  runtime.context.orders = [pendingOrder({ receipt: 'x" onerror="globalThis.receiptInjected=true' })];
  runtime.run('getOrders=async()=>orders;');
  runtime.user();
  await runtime.run('wallet()');
  assert.doesNotMatch(runtime.app.innerHTML, /onerror\s*=/i);
  runtime.user('admin@example.test');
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

test('a lower percentage does not replace the best result when quiz length changes', () => {
  const runtime = appRuntime();
  runtime.user();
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
