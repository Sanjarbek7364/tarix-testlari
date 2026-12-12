# Firebase authentication and v2 data migration

## Implementation and activation status

The 2.0.0 source includes native Google authentication, the authenticated Firestore client, typed security rules, an atomic payment ledger, and legacy migration review. These components have been implemented. The Firestore rules and shipped REST client have passed local emulator verification. Production activation still requires the correct Android Firebase configuration, Google provider setup, a compiled APK, device sign-in checks, and a coordinated live rules deployment.

The native bridge is the repository's own `FirebaseAuthenticationPlugin.java`, registered by `MainActivity`. It uses Firebase Authentication, Android Credential Manager and Google ID libraries declared in Gradle. This implementation does not require an additional npm Firebase authentication plugin or its plugin-specific Gradle flags.

The plugin checks generated Firebase resources before initializing authentication. An APK built without `google-services.json` can open its offline learning features and reports that Google setup is incomplete. The application calls `TarixAuth.getConfiguration()` and enables auth/cloud only when the native configuration is present and its project matches `CONFIG.firebase.projectId`. A malformed supplied JSON or a package mismatch is left for the Google services Gradle plugin to report as a build error.

An installed 2.0.0 APK, successful physical-device Google login, and deployed production rules must be recorded separately from this source and emulator evidence. See [preview-checks.md](preview-checks.md) for artifact evidence and remaining release checks.

## Native setup for the correct APK

The intended Firebase project in the application configuration is `tarix-testlari`. Register the actual Android application ID for each build variant:

| Build variant | Android application ID | Preferred configuration location |
| --- | --- | --- |
| Side-by-side debug preview | `uz.tarix.test.preview` | `android/app/src/debug/google-services.json` |
| Original production identity | `uz.tarix.test` | `android/app/src/release/google-services.json` |

The Gradle setup also accepts `android/app/google-services.json` when it contains the matching client for the variant being built. A JSON downloaded for `uz.tarix.test` alone does not configure `uz.tarix.test.preview`.

Complete these project-specific steps:

1. In Firebase Console, open **Project settings → General → Your apps**. Add or select the Android app whose package matches the table.
2. Add the signing certificate fingerprint for the APK that will actually be installed. The latest inspected preview certificate SHA-1 is `E83045C07C233298593EE29CCF02DC2B62AD0AB2`. The preview CI reuses the debug keystore through cache key `tarix-preview-signing-v1` and refuses to build if that key is absent or its fingerprint changes. Restore the existing key if needed. A production APK needs its own signing certificate registered. For a Play release, account for the Play App Signing certificate.
3. Open **Authentication → Sign-in method**, enable **Google**, select the project support email, and save.
4. Return to the Android app settings and download the updated **google-services.json**. Place it in the matching location above. The compiled resources must include `google_app_id`, `google_api_key`, `project_id`, and the OAuth Web client ID `default_web_client_id`. A web API key by itself cannot complete native Google authentication.
5. Run the release checks, `npx cap sync android`, and the Android build. Test Google sign-in on the resulting APK and record its package and signing fingerprint.

