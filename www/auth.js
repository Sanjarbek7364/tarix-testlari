// Native Firebase authentication boundary. Disabled until the Android Firebase
// configuration and matching Firestore rules have been deployed and verified.
// Credentials are owned by the native SDK; never copy them into localStorage.
(function (global) {
  "use strict";

  let enabled = false;
  let projectId = "";
  let session = null;
  let plugin = null;
  let generation = 0;
  let signInTask = null;

  const messages = {
    "auth/disabled": "Google orqali kirish hali sozlanmagan. Saqlangan mahalliy profilingizdan foydalanishingiz mumkin.",
    "auth/unavailable": "Bu APK Google orqali kirishni qo‘llab-quvvatlamaydi. Yangilangan APK kerak.",
    "auth/setup-required": "Google orqali kirish sozlamalari to‘liq emas. Ilova ma’muriga murojaat qiling.",
    "auth/sign-in-required": "Davom etish uchun Google hisobingizga qayta kiring.",
    "auth/unverified": "Google hisobingizni tasdiqlab bo‘lmadi. Qayta kirib ko‘ring.",
    "auth/session-changed": "Hisob o‘zgardi. Amalni qayta bajaring.",
    "auth/cancelled": "Google hisobiga kirish bekor qilindi.",
    "auth/failed": "Google hisobiga ulanib bo‘lmadi. Internetni tekshirib, qayta urinib ko‘ring."
  };

  function fail(code) {
    const error = new Error(messages[code] || messages["auth/failed"]);
    error.code = code;
    return error;
  }

  function normalizeError(error) {
    if (error && Object.hasOwn(messages, error.code)) return error;
    const description = String(error && (error.code || error.message) || "");
    if (/cancel|12501/i.test(description)) return fail("auth/cancelled");
    if (/default.*firebase|not.*initializ|default_web_client_id|developer_error|configuration|oauth/i.test(description)) {
      return fail("auth/setup-required");
    }
    return fail("auth/failed");
  }

  function currentSession() {
    if (session && session.expiresAt <= Date.now()) session = null;
    return session;
  }

  function getPlugin() {
    if (!enabled) throw fail("auth/disabled");
    if (!projectId) throw fail("auth/setup-required");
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
        if (session && (!event.user || event.user.uid !== session.uid)) {
          session = null;
          generation++;
        }
      })).catch(() => {});
    }
    return plugin;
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
      admin: claims.admin === true,
      proPlus: claims.pro_plus === true,
      expiresAt: expiry
    });
  }

  async function readSession(native, forceRefresh, withToken, epoch) {
    // Never retain old administrator privileges after a failed refresh.
    session = null;
    const current = await native.getCurrentUser();
    if (!current || !current.user) {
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
    if (epoch !== generation || !enabled || !latest || !latest.user || latest.user.uid !== verified.uid) {
      throw fail("auth/session-changed");
    }
    session = verified;
    return withToken ? { Authorization: "Bearer " + token } : verified;
  }

  async function restore() {
    if (!enabled) return null;
    const epoch = generation;
    try {
      return await readSession(getPlugin(), false, false, epoch);
    } catch (error) {
      if (epoch === generation) session = null;
      throw normalizeError(error);
    }
  }

  async function signIn() {
    if (signInTask) return signInTask;
    const epoch = ++generation;
    session = null;
    const task = (async () => {
      try {
        const native = getPlugin();
        await native.signInWithGoogle({ skipNativeAuth: false });
        if (epoch !== generation) throw fail("auth/session-changed");
        const restored = await readSession(native, true, false, epoch);
        if (!restored) throw fail("auth/sign-in-required");
        return restored;
      } catch (error) {
        if (epoch === generation) session = null;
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
    try {
      return await readSession(getPlugin(), forceRefresh, true, epoch);
    } catch (error) {
      if (epoch === generation) session = null;
      throw normalizeError(error);
    }
  }

  async function signOut() {
    generation++;
    session = null;
    signInTask = null;
    if (!enabled && !plugin) return;
    try {
      const native = plugin || getPlugin();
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
      enabled = options.enabled === true;
      projectId = typeof options.projectId === "string" ? options.projectId.trim() : "";
    },
    isEnabled: () => enabled,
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
