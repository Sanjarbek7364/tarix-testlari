# Firebase security migration (draft)

This branch is NOT ready to deploy. Do not merge until authentication, data migration, and authorization are tested.

## Findings
- `www/app.js` currently uses a local password hash and stores profile data in localStorage.
- Cloud Firestore REST calls to `profiles` and `orders` do not attach a Firebase Auth ID token.
- `www/data/config.js` uses a client-side email allowlist for admin and Pro+ access.
- Existing Firestore collections include `orders`, `profiles`, `profiles_v2`, and `progress_v2`; their document shapes and ownership must be checked before writing permissive rules.

## Migration requirements
1. Back up Firestore data and determine legacy account ownership. Never automatically claim an old profile solely by matching a supplied email.
2. Implement Firebase Auth email/password and Google sign-in with verified identity; do not persist password hashes in profile documents.
3. Store user-owned data under authenticated UID paths and write narrow Firestore rules checking request.auth.uid.
4. Keep tokens, payment approval, plan and admin authorization server-controlled (Cloud Functions or trusted backend with custom claims).
5. Test multi-user isolation, unauthenticated denial, registration concurrency, and upgrade from old local profiles.
6. Deploy tested rules and app together; do not restore public Firestore access.

The `firestore.rules` file is a deny-all baseline, NOT final production rules. It matches the emergency lock-down applied in Firebase Console.
