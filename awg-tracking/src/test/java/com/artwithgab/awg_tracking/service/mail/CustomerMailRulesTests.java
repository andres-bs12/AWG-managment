package com.artwithgab.awg_tracking.service.mail;

import com.artwithgab.awg_tracking.enums.DeliveryKind;
import com.artwithgab.awg_tracking.enums.PaymentState;
import com.artwithgab.awg_tracking.model.Order;
import com.artwithgab.awg_tracking.model.OrderItem;
import com.artwithgab.awg_tracking.service.OrderNotification.Kind;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

import static com.artwithgab.awg_tracking.service.mail.CustomerMailComposer.Template.*;
import static org.junit.jupiter.api.Assertions.*;

/** One customer e-mail per event (owner decision, 2026-11-22), and every template safe and contactable. */
class CustomerMailRulesTests {
    private static final class DELIVERY {
        static final com.artwithgab.awg_tracking.service.PostTrackingService.Delivery HAND = com.artwithgab.awg_tracking.service.PostTrackingService.Delivery.HAND,
                MAILBOX = com.artwithgab.awg_tracking.service.PostTrackingService.Delivery.MAILBOX,
                PARCEL_BOX = com.artwithgab.awg_tracking.service.PostTrackingService.Delivery.PARCEL_BOX,
                POST_OFFICE = com.artwithgab.awg_tracking.service.PostTrackingService.Delivery.POST_OFFICE,
                OTHER = com.artwithgab.awg_tracking.service.PostTrackingService.Delivery.OTHER;
    }


    private static Order order(PaymentState state, DeliveryKind... kinds) {
        Order order = new Order();
        order.setPaymentState(state);
        for (DeliveryKind kind : kinds) {
            OrderItem item = new OrderItem();
            item.setDeliveryKind(kind);
            order.getOrderItems().add(item);
        }
        return order;
    }

    @Test void confirmationGoesOutOnceWhenTheOrderIsComplete() {
        Order order = order(PaymentState.UNPAID, DeliveryKind.MARKET);
        assertEquals(CONFIRMED, CustomerMailComposer.choose(Kind.WEB_PAID, order));
        // By hand: the thank-you once; a redo after an undo sends nothing.
        assertEquals(CustomerMailComposer.Template.DELIVERED, CustomerMailComposer.choose(Kind.POST_BY_HAND, order));
        assertEquals(null, CustomerMailComposer.choose(Kind.POST_BY_HAND_AGAIN, order));
        assertEquals(CONFIRMED, CustomerMailComposer.choose(Kind.SALE_CREATED, order));
        assertEquals(CONFIRMED, CustomerMailComposer.choose(Kind.FORM_COMPLETED, order));
        // Later form edits and Stripe reviews never write to the customer.
        assertNull(CustomerMailComposer.choose(Kind.FORM_SUBMITTED, order));
        assertNull(CustomerMailComposer.choose(Kind.PAYMENT_REVIEW, order));
    }

    @Test void correctingAPaymentBackToUnpaidSendsNothing() {
        assertNull(CustomerMailComposer.choose(Kind.PAYMENT_CHANGED, order(PaymentState.UNPAID, DeliveryKind.MARKET)));
        assertEquals(PAYMENT, CustomerMailComposer.choose(Kind.PAYMENT_CHANGED, order(PaymentState.DEPOSIT, DeliveryKind.MARKET)));
    }

    @Test void readyMailOnlyForPickupsNotForPostParcels() {
        assertNull(CustomerMailComposer.choose(Kind.ALL_FINISHED, order(PaymentState.PAID, DeliveryKind.POST)));
        assertEquals(READY, CustomerMailComposer.choose(Kind.ALL_FINISHED, order(PaymentState.PAID, DeliveryKind.POST, DeliveryKind.MARKET)));
    }

    @Test void handoverShippingCancelAndAddressEachHaveTheirOwnMail() {
        Order order = order(PaymentState.PAID, DeliveryKind.POST);
        assertEquals(THANKS, CustomerMailComposer.choose(Kind.HANDED_OVER, order));
        assertEquals(SHIPPED, CustomerMailComposer.choose(Kind.POST_SHIPPED, order));
        assertEquals(CANCELLED, CustomerMailComposer.choose(Kind.CANCELLED, order));
        assertNull(CustomerMailComposer.choose(Kind.ADDRESS_CHANGED, order), "no address, nothing to confirm");
        order.setDeliveryAddress(new com.artwithgab.awg_tracking.model.Address("Teststraße 2", null, "Wien", "1010"));
        assertEquals(ADDRESS, CustomerMailComposer.choose(Kind.ADDRESS_CHANGED, order));
    }

