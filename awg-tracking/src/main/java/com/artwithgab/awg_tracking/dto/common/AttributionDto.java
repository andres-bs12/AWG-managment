package com.artwithgab.awg_tracking.dto.common;

import jakarta.validation.constraints.Size;

import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Where a web order came from: the UTM tags of the link the customer arrived with, the host of the referring site
 * and the first page of the visit. Optional in the checkout; every value is cleaned before it is stored, so a
 * hand-made request can only ever store short, plain labels.
 */
public record AttributionDto(
        @Size(max = 300) String source,
        @Size(max = 300) String medium,
        @Size(max = 300) String campaign,
        @Size(max = 300) String content,
        @Size(max = 300) String term,
        @Size(max = 300) String referrerHost,
        @Size(max = 300) String landingPath
) {
    private static final int TAG_MAX = 100;
    private static final int PATH_MAX = 200;
    /** Letters, digits and the separators people use in campaign names; everything else is dropped. */
    private static final Pattern TAG_DROP = Pattern.compile("[^\\p{L}\\p{N} ._+/:-]");
    private static final Pattern HOST = Pattern.compile("^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$");
    private static final Pattern PATH_DROP = Pattern.compile("[^A-Za-z0-9/_.-]");

    /** The cleaned values, or null when nothing usable is left. */
    public AttributionDto cleaned() {
        AttributionDto out = new AttributionDto(tag(source), tag(medium), tag(campaign), tag(content), tag(term),
                host(referrerHost), path(landingPath));
        return out.isEmpty() ? null : out;
    }

    public boolean isEmpty() {
        return source == null && medium == null && campaign == null && content == null && term == null
                && referrerHost == null && landingPath == null;
    }

    private static final List<String> SECRET_PREFIXES = List.of("/form/", "/pay/", "/track/", "/waitlist/");

    static String tag(String raw) {
        if (raw == null) return null;
        String s = TAG_DROP.matcher(raw.trim().toLowerCase(Locale.ROOT)).replaceAll("").replaceAll("\\s+", " ").trim();
        if (s.length() > TAG_MAX) s = s.substring(0, TAG_MAX).trim();
        return s.isEmpty() ? null : s;
    }

    static String host(String raw) {
        if (raw == null) return null;
        String s = raw.trim().toLowerCase(Locale.ROOT);
        if (s.startsWith("www.")) s = s.substring(4);
        if (s.length() > 255 || !HOST.matcher(s).matches()) return null;
        return s;
    }

    public static String path(String raw) {
        if (raw == null) return null;
        String s = raw.trim();
        int cut = s.indexOf('?');
        if (cut >= 0) s = s.substring(0, cut);
        cut = s.indexOf('#');
        if (cut >= 0) s = s.substring(0, cut);
        if (!s.startsWith("/")) return null;
        s = PATH_DROP.matcher(s).replaceAll("");
        // Order links carry a secret token after the prefix: keep only the prefix.
        for (String secret : SECRET_PREFIXES) {
            if (s.toLowerCase(Locale.ROOT).startsWith(secret)) return secret.substring(0, secret.length() - 1);
        }
        if (s.length() > PATH_MAX) s = s.substring(0, PATH_MAX);
        return s;
    }
}
