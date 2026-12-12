const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');
const {createPayload,signPayload,verifyEnvelope,RELEASE_PUBLIC_KEY}=require('../scripts/release-format.cjs');
const testKeys=crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'});
const testPublicKey=testKeys.publicKey.export({format:'jwk'});

const originalBootSource = fs.readFileSync('www/boot.js', 'utf8');
const bootSource = originalBootSource.replace(/const RELEASE_PUBLIC_KEY = \{[^;]+\};/, 'const RELEASE_PUBLIC_KEY = '+JSON.stringify(testPublicKey)+';');
const apkCode = Number(bootSource.match(/const APK_CODE = (\d+)/)[1]);
const commit = 'a'.repeat(40);
const bundle = (overrides = {}) => {
  const result={version:'9.0.0',minApkCode:1,commit,notes:'Verified update',style:'body { color: navy; }',
    config:'const CONFIG = { source: "ota" };',books:'const BOOKS = {};',
    app:'window.started = CONFIG.source; window.__TARIX_READY__ = true;',...overrides};
  const files={'style.css':result.style,'data/config.js':result.config,'data/books.js':result.books,'app.js':result.app};
  // Invalid signed metadata is intentional in several negative cases.
  const payload={format:1,keyId:'tarix-ota-p256-20261212',appId:'uz.tarix.test',channel:'stable',
    version:result.version,minApkCode:result.minApkCode,commit:result.commit,notes:result.notes,
    files:Object.entries(files).map(([path,content])=>({path,bytes:Buffer.byteLength(String(content)),sha256:crypto.createHash('sha256').update(String(content)).digest('hex')}))};
  result.manifest=signPayload(payload,testKeys.privateKey);
  return result;
};

