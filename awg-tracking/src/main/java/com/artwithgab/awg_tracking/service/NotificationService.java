package com.artwithgab.awg_tracking.service;

import com.artwithgab.awg_tracking.config.AwgProperties;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Service;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;

@Slf4j
@Service
@RequiredArgsConstructor
public class NotificationService {
    private final ObjectProvider<JavaMailSender> sender;
    private final AwgProperties properties;
    private final InvoiceService invoices;
    private final com.artwithgab.awg_tracking.security.RateLimiter limiter;
    @Value("${spring.mail.host:}") private String host;

    @Async("notificationExecutor")
    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
    public void onOrderNotification(OrderNotification event) {
        // Kinds without an owner line are customer e-mails only.
        if (event.kind().owner.isEmpty()) return;
        boolean publicEdit = event.kind() == OrderNotification.Kind.ADDRESS_CHANGED || event.kind() == OrderNotification.Kind.FORM_SUBMITTED;
        // Both edit kinds share one budget; changing endpoint must not double the mail allowance.
        if (publicEdit && !limiter.tryAcquire("order-edit-mail", event.orderId() == null ? event.code() : event.orderId(),
                1, java.time.Duration.ofMinutes(15))) return;
        String base = properties.shop().publicBaseUrl().replaceAll("/+$", "");
        String link = base + "/track/" + URLEncoder.encode(event.code(), StandardCharsets.UTF_8);
        // Staff detail page (the only way to open an order kept off the agenda, e.g. a payment review).
        String staff = event.orderId() == null || event.kind() == OrderNotification.Kind.CANCELLED ? null : base + "/staff/orders/" + event.orderId();
        var notice = com.artwithgab.awg_tracking.service.mail.CustomerMailTemplates.owner(new com.artwithgab.awg_tracking.service.mail.CustomerMailTemplates.OwnerNotice(
                event.kind().owner, event.code(), event.customerName(), event.customerEmail(), plain(event.total()), plain(event.amountPaid()),
                event.paymentState(), event.address(), event.items() == null || event.items().isBlank() ? java.util.List.of() : java.util.List.of(event.items().split("\n")),
                staff, link, base));
        // No customer Reply-To: the QR form accepts any address, so a reply could reach a stranger.
        for (String owner : properties.mail().ownerEmails()) sendHtml(owner, notice.subject(), notice.text(), notice.html(), null);
        // Customer e-mails are chosen and rendered by CustomerMailComposer and arrive here as CustomerMail.
    }

    @Async("notificationExecutor")
    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
    public void onCustomerMail(com.artwithgab.awg_tracking.service.mail.CustomerMail mail) {
        sendHtml(mail.recipient(), mail.subject(), mail.text(), mail.html(), properties.mail().replyTo());
    }

    @Async("notificationExecutor")
    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
    public void onInvoiceIssued(InvoiceIssued event) {
        invoices.deliver(event.number(), this::sendInvoice);
    }

    private Boolean sendInvoice(com.artwithgab.awg_tracking.model.Invoice invoice) {
        try {
            JavaMailSender mail = sender.getIfAvailable();
            if (host == null || host.isBlank() || properties.mail().from() == null || properties.mail().from().isBlank() || mail == null) {
                log.info("Invoice e-mail not sent (mail not configured): {}", invoice.getNumber());
                return null;
            }
            var message = mail.createMimeMessage();
            var helper = new org.springframework.mail.javamail.MimeMessageHelper(message, true, StandardCharsets.UTF_8.name());
            helper.setFrom(from());
            helper.setTo(header(invoice.getRecipient()));
            helper.setSubject(header(invoice.getSubject()));
            String html = "<!doctype html><html><body><pre style=\"font-family:Arial,sans-serif;white-space:pre-wrap\">"
                    + org.springframework.web.util.HtmlUtils.htmlEscape(invoice.getBody()) + "</pre></body></html>";
            helper.setText(invoice.getBody(), html);
            mail.send(message);
            return true;
        } catch (Exception e) {
            logMailFailure(e);
            return false;
        }
    }