    private static CustomerMailTemplates.View view(boolean en, String firstName) {
        return new CustomerMailTemplates.View(en, "AWGTEST12", firstName,
                List.of(new CustomerMailTemplates.Line("Personalisierte Kugel", List.of(new CustomerMailTemplates.Spec("Farbe", "Rot · Glänzend", "red")), new BigDecimal("55.00"))), null,
                new BigDecimal("55.00"), new BigDecimal("27.50"),
                new CustomerMailTemplates.Pickup("So 6. Dez · ab 14:00", "Christkindlmarkt, Stand 12", "https://www.google.com/maps/search/?api=1&query=x"),
                null, "CASH", "22.11.2026", "https://artwithgab.com/track/AWGTEST12", "artwithgab@gmail.com", "https://artwithgab.com");
    }

    @Test void artworkIsHostedOnTheSiteBecauseGmailStripsInlineSvg() {
        var v = view(true, "Andrés");
        var colored = new CustomerMailTemplates.View(true, v.code(), v.firstName(),
                List.of(new CustomerMailTemplates.Line("Custom ornament", List.of(new CustomerMailTemplates.Spec("Size", "Large 10 cm"),
                        new CustomerMailTemplates.Spec("Colour", "Green · Matte", "green"), new CustomerMailTemplates.Spec("Name", "LUNA")), new BigDecimal("60.00"))), null,
                v.total(), v.paid(), v.pickup(), null, v.paymentMethod(), v.today(), v.trackUrl(), v.contactEmail(), v.siteUrl());
        String html = CustomerMailTemplates.confirmed(colored).html();
        assertFalse(html.contains("<svg"), "no inline SVG");
        String text = CustomerMailTemplates.confirmed(colored).text();
        assertTrue(text.contains("Your ornament\n\nCustom ornament: €60.00\nSize: Large 10 cm\nColour: Green · Matte\nName: LUNA"), "plain text keeps one line per detail: " + text);
        for (String asset : List.of("wordmark.png", "scene.png", "instagram.png", "email.png")) {
            assertTrue(html.contains("src=\"https://artwithgab.com/mail/" + asset + "\""), asset);
        }
        // Owner, 2026-12-11: no ornament picture with a face next to the name or the order line; the colour is a dot.
        assertFalse(html.contains("brand.png") || html.contains("ornament-green.png") || html.contains("peaks.png"), "old artwork is gone");
        assertTrue(html.contains("border-radius:50%;background:#2f6b3f"), "colour dot");
        var local = new CustomerMailTemplates.View(true, v.code(), v.firstName(), colored.lines(), null, v.total(), v.paid(), v.pickup(), null,
                v.paymentMethod(), v.today(), v.trackUrl(), v.contactEmail(), "");
        assertFalse(CustomerMailTemplates.confirmed(local).html().contains("<img"), "no broken images without an absolute site URL");
    }

    @Test void stallDiscountIsShownSoTheLinesAddUpToTheTotal() {
        // Two ornaments at list price 105 €, sold for 90 € at the stall (owner, 2026-11-26).
        var lines = List.of(new CustomerMailTemplates.Line("Personalisierte Kugel", List.of(new CustomerMailTemplates.Spec("Größe", "Groß 10 cm"),
                        new CustomerMailTemplates.Spec("Farbe", "Rot · Glänzend", "red")), new BigDecimal("55.00")),
                new CustomerMailTemplates.Line("Personalisierte Kugel", List.of(new CustomerMailTemplates.Spec("Größe", "Groß 10 cm"),
                        new CustomerMailTemplates.Spec("Farbe", "Grün · Matt", "green")), new BigDecimal("50.00")));
        var v = view(false, "Luna");
        var discounted = new CustomerMailTemplates.View(false, v.code(), v.firstName(), lines, null, new BigDecimal("90.00"), new BigDecimal("90.00"),
                v.pickup(), null, v.paymentMethod(), v.today(), v.trackUrl(), v.contactEmail(), v.siteUrl(), new BigDecimal("15.00"));
        var mail = CustomerMailTemplates.confirmed(discounted);
        assertTrue(mail.text().contains("Rabatt: −15,00 €"), mail.text());
        assertTrue(mail.html().contains("Rabatt"));
        assertFalse(CustomerMailTemplates.confirmed(v).html().contains("Rabatt"), "no discount row without a discount");
        assertTrue(mail.text().contains("Deine Kugeln") && mail.text().contains("Ich male deine Kugeln"), "two ornaments are plural: " + mail.text());
    }

