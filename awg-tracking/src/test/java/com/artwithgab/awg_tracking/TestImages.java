package com.artwithgab.awg_tracking;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;

/** Real, decodable test images (the photo store checks JPEG/PNG really decode). */
final class TestImages {
    private TestImages() {}

    /** A noisy 256x256 JPEG cut inside its compressed scan data. */
    static byte[] truncatedJpeg() {
        try {
            BufferedImage img = new BufferedImage(256, 256, BufferedImage.TYPE_INT_RGB);
            java.util.Random r = new java.util.Random(7);
            for (int y = 0; y < 256; y++) for (int x = 0; x < 256; x++) img.setRGB(x, y, r.nextInt());
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            ImageIO.write(img, "jpg", out);
            byte[] full = out.toByteArray();
            return java.util.Arrays.copyOf(full, full.length * 3 / 4);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    /**
     * A PNG the size and depth of an iPhone Pro Max screenshot of a photo: 1320 x 2868, 16 bits per channel,
     * detail that does not compress. About 22 MB, more than any current phone writes.
     */
    static byte[] screenshotPng() {
        try {
            int width = 1320, height = 2868;
            var model = new java.awt.image.ComponentColorModel(java.awt.color.ColorSpace.getInstance(java.awt.color.ColorSpace.CS_sRGB),
                    new int[]{16, 16, 16}, false, false, java.awt.Transparency.OPAQUE, java.awt.image.DataBuffer.TYPE_USHORT);
            var raster = model.createCompatibleWritableRaster(width, height);
            short[] samples = ((java.awt.image.DataBufferUShort) raster.getDataBuffer()).getData();
            java.util.Random r = new java.util.Random(7);
            for (int i = 0; i < samples.length; i++) samples[i] = (short) r.nextInt();
            var writer = ImageIO.getImageWritersByFormatName("png").next();
            var param = writer.getDefaultWriteParam();
            // Stored, not deflated: noise does not compress and the test stays fast.
            param.setCompressionMode(javax.imageio.ImageWriteParam.MODE_EXPLICIT);
            param.setCompressionQuality(1f);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            try (var stream = ImageIO.createImageOutputStream(out)) {
                writer.setOutput(stream);
                writer.write(null, new javax.imageio.IIOImage(new BufferedImage(model, raster, false, null), null, null), param);
            } finally {
                writer.dispose();
            }
            return out.toByteArray();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    static byte[] jpeg() {
        try {
            BufferedImage img = new BufferedImage(2, 2, BufferedImage.TYPE_INT_RGB);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            ImageIO.write(img, "jpg", out);
            return out.toByteArray();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
