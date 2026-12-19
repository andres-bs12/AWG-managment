package com.artwithgab.awg_tracking.service.mail;

import org.springframework.web.util.HtmlUtils;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.text.NumberFormat;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Customer e-mails: one HTML template per event, in the style of the public site (sky header with the winter scene,
 * warm surface, green button) with a plain-text alternative. Layout uses tables and inline styles because Gmail and
 * Outlook ignore modern CSS. Every value from the order is escaped here; callers pass raw text.
 *
 * Look approved by the owner on 2026-12-11 (it replaces the one of 2026-11-22): one type family in three sizes
 * (24 title, 16 text, 14 secondary; the legal line is 12), every block under its own heading ("Deine Kugel",
 * "Versand", "Zahlung"), ornament details as labelled rows, the colour as a dot like on Track, and Gaby writing in
 * the first person ("Ich male", "Schreib mir"), never about herself in the third. Every customer mail is signed by her.
 */
public final class CustomerMailTemplates {
    public static final String INSTAGRAM_HANDLE = "@art_withgab_";
    public static final String INSTAGRAM_URL = "https://www.instagram.com/art_withgab_";

    private static final String SKY_TOP = "#1f7fd0";
    private static final String SKY_LOW = "#84cdee";
    private static final String PAGE = "#eef4f8";
    private static final String SURFACE = "#fffdf9";
    private static final String RAISED = "#ffffff";
    private static final String INK = "#152033";
    private static final String MUTED = "#5c6b80";
    private static final String BORDER = "#e3e7e4";
    private static final String GREEN = "#1f7a4d";
    private static final String CART = "#eef4f8";
    private static final String CART_INK = "#243352";
    private static final String CART_RULE = "#d5dee6";
    private static final String BODY = "'Source Sans 3','Segoe UI',Helvetica,Arial,sans-serif";

    private CustomerMailTemplates() {}

    public record Rendered(String subject, String text, String html) {}

    /**
     * One labelled detail of an ornament ("Größe" · "Groß 10 cm"). {@code dot} is the ornament colour key
     * ("red", "green", ...) drawn as a dot before the value, or null for none.
     */
    public record Spec(String label, String value, String dot) {
        public Spec(String label, String value) { this(label, value, null); }
    }

    /**
     * One line of the order: title ("Personalisierte Kugel"), its details, the item price and whether it is painted
     * to order (a finished ornament from the stall is not, so no mail says it is painted from the customer's photos).
     */
    public record Line(String title, List<Spec> specs, BigDecimal price, boolean custom) {
        public Line(String title, List<Spec> specs, BigDecimal price) { this(title, specs, price, true); }
    }

    /** Pickup at a market stall (or a legacy Vienna delivery when {@code mapsUrl} is null). */
    public record Pickup(String when, String place, String mapsUrl) {}

    /** shipsFrom ("ab März 2027"): a pre-order that has not left yet; it replaces the arrival dates. */
    public record Post(String arrival, String trackingNumber, String trackingUrl, String address, String shipsFrom) {
        public Post(String arrival, String trackingNumber, String trackingUrl, String address) {
            this(arrival, trackingNumber, trackingUrl, address, null);
        }
    }

    /** The "when" line of a parcel: the shipping month for a pre-order, otherwise the estimated arrival. */
    private static String whenLabel(Post p, boolean en) {
        return p.shipsFrom() != null ? (en ? "Shipping" : "Versand") : (en ? "Estimated delivery" : "Zustellung voraussichtlich");
    }

    private static String whenValue(Post p) {
        return p.shipsFrom() != null ? p.shipsFrom() : p.arrival();
    }

    /** Everything a template may show. Optional parts are null. */
    public record View(boolean en, String code, String firstName, List<Line> lines, BigDecimal shippingFee,
                       BigDecimal total, BigDecimal paid, Pickup pickup, Post post, String paymentMethod,
                       String today, String trackUrl, String contactEmail, String siteUrl, BigDecimal discount) {
        /** Without a stall discount. */
        public View(boolean en, String code, String firstName, List<Line> lines, BigDecimal shippingFee,
                    BigDecimal total, BigDecimal paid, Pickup pickup, Post post, String paymentMethod,
                    String today, String trackUrl, String contactEmail, String siteUrl) {
            this(en, code, firstName, lines, shippingFee, total, paid, pickup, post, paymentMethod, today, trackUrl, contactEmail, siteUrl, null);
        }
        BigDecimal balance() { return total.subtract(paid).max(BigDecimal.ZERO); }
        /** More than one ornament in the order: titles and sentences speak of "Kugeln". */
        boolean many() { return lines.size() > 1; }
    }

    // ─── Templates ──────────────────────────────────────────────────────────

    public static Rendered confirmed(View v) {
        boolean en = v.en();
        String name = v.firstName();
        String subject = en ? "Your order " + v.code() + " is confirmed" : "Deine Bestellung " + v.code() + " ist bestätigt";
        String pre = v.post() != null
                ? whenLabel(v.post(), en) + " " + whenValue(v.post())
                : v.pickup() != null ? (en ? "Pickup " : "Abholung ") + v.pickup().when() + balanceTeaser(v) : balanceTeaser(v).replaceFirst("^ · ", "");
        Mail m = new Mail(en);
        m.title(name.isEmpty() ? (en ? "Thank you!" : "Danke!") : (en ? "Thank you, " : "Danke, ") + name + "!");
        long painted = v.lines().stream().filter(Line::custom).count();
        String glance = en ? "Here is everything at a glance." : "Hier ist alles auf einen Blick.";
        // Only what is painted to order is painted from photos; a finished ornament from the stall already exists.
        m.text(painted == 0 ? glance : (en ? "I paint your " + (painted > 1 ? "ornaments" : "ornament") + " from your photos. "
                : "Ich male deine " + (painted > 1 ? "Kugeln" : "Kugel") + " nach deinen Fotos. ") + glance);
        m.code(v);
        m.lines(v);
        deliveryFacts(m, v);
        m.money(v, v.pickup() != null && v.balance().signum() > 0 ? (en ? "at pickup" : "bei Abholung") : null);
        confirmation(m, v);
        m.button(en ? "View order" : "Bestellung ansehen", v.trackUrl());
        m.sign();
        return m.render(subject, pre, v);
    }

