const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(root, "www/app.js"), "utf8");
const updateSource = source.slice(source.indexOf("// ===== YANGILASH ====="), source.indexOf("// ===== KIRISH / GOOGLE PROFIL"));

function runtime(update) {
  const button = { disabled: false, innerHTML: "" };
  const message = { textContent: "", className: "" };
  const reloads = [];
  const context = vm.createContext({
    updating: false,
    ICO: { refresh: "refresh", check: "check" },
    verLabel: () => "v1.10.3",
    esc: value => value,
    document: { getElementById: id => id === "button" ? button : message },
    location: { reload: () => reloads.push(true) },
    setTimeout: fn => fn(),
  });
  context.window = context;
  context.TARIX_UPDATER = { update };
  vm.runInContext(updateSource, context);
  return { button, message, reloads, run: () => context.checkUpdate("button", "message") };
}

test("an available update reloads the same app without fetching APK metadata", async () => {
  const env = runtime(async status => {
    status("Yangilanish yuklanmoqda…");
    return { updated: true, version: "1.10.3", notes: "9-sinf testlari" };
  });
  await env.run();
  assert.equal(env.reloads.length, 1);
  assert.match(env.message.textContent, /v1\.10\.3.*9-sinf testlari/);
  assert.equal(env.button.disabled, false);
});

test("when the app is current the update button stays available", async () => {
  const env = runtime(async () => ({ updated: false }));
  await env.run();
  assert.equal(env.reloads.length, 0);
  assert.equal(env.message.textContent, "Ilova yangilangan (v1.10.3).");
  assert.equal(env.button.disabled, false);
});

test("a failed update re-enables the button and leaves the app open", async () => {
  const env = runtime(async () => { throw new Error("Internetga ulanib bo‘lmadi."); });
  await env.run();
  assert.equal(env.reloads.length, 0);
  assert.match(env.message.textContent, /Internetga ulanib bo‘lmadi/);
  assert.equal(env.button.disabled, false);
});

test("installed original APKs can obtain the update without the retired preview offer", () => {
  const version = JSON.parse(fs.readFileSync(path.join(root, "www/version.json"), "utf8"));
  assert.match(version.version, /^1\.\d+\.\d+$/);
  assert.equal(version.minApkCode, 1);
  assert.equal(fs.existsSync(path.join(root, "www/apk-release.json")), false);
  assert.doesNotMatch(source, /apk-release\.json|Yangi APKni yuklash|legacyAnnounceBootstrap/);
  new vm.Script(source);
});
