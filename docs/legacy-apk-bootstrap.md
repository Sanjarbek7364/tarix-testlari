# Original APK update bootstrap

> Historical flow for WebOTA 1.10.1. WebOTA 1.10.3 updates the existing app directly. The original signed preview APK manifest is archived at `releases/apk/4/apk-release.json`. The old public endpoint returns 404 so installed 1.10.1 clients can proceed to WebOTA.

This is a minimal, original-APK-compatible WebOTA update, version **1.10.1**, with `minApkCode: 1`. It does not turn the original APK into native v2 or claim to replace its signing identity.

## Verified original-APK facts

The uploaded original `Tarix testlari (2).apk` has package `uz.tarix.test`, version name `1.0`, version code `1`, and certificate SHA-1 `AE91FCB80F11C7D2C7CCE803A20899BF4B7B9DD3`. Its bundled `boot.js` reads `main/www/version.json` and rejects a larger `minApkCode` **before** downloading `app.js`. Its native plugin inventory is empty.

The inspected original DEX contains the Capacitor `Bridge.launchIntent` external-navigation path, which constructs `android.intent.action.VIEW` and calls `Context.startActivity`. Its Capacitor config has no external navigation allowlist. Therefore a user-triggered `location.assign()` to the vetted HTTPS APK URL reaches Android's external browser instead of relying on unsupported WebView blob downloads. This is static artifact evidence, not a physical-device test.

The available preview certificate is `E83045C07C233298593EE29CCF02DC2B62AD0AB2`, with package `uz.tarix.test.preview`. The original private signing key is unavailable. The bootstrap honestly offers an initial side-by-side preview installation while retaining the old app/data; subsequent APK updates can replace an existing preview signed with that identity. It cannot make a differently signed APK replace the original app.

## User flow

1. The original app's existing **Yangilash** downloads this compatible WebOTA and reloads.
2. A one-time in-app prompt offers to check the Android APK update. The existing **Yangilash** button also performs this check on later uses.
3. The bootstrap fetches `main/www/apk-release.json`, verifies its pinned P-256 signature and domain-specific `android-apk` payload, then shows the version, size, notes, backup action and direct APK-download action.
4. Only an explicit press of **Yangi APKni yuklash** opens the vetted URL. The browser handles the first download; Android requests installation confirmation. The bootstrap never reports that Android has installed the APK.
5. The new native updater provides later in-app APK download, package/certificate/hash validation, permission handling and installer handoff.

No application state, existing profiles or old local receipt records are deleted by the bootstrap. APK metadata failures cannot produce an external navigation. If no APK manifest has been published, existing WebOTA still works.

## Backup transfer

Old APKs have no native file-saving plugin. The bootstrap exports a copyable `tarix-testlari-backup` version2 JSON object, with clipboard plus selectable-text fallback. It retains learning history and unlocked sections. The old mixed token balance and PRO+ are archived claims for administrator review; they are not imported as trusted credits or privileges. Password hashes, local roles and paid-wallet authority are excluded.

The new application must provide **Hisob → Zaxira matnini joylash** and pass parsed JSON to its existing `importBackupData` validator. Its file-import path remains useful for backups created by the new native file picker. An import must use the same profile email and may merge learning only, without changing verified identity or automatically granting paid credits.

## Publishing the two channels

Keep these legacy WebOTA assets compatible on `main`: `www/version.json`, `www/app.js`, `www/style.css`, `www/data/config.js`, `www/data/books.js`. Do not replace the legacy metadata with `minApkCode: 4` before untouched original APKs can download this bridge; their old boot would reject it before seeing the bridge.

New APKs use separate signed `www/release-manifest.json` and `www/apk-release.json` endpoints. Those manifests may reference immutable source/binary commits from the v2 work branch, while the legacy mutable assets stay at 1.10.1. This allows both channels to coexist. Publish the actual immutable APK first, then its signed manifest; do not publish a manifest pointing to a planned or nonexistent download.

This worktree does not deploy Firebase rules or alter old cloud behavior. A later authenticated-data cutover will remove old anonymous cloud operations; local backup remains available.

## Validation

Run `node --test tests/legacy-bootstrap.test.cjs`. The suite verifies valid signed offers, tampered/wrong-key and wrong-kind/package/URL rejection, missing-crypto behavior, existing WebOTA fallback, no false installation/current-version claims, sanitized backups, clipboard failure, one-time native-only introduction and original code1 compatibility.

No branch was published by this change. Root owns publication after the downloadable APK and both signed manifests are ready.