    /**
     * Owner, 2026-12-11 (second time): Gaby writes these mails herself, so "ich/mir", never "wir/uns" and never
     * "Gaby malt ..." about herself. Checked on the whole text of every customer mail in both languages.
     */
    @Test void gabyWritesInTheFirstPersonInEveryMail() {
        var third = java.util.regex.Pattern.compile("(?i)\\b(wir|uns|unser\\w*|we|us|our\\w*)\\b|Gaby (malt|paints|hat|has|bringt|schickt)");
        for (boolean en : List.of(false, true)) {
            var v = view(en, "Luna");
            var post = new CustomerMailTemplates.Post("1.–2. Dezember 2026", "RR123456785AT", "https://www.post.at/s/sendungsdetails?snr=RR123456785AT", "Gasse 1\n1010 Wien");
            var withPost = new CustomerMailTemplates.View(en, v.code(), v.firstName(), v.lines(), new BigDecimal("6.00"), v.total(), v.paid(), null, post,
                    v.paymentMethod(), v.today(), v.trackUrl(), v.contactEmail(), v.siteUrl());
            // A delivery without a map link is the "I will bring it to you" branch of the ready mail.
            var brought = new CustomerMailTemplates.View(en, v.code(), v.firstName(), v.lines(), null, v.total(), v.paid(),
                    new CustomerMailTemplates.Pickup("So 6. Dez · 14:00–16:00", "Gasse 1\n1010 Wien", null), null,
                    v.paymentMethod(), v.today(), v.trackUrl(), v.contactEmail(), v.siteUrl());
            for (var mail : List.of(CustomerMailTemplates.confirmed(v), CustomerMailTemplates.confirmed(withPost), CustomerMailTemplates.payment(v),
                    CustomerMailTemplates.ready(v), CustomerMailTemplates.ready(brought), CustomerMailTemplates.thanks(v), CustomerMailTemplates.cancelled(v),
                    CustomerMailTemplates.shipped(withPost), CustomerMailTemplates.address(withPost),
                    CustomerMailTemplates.pickup(withPost), CustomerMailTemplates.tracking(withPost, false), CustomerMailTemplates.tracking(withPost, true),
                    CustomerMailTemplates.delivered(withPost, DELIVERY.HAND, 1), CustomerMailTemplates.delivered(withPost, DELIVERY.MAILBOX, 1),
                    CustomerMailTemplates.delivered(withPost, DELIVERY.PARCEL_BOX, 1), CustomerMailTemplates.delivered(withPost, DELIVERY.POST_OFFICE, 1),
                    CustomerMailTemplates.delivered(withPost, DELIVERY.OTHER, 1),
                    CustomerMailTemplates.waitlist(en, "https://a/c#t", "https://a/u#t", "artwithgab@gmail.com", "https://artwithgab.com"))) {
                // The HTML without its tags and addresses also covers the preheader, which the plain text does not carry.
                String shown = mail.html().replaceAll("(?s)<head>.*?</head>", " ").replaceAll("<[^>]+>", " ");
                for (String part : List.of(mail.subject(), mail.text(), shown)) {
                    var m = third.matcher(part.replaceAll("https?://\\S+", " "));
                    assertFalse(m.find(), () -> mail.subject() + " speaks in the third person or as \"we\": " + part);
                }
            }
        }
    }

