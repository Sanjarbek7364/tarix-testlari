# Firebase authentication activation and data migration

## Current state

`www/auth.js` prepares a native Firebase authentication boundary. It is **disabled by default** and has no effect on legacy local profiles until `configure({enabled: true, projectId: ...})` is called. Its tests use a simulated native SDK; they do not prove that Google sign-in works on an Android device.

The existing application still stores profiles and progress on the device. Its legacy Firestore documents contain a JSON string with identity, progress, password hashes, plan and balance together. The self-entered email and local password check are not Firebase Authentication. Merely enabling the Google provider in the Firebase console does not convert those profiles into authenticated accounts.

Do not describe the preview as having deployed Firebase protection. No live security rules, custom claims or data migration have been applied by this change.

## Prepared client contract

Load `auth.js` before `app.js`. The module does not read `CONFIG` or localStorage. Configure it explicitly from the application after reading the release configuration.

```js
TarixAuth.configure({ enabled: false, projectId: CONFIG.firebase.projectId });

// Only after native configuration and database migration are verified:
// const identity = await TarixAuth.signIn();
// const headers = await TarixAuth.getAuthHeaders();
```

| API | Result |
| --- | --- |
| `configure({enabled, projectId})` | Clears cached session privileges; default is disabled. |
| `restore()` | Restores the native SDK session, or returns null when signed out/disabled. |
| `signIn()` | Opens the native Google flow and returns a verified identity. |
| `signOut()` | Clears cached privileges and signs out of the native SDK. |
| `getSession()` | Returns the current immutable identity; returns null after expiry. |
| `isVerifiedFor(email)` | Matches the current verified identity to a selected local profile. |
| `isAdmin()` | Checks the signed Firebase custom claim `admin === true`. |
| `getAuthHeaders(forceRefresh = false)` | Returns a Firebase ID token as the `Authorization` header. |

Identity fields are `uid`, `email`, `emailVerified`, `displayName`, `admin`, `proPlus` and `expiresAt`. Credentials are not returned in this object or written to JavaScript storage. Token refresh failure removes cached privileges. In enabled mode an unavailable plugin, invalid identity, expired session or failed refresh must stop the cloud operation. Never retry it as an unauthenticated request.

An administrator view must also check `isVerifiedFor(S.user.email)` so that switching a local profile cannot retain another account's administrator UI. UI visibility alone is not authorization: Firestore rules or the trusted backend must validate the same signed identity for every privileged action.

## Native activation requirements

1. Register Firebase Android application package **`uz.tarix.test`** in project **`tarix-testlari`**. Add the SHA-1 certificate fingerprint for each APK signing identity that will be used. A Play-distributed app also needs its Play App Signing certificate registered.
2. Download the updated **`google-services.json`** after enabling Google sign-in and registering fingerprints. Place it in `android/app/`. It must identify the correct package and project and contain the OAuth Web client configuration. A web API key alone is insufficient.
3. Install a published `@capacitor-firebase/authentication` version compatible with this repository's Capacitor major version. On 2026-12-12, the workspace registry returned latest version **8.7.0**, with peers `@capacitor/core >=8.0.0` and `firebase ^12.6.0`. The maintainer site lists a 9.x line, but an explicit `@9` lookup returned E404. Pin and build the actually available package instead of using `--force` or `--legacy-peer-deps` to hide a mismatch.
4. Configure `plugins.FirebaseAuthentication` in `capacitor.config.json` with `skipNativeAuth: false` and `providers: ["google.com"]`. The plugin's Android Google setup also requires `rgcfaIncludeGoogle = true` in `android/variables.gradle`.
5. Add the compatible Google services Gradle plugin to the project build configuration. The current root `android/build.gradle` does not declare it. The existing conditional apply in `android/app/build.gradle` is not enough by itself. Do not catch and ignore a malformed or mismatched configuration in a production build.
6. Run `npx cap sync android`, build, and test on a device with Google Play services. Test success, cancellation, offline start, account switch, expired/revoked sessions and sign-out. The inspected 8.7.0 package unconditionally constructs its Firebase authentication implementation in `load()` and calls `FirebaseAuth.getInstance()` in its constructor. Its Google handler also reads `default_web_client_id` on construction. This initialization happens before the JavaScript feature flag can protect the preview; keep the package absent until real configuration is available, or explicitly exclude native registration from unconfigured preview builds.

