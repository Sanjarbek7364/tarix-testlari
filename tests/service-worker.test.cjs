const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('www/sw.js', 'utf8');
const workerUrl = 'https://example.test/tarix/sw.js';

function workerRuntime(options = {}) {
  const handlers = new Map(), stores = new Map(), requests = [], deleted = [], precached = [];
  const lifecycle = { skipped: 0, claimed: 0 };
  for (const name of options.cacheNames || []) stores.set(name, new Map());
  const resolve = value => new URL(typeof value === 'string' ? value : value.url, workerUrl).href;
  const cacheFor = name => {
    if (!stores.has(name)) stores.set(name, new Map());
    const data = stores.get(name);
    return {
      async addAll(files) {
        if (options.failInstall) throw new Error('An asset could not be downloaded');
        for (const file of files) {
          const url = resolve(file);
          precached.push(url);
          data.set(url, new Response('packaged:' + file));
        }
      },
      async match(request) { return data.get(resolve(request))?.clone(); },
      async put(request, response) {
        if (options.failWrite) throw new Error('Storage full');
        data.set(resolve(request), response.clone());
      }
    };
  };
  const context = vm.createContext({
    URL, Request,
    self: {
      location: { href: workerUrl, origin: new URL(workerUrl).origin },
      addEventListener(name, listener) { handlers.set(name, listener); },
      async skipWaiting() { lifecycle.skipped++; },
      clients: { async claim() { lifecycle.claimed++; } }
    },
    caches: {
      async open(name) { return cacheFor(name); },
      async keys() { return [...stores.keys()]; },
      async delete(name) { deleted.push(name); return stores.delete(name); }
    },
    async fetch(request) {
      requests.push(request);
      if (options.fetch) return options.fetch(request);
      throw new Error('Offline');
    }
  });
  vm.runInContext(source, context, { filename: 'www/sw.js' });
  const version = vm.runInContext('V', context);
  return {
    version, lifecycle, stores, requests, deleted, precached,
    async event(name) {
      let pending;
      handlers.get(name)({ waitUntil(promise) { pending = promise; } });
      return pending;
    },
    async request(url, method = 'GET') {
      let response, intercepted = false;
      handlers.get('fetch')({
        request: new Request(resolve(url), { method }),
        respondWith(promise) { intercepted = true; response = promise; }
      });
      return { intercepted, response: await response };
    }
  };
}

test('service worker installs the authentication module with the complete packaged assets', async () => {
  const worker = workerRuntime();
  await worker.event('install');
  for (const file of ['index.html', 'boot.js', 'auth.js', 'app.js', 'data/config.js', 'data/books.js', 'style.css', 'version.json']) {
    assert(worker.precached.includes(new URL(file, workerUrl).href), file + ' must be available offline');
  }
  assert.equal(worker.lifecycle.skipped, 1);
});

test('failed precache installation does not activate an incomplete new version', async () => {
  const worker = workerRuntime({ failInstall: true });
  await assert.rejects(worker.event('install'), /asset could not be downloaded/);
  assert.equal(worker.lifecycle.skipped, 0);
});

test('activation removes only obsolete Tarix caches and preserves other applications', async () => {
  const worker = workerRuntime({ cacheNames: ['another-app-v1', 'user-images', 'tarix-v1', 'tarix-v2'] });
  await worker.event('install');
  await worker.event('activate');
  assert.deepEqual(worker.deleted.sort(), ['tarix-v1', 'tarix-v2']);
  assert(worker.stores.has(worker.version));
  assert(worker.stores.has('another-app-v1'));
  assert(worker.stores.has('user-images'));
  assert.equal(worker.lifecycle.claimed, 1);
});

test('cached app and recovery URLs work offline without fetching a different version', async () => {
  const worker = workerRuntime();
  await worker.event('install');
  for (const asset of ['auth.js', 'index.html?tarix-bundled=1', './?tarix-bundled=1', 'app.js?t=123']) {
    const { intercepted, response } = await worker.request(asset);
    assert.equal(intercepted, true);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /^packaged:/);
  }
  assert.equal(worker.requests.length, 0);
});

test('HTTP errors are not cached, while a later successful asset survives offline', async () => {
  let attempts = 0;
  const worker = workerRuntime({ fetch: async () => {
    attempts++;
    if (attempts === 1) return new Response('Temporary error', { status: 503 });
    if (attempts === 2) return new Response('working app');
    throw new Error('Offline');
  } });
  assert.equal((await worker.request('app.js')).response.status, 503);
  assert.equal(await (await worker.request('app.js')).response.text(), 'working app');
  assert.equal(await (await worker.request('app.js?t=1')).response.text(), 'working app');
  assert.equal(attempts, 2);
});

test('cross-origin, account and non-GET requests are never intercepted or cached', async () => {
  const worker = workerRuntime();
  for (const [url, method] of [
    ['https://raw.githubusercontent.com/owner/repo/main/www/app.js', 'GET'],
    ['https://firestore.googleapis.com/v1/projects/example/documents/orders', 'GET'],
    ['/api/orders', 'GET'], ['/profiles/me', 'GET'], ['account.json', 'GET'],
    ['app.js', 'POST']
  ]) {
    const result = await worker.request(url, method);
    assert.equal(result.intercepted, false, method + ' ' + url);
  }
  assert.equal(worker.requests.length, 0);
  assert.equal(worker.stores.size, 0);
});

test('a cache write failure does not discard a successful network response', async () => {
  const worker = workerRuntime({ failWrite: true, fetch: async () => new Response('working asset') });
  const result = await worker.request('auth.js');
  assert.equal(result.response.status, 200);
  assert.equal(await result.response.text(), 'working asset');
});