    /** Owner, 2026-12-11: the heading says "Versand" and the facts follow; the carrier is not part of a label. */
    @Test void shippingBlockIsHeadedVersandWithDateAndAddressAsFacts() {
        var v = view(false, "Luna");
        var post = new CustomerMailTemplates.Post("17.–18. Dezember 2026", null, null, "Gasse 1\n1010 Wien");
        var mail = CustomerMailTemplates.confirmed(new CustomerMailTemplates.View(false, v.code(), "Luna", v.lines(), new BigDecimal("6.00"), v.total(), v.paid(), null, post,
                v.paymentMethod(), v.today(), v.trackUrl(), v.contactEmail(), v.siteUrl()));
        assertTrue(mail.text().contains("Versand\n\nZustellung voraussichtlich\n17.–18. Dezember 2026\nLieferadresse\nGasse 1\n1010 Wien"), mail.text());
        assertFalse(mail.text().contains("Österreichischen Post") || mail.text().contains("Versand per Post"), mail.text());
        assertTrue(mail.text().contains("Bestellcode AWGTEST12"), "the code sits under the greeting");
    }

    /** One type family and three sizes (24 title, 16 text, 14 secondary) plus the 12 px legal line; nothing else. */
    @Test void oneTypeFamilyAndFourSizesInEveryMail() {
        var v = view(false, "Luna");
        var post = new CustomerMailTemplates.Post("1.–2. Dezember 2026", "RR123456785AT", "https://www.post.at/s/sendungsdetails?snr=RR123456785AT", "Gasse 1\n1010 Wien");
        var withPost = new CustomerMailTemplates.View(false, v.code(), v.firstName(), v.lines(), new BigDecimal("6.00"), v.total(), v.paid(), null, post,
                v.paymentMethod(), v.today(), v.trackUrl(), v.contactEmail(), v.siteUrl(), new BigDecimal("3.00"));
        for (var mail : List.of(CustomerMailTemplates.confirmed(v), CustomerMailTemplates.confirmed(withPost), CustomerMailTemplates.payment(v),
                CustomerMailTemplates.ready(v), CustomerMailTemplates.thanks(v), CustomerMailTemplates.cancelled(v), CustomerMailTemplates.shipped(withPost),
                CustomerMailTemplates.address(withPost), CustomerMailTemplates.pickup(withPost), CustomerMailTemplates.tracking(withPost, true),
                CustomerMailTemplates.delivered(withPost, DELIVERY.OTHER, 1), CustomerMailTemplates.waitlist(false, "https://a/c#t", "https://a/u#t", "artwithgab@gmail.com", "https://artwithgab.com"),
                CustomerMailTemplates.owner(new CustomerMailTemplates.OwnerNotice("Stall sale created", "AWGTEST12", "Test Customer", null, "55,00", "27,50",
                        "Deposit", "Gasse 1, 1010 Wien", List.of("Custom ornament · Red · Shiny"), "https://artwithgab.com/staff/orders/1", "https://artwithgab.com/track/AWGTEST12", "https://artwithgab.com")))) {
            assertOneFamilyAndTheScale(mail);
        }
        // Without an absolute site URL the header falls back to text: same family, same scale.
        assertOneFamilyAndTheScale(CustomerMailTemplates.confirmed(new CustomerMailTemplates.View(false, v.code(), v.firstName(), v.lines(), null, v.total(), v.paid(),
                v.pickup(), null, v.paymentMethod(), v.today(), v.trackUrl(), v.contactEmail(), "")));
    }

    private static void assertOneFamilyAndTheScale(CustomerMailTemplates.Rendered mail) {
        String html = mail.html();
        var sizes = java.util.regex.Pattern.compile("font-size\\s*:\\s*([^;\"]+)").matcher(html);
        int found = 0;
        while (sizes.find()) {
            found++;
            // 0 is the spacer row, which shows no text.
            assertTrue(List.of("24px", "16px", "14px", "12px", "0").contains(sizes.group(1).trim()), mail.subject() + " uses " + sizes.group(0));
        }
        assertTrue(found > 3, "sizes are declared inline: " + mail.subject());
        var families = java.util.regex.Pattern.compile("font-family\\s*:\\s*([^;\"]+)").matcher(html);
        java.util.Set<String> used = new java.util.HashSet<>();
        while (families.find()) used.add(families.group(1).trim());
        assertEquals(1, used.size(), mail.subject() + " uses " + used);
        assertFalse(html.contains("Baloo") || html.contains("text-transform:uppercase") || html.contains("font-weight:600"), mail.subject());
    }

