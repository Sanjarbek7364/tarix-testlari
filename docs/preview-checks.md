# Version 2.0 verification record — 2026-12-12

The current source is aligned to **2.0.0**, Android version code **3**. The debug variant has application ID `uz.tarix.test.preview` and version name `2.0.0-preview`; the production identity remains `uz.tarix.test`. Source version labels are recorded separately from a successful APK build, installation and live service activation.

This document records completed local work and inspected historical APKs. The current 2.0 CI build result, new APK hash/certificate and physical-device results are still to be appended after verification. No production Firebase deployment or successful device Google sign-in is claimed here.

## Implemented in the v2 source

| Area | Current implementation | Verification boundary |
| --- | --- | --- |
| Google identity | Custom native `FirebaseAuthenticationPlugin`, Firebase Auth and Android Credential Manager; lazy configuration inspection; JavaScript identity/token checks | Native source and boundary tests exist. Matching JSON, compiled APK and physical-device Google flow remain separate checks. |
| Private cloud data | APK-owned `cloud.js`; typed profile/progress/order/wallet/migration schema; verified Google ownership and administrator rules | Rules and shipped REST protocol passed the real Firestore emulator. Live deployment remains pending. |
| Payments | Fixed packages; create-only receipts; atomic source/wallet/immutable-ledger approval; idempotent retry and concurrent-write protection | Emulator and isolated-client tests passed. Production payment evidence is still manually reviewed by an administrator. |
| Legacy accounts | Learning-history preservation, explicit old balance/PRO+ claims, administrator-reviewed migration, versioned learning backup/import | Local logic and cloud migration tests are available. No blanket production-data migration has been performed. |
| Web updates | Signed ECDSA P-256 manifest; immutable commit assets; length/hash verification; cached signature verification; local rollback floor and bundled recovery | Tests exercise signed update behavior. A signed manifest must also be generated, verified and published for an actual release. |
| Offline use | Local profiles, quizzes, results and asset caching remain available without configured Google services | Local tests do not substitute for an installation and offline-device smoke test. |

`boot.js`, `auth.js`, `cloud.js`, the HTML shell and native plugins belong to the APK. Signed OTA updates cover application logic, styles, configuration and question data; they cannot install a new native authentication bridge. See [signed-updates.md](signed-updates.md).

## Completed local verification

- **17/17 Firestore emulator tests passed.** Fourteen exercise security rules and adversarial/atomic transitions. Three execute the actual shipped REST client against the emulator, including real server timestamps, queries, revision preconditions, order approvals and legacy migration.
- **19/19 isolated cloud client tests passed.** These cover native bearer requirements, account-switch rejection, sanitized profile/progress writes, signed net practice accounting, receipt conflict recovery, atomic review request construction, pagination and canonical migration grants.
- **117/117 root tests passed with `npm test`.** This total includes the 19 isolated cloud tests, application regressions, authentication boundary tests, signed OTA tests and service-worker tests. The 17 emulator tests are a separate suite.
- Confirmed server protections include denied anonymous/non-Google/cross-user access, the three verified administrator emails, denied forged roles and arbitrary wallet changes, deterministic immutable ledgers, denied replay and cross-wallet injection, and stale concurrent credit protection.
- Current source labels agree across package metadata, web metadata and Android Gradle: 2.0.0 with minimum APK code 3. The root release check now uses strict version alignment.

Commands for a clean verification:

```sh
npm ci
npm test
npm --prefix firebase ci
npm --prefix firebase test
npx cap sync android
```

The emulator suite uses `demo-tarix-testlari` on `127.0.0.1:8088` and does not deploy or mutate a live project. CI contains separate root checks, Firestore emulator checks and Android build steps. Their current run IDs and final outcomes must be recorded when completed.

Earlier local checks included a successful Capacitor sync and an npm advisory check after the `tar` override. Those results belong to their original snapshot; they are not evidence of the current native build or a fresh dependency audit. No complete physical-device or graphical smoke-test result is established by this document.

