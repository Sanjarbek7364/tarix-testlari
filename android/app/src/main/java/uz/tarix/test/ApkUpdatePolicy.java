package uz.tarix.test;

import java.math.BigInteger;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.AlgorithmParameters;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.PublicKey;
import java.security.Signature;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.ECParameterSpec;
import java.security.spec.ECPoint;
import java.security.spec.ECPublicKeySpec;
import java.util.Arrays;
import java.util.Base64;
import java.util.HashSet;
import java.util.Set;

/** Pure Java policy: JSON and Android boundaries are deliberately separate. */
final class ApkUpdatePolicy {
    static final String KEY_ID = "tarix-ota-p256-20261212";
    static final String ALGORITHM = "ECDSA-P256-SHA256";
    static final String MANIFEST_URL = "https://raw.githubusercontent.com/Sanjarbek7364/tarix-testlari/main/www/apk-release.json";
    static final long MAX_APK_BYTES = 100L * 1024 * 1024;
    static final int MAX_PAYLOAD_BYTES = 65536;
    private static final String PUBLIC_X = "D1I1c2eDTyK3KA6NMabnje_HZihaI-aGybnW4MuPHho";
    private static final String PUBLIC_Y = "sB2wD6kTnv0VDlxbveHnCc1fA8EP4_gdDAepfJ3nXWg";

    private ApkUpdatePolicy() {}

    static byte[] verifySignedPayload(String encodedPayload, String encodedSignature) throws GeneralSecurityException {
        byte[] payload = canonicalBase64Url(encodedPayload, 87382);
        byte[] signature = canonicalBase64Url(encodedSignature, 86);
        if (payload.length == 0 || payload.length > MAX_PAYLOAD_BYTES || signature.length != 64) {
            throw new GeneralSecurityException("Invalid signed payload size");
        }
        Signature verifier = Signature.getInstance("SHA256withECDSA");
        verifier.initVerify(publicKey());
        verifier.update(payload);
        if (!verifier.verify(p1363ToDer(signature))) throw new GeneralSecurityException("Invalid APK release signature");
        // Reject invalid UTF-8 before the platform JSON parser can replace it.
        String text = new String(payload, StandardCharsets.UTF_8);
        if (!Arrays.equals(payload, text.getBytes(StandardCharsets.UTF_8))) throw new GeneralSecurityException("Invalid payload UTF-8");
        return payload;
    }

    static byte[] canonicalBase64Url(String encoded, int maxLength) throws GeneralSecurityException {
        if (encoded == null || encoded.isEmpty() || encoded.length() > maxLength || !encoded.matches("[A-Za-z0-9_-]+")) {
            throw new GeneralSecurityException("Invalid base64url");
        }
        try {
            byte[] decoded = Base64.getUrlDecoder().decode(encoded);
            if (!Base64.getUrlEncoder().withoutPadding().encodeToString(decoded).equals(encoded)) {
                throw new GeneralSecurityException("Noncanonical base64url");
            }
            return decoded;
        } catch (IllegalArgumentException error) {
            throw new GeneralSecurityException("Invalid base64url", error);
        }
    }

    static PublicKey publicKey() throws GeneralSecurityException {
        AlgorithmParameters parameters = AlgorithmParameters.getInstance("EC");
        parameters.init(new ECGenParameterSpec("secp256r1"));
        ECParameterSpec curve = parameters.getParameterSpec(ECParameterSpec.class);
        ECPoint point = new ECPoint(new BigInteger(1, canonicalBase64Url(PUBLIC_X, 43)), new BigInteger(1, canonicalBase64Url(PUBLIC_Y, 43)));
        return KeyFactory.getInstance("EC").generatePublic(new ECPublicKeySpec(point, curve));
    }

    static byte[] p1363ToDer(byte[] signature) throws GeneralSecurityException {
        if (signature == null || signature.length != 64) throw new GeneralSecurityException("Invalid P1363 signature");
        byte[] r = positiveDerInteger(Arrays.copyOfRange(signature, 0, 32));
        byte[] s = positiveDerInteger(Arrays.copyOfRange(signature, 32, 64));
        byte[] der = new byte[6 + r.length + s.length];
        int i = 0;
        der[i++] = 0x30; der[i++] = (byte) (der.length - 2);
        der[i++] = 0x02; der[i++] = (byte) r.length;
        System.arraycopy(r, 0, der, i, r.length); i += r.length;
        der[i++] = 0x02; der[i++] = (byte) s.length;
        System.arraycopy(s, 0, der, i, s.length);
        return der;
    }