    public static Rendered payment(View v) {
        boolean en = v.en();
        String amount = money(v.paid(), en);
        String subject = (en ? "Payment received · " : "Zahlung erhalten · ") + v.code();
        String pre = amount + (en ? " received" : " erhalten") + (v.balance().signum() == 0
                ? (en ? " · nothing left to pay" : " · nichts mehr offen")
                : (en ? " · balance " : " · offen ") + money(v.balance(), en));
        Mail m = new Mail(en);
        m.title(en ? "Payment received" : "Zahlung erhalten");
        m.text(en ? "I have received " + amount + method(v) + " for your order so far."
                : "Für deine Bestellung habe ich bisher " + amount + method(v) + " erhalten.");
        m.code(v);
        m.money(v, v.balance().signum() > 0 && v.pickup() != null ? (en ? "at pickup" : "bei Abholung") : null);
        confirmation(m, v);
        m.button(en ? "View order" : "Bestellung ansehen", v.trackUrl());
        m.sign();
        return m.render(subject, pre, v);
    }

    public static Rendered ready(View v) {
        boolean en = v.en();
        Pickup p = v.pickup();
        boolean many = v.many();
        String subject = (en ? (many ? "Your ornaments are ready" : "Your ornament is ready") : (many ? "Deine Kugeln sind fertig" : "Deine Kugel ist fertig")) + (p == null ? " · " + v.code()
                : (en ? " · pickup " : " · Abholung ") + p.when());
        String pre = (p == null ? v.code() : p.place() + " · " + p.when()) + balanceTeaser(v);
        Mail m = new Mail(en);
        m.title(en ? (many ? "Your ornaments are ready!" : "Your ornament is ready!") : (many ? "Deine Kugeln sind fertig!" : "Deine Kugel ist fertig!"));
        if (p != null) {
            // German "sie" is the same for one and for several.
            String it = many ? "them" : "it";
            m.text(p.mapsUrl() == null ? (en ? "I will bring " + it + " to you as planned." : "Ich bringe sie dir wie vereinbart.")
                    : (en ? "You can pick " + it + " up at the stall." : "Du kannst sie am Stand abholen."));
        }
        m.code(v);
        if (p != null) {
            m.section(p.mapsUrl() == null ? (en ? "Delivery" : "Lieferung") : (en ? "Pickup" : "Abholung"));
            m.card(fact(en ? "When" : "Wann", p.when(), null) + fact(en ? "Where" : "Wo", p.place(), null));
        }
        m.money(v, v.balance().signum() > 0 ? (en ? "cash or card" : "bar oder mit Karte") : null);
        if (p != null && p.mapsUrl() != null) m.buttons(en ? "Directions in Google Maps" : "Route in Google Maps", p.mapsUrl(),
                en ? "View order" : "Bestellung ansehen", v.trackUrl());
        else m.button(en ? "View order" : "Bestellung ansehen", v.trackUrl());
        m.sign();
        return m.render(subject, pre, v);
    }

    public static Rendered shipped(View v) {
        boolean en = v.en();
        Post p = v.post();
        String subject = (en ? "Your order is on its way · " : "Deine Bestellung ist unterwegs · ") + v.code();
        String pre = (en ? "Estimated delivery " : "Zustellung voraussichtlich ") + p.arrival();
        Mail m = new Mail(en);
        m.title(en ? (v.many() ? "Your ornaments are on their way" : "Your ornament is on its way") : (v.many() ? "Deine Kugeln sind unterwegs" : "Deine Kugel ist unterwegs"));
        m.text(en ? "I handed your parcel to Austrian Post." : "Ich habe dein Paket der Österreichischen Post übergeben.");
        m.code(v);
        m.section(en ? "Shipping" : "Versand");
        m.card(fact(en ? "Estimated delivery" : "Zustellung voraussichtlich", p.arrival(), null)
                + fact(en ? "Tracking number" : "Sendungsnummer", p.trackingNumber(), null)
                + plainFact(en ? "Delivery address" : "Lieferadresse", p.address()));
        // The rest may be collected in the same step as the hand-off, so the parcel mail also confirms the payment.
        if (v.paid().signum() > 0) { m.money(v, null); confirmation(m, v); }
        if (p.trackingUrl() != null) m.buttons(en ? "Track parcel" : "Sendung verfolgen", p.trackingUrl(), en ? "View order" : "Bestellung ansehen", v.trackUrl());
        else m.button(en ? "View order" : "Bestellung ansehen", v.trackUrl());
        m.sign();
        return m.render(subject, pre, v);
    }

