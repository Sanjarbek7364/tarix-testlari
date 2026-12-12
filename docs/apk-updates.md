# Android updates from the in-app button

The APK update channel complements signed web updates. A web update can change quiz logic, questions and styles. A new native plugin, Android configuration or SDK change needs a newly signed APK. The update button chooses the appropriate path; Android still asks the person using the phone to approve APK installation.

## Two signed protocols

The APK contains the release public key already used by the web OTA protocol. Both signatures use ECDSA P-256 with SHA-256, but their signed payloads have separate domains. An APK payload must have `kind: "android-apk"`; a web OTA payload cannot authorize an APK download.

`main/www/apk-release.json` is the discovery endpoint. It contains exactly four envelope fields:

```json
{
  "algorithm": "ECDSA-P256-SHA256",
  "keyId": "tarix-ota-p256-20261212",
  "payload": "BASE64URL_UTF8_JSON",
  "signature": "BASE64URL_64_BYTE_P1363_SIGNATURE"
}
```

The signed payload has exactly these twelve fields:

```json
{
  "format": 1,
  "kind": "android-apk",
  "keyId": "tarix-ota-p256-20261212",
  "packageName": "uz.tarix.test.preview",
  "channel": "preview",
  "versionName": "2.0.1-preview",
  "versionCode": 4,
  "bytes": 123456,
  "sha256": "64_LOWERCASE_HEX_DIGITS",
  "url": "https://raw.githubusercontent.com/Sanjarbek7364/tarix-testlari/FULL_40_CHARACTER_COMMIT/releases/apk/4/Tarix-testlari-2.0.1-preview.apk",
  "minSdk": 26,
  "notes": "Release notes"
}
```

This is a schema illustration, not a published download URL or signed release. The signing CLI derives the actual file size, digest and Android manifest metadata from the APK.

The native updater obtains this manifest from its fixed endpoint and verifies the pinned signature itself. It accepts no arbitrary download URL from application JavaScript. It requires the expected package and channel, a strictly higher Android version code, a supported Android SDK, bounded APK size, exact SHA-256, and an immutable raw GitHub commit path under this repository. The download policy allows no redirects, credentials, query strings or fragments. The native boundary then checks the downloaded package/version and its Android signing certificate against the installed app before opening the installer. Android performs its own package/signature checks at installation.

The maximum APK is 100 MiB. Version codes are positive integers no greater than 2,147,483,647; minimum SDK values are integers from 26 through 100. The payload is at most 65,536 UTF-8 bytes. Release notes are at most 4,000 characters. Unknown fields and noncanonical base64url are rejected by the release tooling. The production package `uz.tarix.test` uses the `stable` channel; the preview package uses `preview`.

Node signs the 64-byte `r || s` P1363 form. Android's `SHA256withECDSA` verifier consumes DER, so the native verifier converts each unsigned 32-byte integer into a minimally encoded DER INTEGER, then wraps both in a SEQUENCE. The signature covers the exact decoded payload bytes, not a reserialized JSON object.

## Publishing a concrete APK release

1. Finish the native and web source, increase Android version code, run the release tests, and build with the existing signing key. Keep the key outside Git and logs. Inspect the exact APK from CI, including its package, version, signing certificate and packaged assets.
2. Put the verified APK bytes at `releases/apk/<versionCode>/<filename>.apk` in a dedicated Git commit. GitHub's Git Data API supports a binary blob with `encoding: "base64"`; a tree entry can then reference the returned blob SHA. The GitHub connector exposes `create_blob` for this operation. The repository is already public, so that commit's raw URL can be downloaded without an account.
3. Use the **full commit SHA containing the binary**, rather than `main` or another branch name, in the signed URL. Fetch that exact public URL and check its byte length and SHA-256 before announcing availability. A mutable discovery document can advertise a newer release, but it cannot change already signed APK bytes or their immutable location.
4. Sign the release using the APK's actual metadata:

   ```sh
   node scripts/apk-release-sign.cjs \
     --key /private/ota-signing-private.pem \
     --apk /audited/Tarix-testlari-2.0.1-preview.apk \
     --url https://raw.githubusercontent.com/Sanjarbek7364/tarix-testlari/FULL_COMMIT/releases/apk/4/Tarix-testlari-2.0.1-preview.apk \
     --version-code 4 \
     --version-name 2.0.1-preview \
     --output www/apk-release.json
   ```

   The signer reads the APK's Android manifest with Python and Androguard 4.1.4. It verifies that the APK has a v2 or v3 signing block and a signing certificate; this metadata inspection does not replace Android's cryptographic package verification. `--version-code`, `--version-name`, `--package-name` and `--min-sdk`, when supplied, must agree with the actual APK. `--python` can select the interpreter. The default is `TARIX_APK_PYTHON` or `python3`.

5. Verify the manifest and the same audited APK:

   ```sh
   node scripts/apk-release-verify.cjs \
     --manifest www/apk-release.json \
     --apk /audited/Tarix-testlari-2.0.1-preview.apk
   ```

6. Publish the manifest only after the download is available and verified. Update the web OTA manifest separately when application assets change. A signed manifest can be generated from a finalized APK without requiring a clean source checkout: its authority is bound to the exact APK digest and immutable binary commit, avoiding a circular hash between APK contents and the manifest describing that APK.

Storing APKs in Git grows repository history. It is practical for the current approximately 7 MiB app and the existing connector, but should not become an unlimited archive. A later move to GitHub Releases or another host requires a deliberate update to the APK's URL policy and publishing tooling. GitHub release assets can be made immutable when repository release immutability is enabled; that setting has not been assumed or changed here.

## Upgrade and migration boundaries

The original `uz.tarix.test` APK has a different signing certificate from the preview app. Without its original private key, Android cannot accept a preview-signed binary as an in-place update of that app. A legacy web bootstrap can direct the user to the preview APK, but must describe the first installation as a separate app and preserve the original installation and data. It must not claim the original package has been replaced or recommend uninstalling it to bypass signature protection.

The preview signing key has been backed up privately. Later APKs using that same package and key can update the preview installation while retaining its app data. A build that predates the native APK-updater plugin needs one initial installation through the system/browser download path. After that, the in-app button can perform the download and open Android's installer. A result such as `installerOpened` means only that the confirmation window was opened; a cancelled or failed installation is never reported as completed. The installed version is checked on the next app launch.

## Verification

`node --test tests/apk-release.test.cjs` exercises signed metadata binding, P1363/DER interoperability, protocol separation, key/signature/payload tampering, exact field validation, immutable URL restrictions, APK digest/metadata mismatches, version-code monotonicity and the private-key location/pinning guard. Root `npm test` discovers these tests automatically.

Primary references:

- [Android PackageManager install-source permission and package archive APIs](https://developer.android.com/reference/android/content/pm/PackageManager)
- [Android app signing and update identity](https://developer.android.com/studio/publish/app-signing)
- [GitHub Git Data blob API](https://docs.github.com/en/rest/git/blobs)
- [GitHub immutable release behavior](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository)