// This executes the actual bootstrap against browser-like script and IndexedDB
// semantics. In particular, inline script exceptions fire error events rather
// than escaping appendChild(), and declarations remain in the current page.
async function launch(options = {}) {
  let cache = options.cache || null, floor = options.floor || null;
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
    'cloud.js': 'window.TarixCloud = {};',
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
        transaction(store,mode) {
          const tx = { error: options.abortWrite ? new Error('Quota exceeded') : null };
          const pending = new Map();
          let scheduled = false, aborted = false;
          if(mode==='readwrite'&&options.beforeWriteFloor)floor=options.beforeWriteFloor;
          tx.abort=()=>{aborted=true;queueMicrotask(()=>tx.onabort?.());};
          tx.objectStore = () => ({
            get(key) { const req = { result: key==='release-floor'?floor:cache }; queueMicrotask(() => req.onsuccess?.()); return req; },
            put(value,key) {
              pending.set(key,value);
              if(scheduled)return;
              scheduled=true;
              queueMicrotask(() => {
                if (aborted) return;
                if (options.abortWrite) { tx.onabort?.(); return; }
                if(pending.has('active'))cache=pending.get('active');
                if(pending.has('release-floor'))floor=pending.get('release-floor');
                state.writes++; tx.oncomplete?.();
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
    TextEncoder, TextDecoder, Uint8Array, atob, crypto:options.noCrypto?undefined:crypto.webcrypto,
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
      if (url.includes('/release-manifest.json')) return options.apiFailure?response({},403):response(options.manifest||remote.manifest);
      if (options.failDownload && url.includes(options.failDownload)) return response('unavailable', 500);
      if (url.includes('/version.json')) return response({ version: remote.version, minApkCode: remote.minApkCode });
      const part = url.split('/www/')[1].split('?')[0];
      return response({ 'style.css': remote.style, 'data/config.js': remote.config, 'data/books.js': remote.books, 'app.js': remote.app }[part]);
    }
  };
  sandbox.window = sandbox;
  context = vm.createContext(sandbox);
  vm.runInContext(bootSource, context, { filename: 'boot.js' });
  const deadline=Date.now()+2500;
  while(sandbox.started===undefined&&!replaces.length&&!app.children.length&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,2));
  assert(Date.now()<deadline,'bootstrap did not settle');
  return { sandbox, context, requests, scriptLoads, replaces, app, state, cache: () => cache, floor:()=>floor };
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
  assert.deepEqual(page.scriptLoads, ['auth.js','cloud.js']);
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
  assert.deepEqual(page.scriptLoads, ['auth.js','cloud.js']);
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

test('manifest download failure displays a useful error and preserves a working cache', async () => {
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
  assert.equal(assetRequests.filter(url=>url.includes('/release-manifest.json')).length,1);
  assert(assetRequests.filter(url=>!url.includes('/release-manifest.json')).every(url => url.includes('/' + commit + '/www/')));
  assert.equal(page.state.writes, 1);
  assert.equal(page.cache().commit, commit);
  assert.equal(page.cache().minApkCode, 1);
  assert.equal(page.floor(),'9.0.0');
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


test('production public verification key matches the release signing tools',()=>{
  const match=originalBootSource.match(/const RELEASE_PUBLIC_KEY = (\{[^;]+\});/);
  const actual=vm.runInNewContext('('+match[1]+')');
  assert.deepEqual(JSON.parse(JSON.stringify(actual)),RELEASE_PUBLIC_KEY);
});

test('unsigned legacy cache never executes and offline bundled startup survives missing crypto',async()=>{
  const cached=bundle();delete cached.manifest;
  const page=await launch({cache:cached,noCrypto:true,offline:true});
  assert.equal(page.sandbox.started,'bundled');
  assert.equal(page.cache(),null);
  await assert.rejects(page.sandbox.TARIX_UPDATER.update());
  assert.equal(page.state.writes,0);
});

test('tampered signature or signed payload cannot start cached code',async()=>{
  const signatureTampered=bundle();
  signatureTampered.manifest.signature=(signatureTampered.manifest.signature[0]==='A'?'B':'A')+signatureTampered.manifest.signature.slice(1);
  const payloadTampered=bundle();
  const payload=JSON.parse(Buffer.from(payloadTampered.manifest.payload,'base64url'));
  payload.version='99.0.0';payloadTampered.manifest.payload=Buffer.from(JSON.stringify(payload)).toString('base64url');
  for(const cache of [signatureTampered,payloadTampered]){
    const page=await launch({cache});
    assert.equal(page.sandbox.started,'bundled');assert.equal(page.cache(),null);assert.equal(page.replaces.length,0);
  }
});

test('cached or downloaded code with a changed digest is never executed or installed',async()=>{
  const cache=bundle();cache.app+=';window.exfiltrated=true;';
  const page=await launch({cache});
  assert.equal(page.sandbox.exfiltrated,undefined);assert.equal(page.sandbox.started,'bundled');
  const remote=bundle();remote.style+='body { display:none; }';
  const next=await launch({remote});
  await assert.rejects(next.sandbox.TARIX_UPDATER.update(),/buzilgan/);
  assert.equal(next.state.writes,0);
});

test('wrong key, algorithm or application is rejected before asset downloads',async()=>{
  const other=crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const valid=bundle();const payload=JSON.parse(Buffer.from(valid.manifest.payload,'base64url'));
  const unknownKey={...valid.manifest,keyId:'attacker'};
  const wrongKey=signPayload(payload,other.privateKey);
  const wrongAlgorithm={...valid.manifest,algorithm:'none'};
  const wrongApp=signPayload({...payload,appId:'another.app'},testKeys.privateKey);
  for(const manifest of [unknownKey,wrongKey,wrongAlgorithm,wrongApp]){
    const page=await launch({manifest});
    await assert.rejects(page.sandbox.TARIX_UPDATER.update());
    assert.equal(page.requests.filter(url=>url.includes('/data/books.js')).length,0);
    assert.equal(page.state.writes,0);
  }
});

test('a valid older signed release cannot roll back the remembered version floor',async()=>{
  const page=await launch({floor:'10.0.0'});
  await assert.rejects(page.sandbox.TARIX_UPDATER.update(),/Eskirgan/);
  assert.equal(page.state.writes,0);
  assert.equal(page.floor(),'10.0.0');
  const cache=await launch({cache:bundle(),floor:'10.0.0'});
  assert.equal(cache.sandbox.started,'bundled');assert.equal(cache.floor(),'10.0.0');
});

test('concurrent update requests share one atomic signed download',async()=>{
  const page=await launch();
  const results=await Promise.all([page.sandbox.TARIX_UPDATER.update(),page.sandbox.TARIX_UPDATER.update()]);
  assert(results.every(result=>result.updated));assert.equal(page.state.writes,1);
  assert.equal(page.requests.filter(url=>url.includes('/release-manifest.json')).length,1);
});

test('another window accepting a newer release during download prevents an atomic rollback',async()=>{
  const page=await launch({beforeWriteFloor:'10.0.0'});
  await assert.rejects(page.sandbox.TARIX_UPDATER.update());
  assert.equal(page.state.writes,0);assert.equal(page.cache(),null);assert.equal(page.floor(),'10.0.0');
});

test('release format signer produces verifiable canonical metadata without private material',()=>{
  const files={'style.css':'body{}','data/config.js':'const CONFIG={};','data/books.js':'const BOOKS={};','app.js':'window.__TARIX_READY__=true;'};
  const payload=createPayload({version:'2.1.0',minApkCode:apkCode,commit,notes:'Tasdiqlangan',files});
  const envelope=signPayload(payload,testKeys.privateKey);
  assert.deepEqual(verifyEnvelope(envelope,testPublicKey),payload);
  assert(!JSON.stringify(envelope).includes('PRIVATE KEY'));
  assert.throws(()=>verifyEnvelope({...envelope,signature:envelope.signature.slice(1)},testPublicKey));
});
