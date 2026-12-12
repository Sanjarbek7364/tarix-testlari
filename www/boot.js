(function () {
  const OTA_BASE = "https://raw.githubusercontent.com/Sanjarbek7364/tarix-testlari/main/www";
  const APK_CODE = 4;
  const DB_NAME = "tarix_ota_db";
  const STORE = "bundle";
  const KEY = "active";
  const FLOOR_KEY = "release-floor";
  const RELEASE_KEY_ID = "tarix-ota-p256-20261212";
  const RELEASE_PUBLIC_KEY = {kty:"EC",crv:"P-256",x:"D1I1c2eDTyK3KA6NMabnje_HZihaI-aGybnW4MuPHho",y:"sB2wD6kTnv0VDlxbveHnCc1fA8EP4_gdDAepfJ3nXWg"};
  const RELEASE_FILES = [{path:"style.css",key:"style"},{path:"data/config.js",key:"config"},{path:"data/books.js",key:"books"},{path:"app.js",key:"app"}];
  const MAX_ASSET_BYTES = 5 * 1024 * 1024;
  const RECOVERY_PARAM = "tarix-bundled";
  const VERSION_RE = /^\d+\.\d+\.\d+$/;

  function cmpVer(a, b) {
    const pa = String(a || "0").split(".").map(n => parseInt(n, 10) || 0);
    const pb = String(b || "0").split(".").map(n => parseInt(n, 10) || 0);
    const len = Math.max(pa.length, pb.length);
    for (let i = 0; i < len; i++) {
      const diff = (pa[i] || 0) - (pb[i] || 0);
      if (diff !== 0) return diff;
    }
    return 0;
  }

  function openDb() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) return reject(new Error("IndexedDB unavailable"));
      const req = indexedDB.open(DB_NAME, 1);
      let settled = false;
      const fail = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(error || new Error("IndexedDB unavailable"));
      };
      const timer = setTimeout(() => fail(new Error("IndexedDB timed out")), 5000);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) {
          req.result.createObjectStore(STORE);
        }
      };
      req.onsuccess = () => {
        if (settled) { req.result.close(); return; }
        settled = true;
        clearTimeout(timer);
        req.result.onversionchange = () => req.result.close();
        resolve(req.result);
      };
      req.onerror = () => fail(req.error);
      req.onblocked = () => fail(new Error("IndexedDB is blocked"));
    });
  }

  async function idbGet(key = KEY) {
    let db;
    try {
      db = await openDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, "readonly");
        const req = tx.objectStore(STORE).get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
        tx.onabort = () => reject(tx.error || new Error("IndexedDB read aborted"));
      });
    } catch (e) {
      return null;
    } finally {
      if (db) db.close();
    }
  }

  async function idbSet(val) {
    const db = await openDb();
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, "readwrite");
        const store = tx.objectStore(STORE);
        // Check again within the write transaction: another window may have
        // installed a newer release while this window downloaded its assets.
        const floor = store.get(FLOOR_KEY);
        floor.onsuccess = () => {
          if (VERSION_RE.test(floor.result || "") && cmpVer(val.version, floor.result) < 0) {
            tx.abort();
            return;
          }
          store.put(val, KEY);
          store.put(val.version, FLOOR_KEY);
        };
        tx.oncomplete = () => resolve();
        tx.onerror = tx.onabort = () => reject(tx.error || new Error("IndexedDB write aborted"));
      });
    } finally { db.close(); }
  }

  async function idbClear() {
    let db;
    try {
      db = await openDb();
      await new Promise((resolve) => {
        const tx = db.transaction(STORE, "readwrite");
        tx.objectStore(STORE).delete(KEY);
        tx.oncomplete = resolve;
        tx.onerror = tx.onabort = resolve;
      });
    } catch (e) {}
    finally { if (db) db.close(); }
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src;
      s.onload = resolve;
      s.onerror = () => reject(new Error("Failed to load " + src));
      document.body.appendChild(s);
    });
  }

  async function loadBundled(info) {
    window.__TARIX_READY__ = false;
    window.OTA_INFO = {
      version: info.version || "2.0.1",
      notes: info.notes || "",
      source: "bundled",
      updatedAt: null
    };
    await loadScript("data/config.js");
    await loadScript("data/books.js");
    await loadScript("app.js");
    if (!window.__TARIX_READY__) throw new Error("Bundled app failed to initialize");
  }

  function applyOta(bundle) {
    window.__TARIX_READY__ = false;
    window.OTA_INFO = {
      version: bundle.version,
      notes: bundle.notes || "",
      source: "ota",
      updatedAt: bundle.updatedAt || null
    };
    const oldLink = document.getElementById("bundled-style");
    const st = document.createElement("style");
    st.id = "ota-style";
    st.textContent = bundle.style;
    document.head.appendChild(st);
    if (oldLink) oldLink.remove();

    const s = document.createElement("script");
    s.textContent = bundle.config + "\n;\n" + bundle.books + "\n;\n" + bundle.app;
    let bootError = null;
    const captureError = (event) => { bootError = event.error || new Error(event.message || "OTA script error"); };
    window.addEventListener("error", captureError);
    try { document.body.appendChild(s); }
    finally { window.removeEventListener("error", captureError); }
    if (bootError || !window.__TARIX_READY__) {
      throw new Error("OTA bundle failed to initialize");
    }
  }

  async function fetchText(url, timeoutMs) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { cache: "no-store", signal: ctrl.signal });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const declaredSize = Number(res.headers && res.headers.get("content-length"));
      if (declaredSize > MAX_ASSET_BYTES) throw new Error("Oversized response");
      const content = await res.text();
      if (new TextEncoder().encode(content).length > MAX_ASSET_BYTES) throw new Error("Oversized response");
      return content;
    } finally {
      clearTimeout(t);
    }
  }

  function validateJs(code, name) {
    if (typeof code !== "string" || !code.trim() || code.trim().startsWith("<")) {
      throw new Error("Invalid " + name);
    }
    new Function(code);
  }

  function decodeBase64Url(value) {
    if (typeof value !== "string" || !value.length || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("Yangilanish imzosi noto‘g‘ri.");
    const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
    const decoded = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
    return Uint8Array.from(decoded, character => character.charCodeAt(0));
  }

  async function verifyManifest(envelope) {
    if (!window.crypto || !window.crypto.subtle) throw new Error("Bu qurilmada xavfsiz yangilash ishlamaydi. Yangi APK o‘rnating.");
    if (!envelope || envelope.algorithm !== "ECDSA-P256-SHA256" || envelope.keyId !== RELEASE_KEY_ID ||
        typeof envelope.payload !== "string" || envelope.payload.length > 65536 ||
        typeof envelope.signature !== "string" || envelope.signature.length !== 86) throw new Error("Yangilanish tasdiqlanmadi. Ilova o‘zgartirilmadi.");
    const payloadBytes = decodeBase64Url(envelope.payload);
    const signature = decodeBase64Url(envelope.signature);
    if (signature.length !== 64) throw new Error("Yangilanish imzosi noto‘g‘ri.");
    const publicKey = await crypto.subtle.importKey("jwk", RELEASE_PUBLIC_KEY, {name:"ECDSA",namedCurve:"P-256"}, false, ["verify"]);
    const verified = await crypto.subtle.verify({name:"ECDSA",hash:"SHA-256"}, publicKey, signature, payloadBytes);
    if (!verified) throw new Error("Yangilanish imzosi tasdiqlanmadi. Ilova o‘zgartirilmadi.");
    const payload = JSON.parse(new TextDecoder("utf-8", {fatal:true}).decode(payloadBytes));
    if (!payload || payload.format !== 1 || payload.keyId !== RELEASE_KEY_ID || payload.appId !== "uz.tarix.test" || payload.channel !== "stable" ||
        !VERSION_RE.test(payload.version || "") || !Number.isSafeInteger(payload.minApkCode) || payload.minApkCode < 1 ||
        !/^[a-f0-9]{40}$/.test(payload.commit || "") || typeof payload.notes !== "string" || payload.notes.length > 4000 ||
        !Array.isArray(payload.files) || payload.files.length !== RELEASE_FILES.length) throw new Error("Yangilanish ma’lumoti noto‘g‘ri.");
    payload.files.forEach((asset, index) => {
      if (!asset || asset.path !== RELEASE_FILES[index].path || !Number.isSafeInteger(asset.bytes) || asset.bytes < 1 || asset.bytes > MAX_ASSET_BYTES ||
          !/^[a-f0-9]{64}$/.test(asset.sha256 || "")) throw new Error("Yangilanish fayli tasdiqlanmadi.");
    });
    if (payload.minApkCode > APK_CODE) throw new Error("Bu yangilanish uchun yangi APK o‘rnatish kerak.");
    return payload;
  }

  async function verifyBundle(bundle) {
    // Old unsigned caches are deliberately not trusted by this APK.
    if (!bundle || !bundle.manifest) throw new Error("Yangilanish imzosi topilmadi.");
    const payload = await verifyManifest(bundle.manifest);
    if (bundle.version !== payload.version || bundle.minApkCode !== payload.minApkCode || bundle.commit !== payload.commit || bundle.notes !== payload.notes) throw new Error("Yangilanish ma’lumoti o‘zgargan.");
    for (let index = 0; index < RELEASE_FILES.length; index++) {
      const file = RELEASE_FILES[index], asset = payload.files[index], content = bundle[file.key];
      if (typeof content !== "string") throw new Error("Yangilanish fayli yetishmayapti.");
      const bytes = new TextEncoder().encode(content);
      if (bytes.length !== asset.bytes) throw new Error("Yangilanish fayli buzilgan.");
      const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
      const actual = Array.from(hash, value => value.toString(16).padStart(2, "0")).join("");
      if (actual !== asset.sha256) throw new Error("Yangilanish fayli buzilgan. Ilova o‘zgartirilmadi.");
    }
    if (!bundle.style.trim() || bundle.style.trim().startsWith("<")) throw new Error("Dizayn fayli yuklanmadi.");
    validateJs(bundle.config, "config.js");
    validateJs(bundle.books, "books.js");
    validateJs(bundle.app, "app.js");
    validateJs(bundle.config + "\n;\n" + bundle.books + "\n;\n" + bundle.app, "bundle");
    return payload;
  }

  function bundledRecoveryUrl() {
    const url = new URL(location.href);
    url.searchParams.set(RECOVERY_PARAM, "1");
    return url.href;
  }

  function showBootError() {
    const root = document.getElementById("app") || document.body;
    const panel = document.createElement("div");
    panel.className = "welcome-card";
    const message = document.createElement("p");
    message.textContent = "Ilovani ochib bo‘lmadi. Saqlangan natijalaringiz o‘chirilmagan. Qayta ochib ko‘ring.";
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "btn btn-primary";
    retry.textContent = "Qayta ochish";
    retry.onclick = () => location.replace(bundledRecoveryUrl());
    panel.appendChild(message);
    panel.appendChild(retry);
    root.replaceChildren(panel);
  }

  let updateTask = null;
  window.TARIX_UPDATER = {
    update(onStatus) {
      if (updateTask) return updateTask;
      const task = (async () => {
        const notify = (message) => { if (typeof onStatus === "function") onStatus(message); };
        notify("Tekshirilmoqda...");
        let envelope;
        try {
          const text = await fetchText(OTA_BASE + "/release-manifest.json?t=" + Date.now(), 15000);
          if (text.length > 65536) throw new Error("Oversized manifest");
          envelope = JSON.parse(text);
        } catch (error) {
          throw new Error("Tasdiqlangan yangilanishni tekshirib bo‘lmadi. Internetni tekshirib, qayta urining.");
        }
        const remote = await verifyManifest(envelope);
        const currentVersion = window.OTA_INFO && window.OTA_INFO.version || "0.0.0";
        const floor = await idbGet(FLOOR_KEY);
        if (VERSION_RE.test(floor || "") && cmpVer(remote.version, floor) < 0) throw new Error("Eskirgan yangilanish rad etildi.");
        if (cmpVer(remote.version, currentVersion) <= 0) return {updated:false,version:currentVersion};
        notify("Yangi versiya (v" + remote.version + ") yuklanmoqda...");
        const releaseBase = OTA_BASE.replace("/main/www", "/" + remote.commit + "/www");
        let downloaded;
        try {
          downloaded = await Promise.all(RELEASE_FILES.map(file => fetchText(releaseBase + "/" + file.path, file.key === "books" ? 60000 : 25000)));
        } catch (error) { throw new Error("Yangilanish to‘liq yuklanmadi. Internetni tekshirib qayta urining."); }
        const bundle = {version:remote.version,minApkCode:remote.minApkCode,commit:remote.commit,notes:remote.notes,manifest:envelope,updatedAt:Date.now()};
        RELEASE_FILES.forEach((file,index) => { bundle[file.key] = downloaded[index]; });
        await verifyBundle(bundle);
        try { await idbSet(bundle); }
        catch (error) { throw new Error("Yangilanishni saqlab bo‘lmadi. Telefonda bo‘sh joy borligini tekshiring va qayta urining."); }
        return {updated:true,version:remote.version,notes:remote.notes};
      })();
      updateTask = task;
      return task.finally(() => { if (updateTask === task) updateTask = null; });
    }
  };

  (async function startBoot() {
    let bundled = { version: "2.0.1", notes: "" };
    try {
      const info = JSON.parse(await fetchText("version.json", 10000));
      if (info && VERSION_RE.test(info.version || "")) bundled = info;
    } catch (e) {}

    // Native authentication support belongs to the APK; OTA releases requiring
    // this module must declare the corresponding minimum APK version code.
    await loadScript("auth.js");
    await loadScript("cloud.js");

    const bootUrl = new URL(location.href);
    const recovering = bootUrl.searchParams.get(RECOVERY_PARAM) === "1";
    const cached = recovering ? null : await idbGet();
    let validCache = false;
    if (cached) {
      try {
        await verifyBundle(cached);
        const floor = await idbGet(FLOOR_KEY);
        validCache = cmpVer(cached.version, bundled.version) > 0 && (!VERSION_RE.test(floor || "") || cmpVer(cached.version, floor) >= 0);
      } catch (e) {}
      if (!validCache) await idbClear();
    }
    if (validCache) {
      try { applyOta(cached); return; }
      catch (e) {
        await idbClear();
        // A partly executed script leaves lexical globals and listeners behind.
        // The packaged app must initialize in a fresh page, never in that scope.
        location.replace(bundledRecoveryUrl());
        return;
      }
    }

    await loadBundled(bundled);
    if (recovering) {
      await idbClear();
      bootUrl.searchParams.delete(RECOVERY_PARAM);
      try { history.replaceState(history.state, "", bootUrl.href); }
      catch (e) { /* A restored app is still usable if history is unavailable. */ }
    }
  })().catch(showBootError);
})();