    /** Gemini review, 2026-12-11: with two ornaments every sentence about them is plural, not only the block heading. */
    @Test void severalOrnamentsArePluralInEveryMail() {
        var lines = List.of(new CustomerMailTemplates.Line("Personalisierte Kugel", List.of(), new BigDecimal("55.00")),
                new CustomerMailTemplates.Line("Personalisierte Kugel", List.of(), new BigDecimal("50.00")));
        for (boolean en : List.of(false, true)) {
            var v = view(en, "Luna");
            var post = new CustomerMailTemplates.Post("1.–2. Dezember 2026", null, null, "Gasse 1\n1010 Wien");
            var two = new CustomerMailTemplates.View(en, v.code(), "Luna", lines, null, v.total(), v.total(), v.pickup(), null, v.paymentMethod(), v.today(), v.trackUrl(), v.contactEmail(), v.siteUrl());
            var twoByPost = new CustomerMailTemplates.View(en, v.code(), "Luna", lines, null, v.total(), v.total(), null, post, v.paymentMethod(), v.today(), v.trackUrl(), v.contactEmail(), v.siteUrl());
            var singular = java.util.regex.Pattern.compile(en ? "(?i)your ornament\\b|\\bit hangs|pick it up" : "(?i)deine Kugel\\b|deiner Kugel\\b|hängt\\b");
            for (var mail : List.of(CustomerMailTemplates.confirmed(two), CustomerMailTemplates.ready(two), CustomerMailTemplates.thanks(two), CustomerMailTemplates.shipped(twoByPost),
                    CustomerMailTemplates.address(twoByPost), CustomerMailTemplates.delivered(twoByPost, DELIVERY.HAND, 2), CustomerMailTemplates.delivered(twoByPost, DELIVERY.MAILBOX, 2))) {
                String shown = mail.subject() + "\n" + mail.html().replaceAll("(?s)<head>.*?</head>", " ").replaceAll("<[^>]+>", " ");
                assertFalse(singular.matcher(shown).find(), () -> "singular for two ornaments in \"" + mail.subject() + "\": " + mail.text());
            }
        }
        assertEquals("Deine Kugeln sind fertig · Abholung So 6. Dez · ab 14:00", CustomerMailTemplates.ready(new CustomerMailTemplates.View(false, "AWGTEST12", "Luna", lines, null,
                new BigDecimal("105.00"), new BigDecimal("105.00"), view(false, "Luna").pickup(), null, "CASH", "22.11.2026", "https://artwithgab.com/track/AWGTEST12", "artwithgab@gmail.com", "https://artwithgab.com")).subject());
    }

    /** A finished ornament from the stall is not painted from photos: the confirmation does not claim it. */
    @Test void onlyOrnamentsPaintedToOrderArePaintedFromPhotos() {
        var v = view(false, "Luna");
        var finished = new CustomerMailTemplates.Line("Fertige Kugel 12", List.of(), new BigDecimal("30.00"), false);
        var custom = v.lines().getFirst();
        java.util.function.Function<List<CustomerMailTemplates.Line>, String> text = lines -> CustomerMailTemplates.confirmed(new CustomerMailTemplates.View(false, v.code(), "Luna", lines, null,
                v.total(), v.paid(), v.pickup(), null, v.paymentMethod(), v.today(), v.trackUrl(), v.contactEmail(), v.siteUrl())).text();
        assertFalse(text.apply(List.of(finished)).contains("Fotos"), "finished only");
        assertTrue(text.apply(List.of(finished)).contains("Hier ist alles auf einen Blick."));
        assertTrue(text.apply(List.of(finished, custom)).contains("Ich male deine Kugel nach deinen Fotos."), "one of the two is painted to order");
        assertTrue(text.apply(List.of(custom, custom)).contains("Ich male deine Kugeln nach deinen Fotos."));
    }

