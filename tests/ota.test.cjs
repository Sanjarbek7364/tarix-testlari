const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const bootSource = fs.readFileSync('www/boot.js', 'utf8');
const apkCode = Number(bootSource.match(/const APK_CODE = (\d+)/)[1]);
const commit = 'a'.repeat(40);
const bundle = (overrides = {}) => ({
  version: '9.0.0', minApkCode: 1, style: 'body { color: navy; }',
  config: 'const CONFIG = { source: "ota" };', books: 'const BOOKS = {};',
  app: 'window.started = CONFIG.source; window.__TARIX_READY__ = true;', ...overrides
});

// This executes the actual bootstrap against browser-like script and IndexedDB
// semantics. In particular, inline script exceptions fire error events rather
// than escaping appendChild(), and declarations remain in the current page.
async function launch(options = {}) {
  let cache = options.cache || null;
  const requests = [], scriptLoads = [], replaces = [], errorListeners = new Set();
  const elements = new Map();
  const state = { writes: 0, deletions: 0, opened: 0, closed: 0 };
  const location = {
    href: options.href || 'https://localhost/index.html',
    replace(url) { replaces.push(url); }
  };
  let context;
  function node(tagName) {
    const n = {
      tagName, children: [], textContent: '',
      appendChild(child) { this.children.push(child); if (child.id) elements.set(child.id, child); return child; },
      replaceChildren(...children) { this.children = children; },
      remove() { elements.delete(this.id); }
    };
    return n;
  }
  const app = node('div');
  elements.set('app', app);
  const style = node('link'); style.id = 'bundled-style'; elements.set(style.id, style);
  const head = node('head'), body = node('body');
  const sources = {
    'auth.js': 'window.TarixAuth = {};',
    'data/config.js': 'const CONFIG = { source: "bundled" };',
    'data/books.js': 'const BOOKS = {};',
    'app.js': 'window.started = CONFIG.source; window.__TARIX_READY__ = true;',
    ...options.sources
  };
  const execute = (source) => {
    try { vm.runInContext(source, context); }
    catch (error) { for (const listener of errorListeners) listener({ error, message: error.message }); }
  };
  body.appendChild = (element) => {
    body.children.push(element);
    if (element.tagName !== 'script') return element;
    if (element.src) {
      scriptLoads.push(element.src);
      queueMicrotask(() => {
        if (sources[element.src] === undefined) { element.onerror?.(); return; }
        execute(sources[element.src]);
        element.onload?.();
      });
    } else { execute(element.textContent); }
    return element;
  };
  const indexedDB = {
    open() {
      state.opened++;
      const request = {};
      request.result = {
        objectStoreNames: { contains: () => true },
        close() { state.closed++; },
        transaction() {
          const tx = { error: options.abortWrite ? new Error('Quota exceeded') : null };
          tx.objectStore = () => ({
            get() { const req = { result: cache }; queueMicrotask(() => req.onsuccess?.()); return req; },
            put(value) {
              queueMicrotask(() => {
                if (options.abortWrite) { tx.onabort?.(); return; }
                cache = value; state.writes++; tx.oncomplete?.();
              });
            },
            delete() {
              queueMicrotask(() => {
                if (!options.failDelete) { cache = null; state.deletions++; tx.oncomplete?.(); }
                else { tx.onabort?.(); }
              });
            }
          });
          return tx;
        }
      };
      queueMicrotask(() => options.blocked ? request.onblocked?.() : request.onsuccess?.());
      return request;
    }
  };
  function response(value, status = 200) {
    return { ok: status < 400, status, text: async () => typeof value === 'string' ? value : JSON.stringify(value) };
  }
  const remote = options.remote || bundle();
  const sandbox = {
    URL, AbortController, setTimeout, clearTimeout, location, indexedDB,
    history: { state: null, replaceState(state, unused, url) { location.href = url; } },
    document: { head, body, createElement: node, getElementById: id => elements.get(id) },
    addEventListener(event, handler) { if (event === 'error') errorListeners.add(handler); },
    removeEventListener(event, handler) { if (event === 'error') errorListeners.delete(handler); },
    async fetch(url) {
      requests.push(url);
      if (url === 'version.json') {
        if (options.offline) throw new Error('Offline');
        return response({ version: '1.0.0', minApkCode: 1 });
      }
      if (options.apiFailure && url.includes('api.github.com')) return response({}, 403);
      if (url.includes('api.github.com')) return response({ sha: commit });
      if (options.failDownload && url.includes(options.failDownload)) return response('unavailable', 500);
      if (url.includes('/version.json')) return response({ version: remote.version, minApkCode: remote.minApkCode });
      const part = url.split('/www/')[1].split('?')[0];
      return response({ 'style.css': remote.style, 'data/config.js': remote.config, 'data/books.js': remote.books, 'app.js': remote.app }[part]);
    }
  };
  sandbox.window = sandbox;
  context = vm.createContext(sandbox);
  vm.runInContext(bootSource, context, { filename: 'boot.js' });
  await new Promise(resolve => setImmediate(resolve));
  return { sandbox, context, requests, scriptLoads, replaces, app, state, cache: () => cache };
}

