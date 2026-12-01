package com.artwithgab.awg_tracking.service;

import com.artwithgab.awg_tracking.exception.BadRequestException;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockMultipartFile;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.util.Arrays;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertThrows;

/**
 * Phone cameras write JPEGs the strict JDK decoder complains about although every pixel is there.
 * A customer's form must not bounce because of them; a photo that really lost data still must.
 */
class PhotoDecodeTests {
    private static byte[] noisyJpeg() throws Exception {
        BufferedImage img = new BufferedImage(256, 256, BufferedImage.TYPE_INT_RGB);
        java.util.Random r = new java.util.Random(7);
        for (int y = 0; y < 256; y++) for (int x = 0; x < 256; x++) img.setRGB(x, y, r.nextInt());
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageIO.write(img, "jpg", out);
        return out.toByteArray();
    }

    private static MockMultipartFile file(byte[] bytes) {
        return new MockMultipartFile("photo-p1", "pet.jpg", "image/jpeg", bytes);
    }

    @Test
    void aCleanJpegIsAccepted() throws Exception {
        assertDoesNotThrow(() -> PhotoStorageService.checkDecodable(file(noisyJpeg()), "image/jpeg"));
    }

    /** Some phone cameras (many Samsung models) leave padding bytes before the end marker: complete picture, decoder warning. */
    @Test
    void paddingBeforeTheEndMarkerIsAccepted() throws Exception {
        byte[] full = noisyJpeg();
        byte[] padded = new byte[full.length + 4];
        System.arraycopy(full, 0, padded, 0, full.length - 2);
        // four zero bytes, then the original FF D9
        padded[padded.length - 2] = (byte) 0xFF;
        padded[padded.length - 1] = (byte) 0xD9;
        assertDoesNotThrow(() -> PhotoStorageService.checkDecodable(file(padded), "image/jpeg"));
    }

    /** Extra data after the end marker (motion photos, maker trailers) never touches the picture. */
    @Test
    void dataAfterTheEndMarkerIsAccepted() throws Exception {
        byte[] full = noisyJpeg();
        byte[] trailer = Arrays.copyOf(full, full.length + 64);
        Arrays.fill(trailer, full.length, trailer.length, (byte) 0x5A);
        assertDoesNotThrow(() -> PhotoStorageService.checkDecodable(file(trailer), "image/jpeg"));
    }

    @Test
    void aPhotoCutInsideItsDataIsStillRejected() throws Exception {
        byte[] full = noisyJpeg();
        byte[] cut = Arrays.copyOf(full, full.length * 3 / 4);
        assertThrows(BadRequestException.class, () -> PhotoStorageService.checkDecodable(file(cut), "image/jpeg"));
    }
}