    /** A fact that is not known yet (no arrival range, no address) adds no row: never a label over nothing. */
    @Test void unknownFactsAreLeftOut() {
        var v = view(false, "Luna");
        var mail = CustomerMailTemplates.confirmed(new CustomerMailTemplates.View(false, v.code(), "Luna", v.lines(), new BigDecimal("6.00"), v.total(), v.paid(), null,
                new CustomerMailTemplates.Post(null, null, null, null), v.paymentMethod(), v.today(), v.trackUrl(), v.contactEmail(), v.siteUrl()));
        assertFalse(mail.text().contains("Zustellung voraussichtlich") || mail.text().contains("Lieferadresse") || mail.text().contains("null"), mail.text());
    }

    @Test void everyTemplateEscapesCustomerTextAndShowsBothContacts() {
        var v = view(false, "<script>alert(1)</script>");
        var post = new CustomerMailTemplates.Post("1.–2. Dezember 2026", "RR123456785AT", "https://www.post.at/s/sendungsdetails?snr=RR123456785AT", "<b>Gasse</b> 1\n1010 Wien");
        var withPost = new CustomerMailTemplates.View(false, v.code(), v.firstName(), v.lines(), new BigDecimal("5.00"), v.total(), v.paid(), null, post,
                v.paymentMethod(), v.today(), v.trackUrl(), v.contactEmail(), v.siteUrl());
        for (var mail : List.of(CustomerMailTemplates.confirmed(v), CustomerMailTemplates.payment(v), CustomerMailTemplates.ready(v),
                CustomerMailTemplates.thanks(v), CustomerMailTemplates.cancelled(v), CustomerMailTemplates.shipped(withPost),
                CustomerMailTemplates.address(withPost), CustomerMailTemplates.pickup(withPost), CustomerMailTemplates.tracking(withPost, true),
                CustomerMailTemplates.delivered(withPost, DELIVERY.OTHER, 1), CustomerMailTemplates.waitlist(false, "https://a/c#t", "https://a/u#t", "artwithgab@gmail.com", "https://artwithgab.com"))) {
            assertFalse(mail.html().contains("<script>") || mail.html().contains("<b>Gasse</b>"), mail.subject());
            assertTrue(mail.html().contains("@art_withgab_") && mail.html().contains("artwithgab@gmail.com"), mail.subject());
            assertTrue(mail.text().contains("@art_withgab_") && mail.text().contains("artwithgab@gmail.com"), mail.subject());
            assertFalse(mail.subject().startsWith("ArtWithGab:"), "customer subjects are not the owner's: " + mail.subject());
        }
    }

    @Test void moneyAndLanguageFollowTheCustomer() {
        var de = CustomerMailTemplates.confirmed(view(false, "Luna"));
        assertEquals("Deine Bestellung AWGTEST12 ist bestätigt", de.subject());
        assertTrue(de.text().contains("27,50 €") && de.text().contains("Danke, Luna!") && de.text().contains("bei Abholung"));
        var en = CustomerMailTemplates.confirmed(view(true, ""));
        assertEquals("Your order AWGTEST12 is confirmed", en.subject());
        assertTrue(en.text().contains("€27.50") && en.text().contains("Thank you!"));
        assertFalse(en.text().contains("Bestellung"));
    }

    @Test void readyMailSaysWhereWhenAndWhatIsLeftToPay() {
        var ready = CustomerMailTemplates.ready(view(false, "Luna"));
        assertEquals("Deine Kugel ist fertig · Abholung So 6. Dez · ab 14:00", ready.subject());
        assertTrue(ready.text().contains("Christkindlmarkt, Stand 12") && ready.text().contains("27,50 €") && ready.html().contains("google.com/maps"));
    }

    @Test void shippedMailWorksWithoutATrackingNumber() {
        var post = new CustomerMailTemplates.Post("1.–2. Dezember 2026", null, null, "Gasse 1\n1010 Wien");
        var v = view(false, "Luna");
        var mail = CustomerMailTemplates.shipped(new CustomerMailTemplates.View(false, v.code(), "Luna", v.lines(), null, v.total(), v.total(), null, post,
                null, v.today(), v.trackUrl(), v.contactEmail(), v.siteUrl()));
        assertFalse(mail.text().contains("Sendungsnummer") || mail.text().contains("post.at"));
        assertTrue(mail.text().contains("1.–2. Dezember 2026"));
    }