No native authentication package or Gradle configuration was added by the prepared boundary module. Consequently it deliberately returns an unavailable/setup error if enabled in the current preview APK. Desktop web Google login is not implemented by this module.

## Data ownership before enabling cloud authentication

Do not deploy owner-only rules over the current JSON payload and assume the payment model is secure. That payload contains fields which the owner must not be able to grant themselves, and rules cannot inspect the JSON string as a trusted typed map.

Use a new schema alongside the existing collections, with a versioned migration:

| Data | Ownership and allowed client access |
| --- | --- |
| `profiles_v2/{uid}` | Authenticated owner may read/write a small allowlisted set of display fields. Exclude balance, plan, admin claims and password hashes. |
| `progress_v2/{uid}` | Owner may sync learning progress. Treat offline scores as self-reported progress, not proof of a purchased entitlement. |
| `wallets_v2/{uid}` | Owner may read. A trusted backend alone changes balance, purchase ledger and entitlements. |
| `orders_v2/{orderId}` | Owner may create a typed, validated pending order and read their own orders. Owner cannot approve, reject, change price or change recipient. |
| Legacy `profiles` and `orders` | Back up first. Freeze migration inputs; do not let a new client replace them with an empty or partial v2 profile. |

Create trusted administrator claims with Firebase Admin SDK in an authenticated administrative environment. Do not include service account credentials, an admin claim setter or a private signing key in the APK or repository. The current JavaScript email allowlist is not a server authorization mechanism.

For ordinary users, order queries must include an owner/UID constraint; Firestore rules are not filters. Listing every order and filtering by email in the browser exposes other users' data if the server permits the list.

## Preserve existing users

Before migration, retain a backup of the existing cloud data and preserve the existing `tarix`, `tarix_profiles` and `tarix_orders` device storage keys. A native identity should link to a legacy email only after Google has verified that same address.

Retain local history when authentication is unavailable; a failed cloud response must not turn an existing profile into a new empty account. Keep local progress separate from any server balance or entitlement. A client-created legacy `plan`, `tokens` or `creditedOrders` value is useful migration evidence, but must not automatically grant purchased rights on the new backend. Review/import legitimate purchases and existing manually granted PRO+ rights through a trusted administrative migration.

Old APKs cannot send Firebase ID tokens. Tightening live legacy rules will therefore stop their cloud operations. Coordinate the rule switch with a verified new APK and a supported update path; do not silently break deployed clients before the replacement is ready.

## Payment approval invariants

A trusted approval operation must verify the administrator token, read the authoritative pending order, derive the amount from an approved package definition, and atomically update the order, wallet and a ledger entry keyed by order ID. Repeating approval must not add credit twice. Reject invalid state transitions and client attempts to alter recipient or package. A successful HTTP response is required before the UI says the receipt was submitted or approved.

Using a trusted backend may require project/service setup beyond the current free Firebase configuration. Prepare the implementation and deployment configuration first; do not silently enable billing or deploy a paid service to bypass a missing setup step.

## Release evidence still required

- Native dependency successfully installed and APK compiled with the real project configuration.
- Google authentication exercised on the actual signing identity and a device.
- Firestore emulator tests covering unauthenticated access, cross-user access, forged administrator/plan fields and valid owner operations.
- Payment transaction tests covering duplicate approval and concurrent requests.
- Dry-run migration report and recoverable backup of legacy records.
- Live rules and backend deployed, then verified using ordinary and administrator accounts.

Until these are complete, keep secure mode disabled and label the APK as a preview. The module tests prove its boundary behavior, not completion of the backend migration.

## Primary documentation

- [Firebase Google authentication on Android](https://firebase.google.com/docs/auth/android/google-signin)
- [Capacitor Firebase Authentication maintained API and compatibility](https://capawesome.io/docs/sdks/capacitor/firebase/authentication/)
- [Plugin Google setup](https://github.com/capawesome-team/capacitor-firebase/blob/main/packages/authentication/docs/setup-google.md)
- [Firestore REST authentication](https://firebase.google.com/docs/firestore/use-rest-api)
- [Firestore security rule conditions](https://firebase.google.com/docs/firestore/security/rules-conditions)
- [Firestore queries and security rules](https://firebase.google.com/docs/firestore/security/rules-query)
- [Firebase custom administrator claims](https://firebase.google.com/docs/auth/admin/custom-claims)