    /**
     * post.at: the parcel waits for pickup at a Post branch. Says only what post.at says: not why it is there, and
     * not where (Post tells the recipient by its own notice, e-mail or app).
     */
    public static Rendered pickup(View v) {
        boolean en = v.en();
        Post p = v.post();
        String subject = (en ? "Your parcel is ready for pickup at Austrian Post · " : "Dein Paket liegt bei der Post zur Abholung bereit · ") + v.code();
        String pre = en ? "If nobody collects it, it comes back to me." : "Wird es nicht abgeholt, geht es an mich zurück.";
        Mail m = new Mail(en);
        m.title(en ? "Your parcel is waiting at Austrian Post" : "Dein Paket wartet bei der Post");
        m.text(en ? "Austrian Post has it ready for pickup. Their notice says where. If nobody collects it, it comes back to me."
                : "Es liegt bei der Post zur Abholung bereit. Wo, steht auf der Benachrichtigung der Post. Wird es nicht abgeholt, geht es an mich zurück.");
        m.code(v);
        m.section(en ? "Shipping" : "Versand");
        m.card(fact(en ? "Tracking number" : "Sendungsnummer", p.trackingNumber(), null));
        if (p.trackingUrl() != null) m.buttons(en ? "Track parcel" : "Sendung verfolgen", p.trackingUrl(), en ? "View order" : "Bestellung ansehen", v.trackUrl());
        else m.button(en ? "View order" : "Bestellung ansehen", v.trackUrl());
        m.sign();
        return m.render(subject, pre, v);
    }

    /**
     * The tracking number the customer does not have yet: saved after "on its way" went out, or {@code corrected}
     * because the one they were told was wrong.
     */
    public static Rendered tracking(View v, boolean corrected) {
        boolean en = v.en();
        Post p = v.post();
        String subject = (corrected ? (en ? "New tracking number for your parcel · " : "Neue Sendungsnummer für dein Paket · ")
                : (en ? "Tracking number for your parcel · " : "Sendungsnummer für dein Paket · ")) + v.code();
        String pre = (en ? "Tracking number " : "Sendungsnummer ") + p.trackingNumber();
        Mail m = new Mail(en);
        m.title(corrected ? (en ? "Your new tracking number" : "Deine neue Sendungsnummer") : (en ? "Your tracking number" : "Deine Sendungsnummer"));
        if (corrected) {
            m.text(en ? "The tracking number in my last e-mail was wrong. This is the right one."
                    : "Die Sendungsnummer in meiner letzten E-Mail war falsch. Das ist die richtige.");
        }
        m.code(v);
        m.section(en ? "Shipping" : "Versand");
        m.card(fact(en ? "Tracking number" : "Sendungsnummer", p.trackingNumber(), null));
        if (p.trackingUrl() != null) m.buttons(en ? "Track parcel" : "Sendung verfolgen", p.trackingUrl(), en ? "View order" : "Bestellung ansehen", v.trackUrl());
        else m.button(en ? "View order" : "Bestellung ansehen", v.trackUrl());
        m.sign();
        return m.render(subject, pre, v);
    }

    /**
     * The one e-mail after delivery (owner, 2026-12-18 and 19): it was delivered and how (in hand, in the letterbox,
     * collected at the Post), how do you like it, follow and tag me. {@code ornaments} counts the parcel, not the
     * order. Replies reach the shop (Reply-To).
     */
    public static Rendered delivered(View v, com.artwithgab.awg_tracking.service.PostTrackingService.Delivery how, int ornaments) {
        boolean en = v.en();
        boolean many = ornaments > 1;
        boolean byHand = how == com.artwithgab.awg_tracking.service.PostTrackingService.Delivery.BY_HAND;
        // By hand (owner, 2026-12-19): no Post in it, only the thanks.
        String subject = byHand ? (en ? "Thank you for your order · " : "Danke für deine Bestellung · ") + v.code()
                : (en ? "Your parcel was delivered · " : "Dein Paket wurde zugestellt · ") + v.code();
        String pre = en ? (many ? "Tell me how you like your ornaments." : "Tell me how you like your ornament.")
                : (many ? "Schreib mir, wie dir deine Kugeln gefallen." : "Schreib mir, wie dir deine Kugel gefällt.");
        Mail m = new Mail(en);
        m.title(en ? (many ? "How do you like your ornaments?" : "How do you like your ornament?") : (many ? "Wie gefallen dir deine Kugeln?" : "Wie gefällt dir deine Kugel?"));
        String arrived = switch (how) {
            case HAND -> en ? "Austrian Post handed your parcel to you." : "Die Post hat dir dein Paket übergeben.";
            case MAILBOX -> en ? "Austrian Post left your parcel in your letterbox." : "Die Post hat dein Paket in deinen Briefkasten gelegt.";
            case PARCEL_BOX -> en ? "Austrian Post left your parcel in your parcel box." : "Die Post hat dein Paket in deine Empfangsbox gelegt.";
            case POST_OFFICE -> en ? "You collected your parcel at Austrian Post." : "Du hast dein Paket bei der Post abgeholt.";
            case OTHER -> en ? "Austrian Post delivered your parcel." : "Die Post hat dein Paket zugestellt.";
            case BY_HAND -> en ? "Thank you for your order." : "Danke für deine Bestellung.";
        };
        m.text(arrived + (en ? " Just reply to this e-mail and tell me " + (many ? "how you like them." : "how you like it.")
                : " Antworte einfach auf diese E-Mail und schreib mir, " + (many ? "wie sie dir gefallen." : "wie sie dir gefällt.")));
        m.text(en ? "Follow me on Instagram at " + INSTAGRAM_HANDLE + " and tag me in your photo once " + (many ? "they hang" : "it hangs") + " on the tree."
                : "Folge mir auf Instagram unter " + INSTAGRAM_HANDLE + " und markiere mich auf deinem Foto, wenn " + (many ? "sie am Baum hängen." : "sie am Baum hängt."));
        // By hand there was no "on its way" e-mail: this one confirms the payment, as every handover e-mail does.
        if (byHand && v.paid().signum() > 0) { m.money(v, null); confirmation(m, v); }
        m.code(v);
        m.buttons(en ? "Follow on Instagram" : "Auf Instagram folgen", INSTAGRAM_URL, en ? "View order" : "Bestellung ansehen", v.trackUrl());
        m.sign();
        return m.render(subject, pre, v);
    }