    @Test void germanDayLabels() {
        assertEquals("So 6. Dez", CustomerMailComposer.day(LocalDate.of(2026, 12, 6), false));
        assertEquals("Sun 6 Dec", CustomerMailComposer.day(LocalDate.of(2026, 12, 6), true));
    }

    /** Owner, 2026-12-18: the parcel e-mails fed by post.at say only what post.at says. */
    @Test void parcelMailsCarryTheNumberAndPromiseNothingThePostDidNotSay() {
        for (boolean en : List.of(false, true)) {
            var v = view(en, "Luna");
            var post = new CustomerMailTemplates.Post("17.–18. Dezember 2026", "1801213003469580111800", "https://www.post.at/s/sendungsdetails?snr=1801213003469580111800", "Gasse 1\n1180 Wien");
            var parcel = new CustomerMailTemplates.View(en, v.code(), v.firstName(), v.lines(), null, v.total(), v.total(), null, post,
                    v.paymentMethod(), v.today(), v.trackUrl(), v.contactEmail(), v.siteUrl());
            var pickup = CustomerMailTemplates.pickup(parcel);
            assertEquals((en ? "Your parcel is ready for pickup at Austrian Post · " : "Dein Paket liegt bei der Post zur Abholung bereit · ") + "AWGTEST12", pickup.subject());
            assertTrue(pickup.html().contains("snr=1801213003469580111800") && pickup.text().contains("1801213003469580111800"));
            assertTrue(pickup.text().contains(en ? "Shipping" : "Versand"), "the card sits under its heading");
            // Neither why it is there nor where: post.at's public answer says neither. And no address: the parcel is not there.
            assertFalse(pickup.text().contains("Briefkasten") || pickup.text().contains("letterbox") || pickup.text().contains("PLZ") || pickup.html().contains("1180 Wien"), pickup.text());

            for (boolean corrected : List.of(false, true)) {
                var tracking = CustomerMailTemplates.tracking(parcel, corrected);
                assertTrue(tracking.subject().startsWith(corrected ? (en ? "New tracking number" : "Neue Sendungsnummer") : (en ? "Tracking number for your parcel" : "Sendungsnummer für dein Paket")));
                assertTrue(tracking.text().contains("1801213003469580111800") && tracking.html().contains("snr=1801213003469580111800"));
                assertEquals(corrected, tracking.text().contains(en ? "was wrong" : "war falsch"));
                // The estimate travelled in "on its way" and may have passed by now.
                assertFalse(tracking.text().contains("Dezember") || tracking.text().contains("null"), tracking.text());
            }

            // Owner, 2026-12-19: it says delivered and how, never "if you cannot find it".
            var how = java.util.Map.of(
                    DELIVERY.HAND, en ? "handed your parcel to you" : "hat dir dein Paket übergeben",
                    DELIVERY.MAILBOX, en ? "in your letterbox" : "in deinen Briefkasten",
                    DELIVERY.PARCEL_BOX, en ? "in your parcel box" : "in deine Empfangsbox",
                    DELIVERY.POST_OFFICE, en ? "You collected your parcel at Austrian Post" : "Du hast dein Paket bei der Post abgeholt",
                    DELIVERY.OTHER, en ? "Austrian Post delivered your parcel" : "Die Post hat dein Paket zugestellt");
            for (var entry : how.entrySet()) {
                var mail = CustomerMailTemplates.delivered(parcel, entry.getKey(), 1);
                assertEquals((en ? "Your parcel was delivered · " : "Dein Paket wurde zugestellt · ") + "AWGTEST12", mail.subject());
                assertTrue(mail.text().contains(entry.getValue()), mail.text());
                assertFalse(mail.text().contains(en ? "not with you" : "nicht bei dir") || mail.text().contains("null"), mail.text());
                assertTrue(mail.html().contains(CustomerMailTemplates.INSTAGRAM_URL) && mail.text().contains(CustomerMailTemplates.INSTAGRAM_HANDLE));
                assertTrue(mail.html().contains("/track/AWGTEST12"));
            }
            // The parcel's ornaments decide the plural, not the order's lines (the rest may wait at the stall).
            assertTrue(CustomerMailTemplates.delivered(parcel, DELIVERY.HAND, 2).text().contains(en ? "how you like them" : "wie sie dir gefallen"));
        }
    }
}
