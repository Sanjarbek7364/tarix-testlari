# Signed web updates

APK version code 3 introduces signed OTA updates. The APK contains the trusted
public key in `www/boot.js`. The matching private key is kept outside this
repository and is required only when a maintainer publishes an update.

## What is authenticated

`www/release-manifest.json` is an envelope containing a base64url UTF-8 payload
and an ECDSA P-256 / SHA-256 signature. The signature uses the 64-byte IEEE-P1363
encoding accepted by Web Crypto. Verification uses the public key pinned in the
APK, never a key supplied by the server.

The signed payload identifies the logical application `uz.tarix.test`, the
`stable` update channel, version, minimum APK version code, release notes, and a
40-character Git commit. It includes the exact UTF-8 byte count and SHA-256 hash
for these four assets, in this order:

| Asset | Purpose |
| --- | --- |
| `style.css` | Application styles |
| `data/config.js` | Application configuration |
| `data/books.js` | Test questions |
| `app.js` | Application logic |

The bootstrap authenticates this payload before downloading code. Assets are
downloaded from the signed immutable Git commit, then checked against the signed
lengths and hashes. Only a complete, valid bundle is written to IndexedDB. The
signature, metadata and every asset hash are checked again before cached code
executes on each startup.

`boot.js`, `auth.js`, `cloud.js`, the HTML shell and native plugins belong to the
installed APK. They are not replaced by this OTA mechanism. A change requiring
a new version of one of those components must raise `minApkCode` and ship a new
APK. The Android preview uses a separate package identifier, but its logical OTA
application and channel are deliberately the same. It must pass the same key,
application, version and APK compatibility checks.

## Publishing a release

Use the existing private signing key. Creating another key without changing the
public key in a new APK will produce updates that installed clients reject.
Keep the private PEM in a protected location outside the Git checkout, keep a
private backup, and limit file access to its owner. Do not paste the PEM into a
commit, issue, workflow, chat message or log.

1. Finish the source changes, update `www/version.json`, and run the project's
   checks. Any native/auth/cloud API change requires a compatible minimum APK
   version code. Commit the verified source and ensure the worktree is clean.
2. Run the signing command from the repository, substituting the private file
   location. The command reads the four assets and metadata from the committed
   tree, checks that the private key matches the pinned public key, and writes
   only the public signed envelope:

   ```sh
   node scripts/release-sign.cjs --key /private/ota-signing-private.pem
   node scripts/release-verify.cjs
   ```

3. Review the signed payload if necessary:

   ```sh
   node -e "const fs=require('node:fs');const m=JSON.parse(fs.readFileSync('www/release-manifest.json','utf8'));console.log(JSON.parse(Buffer.from(m.payload,'base64url').toString('utf8')))"
   ```

4. Commit `www/release-manifest.json` separately and publish the source and
   manifest commits to `main`. The manifest points to the preceding immutable
   source commit; it does not try to hash the commit containing itself. The
   verification workflow checks the envelope and all four files against that
   source commit using the pinned public key. It does not require the private
   key or a GitHub signing secret.

The signing CLI accepts `--ref <commit-or-ref>` and `--output <path>` for a
reviewable release candidate. Its default is the current `HEAD` and
`www/release-manifest.json`. Do not reuse a version number for different source
content. Installed clients request only versions newer than their current
application version.

## Failures and recovery

- An unsigned legacy OTA cache is discarded without executing its code. The
  APK's bundled application then starts normally.
- Missing Web Crypto, an invalid signature, a wrong app/channel/key, an
  incompatible APK requirement, a changed asset, or a partial download prevents
  installation. There is no unsigned network fallback.
- A successful cache write also stores the highest accepted OTA version in the
  same IndexedDB transaction. Older signed releases are rejected while this
  local record exists. A failure to write the transaction does not report a
  successful update.
- If a verified update fails during synchronous initialization, the bootstrap
  removes that update and opens a fresh page using bundled assets. This avoids
  redeclaring globals from a partially executed script. The remembered version
  floor is retained, while offline bundled recovery remains available.
- These operations remove only the OTA cache. Quiz results, profiles, tokens
  and other user data in local storage are not cleared.

The version floor is a local safety record, not tamper-resistant hardware. A
user clearing the application's storage removes it. Signature checking cannot
prevent an authorized signer from publishing faulty code, cannot protect an
already compromised running application, and cannot revoke a leaked private
key without a new trusted APK. A new APK is also required to rotate the pinned
key. Signing and verification code in this repository does not itself publish
a release or prove that an installed Android device has received it.

## Verification

Run `node --test tests/ota.test.cjs`. The tests execute the real bootstrap in a
browser-like environment with ephemeral test keys. They cover valid cached and
downloaded releases, signature/payload/hash tampering, unsigned caches, missing
cryptography, wrong keys/application/algorithm, APK incompatibility, rollback
attempts, simultaneous update requests, partial downloads, atomic write failure,
runtime recovery and offline bundled startup. They never need the production
private key.

The release verifier reads the signed source commit from the local Git object
database. CI therefore checks out full history. The public key in the signing
tools and the bootstrap is also checked for equality by the OTA tests.

Protocol references:

- [Web Crypto ECDSA operations](https://www.w3.org/TR/2017/REC-WebCryptoAPI-20170126/#ecdsa-operations)
- [Node.js crypto signing and `ieee-p1363` encoding](https://nodejs.org/api/crypto.html#cryptosignalgorithm-data-key-callback)
