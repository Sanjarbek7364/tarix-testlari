package uz.tarix.test;

import static org.junit.Assert.*;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.Base64;
import org.junit.Test;

public class ApkUpdatePolicyTest {
    private static final String PAYLOAD = "VGFyaXggQVBLIHNpZ25hdHVyZSBpbnRlcm9wZXJhYmlsaXR5IHRlc3Q7IG5vdCBhIHJlbGVhc2UgbWFuaWZlc3Qu";
    private static final String SIGNATURE = "run9yXur6xJqjeWW4QyEnbxHHlCeGrOTgHld_D_v9RahKgO6cD09pmTYQg52grbgkzegTRGLHzfcW7lSOg82cw";
    private static final String PREFIX = "https://raw.githubusercontent.com/Sanjarbek7364/tarix-testlari/0123456789abcdef0123456789abcdef01234567/releases/apk/4/";
    private interface Attempt { void run() throws Exception; }
    private void rejected(Attempt attempt) throws Exception {
        try { attempt.run(); fail("Expected signature rejection"); }
        catch (GeneralSecurityException expected) {}
    }
    private static byte[] certificate(int number) { return new byte[] {(byte) number, 42, 16}; }

    @Test public void verifiesPinnedKeyP1363SignatureAcrossRuntimes() throws Exception {
        assertEquals("Tarix APK signature interoperability test; not a release manifest.", new String(ApkUpdatePolicy.verifySignedPayload(PAYLOAD, SIGNATURE), StandardCharsets.UTF_8));
    }
    @Test public void tamperedPayloadAndSignatureFail() throws Exception {
        byte[] data = Base64.getUrlDecoder().decode(PAYLOAD); data[0] ^= 1;
        rejected(() -> ApkUpdatePolicy.verifySignedPayload(Base64.getUrlEncoder().withoutPadding().encodeToString(data), SIGNATURE));
        byte[] signature = Base64.getUrlDecoder().decode(SIGNATURE); signature[63] ^= 1;
        rejected(() -> ApkUpdatePolicy.verifySignedPayload(PAYLOAD, Base64.getUrlEncoder().withoutPadding().encodeToString(signature)));
    }
    @Test public void noncanonicalEmptyAndOversizedEncodingsFail() throws Exception {
        rejected(() -> ApkUpdatePolicy.verifySignedPayload(PAYLOAD + "=", SIGNATURE));
        rejected(() -> ApkUpdatePolicy.verifySignedPayload("", SIGNATURE));
        rejected(() -> ApkUpdatePolicy.verifySignedPayload(PAYLOAD, SIGNATURE.substring(1)));
        rejected(() -> ApkUpdatePolicy.canonicalBase64Url("AB", 10));
        rejected(() -> ApkUpdatePolicy.canonicalBase64Url("A".repeat(87383), 87382));
        rejected(() -> ApkUpdatePolicy.p1363ToDer(new byte[63]));
    }
    @Test public void p1363ConversionAddsPositiveDerPadding() throws Exception {
        byte[] raw = new byte[64]; raw[0] = (byte) 0x80; raw[32] = (byte) 0xff;
        byte[] der = ApkUpdatePolicy.p1363ToDer(raw);
        assertEquals(72, der.length); assertEquals(0x30, der[0]); assertEquals(70, der[1]);
        assertEquals(33, der[3]); assertEquals(0, der[4]); assertEquals((byte) 0x80, der[5]);
        assertEquals(0x02, der[37]); assertEquals(33, der[38]); assertEquals(0, der[39]);
    }
    @Test public void p1363ConversionStripsLeadingZerosWithoutLosingZeroIntegers() throws Exception {
        assertArrayEquals(new byte[] {0x30, 6, 2, 1, 0, 2, 1, 0}, ApkUpdatePolicy.p1363ToDer(new byte[64]));
        byte[] small = new byte[64]; small[31] = 1; small[63] = 2;
        assertArrayEquals(new byte[] {0x30, 6, 2, 1, 1, 2, 1, 2}, ApkUpdatePolicy.p1363ToDer(small));
    }
    @Test public void onlyImmutableFixedRepositoryApkUrlsAreAllowed() {
        assertTrue(ApkUpdatePolicy.validApkUrl(PREFIX + "Tarix-testlari-2.0.1-preview.apk", 4));
        String valid = PREFIX + "app.apk";
        String[] invalid = {
            valid.replace("https:", "http:"), valid.replace("raw.githubusercontent.com", "raw.githubusercontent.com.evil.test"),
            valid.replace("raw.githubusercontent.com/", "raw.githubusercontent.com:443/"), valid.replace("raw.githubusercontent.com/", "evil@raw.githubusercontent.com/"),
            valid + "?token=x", valid + "#fragment", valid.replace("0123456789abcdef0123456789abcdef01234567", "main"),
            valid.replace("Sanjarbek7364", "SomeoneElse"), valid.replace("/releases/apk/4/", "/releases/apk/5/"),
            PREFIX + "../app.apk", PREFIX + "%2e%2e%2fapp.apk", PREFIX + ".hidden.apk", PREFIX + "app.zip"
        };
        for (String url : invalid) assertFalse(url, ApkUpdatePolicy.validApkUrl(url, 4));
    }
    @Test public void packageChannelsAndVersionNamesAreBound() {
        assertTrue(ApkUpdatePolicy.validPackageChannel("uz.tarix.test.preview", "preview"));
        assertTrue(ApkUpdatePolicy.validPackageChannel("uz.tarix.test", "stable"));
        assertFalse(ApkUpdatePolicy.validPackageChannel("uz.tarix.test.preview", "stable"));
        assertFalse(ApkUpdatePolicy.validPackageChannel("other.app", "preview"));
        assertTrue(ApkUpdatePolicy.validVersionName("2.0.1-preview"));
        assertFalse(ApkUpdatePolicy.validVersionName("2.0"));
        assertFalse(ApkUpdatePolicy.validVersionName("<2.0.1>"));
    }
    @Test public void sizeAndDigestBoundsAreExact() throws Exception {
        String hash = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
        assertTrue(ApkUpdatePolicy.validArtifact(1, hash));
        assertTrue(ApkUpdatePolicy.validArtifact(104857600, hash));
        assertFalse(ApkUpdatePolicy.validArtifact(0, hash));
        assertFalse(ApkUpdatePolicy.validArtifact(104857601, hash));
        assertFalse(ApkUpdatePolicy.validArtifact(1, hash.toUpperCase()));
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(new byte[0]);
        assertTrue(ApkUpdatePolicy.hasExpectedDigest(digest, hash)); digest[0] ^= 1;
        assertFalse(ApkUpdatePolicy.hasExpectedDigest(digest, hash));
    }
    @Test public void sameSignerAndForwardProvenRotationAreAccepted() {
        byte[] original = certificate(1), rotated = certificate(2);
        assertTrue(ApkUpdatePolicy.compatibleSigners(new byte[][] {original}, new byte[][] {original}, new byte[][] {original}));
        assertTrue(ApkUpdatePolicy.compatibleSigners(new byte[][] {original}, new byte[][] {rotated}, new byte[][] {original, rotated}));
    }
    @Test public void unrelatedBackwardOrIncompleteLineagesAreRejected() {
        byte[] original = certificate(1), rotated = certificate(2), unrelated = certificate(3);
        assertFalse(ApkUpdatePolicy.compatibleSigners(new byte[][] {original}, new byte[][] {unrelated}, new byte[][] {unrelated}));
        assertFalse(ApkUpdatePolicy.compatibleSigners(new byte[][] {rotated}, new byte[][] {original}, new byte[][] {original}));
        assertFalse(ApkUpdatePolicy.compatibleSigners(new byte[][] {original}, new byte[][] {rotated}, new byte[][] {original, unrelated}));
        assertFalse(ApkUpdatePolicy.compatibleSigners(new byte[][] {original}, new byte[][] {rotated}, null));
    }
    @Test public void multisignerIdentityRequiresTheWholeExactSet() {
        byte[] a = certificate(1), b = certificate(2), c = certificate(3);
        assertTrue(ApkUpdatePolicy.compatibleSigners(new byte[][] {a, b}, new byte[][] {b, a}, null));
        assertFalse(ApkUpdatePolicy.compatibleSigners(new byte[][] {a, b}, new byte[][] {a}, new byte[][] {a, b}));
        assertFalse(ApkUpdatePolicy.compatibleSigners(new byte[][] {a}, new byte[][] {a, b}, null));
        assertFalse(ApkUpdatePolicy.compatibleSigners(new byte[][] {a, b}, new byte[][] {a, c}, null));
        assertFalse(ApkUpdatePolicy.compatibleSigners(new byte[][] {a, a}, new byte[][] {a, a}, null));
    }
    @Test public void missingOrEmptyCertificatesAreNeverIdentity() {
        assertFalse(ApkUpdatePolicy.compatibleSigners(null, new byte[][] {certificate(1)}, null));
        assertFalse(ApkUpdatePolicy.compatibleSigners(new byte[0][], new byte[0][], null));
        assertFalse(ApkUpdatePolicy.compatibleSigners(new byte[][] {null}, new byte[][] {null}, null));
        assertFalse(ApkUpdatePolicy.compatibleSigners(new byte[][] {new byte[0]}, new byte[][] {new byte[0]}, null));
    }
}
