// Firebase authentication boundary for Android and installed web apps.
// The Firebase SDK owns the credentials, and Firestore enforces authorization.
(function (global) {
  "use strict";

  let enabled = false;
  let projectId = "";
  let adminEmails = new Set();
  let session = null;
  let plugin = null;
  let webConfig = null;
  let webTask = null;
  let generation = 0;
  let signInTask = null;
  let headerTask = null;

  const messages = {
    "auth/disabled": "Google orqali kirish hali sozlanmagan. Saqlangan mahalliy profilingizdan foydalanishingiz mumkin.",
    "auth/unavailable": "Bu APK Google orqali kirishni qo‘llab-quvvatlamaydi. Yangilangan APK kerak.",
    "auth/setup-required": "Google orqali kirish sozlamalari to‘liq emas. Ilova ma’muriga murojaat qiling.",
    "auth/unauthorized-domain": "Bu veb manzil Firebase’da Google orqali kirish uchun hali ruxsat etilmagan.",
    "auth/popup-blocked": "Brauzer Google kirish oynasini to‘sdi. Oynaga ruxsat berib, qayta urining.",
    "auth/sign-in-required": "Davom etish uchun Google hisobingizga qayta kiring.",
    "auth/unverified": "Google hisobingizni tasdiqlab bo‘lmadi. Qayta kirib ko‘ring.",
    "auth/session-changed": "Hisob o‘zgardi. Amalni qayta bajaring.",
    "auth/cancelled": "Google hisobiga kirish bekor qilindi.",
    "auth/in-progress": "Avvalgi kirish amali yakunlanmoqda. Bir ozdan keyin qayta urinib ko‘ring.",
    "auth/failed": "Google hisobiga ulanib bo‘lmadi. Internetni tekshirib, qayta urinib ko‘ring."
  };

  function fail(code) {
    const error = new Error(messages[code] || messages["auth/failed"]);
    error.code = code;
    return error;
  }

  function normalizeError(error) {
    if (error && Object.hasOwn(messages, error.code)) return fail(error.code);
    const description = String(error && (error.code || error.message) || "");
    if (/cancel|popup-closed|12501/i.test(description)) return fail("auth/cancelled");
    if (/default.*firebase|not.*initializ|default_web_client_id|developer_error|configuration|oauth/i.test(description)) {
      return fail("auth/setup-required");
    }
    return fail("auth/failed");
  }

  function currentSession() {
    if (session && session.expiresAt <= Date.now()) session = null;
    return session;
  }

  function invalidateSession(epoch) {
    if (epoch !== generation) return;
    session = null;
    headerTask = null;
    generation++;
  }

  const isNative = () => global.Capacitor?.isNativePlatform?.() === true;

  async function loadWebPlugin(config) {
    const [appSdk, authSdk] = await Promise.all([
      import("https://www.gstatic.com/firebasejs/12.6.0/firebase-app.js"),
      import("https://www.gstatic.com/firebasejs/12.6.0/firebase-auth.js")
    ]);
    const app = appSdk.initializeApp(config, "tarix-desktop");
    const auth = authSdk.getAuth(app);
    authSdk.onAuthStateChanged(auth, user => {
      if(webConfig===config&&session&&user?.uid!==session.uid)invalidateSession(generation);
    });
    return {
      async getCurrentUser() {
        await auth.authStateReady();
        return { user: auth.currentUser };
      },
      async getIdTokenResult({ forceRefresh }) {
        const result = await auth.currentUser.getIdTokenResult(forceRefresh);
        return { ...result, expirationTime: Date.parse(result.expirationTime) };
      },
      async getIdToken({ forceRefresh }) {
        return { token: await auth.currentUser.getIdToken(forceRefresh) };
      },
      signInWithGoogle() {
        const provider = new authSdk.GoogleAuthProvider();
        provider.setCustomParameters({ prompt: "select_account" });
        return authSdk.signInWithPopup(auth, provider);
      },
      signOut: () => authSdk.signOut(auth)
    };
  }

  function discoverPlugin() {
    if (plugin) return plugin;
    const cap = global.Capacitor;
    if (!cap || typeof cap.isNativePlatform !== "function" || !cap.isNativePlatform() ||
        typeof cap.isPluginAvailable !== "function" || !cap.isPluginAvailable("FirebaseAuthentication")) {
      throw fail("auth/unavailable");
    }
    plugin = cap.Plugins && cap.Plugins.FirebaseAuthentication;
    if (!plugin && typeof cap.registerPlugin === "function") {
      plugin = cap.registerPlugin("FirebaseAuthentication");
    }
    if (!plugin) throw fail("auth/unavailable");
    if (typeof plugin.addListener === "function") {
      // Native sign-out/account changes invalidate the UI's cached privileges.
      // Server-side authorization must still check the Firebase ID token.
      Promise.resolve(plugin.addListener("authStateChange", event => {
        if (session && (!event.user || event.user.uid !== session.uid ||
            String(event.user.email || "").trim().toLowerCase() !== session.email)) {
          invalidateSession(generation);
        }
      })).catch(() => {});
    }
    return plugin;
  }

  async function getConfiguration(firebase) {
    if(!isNative()&&global.isSecureContext===true){
      const config=firebase||webConfig;
      return Object.freeze({
        available:true,
        configured:Boolean(config?.apiKey&&config?.projectId&&config?.authDomain),
        projectId:config?.projectId||"",
        packageName:""
      });
    }
    try {
      const native = discoverPlugin();
      if (typeof native.getConfiguration !== "function") throw fail("auth/unavailable");
      const configuration = await native.getConfiguration();
      const nativeProject = typeof configuration.projectId === "string" ? configuration.projectId.trim() : "";
      return Object.freeze({
        available: true,
        configured: configuration.configured === true && Boolean(nativeProject),
        projectId: nativeProject,
        packageName: typeof configuration.packageName === "string" ? configuration.packageName : ""
      });
    } catch (_) {
      return Object.freeze({ available: false, configured: false, projectId: "", packageName: "" });
    }
  }

  async function getPlugin() {
    if (!enabled) throw fail("auth/disabled");
    if (!projectId) throw fail("auth/setup-required");
    if(!isNative()&&webConfig){
      if(!webTask){
        webTask=loadWebPlugin(webConfig).catch(error=>{
          webTask=null;
          throw error;
        });
      }
      return webTask;
    }
    const native = discoverPlugin();
    const configuration = await getConfiguration();
    if (!configuration.configured || configuration.projectId !== projectId) throw fail("auth/setup-required");
    return native;
  }

  function verifiedSession(user, result) {
    const claims = result && result.claims;
    const uid = user && typeof user.uid === "string" ? user.uid : "";
    const email = user && typeof user.email === "string" ? user.email.trim().toLowerCase() : "";
    const expiry = Number(result && result.expirationTime);
    if (!uid || !email || user.emailVerified !== true || !claims ||
        claims.sub !== uid || claims.email_verified !== true ||
        String(claims.email || "").trim().toLowerCase() !== email ||
        claims.aud !== projectId || claims.iss !== "https://securetoken.google.com/" + projectId ||
        result.signInProvider !== "google.com" || !Number.isFinite(expiry) || expiry <= Date.now()) {
      throw fail("auth/unverified");
    }
    return Object.freeze({
      uid,
      email,
      emailVerified: true,
      displayName: String(user.displayName || "").slice(0, 80),
      // This controls the UI only. Firestore rules verify the signed identity
      // against their own administrator allowlist on every protected request.
      admin: claims.admin === true || adminEmails.has(email),
      proPlus: claims.pro_plus === true,
      expiresAt: expiry
    });
  }

  function verifyBearer(token, user, result, verified) {
    // The native SDK and Firestore verify authenticity. Decoding here only binds
    // the bearer token to the SDK result if the account/token changed between
    // the two native reads; decoded JSON never establishes an identity itself.
    try {
      const encoded = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
      const bytes = global.atob(encoded.padEnd(Math.ceil(encoded.length / 4) * 4, "="));
      const claims = JSON.parse(decodeURIComponent(Array.from(bytes, value =>
        "%" + value.charCodeAt(0).toString(16).padStart(2, "0")).join("")));
      const bearer = verifiedSession(user, {
        claims,
        expirationTime: typeof claims.exp === "number" ? claims.exp * 1000 : NaN,
        signInProvider: claims.firebase && claims.firebase.sign_in_provider
      });
      if (bearer.uid !== verified.uid || bearer.email !== verified.email ||
          bearer.expiresAt !== verified.expiresAt ||
          (claims.admin === true) !== (result.claims.admin === true) ||
          (claims.pro_plus === true) !== (result.claims.pro_plus === true)) throw fail("auth/unverified");
    } catch (_) {
      throw fail("auth/unverified");
    }
  }

  async function readSession(native, forceRefresh, withToken, epoch) {
    if (epoch !== generation || !enabled) throw fail("auth/session-changed");
    // Keep only an unexpired verified identity visible while a refresh runs.
    // Other cloud reads need that identity to capture their request context.
    // A failure invalidates this generation and its privileges in the caller.
    currentSession();
    const current = await native.getCurrentUser();
    if (!current || !current.user) {
      if (epoch !== generation) throw fail("auth/session-changed");
      invalidateSession(epoch);
      if (withToken) throw fail("auth/sign-in-required");
      return null;
    }
    const result = await native.getIdTokenResult({ forceRefresh: forceRefresh === true });
    const verified = verifiedSession(current.user, result);
    let token = "";
    if (withToken) {
      const response = await native.getIdToken({ forceRefresh: false });
      token = response && response.token;
      if (typeof token !== "string" || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) {
        throw fail("auth/unverified");
      }
    }
    const latest = await native.getCurrentUser();
    if (epoch !== generation || !enabled || !latest || !latest.user || latest.user.uid !== verified.uid ||
        latest.user.emailVerified !== true ||
        String(latest.user.email || "").trim().toLowerCase() !== verified.email) {
      throw fail("auth/session-changed");
    }
    if (verified.expiresAt <= Date.now()) throw fail("auth/unverified");
    if (withToken) verifyBearer(token, current.user, result, verified);
    session = verified;
    return withToken ? Object.freeze({ Authorization: "Bearer " + token }) : verified;
  }

  async function restore() {
    if (!enabled) return null;
    const epoch = generation;
    try {
      return await readSession(await getPlugin(), false, false, epoch);
    } catch (error) {
      invalidateSession(epoch);
      throw normalizeError(error);
    }
  }

  async function signIn() {
    if (signInTask) return signInTask;
    const epoch = ++generation;
    session = null;
    headerTask = null;
    const task = (async () => {
      try {
        const native = await getPlugin();
        if (epoch !== generation) throw fail("auth/session-changed");
        await native.signInWithGoogle({ skipNativeAuth: false });
        if (epoch !== generation) throw fail("auth/session-changed");
        const restored = await readSession(native, true, false, epoch);
        if (!restored) throw fail("auth/sign-in-required");
        return restored;
      } catch (error) {
        invalidateSession(epoch);
        throw normalizeError(error);
      }
    })();
    signInTask = task;
    try {
      return await task;
    } finally {
      if (signInTask === task) signInTask = null;
    }
  }

  async function getAuthHeaders(forceRefresh = false) {
    const epoch = generation;
    if (headerTask && headerTask.epoch === epoch) {
      const pending = headerTask;
      if (forceRefresh === true && !pending.forceRefresh) {
        // A forced refresh must not be satisfied by a cached-token read. All
        // waiting forced callers join the one refresh created after this read.
        await pending.promise;
        if (epoch !== generation) throw fail("auth/session-changed");
        return getAuthHeaders(true);
      }
      return pending.promise;
    }
    const task = { epoch, forceRefresh: forceRefresh === true, promise: null };
    headerTask = task;
    task.promise = (async () => {
      try {
        return await readSession(await getPlugin(), task.forceRefresh, true, epoch);
      } catch (error) {
        invalidateSession(epoch);
        throw normalizeError(error);
      } finally {
        if (headerTask === task) headerTask = null;
      }
    })();
    return task.promise;
  }

  async function signOut() {
    generation++;
    session = null;
    signInTask = null;
    headerTask = null;
    if (!enabled && !plugin) return;
    try {
      const native = plugin || await getPlugin();
      await native.signOut();
    } catch (error) {
      throw normalizeError(error);
    }
  }

  global.TarixAuth = Object.freeze({
    configure(options = {}) {
      generation++;
      session = null;
      signInTask = null;
      headerTask = null;
      enabled = options.enabled === true;
      projectId = typeof options.projectId === "string" ? options.projectId.trim() : "";
      webConfig = !isNative()&&global.isSecureContext===true&&options.firebase?.projectId===projectId
        ? options.firebase : null;
      webTask = null;
      adminEmails = new Set((Array.isArray(options.adminEmails) ? options.adminEmails : [])
        .filter(email => typeof email === "string")
        .map(email => email.trim().toLowerCase())
        .filter(Boolean));
    },
    isEnabled: () => enabled,
    getConfiguration,
    getSession: currentSession,
    isVerifiedFor(email) {
      const active = currentSession();
      return Boolean(active && active.email === String(email || "").trim().toLowerCase());
    },
    isAdmin() {
      return Boolean(currentSession() && session.admin);
    },
    restore,
    signIn,
    signOut,
    getAuthHeaders
  });
})(window);