    public static Rendered thanks(View v) {
        boolean en = v.en();
        String name = v.firstName();
        String subject = en ? "Thank you for your visit" + (name.isEmpty() ? "" : ", " + name)
                : "Danke für deinen Besuch" + (name.isEmpty() ? "" : ", " + name);
        boolean many = v.many();
        String pre = (en ? (many ? "Your ornaments are with you · " : "Your ornament is with you · ") : (many ? "Deine Kugeln sind bei dir · " : "Deine Kugel ist bei dir · "))
                + money(v.paid(), en) + (en ? " paid" : " bezahlt");
        Mail m = new Mail(en);
        m.title(en ? (many ? "Enjoy your ornaments!" : "Enjoy your ornament!") : (many ? "Viel Freude mit deinen Kugeln!" : "Viel Freude mit deiner Kugel!"));
        m.text(en ? (many ? "Once they hang on the tree, show me on Instagram at " : "Once it hangs on the tree, show me on Instagram at ") + INSTAGRAM_HANDLE + "."
                : (many ? "Wenn sie am Baum hängen, zeig sie mir gern auf Instagram unter " : "Wenn sie am Baum hängt, zeig sie mir gern auf Instagram unter ") + INSTAGRAM_HANDLE + ".");
        m.code(v);
        m.lines(v);
        m.money(v, null);
        confirmation(m, v);
        m.sign();
        return m.render(subject, pre, v);
    }

    public static Rendered address(View v) {
        boolean en = v.en();
        Post p = v.post();
        String address = p == null ? "" : p.address();
        String subject = (en ? "New delivery address saved · " : "Neue Lieferadresse gespeichert · ") + v.code();
        Mail m = new Mail(en);
        m.title(en ? "New delivery address saved" : "Neue Lieferadresse gespeichert");
        m.code(v);
        m.section(en ? "Shipping" : "Versand");
        m.card(fact(en ? "I will send your parcel to" : "Ich schicke dein Paket an", address, null)
                + (p == null || whenValue(p) == null ? "" : fact(whenLabel(p, en), whenValue(p), null)));
        m.text(en ? "Something wrong? Just reply to this e-mail." : "Stimmt etwas nicht? Antworte einfach auf diese E-Mail.");
        m.button(en ? "View order" : "Bestellung ansehen", v.trackUrl());
        m.sign();
        return m.render(subject, address.replace("\n", ", "), v);
    }

    public static Rendered cancelled(View v) {
        boolean en = v.en();
        String subject = en ? "Your order " + v.code() + " was cancelled" : "Deine Bestellung " + v.code() + " wurde storniert";
        String pre = (en ? "Paid so far " : "Bisher bezahlt ") + money(v.paid(), en);
        Mail m = new Mail(en);
        m.title(en ? "Order cancelled" : "Bestellung storniert");
        m.text(en ? "I cancelled your order " + v.code() + "." : "Ich habe deine Bestellung " + v.code() + " storniert.");
        m.lines(v);
        m.section(en ? "Payment" : "Zahlung");
        m.cart(row(en ? "Paid so far" : "Bisher bezahlt", money(v.paid(), en), false, false));
        if (v.paid().signum() > 0) m.gap();
        if (v.paid().signum() > 0) m.muted(en ? "I will contact you about the refund." : "Wegen der Rückzahlung melde ich mich direkt bei dir.");
        m.sign();
        return m.render(subject, pre, v);
    }

    public static Rendered waitlist(boolean en, String confirmUrl, String leaveUrl, String contactEmail, String siteUrl) {
        String subject = en ? "Please confirm your e-mail address" : "Bitte bestätige deine E-Mail-Adresse";
        String pre = en ? "One click and I will tell you when orders open again."
                : "Ein Klick, dann sage ich dir Bescheid, sobald Bestellungen wieder möglich sind.";
        Mail m = new Mail(en);
        m.title(en ? "Almost there" : "Fast geschafft");
        m.text(en ? "You asked to hear when you can order a hand-painted ornament from your photo again. Please confirm your address."
                : "Du möchtest erfahren, sobald du wieder eine handbemalte Kugel nach deinem Foto bestellen kannst. Bitte bestätige dafür deine Adresse.");
        m.button(en ? "Confirm e-mail" : "E-Mail bestätigen", confirmUrl);
        m.sign();
        m.mutedLink(en ? "Not you? Ignore this e-mail. I delete unconfirmed addresses after seven days."
                        : "Warst du das nicht? Dann ignoriere diese E-Mail. Unbestätigte Adressen lösche ich nach sieben Tagen.",
                en ? "Unsubscribe" : "Abmelden", leaveUrl);
        return m.render(subject, pre, contactEmail, siteUrl);
    }

