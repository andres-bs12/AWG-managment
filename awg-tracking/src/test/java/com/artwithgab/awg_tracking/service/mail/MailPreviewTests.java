package com.artwithgab.awg_tracking.service.mail;

import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;

import com.artwithgab.awg_tracking.service.mail.CustomerMailTemplates.Line;
import com.artwithgab.awg_tracking.service.mail.CustomerMailTemplates.Pickup;
import com.artwithgab.awg_tracking.service.mail.CustomerMailTemplates.Post;
import com.artwithgab.awg_tracking.service.mail.CustomerMailTemplates.Rendered;
import com.artwithgab.awg_tracking.service.mail.CustomerMailTemplates.Spec;
import com.artwithgab.awg_tracking.service.mail.CustomerMailTemplates.View;

/**
 * Writes every customer mail as an HTML file so the owner can look at them before a deploy:
 * {@code ./mvnw test -Dtest=MailPreviewTests -Dmail.preview.dir=/some/dir -Dmail.preview.site=http://127.0.0.1:5199}.
 * The site is where the mail images are served from (a local static server during a redesign). Sample data only.
 */
@EnabledIfSystemProperty(named = "mail.preview.dir", matches = ".+")
class MailPreviewTests {

    @Test void writeEveryMail() throws Exception {
        Path dir = Path.of(System.getProperty("mail.preview.dir"));
        String site = System.getProperty("mail.preview.site", "https://artwithgab.com");
        Files.createDirectories(dir);
        for (boolean en : List.of(false, true)) {
            for (var mail : mails(en, site).entrySet()) {
                String name = mail.getKey() + (en ? "-en" : "-de");
                Files.writeString(dir.resolve(name + ".html"), mail.getValue().html());
                Files.writeString(dir.resolve(name + ".txt"), mail.getValue().subject() + "\n\n" + mail.getValue().text());
            }
        }
    }

    private static Map<String, Rendered> mails(boolean en, String site) {
        List<Line> one = List.of(new Line(en ? "Custom ornament" : "Personalisierte Kugel", List.of(
                new Spec(en ? "Size" : "Größe", en ? "Large 10 cm" : "Groß 10 cm"),
                new Spec(en ? "Colour" : "Farbe", en ? "Red · Shiny" : "Rot · Glänzend", "red"),
                new Spec("Name", "LUNA")), new BigDecimal("73.00")));
        List<Line> two = List.of(one.getFirst(), new Line(en ? "Custom ornament" : "Personalisierte Kugel", List.of(
                new Spec(en ? "Size" : "Größe", en ? "Medium 8 cm" : "Mittel 8 cm"),
                new Spec(en ? "Colour" : "Farbe", en ? "White · Matte" : "Weiß · Matt", "white")), new BigDecimal("55.00")));
        Pickup pickup = new Pickup(en ? "Sat 19 Dec · from 14:00" : "Sa 19. Dez · ab 14:00", "Christkindlmarkt Rathausplatz, Stand 12",
                "https://www.google.com/maps/search/?api=1&query=Rathausplatz+Wien");
        Post post = new Post(en ? "17–18 December 2026" : "17.–18. Dezember 2026", "RR123456785AT",
                "https://www.post.at/s/sendungsdetails?snr=RR123456785AT", "Musterstraße 12/3\n1210 Wien");
        String track = site + "/track/AWGTEST12";
        String mail = "artwithgab@gmail.com";
        BigDecimal fee = new BigDecimal("6.00");
        View byPost = new View(en, "AWGTEST12", "Luna", one, fee, new BigDecimal("79.00"), new BigDecimal("39.50"), null, post, "CARD", "11.12.2026", track, mail, site);
        View byPostPaid = new View(en, "AWGTEST12", "Luna", one, fee, new BigDecimal("79.00"), new BigDecimal("79.00"), null, post, "CARD", "11.12.2026", track, mail, site);
        View atStall = new View(en, "AWGTEST12", "Luna", two, null, new BigDecimal("118.00"), new BigDecimal("59.00"), pickup, null, "CASH", "11.12.2026", track, mail, site,
                new BigDecimal("10.00"));
        View atStallPaid = new View(en, "AWGTEST12", "Luna", two, null, new BigDecimal("118.00"), new BigDecimal("118.00"), pickup, null, "CASH", "11.12.2026", track, mail, site,
                new BigDecimal("10.00"));
        Map<String, Rendered> out = new LinkedHashMap<>();
        out.put("1-confirmed-post", CustomerMailTemplates.confirmed(byPost));
        out.put("2-confirmed-pickup", CustomerMailTemplates.confirmed(atStall));
        out.put("3-payment", CustomerMailTemplates.payment(atStallPaid));
        out.put("4-ready", CustomerMailTemplates.ready(atStall));
        out.put("5-shipped", CustomerMailTemplates.shipped(byPostPaid));
        out.put("6-thanks", CustomerMailTemplates.thanks(atStallPaid));
        out.put("7-address", CustomerMailTemplates.address(byPost));
        out.put("8-cancelled", CustomerMailTemplates.cancelled(byPost));
        Post sent = new Post(en ? "17–18 December 2026" : "17.–18. Dezember 2026", "1801213003469580111800",
                "https://www.post.at/s/sendungsdetails?snr=1801213003469580111800", "Musterstraße 12/3\n1180 Wien");
        View parcel = new View(en, "AWGTEST12", "Luna", one, fee, new BigDecimal("79.00"), new BigDecimal("79.00"), null, sent, "CARD", "11.12.2026", track, mail, site);
        View parcelOfTwo = new View(en, "AWGTEST12", "Luna", two, fee, new BigDecimal("134.00"), new BigDecimal("134.00"), null, sent, "CARD", "11.12.2026", track, mail, site);
        out.put("10-post-tracking-number", CustomerMailTemplates.tracking(parcel, false));
        out.put("11-post-tracking-number-corrected", CustomerMailTemplates.tracking(parcel, true));
        out.put("12-post-pickup", CustomerMailTemplates.pickup(parcel));
        var how = com.artwithgab.awg_tracking.service.PostTrackingService.Delivery.class;
        out.put("13-post-delivered-in-hand", CustomerMailTemplates.delivered(parcel, Enum.valueOf(how, "HAND"), 1));
        out.put("14-post-delivered-letterbox", CustomerMailTemplates.delivered(parcel, Enum.valueOf(how, "MAILBOX"), 1));
        out.put("15-post-delivered-collected-at-post", CustomerMailTemplates.delivered(parcel, Enum.valueOf(how, "POST_OFFICE"), 1));
        out.put("16-post-delivered-two-ornaments", CustomerMailTemplates.delivered(parcelOfTwo, Enum.valueOf(how, "OTHER"), 2));
        out.put("17-by-hand", CustomerMailTemplates.delivered(parcel, Enum.valueOf(how, "BY_HAND"), 1));
        out.put("18-by-hand-two-ornaments", CustomerMailTemplates.delivered(parcelOfTwo, Enum.valueOf(how, "BY_HAND"), 2));
        out.put("9-waitlist", CustomerMailTemplates.waitlist(en, site + "/waitlist/confirm#t", site + "/waitlist/leave#t", mail, site));
        return out;
    }
}
