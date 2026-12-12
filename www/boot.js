(function () {
  const OTA_BASE = "https://raw.githubusercontent.com/Sanjarbek7364/tarix-testlari/main/www";
  const APK_CODE = 2;
  const DB_NAME = "tarix_ota_db";
  const STORE = "bundle";
  const KEY = "active";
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

  async function idbGet() {
    let db;
    try {
      db = await openDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, "readonly");
        const req = tx.objectStore(STORE).get(KEY);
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
        tx.objectStore(STORE).put(val, KEY);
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
      version: info.version || "1.10.0",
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
      return await res.text();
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

  function validateBundle(bundle) {
    if (!bundle || !VERSION_RE.test(bundle.version || "") ||
        (bundle.minApkCode !== undefined && (!Number.isInteger(bundle.minApkCode) || bundle.minApkCode < 1 || bundle.minApkCode > APK_CODE))) {
      throw new Error("Yangilanish ma’lumoti noto‘g‘ri.");
    }
    if (typeof bundle.style !== "string" || !bundle.style.trim() || bundle.style.trim().startsWith("<")) {
      throw new Error("Dizayn fayli yuklanmadi.");
    }
    validateJs(bundle.config, "config.js");
    validateJs(bundle.books, "books.js");
    validateJs(bundle.app, "app.js");
    // Also reject declarations that collide across files before replacing a working bundle.
    // Parsing only checks syntax; it is not a cryptographic signature check.
    validateJs(bundle.config + "\n;\n" + bundle.books + "\n;\n" + bundle.app, "bundle");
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

  window.TARIX_UPDATER = {
    async update(onStatus) {
      const notify = (msg) => { if (typeof onStatus === "function") onStatus(msg); };
      notify("Tekshirilmoqda...");
      const bust = "?t=" + Date.now();
      let releaseBase;
      let remote;
      try {
        const releaseRef = await fetchText("https://api.github.com/repos/Sanjarbek7364/tarix-testlari/commits/main" + bust, 15000).then(JSON.parse).then(x => x.sha);
        if (!/^[a-f0-9]{40}$/.test(releaseRef || "")) throw new Error("Invalid commit reference");
        releaseBase = OTA_BASE.replace("/main/www", "/" + releaseRef + "/www");
        const rawVer = await fetchText(releaseBase + "/version.json" + bust, 15000);
        remote = JSON.parse(rawVer);
      } catch (e) {
        throw new Error("Internetga ulanib bo‘lmadi. Internetni tekshirib qayta urining.");
      }
      if (!remote || !VERSION_RE.test(remote.version || "") || !Number.isInteger(remote.minApkCode) || remote.minApkCode < 1) {
        throw new Error("Yangilanish ma’lumoti noto‘g‘ri.");
      }
      if (remote.minApkCode && remote.minApkCode > APK_CODE) {
        throw new Error("Bu yangilanish uchun yangi APK o‘rnatish kerak (GitHub'dan yuklab oling).");
      }
      const curVer = (window.OTA_INFO && window.OTA_INFO.version) || "0.0.0";
      if (cmpVer(remote.version, curVer) <= 0) {
        return { updated: false, version: curVer };
      }

      notify("Yangi versiya (v" + remote.version + ") yuklanmoqda...");
      let files;
      try {
        files = await Promise.all([
          fetchText(releaseBase + "/style.css" + bust, 25000),
          fetchText(releaseBase + "/data/config.js" + bust, 25000),
          fetchText(releaseBase + "/data/books.js" + bust, 60000),
          fetchText(releaseBase + "/app.js" + bust, 25000)
        ]);
      } catch (e) {
        throw new Error("Yangilanish to‘liq yuklanmadi. Internetni tekshirib qayta urining.");
      }
      const [style, config, books, app] = files;
      const bundle = {
        version: remote.version,
        minApkCode: remote.minApkCode,
        commit: releaseBase.split("/").slice(-2)[0],
        notes: remote.notes || "",
        style,
        config,
        books,
        app,
        updatedAt: Date.now()
      };
      validateBundle(bundle);
      try { await idbSet(bundle); }
      catch (e) { throw new Error("Yangilanishni saqlab bo‘lmadi. Telefonda bo‘sh joy borligini tekshiring va qayta urining."); }

      return { updated: true, version: remote.version, notes: remote.notes || "" };
    }
  };

  (async function startBoot() {
    let bundled = { version: "1.10.0", notes: "" };
    try {
      const info = JSON.parse(await fetchText("version.json", 10000));
      if (info && VERSION_RE.test(info.version || "")) bundled = info;
    } catch (e) {}

    // Native authentication support belongs to the APK; OTA releases requiring
    // this module must declare the corresponding minimum APK version code.
    await loadScript("auth.js");

    const bootUrl = new URL(location.href);
    const recovering = bootUrl.searchParams.get(RECOVERY_PARAM) === "1";
    const cached = recovering ? null : await idbGet();
    let validCache = false;
    if (cached) {
      try {
        validateBundle(cached);
        validCache = cmpVer(cached.version, bundled.version) > 0;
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