    /**
     * Waitlist double opt-in. The token travels in the URL fragment (after #), so it never reaches
     * server logs; the page posts it to the API.
     */
    @Async("notificationExecutor")
    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
    public void onWaitlistConfirmation(WaitlistConfirmation event) {
        String base = properties.shop().publicBaseUrl().replaceAll("/+$", "");
        String confirm = base + "/waitlist/confirm#" + event.token();
        String leave = base + "/waitlist/unsubscribe#" + event.token();
        boolean en = "en".equals(event.locale());
        var rendered = com.artwithgab.awg_tracking.service.mail.CustomerMailTemplates.waitlist(en, confirm, leave,
                properties.mail().contactEmail(), base);
        sendHtml(event.email(), rendered.subject(), rendered.text(), rendered.html(), properties.mail().replyTo());
    }

    /**
     * One e-mail to the owners when Post parcels changed state (PostTrackingService): what changed, what needs someone
     * (a parcel waiting at a post office) and how many parcels are late to hand to Post.
     */
    @Async("notificationExecutor")
    public void sendShipmentUpdate(java.util.List<PostTrackingService.Change> changes, int lateToShip, String link, java.time.ZoneId zone) {
        var when = java.time.format.DateTimeFormatter.ofPattern("d MMM HH:mm", java.util.Locale.UK).withZone(zone);
        // Parcels, not lines: one parcel is counted once, and one that needs attention never as delivered.
        long attention = changes.stream().filter(PostTrackingService.Change::attention).map(PostTrackingService.Change::code).distinct().count();
        long delivered = changes.stream().filter(c -> !c.attention() && "Delivered".equals(c.after())).count();
        java.util.List<String> parts = new java.util.ArrayList<>();
        if (delivered > 0) parts.add(delivered + " delivered");
        if (attention > 0) parts.add(attention + " need" + (attention == 1 ? "s" : "") + " attention");
        long other = changes.stream().filter(c -> !c.attention() && !"Delivered".equals(c.after())).count();
        if (other > 0) parts.add(other + " on the way");
        String subject = "Post parcels: " + String.join(", ", parts);
        StringBuilder text = new StringBuilder();
        StringBuilder html = new StringBuilder("<!doctype html><html><body style=\"font-family:Arial,sans-serif;color:#1f2937\">"
                + "<h2 style=\"margin:0 0 12px\">Post parcels</h2><ul style=\"padding-left:18px\">");
        for (var c : changes) {
            String detail = java.util.stream.Stream.of(c.at() == null ? null : when.format(c.at()), c.place())
                    .filter(v -> v != null && !v.isBlank()).collect(java.util.stream.Collectors.joining(", "));
            String line = c.code() + " · " + c.customerName() + ": " + c.after() + (detail.isEmpty() ? "" : " (" + detail + ")")
                    + (c.attention() ? " — needs attention" : "");
            text.append("- ").append(line).append('\n');
            html.append("<li style=\"margin:6px 0").append(c.attention() ? ";color:#b42318;font-weight:bold" : "").append("\">")
                    .append(org.springframework.web.util.HtmlUtils.htmlEscape(line)).append("</li>");
        }
        html.append("</ul>");
        if (lateToShip > 0) {
            String late = lateToShip + (lateToShip == 1 ? " order is" : " orders are") + " late to hand to Post.";
            text.append('\n').append(late).append('\n');
            html.append("<p style=\"color:#b42318\">").append(late).append("</p>");
        }
        text.append('\n').append("Open the list: ").append(link).append('\n');
        html.append("<p><a href=\"").append(org.springframework.web.util.HtmlUtils.htmlEscape(link)).append("\">Open the list</a></p></body></html>");
        for (String owner : properties.mail().ownerEmails()) sendHtml(owner, subject, text.toString(), html.toString(), null);
    }

