(function () {
  const OTA_BASE = "https://raw.githubusercontent.com/Sanjarbek7364/tarix-testlari/main/www";
  const APK_CODE = 2;
  const DB_NAME = "tarix_ota_db";
  const STORE = "bundle";
  const KEY = "active";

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
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) {
          req.result.createObjectStore(STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbGet() {
    try {
      const db = await openDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, "readonly");
        const req = tx.objectStore(STORE).get(KEY);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    } catch (e) {
      return null;
    }
  }

  async function idbSet(val) {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(val, KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function idbClear() {
    try {
      const db = await openDb();
      await new Promise((resolve) => {
        const tx = db.transaction(STORE, "readwrite");
        tx.objectStore(STORE).delete(KEY);
        tx.oncomplete = resolve;
        tx.onerror = resolve;
      });
    } catch (e) {}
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
    window.OTA_INFO = {
      version: info.version || "1.5.1",
      notes: info.notes || "",
      source: "bundled",
      updatedAt: null
    };
    await loadScript("data/config.js");
    await loadScript("data/books.js");
    await loadScript("app.js");
  }

  function applyOta(bundle) {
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
    document.body.appendChild(s);
    if (!window.__TARIX_READY__) {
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
    if (!code || !code.trim() || code.trim().startsWith("<")) {
      throw new Error("Invalid " + name);
    }
    new Function(code);
  }

  window.TARIX_UPDATER = {
    async update(onStatus) {
      const notify = (msg) => { if (typeof onStatus === "function") onStatus(msg); };
      notify("Tekshirilmoqda...");
      const bust = "?t=" + Date.now();
      const releaseRef = await fetchText("https://api.github.com/repos/Sanjarbek7364/tarix-testlari/commits/main" + bust, 15000).then(JSON.parse).then(x => x.sha);
      if (!/^[a-f0-9]{40}$/.test(releaseRef || "")) throw new Error("Yangilanish manbasi noto‘g‘ri.");
      const releaseBase = OTA_BASE.replace("/main/www", "/" + releaseRef + "/www");
      let remote;
      try {
        const rawVer = await fetchText(releaseBase + "/version.json" + bust, 15000);
        remote = JSON.parse(rawVer);
      } catch (e) {
        throw new Error("Internetga ulanib bo‘lmadi. Internetni tekshirib qayta urining.");
      }
      if (!remote || !/^\d+\.\d+\.\d+$/.test(remote.version || "")) {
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
      const [style, config, books, app] = await Promise.all([
        fetchText(releaseBase + "/style.css" + bust, 25000),
        fetchText(releaseBase + "/data/config.js" + bust, 25000),
        fetchText(releaseBase + "/data/books.js" + bust, 60000),
        fetchText(releaseBase + "/app.js" + bust, 25000)
      ]);

      if (!style || !style.trim() || style.trim().startsWith("<")) {
        throw new Error("Dizayn fayli yuklanmadi.");
      }
      validateJs(config, "config.js");
      validateJs(books, "books.js");
      validateJs(app, "app.js");

      await idbSet({
        version: remote.version,
        notes: remote.notes || "",
        style,
        config,
        books,
        app,
        updatedAt: Date.now()
      });

      return { updated: true, version: remote.version, notes: remote.notes || "" };
    }
  };

  (async function startBoot() {
    let bundled = { version: "1.10.0", notes: "" };
    try {
      const r = await fetch("version.json", { cache: "no-store" });
      if (r.ok) bundled = await r.json();
    } catch (e) {}

    const cached = await idbGet();
    if (
      cached &&
      cached.version &&
      cmpVer(cached.version, bundled.version) > 0 &&
      cached.style &&
      cached.config &&
      cached.books &&
      cached.app
    ) {
      try {
        applyOta(cached);
        return;
      } catch (e) {
        await idbClear();
        const st = document.getElementById("ota-style");
        if (st) st.remove();
        if (!document.getElementById("bundled-style")) {
          const lk = document.createElement("link");
          lk.id = "bundled-style";
          lk.rel = "stylesheet";
          lk.href = "style.css";
          document.head.appendChild(lk);
        }
      }
    } else if (cached && cmpVer(cached.version, bundled.version) <= 0) {
      await idbClear();
    }

    await loadBundled(bundled);
  })();
})();