## Inspected historical APKs

The following archive manifests, bundled metadata and signing certificates were inspected before the new v2 build. Keep their version labels attached to these artifacts.

| Field | User-provided original | Earlier Actions test | Latest inspected side-by-side preview |
| --- | --- | --- | --- |
| File / source | `Tarix testlari (2).apk` | `app-debug.apk`, run `48848308502` | Preview from commit `ed4a044`, run `48932017408`, artifact `16598088768` |
| Package | `uz.tarix.test` | `uz.tarix.test` | `uz.tarix.test.preview` |
| Android versionName | `1.0` | `1.9.1` | `1.9.1-preview` |
| Android versionCode | `1` | `2` | `2` |
| Bundled web version | `1.1.0` | `1.10.0` | `1.10.0` |
| Certificate SHA-1 | `AE91FCB80F11C7D2C7CCE803A20899BF4B7B9DD3` | `E6DA4F6F579D056DA6F4C6B2BBFBDB56B9B9B25C` | `E83045C07C233298593EE29CCF02DC2B62AD0AB2` |

Historical APK SHA-256 values:

| Artifact | SHA-256 |
| --- | --- |
| Original user APK | `57e13885e897e84b91cb50aef0318e4540ce965a29348d5161163506ce2cdc3f` |
| Earlier Actions test, run `48848308502` | `6a3ad7873657c64996407bc80107811609da6b95b614ca9f03ec9e3c268d7db9` |
| Side-by-side preview, run `48932017408` | `e984e88ed0c67b85d9c30fc47b4ae36d2629982e8f4f47acefe8518e6b96b51b` |

The original and earlier Actions APK use different signing certificates. Consequently the earlier Actions artifact cannot replace the original installed app as an ordinary in-place update. Preview builds use a separate package so they can be tested alongside the original installation. An update of the original `uz.tarix.test` package still needs the original compatible signing key; its certificate fingerprint alone cannot sign an APK.

CI reuses the preview debug keystore through cache key `tarix-preview-signing-v1` and checks the exact expected SHA-1 above. A missing or changed key stops the build. It also creates an encrypted key-backup artifact using the public certificate in `scripts/preview-signing-backup.pem`; the private decryption key is kept outside the repository. The next run must complete before that encrypted artifact can be collected and the exact preview key recovered. The preview certificate is the fingerprint currently being registered for Firebase and does not solve the original production-key requirement.

## Remaining release evidence

| Check | Evidence still required |
| --- | --- |
| CI integration tests | Passing runs for the committed source; local root tests already passed 117/117. |
| CI Android compilation | Successful v2 build run and downloadable artifact. |
| New APK inspection | Package, versionName/versionCode, bundled web version, certificate, SHA-256 and packaged native configuration. |
| Google project setup | Correct variant's `google-services.json`, registered APK fingerprint and enabled Google provider/support email. |
| Physical-device authentication | Success, cancellation, sign-out, account switch, expired/revoked session and offline-start checks on the intended signed APK. |
| Firestore production activation | Recoverable legacy backup, coordinated rule/index deployment, owner/admin acceptance tests and repeat-approval verification. |
| Original-app upgrade | Original compatible signing key, or a separately agreed migration/install path that preserves user data. |
| Published OTA release | Signed manifest verified against the pinned key and immutable source commit; publication result and compatible APK availability. |

Deploying the prepared rules freezes legacy writes and removes anonymous legacy reads. Older APK cloud operations are affected at that cutover. See [auth-migration.md](auth-migration.md) and [firebase/README.md](../firebase/README.md) before changing the live project.

## Primary references

- [Android app signing and update identity](https://developer.android.com/studio/publish/app-signing)
- [Firebase Google authentication on Android](https://firebase.google.com/docs/auth/android/google-signin)
- [Firestore write preconditions and transforms](https://firebase.google.com/docs/firestore/reference/rest/v1/Write)
- [Firestore rule conditions and atomic operations](https://firebase.google.com/docs/firestore/security/rules-conditions)