    /** What the owner notice shows; optional parts are null. */
    public record OwnerNotice(String title, String code, String customerName, String customerEmail, String total, String paid,
                              String paymentState, String address, List<String> items, String staffUrl, String trackUrl, String siteUrl) {}

    /** Notice to the owner (English, the staff language) with the same look as the customer mails. */
    public static Rendered owner(OwnerNotice n) {
        String subject = "ArtWithGab: " + n.title() + " - " + n.code();
        Mail m = new Mail(true);
        m.owner = true;
        m.title(n.title());
        m.text("Order " + n.code() + (n.customerName() == null || n.customerName().isBlank() ? "" : " · " + n.customerName()));
        String facts = fact("Customer", blank(n.customerName(), "Not given yet"), blank(n.customerEmail(), "No e-mail yet"))
                + fact("Payment", n.paymentState(), "Total " + n.total() + " EUR · paid " + n.paid() + " EUR");
        if (n.address() != null && !n.address().isBlank() && !"Not provided".equals(n.address())) facts += fact("Delivery address", n.address(), null);
        m.card(facts);
        if (n.items() != null && !n.items().isEmpty()) {
            StringBuilder rows = new StringBuilder();
            for (String item : n.items()) {
                rows.append("<tr><td style=\"padding:3px 0;color:").append(INK).append(";\">").append(esc(item)).append("</td></tr>");
            }
            m.card(rows.toString());
        }
        if (n.staffUrl() != null) m.buttons("Open in staff", n.staffUrl(), "Customer view", n.trackUrl());
        else m.button("Customer view", n.trackUrl());
        return m.render(subject, n.title() + " · " + n.code(), null, n.siteUrl());
    }

    private static String blank(String value, String fallback) { return value == null || value.isBlank() ? fallback : value; }

    // ─── Shared blocks ──────────────────────────────────────────────────────

    /** Each way the order reaches the customer under its own heading: the label names the fact, never the carrier. */
    private static void deliveryFacts(Mail m, View v) {
        boolean en = v.en();
        if (v.pickup() != null) {
            Pickup p = v.pickup();
            boolean stall = p.mapsUrl() != null;
            m.section(stall ? (en ? "Pickup" : "Abholung") : (en ? "Delivery" : "Lieferung"));
            m.card(fact(en ? "When" : "Wann", p.when(), null)
                    + fact(en ? "Where" : "Wo", p.place(), null, stall ? (en ? "Open in Google Maps" : "In Google Maps öffnen") : null, p.mapsUrl()));
        }
        if (v.post() != null) {
            Post p = v.post();
            m.section(en ? "Shipping" : "Versand");
            m.card(fact(whenLabel(p, en), whenValue(p), null)
                    + plainFact(en ? "Delivery address" : "Lieferadresse", p.address()));
        }
    }

    private static void confirmation(Mail m, View v) {
        if (v.paid().signum() > 0) {
            m.muted((v.en() ? "Payment confirmation of " : "Zahlungsbestätigung vom ") + v.today());
        }
    }

    private static String balanceTeaser(View v) {
        if (v.balance().signum() == 0) return v.paid().signum() > 0 ? (v.en() ? " · paid" : " · bezahlt") : "";
        return (v.en() ? " · balance " : " · offen ") + money(v.balance(), v.en());
    }

    private static String method(View v) {
        if (v.paymentMethod() == null) return "";
        return switch (v.paymentMethod()) {
            case "CASH" -> v.en() ? " in cash" : " in bar";
            case "CARD" -> v.en() ? " by card" : " mit Karte";
            case "STRIPE" -> v.en() ? " online" : " online";
            default -> "";
        };
    }

    public static String money(BigDecimal value, boolean en) {
        NumberFormat format = NumberFormat.getNumberInstance(en ? Locale.UK : Locale.GERMANY);
        format.setMinimumFractionDigits(2);
        format.setMaximumFractionDigits(2);
        String amount = format.format((value == null ? BigDecimal.ZERO : value).setScale(2, RoundingMode.HALF_UP));
        return en ? "€" + amount : amount + " €";
    }

    private static String esc(String value) { return value == null ? "" : HtmlUtils.htmlEscape(value, "UTF-8"); }

    private static String fact(String label, String value, String extra) { return fact(label, value, extra, null, null); }

    private static String fact(String label, String value, String extra, String linkLabel, String linkUrl) { return fact(label, value, extra, linkLabel, linkUrl, true); }

    /** A fact whose value is running text (an address): regular weight, so only dates and codes stand out. */
    private static String plainFact(String label, String value) { return fact(label, value, null, null, null, false); }

    private static String fact(String label, String value, String extra, String linkLabel, String linkUrl, boolean strong) {
        // A fact nobody knows yet (no arrival range, no address) is left out instead of showing a label over nothing.
        if (value == null || value.isBlank()) return "";
        StringBuilder b = new StringBuilder("<tr><td style=\"padding:5px 0;\">")
                .append("<div style=\"font-size:14px;color:").append(MUTED).append(";\">").append(esc(label)).append("</div>")
                .append("<div style=\"").append(strong ? "font-weight:700;" : "").append("color:").append(INK).append(";\">").append(esc(value).replace("\n", "<br>")).append("</div>");
        if (extra != null && !extra.isBlank()) b.append("<div style=\"color:").append(INK).append(";\">").append(esc(extra).replace("\n", "<br>")).append("</div>");
        if (linkUrl != null) b.append("<div><a href=\"").append(esc(linkUrl)).append("\" style=\"color:").append(GREEN).append(";font-weight:700;\">").append(esc(linkLabel)).append("</a></div>");
        return b.append("</td></tr>").toString();
    }