The app uses the official [Firebase Android Google authentication integration](https://firebase.google.com/docs/auth/android/google-signin). Credentials stay with the native SDK. No service-account credentials or administrative private key belong in the APK.

## Authentication boundary

The APK bootstrap loads `auth.js` and `cloud.js` before application code. These modules are part of the installed APK; the web updater does not replace them.

| `TarixAuth` API | Behavior |
| --- | --- |
| `getConfiguration()` | Inspects native configuration without initializing a signed-in session. |
| `configure({enabled, projectId, adminEmails})` | Resets cached privileges and supplies the expected project and UI admin list. |
| `restore()` | Restores the native session, or returns null when signed out or disabled. |
| `signIn()` | Runs Credential Manager Google sign-in, exchanges the Google credential with Firebase, and returns the verified identity. |
| `signOut()` | Invalidates JavaScript privileges and signs out of the native SDK. |
| `getSession()` | Returns an unexpired immutable identity; no bearer token is included. |
| `isVerifiedFor(email)` | Checks that the current verified identity matches the selected profile. |
| `isAdmin()` | Controls the interface from a signed admin claim or configured verified-email list; server rules make the authorization decision. |
| `getAuthHeaders(forceRefresh = false)` | Returns the native Firebase ID token in the Authorization header, after verifying account and token consistency. |

The boundary checks UID, verified email, project audience, issuer, Google provider and token expiry. Refresh failure or an account change removes privileges. Concurrent token requests share the same refresh work; a forced refresh is not silently satisfied by a weaker pending request. Tokens are not persisted in JavaScript storage. Failed authenticated requests do not fall back to anonymous requests or a local-password cloud login.

The server's administrator list is independent of UI flags and requires a verified Google email equal to one of:

- `sanjarbek7364@gmail.com`
- `d.habibullayev@gmail.com`
- `dxabibilloyev@gmail.com`

A legacy role, self-entered email, or custom `admin` claim outside that server list cannot authorize a payment or wallet write.

## Firestore schema and payment authority

`www/cloud.js` sends Firebase ID-token-authenticated Firestore REST requests. `firebase/firestore.rules` validates typed fields, ownership and every privileged transition. The design uses Firestore rules and atomic commits and is compatible with the Spark plan; it does not depend on Cloud Functions or a service-account backend.

| Data | Permitted behavior |
| --- | --- |
| `profiles_v2/{uid}` | Owner edits display fields only. No password hashes, paid balance, admin role or plan field. |
| `progress_v2/{uid}` | Owner syncs sanitized learning history, net practice tokens and unlocked sections. This is self-reported learning data. |
| `orders_v2/{orderId}` | Owner creates one pending receipt with a fixed package and can read their own orders. Admin reviews it once. |
| `migration_requests_v2/{uid}` | Owner submits old-account claims once. Admin chooses the reviewed credit and PRO+ award. |
| `wallets_v2/{uid}` | Owner reads cumulative approved credits and PRO+. Writes require an allowlisted admin and a matching atomic ledger/source change. |
| `ledger_v2/{eventId}` | Immutable deterministic event for each approved order or migration. |
| Legacy `profiles/{email}` and `orders/{id}` | Retained read only at cutover. Legacy profiles are readable by their verified email owner or an admin; legacy orders by admins only. |

Ordinary order queries include a UID equality constraint and paginate. They do not download every user's receipts and filter them in the interface. The supplied indexes support the query used by the actual REST client.

Approval is one `documents:commit`: review the pending source, create the deterministic ledger entry, and update its owner's wallet by the exact approved amount. Rules validate the three resulting documents with `getAfter()`. Document revision and create-only preconditions prevent stale overwrites and duplicate events. A source cannot be reviewed twice, a ledger cannot be edited, and a credit cannot be copied into a second wallet. Rejection creates no credit. A retry reads the canonical final state; an uncertain network response is not displayed as confirmed success.

The fixed receipt packages are 50 tokens for 5,000 UZS, 100 for 10,000 UZS, and 300 for 20,000 UZS. An administrator still checks actual payment evidence before approval. A receipt upload alone does not establish payment.

### Cumulative credit accounting

The wallet is cumulative and administrator-controlled. Learning progress carries the net local reward/spending component:

```js
// Save progress.
practiceTokens = state.tokens - state.appliedPurchasedCredits;

// Restore the same verified account.
state.tokens = progress.practiceTokens + wallet.purchasedCredits;
state.appliedPurchasedCredits = wallet.purchasedCredits;
```

`practiceTokens` can be negative after purchased tokens have been spent. Applying the full cumulative wallet again on each refresh would duplicate credits. The application guards state application against account changes, in addition to the request guards in `cloud.js`. Self-reported progress and legacy claims cannot grant server-authorized PRO+.

## Existing profiles and backups

Local profiles remain usable for offline learning when Google configuration or cloud access is unavailable. A local profile/password is separate from a verified Google cloud identity. Google may link an older profile only after verifying the same email address.

On the first verified transition of a profile without local `schemaVersion: 2`, the application archives the old mixed token balance and PRO+ value as `legacyClaim`, preserves learning results and unlocked sections, and initializes the new net practice balance at zero. Local v2 practice state retains its already-separated balance. A typed cloud `profiles_v2` document is v2 by collection identity; it need not contain the local-only schemaVersion field.

The legacy cloud reader checks the embedded email, strips passwords and roles, and returns sanitized learning data plus `claimedTokens` and `claimedProPlus`. These values are evidence for an explicit migration request. An administrator reviews the claim and approves the amount and entitlement through the atomic ledger path. The application does not automatically convert a legacy balance or local PRO+ flag into a paid right.

The app includes export/import of a versioned JSON learning backup. Import must match the current profile email and merges learning history. It does not overwrite credentials, account identity, current token balance, paid entitlements or a server review. Old mixed balance/PRO+ values can be retained as claims for review. The Android file picker/save bridge and browser fallback have separate device-validation requirements.

Back up live legacy records before deployment. The new rules freeze legacy client writes and remove anonymous legacy reads, so older APK cloud operations will stop at cutover. Coordinate that change with a tested authenticated APK and a supported migration/update path. The original APK's signing key remains necessary for a compatible in-place update of its package; side-by-side preview installation preserves the original installation.

## Verification and remaining activation work

Completed local cloud verification: **17 Firestore emulator tests** (including three tests using the shipped REST client against the actual rules) and **19 isolated cloud client tests**. They cover ownership, forged privileges, exact packages, atomicity, duplicate review, concurrent balance conflicts, cross-wallet injection, migration grants, session changes and retry handling. Emulator credentials and data stay in the fixed demo project.

Run the current release and emulator suites:

```sh
npm test
npm --prefix firebase ci
npm --prefix firebase test
```

The current local root suite passed **117/117 tests**, including strict 2.0.0 version alignment and APK code 3 compatibility. CI Android compilation and new APK inspection are still pending. Local simulations and emulator success do not establish that a physical device has authenticated against the production project.

Remaining project-specific evidence includes the matching Google JSON and enabled provider, a successful signed APK build, device sign-in/cancellation/sign-out/account-switch checks, a recoverable legacy-data backup, live rules/index deployment, and a verified owner/admin payment flow. The deployed rules must be checked using both an ordinary user and an administrator. No live deployment is implied by the presence of these files.

See [firebase/README.md](../firebase/README.md) for the complete API, schema and explicit deployment command. See [signed-updates.md](signed-updates.md) for signed OTA publishing; authentication, cloud and native changes require a compatible APK even when application assets can update over the air.

## Primary documentation

- [Firebase Google authentication on Android](https://firebase.google.com/docs/auth/android/google-signin)
- [Firestore REST authentication](https://firebase.google.com/docs/firestore/use-rest-api)
- [Firestore rule conditions and atomic operations](https://firebase.google.com/docs/firestore/security/rules-conditions)
- [Firestore REST writes, transforms and preconditions](https://firebase.google.com/docs/firestore/reference/rest/v1/Write)
- [Firestore emulator tests](https://firebase.google.com/docs/firestore/security/test-rules-emulator)
- [Android signing and update identity](https://developer.android.com/studio/publish/app-signing)