test('packaged app opens offline without a cached update', async () => {
  const page = await launch({ offline: true });
  assert.equal(page.sandbox.started, 'bundled');
  assert.equal(page.sandbox.OTA_INFO.source, 'bundled');
  assert.equal(page.replaces.length, 0);
});

test('newer valid cached update starts without downloading assets', async () => {
  const page = await launch({ cache: bundle() });
  assert.equal(page.sandbox.started, 'ota');
  assert.equal(page.sandbox.OTA_INFO.version, '9.0.0');
  assert.deepEqual(page.scriptLoads, ['auth.js']);
  assert.equal(page.state.closed, page.state.opened);
});

test('invalid or incompatible cached updates fall back before executing any cached code', async () => {
  for (const cached of [bundle({ minApkCode: apkCode + 1 }), bundle({ app: 'const broken = ;' }), bundle({ version: 'broken' })]) {
    const page = await launch({ cache: cached });
    assert.equal(page.sandbox.started, 'bundled');
    assert.equal(page.cache(), null);
    assert.equal(page.replaces.length, 0);
  }
});

test('cached runtime failure reloads a fresh page instead of redeclaring lexical globals', async () => {
  const page = await launch({ cache: bundle({ app: 'window.__TARIX_READY__ = true; throw new Error("boot failed");' }) });
  assert.equal(page.cache(), null);
  assert.equal(page.replaces.length, 1);
  assert.equal(new URL(page.replaces[0]).searchParams.get('tarix-bundled'), '1');
  assert.deepEqual(page.scriptLoads, ['auth.js']);
  const recovered = await launch({ href: page.replaces[0] });
  assert.equal(recovered.sandbox.started, 'bundled');
  assert.equal(new URL(recovered.sandbox.location.href).searchParams.has('tarix-bundled'), false);
});

test('recovery flag avoids a reload loop even when deleting the bad update is blocked', async () => {
  const page = await launch({ href: 'https://localhost/?tarix-bundled=1', cache: bundle({ app: 'throw new Error("bad");' }), failDelete: true });
  assert.equal(page.sandbox.started, 'bundled');
  assert.equal(page.replaces.length, 0);
});

test('unavailable IndexedDB does not prevent the packaged app from opening', async () => {
  const page = await launch({ blocked: true });
  assert.equal(page.sandbox.started, 'bundled');
});

test('GitHub API failure displays a useful error and preserves a working cache', async () => {
  const cached = bundle();
  const page = await launch({ cache: cached, apiFailure: true });
  await assert.rejects(page.sandbox.TARIX_UPDATER.update(), /Internetni tekshirib/);
  assert.equal(page.cache(), cached);
  assert.equal(page.state.writes, 0);
});

test('updater rejects invalid or incompatible APK requirements before downloading code', async () => {
  for (const minApkCode of ['1', 0, apkCode + 1, undefined]) {
    const page = await launch({ remote: bundle({ minApkCode }) });
    await assert.rejects(page.sandbox.TARIX_UPDATER.update());
    assert.equal(page.requests.some(url => url.includes('/data/books.js')), false);
    assert.equal(page.state.writes, 0);
  }
});

test('all update assets come from the same immutable commit and the bundle is saved atomically', async () => {
  const page = await launch();
  const result = await page.sandbox.TARIX_UPDATER.update();
  assert.equal(result.updated, true);
  const assetRequests = page.requests.filter(url => url.includes('raw.githubusercontent.com'));
  assert.equal(assetRequests.length, 5);
  assert(assetRequests.every(url => url.includes('/' + commit + '/www/')));
  assert.equal(page.state.writes, 1);
  assert.equal(page.cache().commit, commit);
  assert.equal(page.cache().minApkCode, 1);
});

test('partial download and duplicate cross-file declarations cannot replace a working update', async () => {
  const cached = bundle({ version: '2.0.0' });
  for (const options of [{ failDownload: '/data/books.js' }, { remote: bundle({ app: 'const CONFIG = {}; window.__TARIX_READY__ = true;' }) }]) {
    const page = await launch({ cache: cached, ...options });
    await assert.rejects(page.sandbox.TARIX_UPDATER.update());
    assert.equal(page.cache(), cached);
    assert.equal(page.state.writes, 0);
  }
});

test('aborted IndexedDB write reports failure without claiming the update was installed', async () => {
  const page = await launch({ abortWrite: true });
  await assert.rejects(page.sandbox.TARIX_UPDATER.update(), /saqlab bo‘lmadi/);
  assert.equal(page.cache(), null);
  assert.equal(page.state.writes, 0);
  assert.equal(page.state.closed, page.state.opened);
});

test('packaged app startup failure shows a retry action instead of an empty screen', async () => {
  const page = await launch({ sources: { 'app.js': 'throw new Error("bundled boot failed");' } });
  const panel = page.app.children[0];
  assert(panel.children[0].textContent.includes('Ilovani ochib bo‘lmadi'));
  assert.equal(panel.children[1].textContent, 'Qayta ochish');
  panel.children[1].onclick();
  assert.equal(new URL(page.replaces[0]).searchParams.get('tarix-bundled'), '1');
});