    private static String row(String label, String value, boolean total, boolean due) {
        String top = total ? "border-top:1px solid " + CART_RULE + ";padding-top:8px;" : "";
        String labelColor = total ? INK : MUTED;
        String valueStyle = due ? "color:" + CART_INK + ";font-weight:700;" : total ? "font-weight:700;" : "";
        return "<tr><td style=\"padding:3px 0;" + top + "color:" + labelColor + ";" + (total ? "font-weight:700;" : "") + "\">" + esc(label)
                + "</td><td align=\"right\" style=\"padding:3px 0;" + top + "white-space:nowrap;" + valueStyle + "\">" + esc(value) + "</td></tr>";
    }

    /** A secondary row under the ornaments (shipping, discount); the first one is ruled off from the lines above. */
    private static String smallRow(String label, String value, boolean ruled) {
        String top = ruled ? "border-top:1px solid " + BORDER + ";padding-top:8px;" : "";
        return "<tr><td style=\"padding:2px 0;" + top + "font-size:14px;color:" + MUTED + ";\">" + esc(label)
                + "</td><td align=\"right\" style=\"padding:2px 0;" + top + "font-size:14px;white-space:nowrap;\">" + esc(value) + "</td></tr>";
    }

    /** The ornament colour as a dot, like on the Track page; pale colours get a rim so they show on white. */
    private static String dot(String color) {
        if (color == null) return "";
        String hex = switch (color) {
            case "red" -> "#b03a2e";
            case "green" -> "#2f6b3f";
            case "beige" -> "#d8c3a0";
            case "white" -> "#f5f5f4";
            case "grey" -> "#9ca3af";
            default -> null;
        };
        if (hex == null) return "";
        String rim = "white".equals(color) || "beige".equals(color) ? "#b9c0bb" : hex;
        return "<span style=\"display:inline-block;width:10px;height:10px;border-radius:50%;background:" + hex + ";border:1px solid " + rim + ";margin-right:6px;vertical-align:middle;\"></span>";
    }

    /** Collects blocks in order and writes both the HTML and the plain-text version. */
    private static final class Mail {
        private final boolean en;
        /** Owner notices drop the customer contact footer. */
        private boolean owner;
        private final StringBuilder html = new StringBuilder();
        private final List<String> text = new ArrayList<>();

        Mail(boolean en) { this.en = en; }

        void title(String value) {
            html.append("<tr><td style=\"padding:4px 0 8px;font-size:24px;line-height:1.25;font-weight:700;color:")
                    .append(INK).append(";\">").append(esc(value)).append("</td></tr>");
            text.add(value);
        }

        void text(String value) {
            html.append("<tr><td style=\"padding:0 0 12px;color:").append(INK).append(";\">").append(esc(value)).append("</td></tr>");
            text.add(value);
        }

        /** The order code right under the greeting: the first thing a customer looks for in any of these mails. */
        void code(View v) {
            String label = en ? "Order code" : "Bestellcode";
            html.append("<tr><td style=\"padding:0 0 8px;font-size:14px;color:").append(MUTED).append(";\">").append(label)
                    .append(" <span style=\"color:").append(INK).append(";font-weight:700;\">").append(esc(v.code())).append("</span></td></tr>");
            text.add(label + " " + v.code());
        }

        /** Heading of the block that follows ("Deine Kugel", "Versand", "Zahlung"). */
        void section(String heading) {
            html.append("<tr><td style=\"padding:12px 0 6px;font-weight:700;color:").append(INK).append(";\">").append(esc(heading)).append("</td></tr>");
            text.add(heading);
        }

        /** Space between a block and the running text after it. */
        void gap() { html.append("<tr><td style=\"height:12px;line-height:12px;font-size:0;mso-line-height-rule:exactly;\">&nbsp;</td></tr>"); }

        void muted(String value) {
            html.append("<tr><td style=\"padding:0 0 12px;font-size:14px;color:").append(MUTED).append(";\">").append(esc(value)).append("</td></tr>");
            text.add(value);
        }

        void mutedLink(String value, String linkLabel, String url) {
            html.append("<tr><td style=\"padding:0 0 12px;font-size:14px;color:").append(MUTED).append(";\">").append(esc(value))
                    .append(" <a href=\"").append(esc(url)).append("\" style=\"color:").append(GREEN).append(";font-weight:700;\">").append(esc(linkLabel)).append("</a></td></tr>");
            text.add(value + "\n" + linkLabel + ": " + url);
        }

        /** Base URL of the hosted e-mail artwork (frontend/public/mail), or null when the site URL is not absolute. */
        static String assets(String siteUrl) {
            if (siteUrl == null || !siteUrl.matches("https?://.+")) return null;
            return esc(siteUrl.replaceAll("/+$", "")) + "/mail/";
        }

        void card(String rows) { block(RAISED, "1px solid " + BORDER, rows); textFromRows(rows); }

        void cart(String rows) { block(CART, "0", rows); textFromRows(rows); }