    /** Owner notice: post.at did not answer for several rounds, so the parcel states in the list may be old. */
    @Async("notificationExecutor")
    public void sendTrackingDown(String link) {
        String subject = "Post parcels: post.at is not answering";
        String line = "The app could not read post.at for several checks in a row. The parcel states in the list may be old; the post.at links still work.";
        String text = line + "\n\nOpen the list: " + link + "\n";
        String html = "<!doctype html><html><body style=\"font-family:Arial,sans-serif;color:#1f2937\"><h2 style=\"margin:0 0 12px\">Post parcels</h2><p style=\"color:#b42318\">"
                + line + "</p><p><a href=\"" + org.springframework.web.util.HtmlUtils.htmlEscape(link) + "\">Open the list</a></p></body></html>";
        for (String owner : properties.mail().ownerEmails()) sendHtml(owner, subject, text, html, null);
    }

    /** HTML mail with a plain-text alternative, sent as "ArtWithGab <from>". */
    private void sendHtml(String recipient, String subject, String text, String html, String replyTo) {
        subject = header(subject);
        try {
            JavaMailSender mail = sender.getIfAvailable();
            if (host == null || host.isBlank() || properties.mail().from() == null || properties.mail().from().isBlank() || mail == null) {
                log.info("E-mail not sent (mail not configured): {}", subject);
                return;
            }
            if (recipient == null || recipient.isBlank()) {
                log.info("E-mail not sent (no recipient yet): {}", subject);
                return;
            }
            var message = mail.createMimeMessage();
            var helper = new org.springframework.mail.javamail.MimeMessageHelper(message, true, StandardCharsets.UTF_8.name());
            helper.setFrom(from());
            helper.setTo(header(recipient));
            if (replyTo != null && !replyTo.isBlank()) helper.setReplyTo(header(replyTo));
            helper.setSubject(subject);
            helper.setText(text, html);
            mail.send(message);
        } catch (Exception e) {
            logMailFailure(e);
        }
    }

    /** SMTP messages and throwable traces can contain recipients, server replies and message bodies. */
    private static void logMailFailure(Exception failure) {
        int smtpCode = 0;
        java.util.Set<Throwable> visited = java.util.Collections.newSetFromMap(new java.util.IdentityHashMap<>());
        java.util.Deque<Throwable> pending = new java.util.ArrayDeque<>();
        pending.add(failure);
        while (!pending.isEmpty() && visited.size() < 32) {
            Throwable current = pending.removeFirst();
            if (!visited.add(current)) continue;
            if (current instanceof org.eclipse.angus.mail.smtp.SMTPAddressFailedException smtp) smtpCode = smtp.getReturnCode();
            if (current instanceof org.eclipse.angus.mail.smtp.SMTPSendFailedException smtp) smtpCode = smtp.getReturnCode();
            if (current.getCause() != null) pending.add(current.getCause());
            if (current instanceof jakarta.mail.MessagingException mail && mail.getNextException() != null) pending.add(mail.getNextException());
            if (current instanceof org.springframework.mail.MailSendException mail) pending.addAll(java.util.List.of(mail.getMessageExceptions()));
        }
        log.warn("Mail delivery failed: exception={} smtpCode={}", failure.getClass().getSimpleName(), smtpCode);
    }

    /** Inboxes show the brand instead of the bare "hello@" address. */
    private String from() {
        String from = header(properties.mail().from());
        return from.contains("<") ? from : SENDER_NAME + " <" + from + ">";
    }

    static final String SENDER_NAME = "ArtWithGab";

    private static String plain(java.math.BigDecimal value) {
        return (value == null ? java.math.BigDecimal.ZERO : value).setScale(2, java.math.RoundingMode.HALF_UP).toPlainString();
    }

    private static String header(String value) { return value == null ? "" : value.replace("\r", "").replace("\n", ""); }
}
