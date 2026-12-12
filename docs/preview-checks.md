# Preview verification — 2026-12-12

This branch remains a preview, not a completed 2.0.0 release. No production data, Firebase rules, custom claims or main-branch release were changed during this verification.

## Confirmed locally

- `npm test`: 53 passing behavior tests, plus syntax and release compatibility checks.
- App regressions: failed order delivery, lost acknowledgements, conditional payment creation, concurrent review, pagination, credit validation, navigation races, receipt rendering and best-score comparison.
- OTA: invalid cache, partial execution recovery, failed downloads/storage, immutable commit selection and startup retry behavior.
- Authentication boundary: disabled/no-plugin behavior, claim validation, session expiry, sign-out/account-switch races. Native SDK is simulated; actual Google sign-in is not configured.
- Service worker: complete precache, offline assets, failure behavior and preservation of unrelated caches.
- `npx cap sync android`: successful with Node 24 and the patched dependency lockfile.
- `npm audit`: zero reported vulnerabilities at the time of this check, after overriding the CLI's transitive `tar` dependency to 8.1.7. This is dependency-advisory evidence, not a general security certification.

Local graphical smoke testing could not run: the browser binary was absent and its download was unavailable in the current environment. Physical-device behavior, Google sign-in and production Firebase permissions remain unverified.

## Original and previous test APK inspection

Both archives were parsed locally, including the manifest and signing certificates.

| Field | User-provided original APK | Prior Actions test APK |
| --- | --- | --- |
| File | Tarix testlari (2).apk | app-debug.apk from run 48848308502 |
| Package | uz.tarix.test | uz.tarix.test |
| Android versionName | 1.0 | 1.9.1 |
| Android versionCode | 1 | 2 |
| Bundled web version | 1.1.0 | 1.10.0 |
| Debuggable | true | true |
| Certificate SHA-1 | AE91FCB80F11C7D2C7CCE803A20899BF4B7B9DD3 | E6DA4F6F579D056DA6F4C6B2BBFBDB56B9B9B25C |

The certificate identities differ, so the prior Actions APK cannot replace the original installed package as a normal in-place update. The new debug build uses `uz.tarix.test.preview` to allow side-by-side testing without uninstalling the original. Production package identity is unchanged. The signing key corresponding to the original certificate is still required for a compatible update.

Original APK SHA-256: `57e13885e897e84b91cb50aef0318e4540ce965a29348d5161163506ce2cdc3f`.

Prior test APK SHA-256: `6a3ad7873657c64996407bc80107811609da6b95b614ca9f03ec9e3c268d7db9`.

## Scope of payment fixes

Pending uploads now require a previously absent Firestore document. A duplicate request reads and verifies the stored payment instead of resetting an already reviewed record. Review writes require the server's document revision. Local success is shown only after an accepted write; rejected writes preserve the prior local review state.

These changes fix delivery/retry correctness in the existing system. They do not replace Firebase Authentication, server-enforced access rules, or a trusted wallet transaction. Those remain release blockers as described in [auth-migration.md](auth-migration.md).

## Primary references

- [Android app signing and update identity](https://developer.android.com/studio/publish/app-signing)
- [Firestore document PATCH preconditions](https://firebase.google.com/docs/firestore/reference/rest/v1/projects.databases.documents/patch)
- [Firestore exists/updateTime preconditions](https://firebase.google.com/docs/firestore/reference/rest/v1/Precondition)