        private void block(String background, String border, String rows) {
            if (rows.isEmpty()) return;
            html.append("<tr><td style=\"padding:0 0 8px;\"><table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"background:")
                    .append(background).append(";border:").append(border).append(";border-radius:12px;\"><tr><td style=\"padding:12px 16px;\">")
                    .append("<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"font-family:").append(BODY)
                    .append(";font-size:16px;line-height:1.5;color:").append(INK).append(";\">").append(rows)
                    .append("</table></td></tr></table></td></tr>");
        }

        /** Plain text mirrors the HTML rows: label, value and extra lines, without markup. */
        private void textFromRows(String rows) {
            String plain = rows.replaceAll("<a href=\"([^\"]*)\"[^>]*>([^<]*)</a>", "$2: $1")
                    .replaceAll("<br>", "\n").replaceAll("</td><td[^>]*>", ": ").replaceAll("</div><div[^>]*>", "\n")
                    .replaceAll("</tr>", "\n").replaceAll("<[^>]+>", "");
            text.add(HtmlUtils.htmlUnescape(plain).strip());
        }

        void lines(View v) {
            if (v.lines().isEmpty()) return;
            StringBuilder rows = new StringBuilder();
            boolean first = true;
            for (Line line : v.lines()) {
                // Every ornament after the first is ruled off from the one above.
                String top = first ? "padding:0 0 6px;" : "padding:10px 0 6px;border-top:1px solid " + BORDER + ";";
                rows.append("<tr><td style=\"").append(top).append("font-weight:700;color:").append(INK).append(";\">").append(esc(line.title())).append("</td>")
                        .append("<td align=\"right\" valign=\"top\" style=\"").append(top).append("white-space:nowrap;font-weight:700;\">")
                        .append(esc(CustomerMailTemplates.money(line.price(), en))).append("</td></tr>");
                List<Spec> specs = line.specs() == null ? List.of() : line.specs();
                if (!specs.isEmpty()) {
                    rows.append("<tr><td colspan=\"2\" style=\"padding:0 0 10px;\"><table role=\"presentation\" cellpadding=\"0\" cellspacing=\"0\">");
                    for (Spec spec : specs) {
                        // Outlook does not hand the font down into a nested table, so each cell names it.
                        String cell = "font-family:" + BODY + ";font-size:14px;line-height:1.5;";
                        rows.append("<tr><td valign=\"top\" style=\"padding:2px 16px 2px 0;").append(cell).append("color:").append(MUTED).append(";\">").append(esc(spec.label()))
                                .append("</td><td style=\"padding:2px 0;").append(cell).append("color:").append(INK).append(";\">").append(dot(spec.dot())).append(esc(spec.value())).append("</td></tr>");
                    }
                    rows.append("</table></td></tr>");
                }
                first = false;
            }
            boolean ruled = true;
            if (v.shippingFee() != null && v.shippingFee().signum() > 0) {
                rows.append(smallRow(en ? "Shipping" : "Versand", CustomerMailTemplates.money(v.shippingFee(), en), ruled));
                ruled = false;
            }
            // Item lines carry the list price; a stall discount makes the total lower, so say why (same as the invoice).
            if (v.discount() != null && v.discount().signum() > 0) rows.append(smallRow(en ? "Discount" : "Rabatt", "−" + CustomerMailTemplates.money(v.discount(), en), ruled));
            section(v.lines().size() > 1 ? (en ? "Your ornaments" : "Deine Kugeln") : (en ? "Your ornament" : "Deine Kugel"));
            card(rows.toString());
        }

        void money(View v, String dueNote) {
            String due = (en ? "Balance" : "Offen") + (dueNote == null ? "" : " · " + dueNote);
            section(en ? "Payment" : "Zahlung");
            cart(row(en ? "Total" : "Gesamt", CustomerMailTemplates.money(v.total(), en), false, false)
                    + row(en ? "Paid" : "Bezahlt", CustomerMailTemplates.money(v.paid(), en), false, false)
                    + row(due, CustomerMailTemplates.money(v.balance(), en), true, true));
        }

        void button(String label, String url) { buttons(label, url, null, null); }

        void buttons(String label, String url, String secondLabel, String secondUrl) {
            html.append("<tr><td style=\"padding:12px 0 8px;\">").append(pill(label, url, true));
            if (secondUrl != null) html.append(" ").append(pill(secondLabel, secondUrl, false));
            html.append("</td></tr>");
            text.add(label + ": " + url + (secondUrl == null ? "" : "\n" + secondLabel + ": " + secondUrl));
        }

        private static String pill(String label, String url, boolean primary) {
            String colors = primary ? "background:" + GREEN + ";color:#ffffff;border:2px solid " + GREEN + ";"
                    : "background:#ffffff;color:" + GREEN + ";border:2px solid " + GREEN + ";";
            return "<a href=\"" + esc(url) + "\" style=\"display:inline-block;margin:0 6px 8px 0;padding:10px 22px;border-radius:999px;"
                    + colors + "font-weight:700;font-size:16px;text-decoration:none;font-family:" + BODY + ";\">" + esc(label) + "</a>";
        }

        void sign() {
            String greeting = en ? "Warm regards" : "Liebe Grüße";
            html.append("<tr><td style=\"padding:8px 0 8px;color:").append(INK).append(";\">").append(greeting)
                    .append("<br><span style=\"font-weight:700;\">Gaby</span></td></tr>");
            text.add(greeting + "\nGaby");
        }

        /**
         * Sky header with the name and the winter scene of the website (two rows of snowy mountains, trees, snow),
         * as hosted PNGs because Gmail strips inline SVG. The name is an image too, drawn in the brand typeface, so the
         * text of the mail needs one family only. Art source: scripts/mail-art/make-art.mjs.
         */
        private static String header(String site) {
            String art = assets(site);
            String sky = "bgcolor=\"" + SKY_TOP + "\" style=\"background:" + SKY_TOP + ";background-image:linear-gradient(180deg," + SKY_TOP + "," + SKY_LOW + ");";
            if (art == null) {
                return "<tr><td " + sky + "padding:22px 24px 26px;\"><a href=\"" + esc(site) + "\" style=\"color:#ffffff;text-decoration:none;font-family:"
                        + BODY + ";font-size:24px;font-weight:700;\">ArtWithGab</a></td></tr>";
            }
            // One cell carries the whole gradient, so the sky has no seam between the name and the scene.
            // Spacing is cell padding: Outlook ignores margins on links and images.
            return "<tr><td " + sky + "padding:0;\">"
                    + "<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\"><tr><td style=\"padding:22px 24px 2px;\">"
                    + "<a href=\"" + esc(site) + "\" style=\"text-decoration:none;\"><img src=\"" + art + "wordmark.png\" width=\"143\" height=\"32\""
                    + " alt=\"ArtWithGab\" style=\"display:block;border:0;width:143px;height:32px;color:#ffffff;font-family:" + BODY + ";font-size:24px;font-weight:700;\"></a>"
                    + "</td></tr></table>"
                    + "<img src=\"" + art + "scene.png\" width=\"600\" height=\"115\" alt=\"\""
                    + " style=\"display:block;border:0;width:100%;max-width:600px;height:auto;\"></td></tr>";
        }

        private static String icon(String site, String name) {
            String art = assets(site);
            return art == null ? "" : "<img src=\"" + art + name + ".png\" width=\"18\" height=\"18\" alt=\"\""
                    + " style=\"display:inline-block;border:0;width:18px;height:18px;vertical-align:-3px;margin-right:6px;\">";
        }

        Rendered render(String subject, String preheader, View v) { return render(subject, preheader, v.contactEmail(), v.siteUrl()); }

        Rendered render(String subject, String preheader, String contactEmail, String siteUrl) {
            String lang = en ? "en" : "de";
            String site = siteUrl == null ? "" : siteUrl.replaceAll("/+$", "");
            String contactQ = en ? "Questions? Write to me:" : "Fragen? Schreib mir:";
            String legal = en ? "ArtWithGab · Hand-painted Christmas ornaments from Vienna" : "ArtWithGab · Handbemalte Weihnachtskugeln aus Wien";
            String imprint = en ? "Legal notice" : "Impressum";
            String privacy = en ? "Privacy" : "Datenschutz";
            String out = "<!doctype html><html lang=\"" + lang + "\"><head><meta charset=\"utf-8\">"
                    + "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><meta name=\"color-scheme\" content=\"light\">"
                    + "<meta name=\"supported-color-schemes\" content=\"light\"><title>" + esc(subject) + "</title></head>"
                    + "<body style=\"margin:0;padding:0;background:" + PAGE + ";\">"
                    + "<div style=\"display:none;max-height:0;overflow:hidden;opacity:0;\">" + esc(preheader) + "</div>"
                    + "<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"background:" + PAGE + ";\"><tr><td align=\"center\" style=\"padding:24px 12px;\">"
                    + "<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"max-width:600px;background:" + SURFACE + ";border-radius:16px;overflow:hidden;\">"
                    + header(site)
                    + "<tr><td style=\"padding:8px 24px 12px;font-family:" + BODY + ";font-size:16px;line-height:1.5;color:" + INK + ";\">"
                    + "<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"font-family:" + BODY + ";font-size:16px;line-height:1.5;color:" + INK + ";\">"
                    + html + "</table></td></tr>"
                    + "<tr><td style=\"padding:16px 24px 20px;background:" + RAISED + ";border-top:1px solid " + BORDER + ";font-family:" + BODY + ";font-size:14px;line-height:1.5;color:" + INK + ";\">"
                    + (owner ? "<div style=\"color:" + MUTED + ";padding-bottom:6px;\">Staff notice from artwithgab.com</div>" : ""
                    + "<div style=\"color:" + MUTED + ";padding-bottom:4px;\">" + esc(contactQ) + "</div>"
                    // One contact per line: side by side they broke in the middle on a phone.
                    + "<div style=\"font-weight:700;padding-bottom:2px;\"><a href=\"" + INSTAGRAM_URL + "\" style=\"color:" + GREEN + ";text-decoration:none;white-space:nowrap;\">"
                    + icon(site, "instagram") + "Instagram " + INSTAGRAM_HANDLE + "</a></div>"
                    + "<div style=\"font-weight:700;padding-bottom:12px;\"><a href=\"mailto:" + esc(contactEmail) + "\" style=\"color:" + GREEN + ";text-decoration:none;white-space:nowrap;\">"
                    + icon(site, "email") + esc(contactEmail) + "</a></div>")
                    + "<div style=\"color:" + MUTED + ";font-size:12px;\">" + esc(legal) + " · <a href=\"" + esc(site) + "/impressum\" style=\"color:" + MUTED + ";\">" + imprint
                    + "</a> · <a href=\"" + esc(site) + "/datenschutz\" style=\"color:" + MUTED + ";\">" + privacy + "</a></div>"
                    + "</td></tr></table></td></tr></table></body></html>";
            String plain = String.join("\n\n", text) + "\n\n---\n"
                    + (owner ? "Staff notice from artwithgab.com" : contactQ + "\nInstagram " + INSTAGRAM_HANDLE + "\n" + contactEmail + "\n" + legal + "\n" + site + "/impressum");
            return new Rendered(subject, plain, out);
        }
    }
}