    private static byte[] positiveDerInteger(byte[] value) {
        int start = 0;
        while (start < value.length - 1 && value[start] == 0) start++;
        byte[] result = Arrays.copyOfRange(value, start, value.length);
        if ((result[0] & 0x80) != 0) {
            byte[] padded = new byte[result.length + 1];
            System.arraycopy(result, 0, padded, 1, result.length);
            return padded;
        }
        return result;
    }

    static boolean validPackageChannel(String packageName, String channel) {
        return ("uz.tarix.test.preview".equals(packageName) && "preview".equals(channel))
            || ("uz.tarix.test".equals(packageName) && "stable".equals(channel));
    }

    static boolean validVersionName(String value) {
        return value != null && value.length() <= 64 && value.matches("[0-9]+\\.[0-9]+\\.[0-9]+(?:-[A-Za-z0-9][A-Za-z0-9.-]{0,31})?");
    }

    static boolean validApkUrl(String value, long versionCode) {
        if (value == null || value.length() > 1000 || versionCode < 1 || versionCode > Integer.MAX_VALUE) return false;
        try {
            URI uri = new URI(value);
            return "https".equals(uri.getScheme()) && "raw.githubusercontent.com".equals(uri.getHost())
                && uri.getPort() == -1 && uri.getRawUserInfo() == null && uri.getRawQuery() == null && uri.getRawFragment() == null
                && uri.getRawPath().matches("/Sanjarbek7364/tarix-testlari/[a-f0-9]{40}/releases/apk/" + versionCode + "/[A-Za-z0-9][A-Za-z0-9._-]{0,160}\\.apk");
        } catch (Exception error) { return false; }
    }

    static boolean validArtifact(long bytes, String hash) {
        return bytes > 0 && bytes <= MAX_APK_BYTES && hash != null && hash.matches("[a-f0-9]{64}");
    }

    static boolean hasExpectedDigest(byte[] digest, String expectedHex) {
        if (digest == null || digest.length != 32 || expectedHex == null || !expectedHex.matches("[a-f0-9]{64}")) return false;
        byte[] expected = new byte[32];
        for (int i = 0; i < 32; i++) expected[i] = (byte) Integer.parseInt(expectedHex.substring(i * 2, i * 2 + 2), 16);
        return MessageDigest.isEqual(digest, expected);
    }

    /** Single signer accepts only forward proven rotation; multisigner sets must be identical. */
    static boolean compatibleSigners(byte[][] installedCurrent, byte[][] candidateCurrent, byte[][] candidateHistory) {
        if (installedCurrent == null || candidateCurrent == null || installedCurrent.length == 0 || candidateCurrent.length == 0) return false;
        for (byte[] certificate : installedCurrent) if (certificate == null || certificate.length == 0) return false;
        for (byte[] certificate : candidateCurrent) if (certificate == null || certificate.length == 0) return false;
        if (installedCurrent.length > 1 || candidateCurrent.length > 1) {
            Set<String> existing = certificateSet(installedCurrent), replacement = certificateSet(candidateCurrent);
            return existing.size() == installedCurrent.length && replacement.size() == candidateCurrent.length && existing.equals(replacement);
        }
        if (Arrays.equals(installedCurrent[0], candidateCurrent[0])) return true;
        if (candidateHistory == null || candidateHistory.length == 0
            || !Arrays.equals(candidateHistory[candidateHistory.length - 1], candidateCurrent[0])) return false;
        for (byte[] certificate : candidateHistory) if (Arrays.equals(installedCurrent[0], certificate)) return true;
        return false;
    }

    private static Set<String> certificateSet(byte[][] certificates) {
        Set<String> result = new HashSet<>();
        for (byte[] certificate : certificates) {
            if (certificate == null || certificate.length == 0) return new HashSet<>();
            result.add(Base64.getEncoder().encodeToString(certificate));
        }
        return result;
    }
}
