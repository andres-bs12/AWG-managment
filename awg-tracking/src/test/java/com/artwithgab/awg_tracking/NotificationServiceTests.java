package com.artwithgab.awg_tracking;

import com.artwithgab.awg_tracking.dto.order.*;
import com.artwithgab.awg_tracking.enums.*;
import com.artwithgab.awg_tracking.service.OrderService;
import com.artwithgab.awg_tracking.service.OrderNotification;
import com.artwithgab.awg_tracking.service.NotificationService;
import com.artwithgab.awg_tracking.config.AwgProperties;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.support.TransactionTemplate;
import java.math.BigDecimal;
import java.time.LocalDate;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import java.util.List;
import java.util.UUID;
import static org.mockito.Mockito.*;
import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
@Import(TestClockConfig.class)
@TestPropertySource(properties = {
        "awg.post.collection-from=2026-11-30",
        "awg.post.paint-from=",
    "spring.datasource.url=jdbc:h2:mem:notifications;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH;DB_CLOSE_DELAY=-1",
    "spring.datasource.driver-class-name=org.h2.Driver", "spring.datasource.username=sa", "spring.datasource.password=",
    "spring.jpa.hibernate.ddl-auto=create-drop", "spring.flyway.enabled=false",
    "spring.mail.host=mail.example.com", "awg.mail.from=shop@example.com", "awg.mail.owner-email=owner@example.com",
    "awg.invoice.business-name=Test Seller", "awg.invoice.address=Teststrasse 1, 1010 Wien", "awg.invoice.tax-note=Test tax note"
})
class NotificationServiceTests {
    @Autowired OrderService orders;
    @Autowired com.artwithgab.awg_tracking.repository.MarketOrnamentRepository marketStock;
    @Autowired TransactionTemplate transactions;
    @Autowired com.artwithgab.awg_tracking.repository.OrderRepository storedOrders;
    @Autowired com.artwithgab.awg_tracking.repository.InvoiceRepository invoices;
    @Autowired com.artwithgab.awg_tracking.repository.InvoiceCounterRepository counters;
    @MockitoBean JavaMailSender mail;

    @org.junit.jupiter.api.BeforeEach void mimeMessages() {
        when(mail.createMimeMessage()).thenAnswer(invocation -> new jakarta.mail.internet.MimeMessage((jakarta.mail.Session) null));
    }

    @Autowired com.artwithgab.awg_tracking.service.NotificationService notifications;

    @Test void shipmentUpdateCountsParcelsAndNeverAReturnAsDelivered() throws Exception {
        var changes = List.of(
                new com.artwithgab.awg_tracking.service.PostTrackingService.Change("AWG1", "Ana", "On the way", "Returned (Delivered)", "PLZ 1210", null, true),
                new com.artwithgab.awg_tracking.service.PostTrackingService.Change("AWG1", "Ana", null, "No movement since 14 Dec", null, null, true),
                new com.artwithgab.awg_tracking.service.PostTrackingService.Change("AWG2", "Ben", null, "On the way", null, null, false));
        notifications.sendShipmentUpdate(changes, 0, "https://artwithgab.com/staff/deliveries?kind=post&ship=sent", java.time.ZoneId.of("Europe/Vienna"));
        var sent = org.mockito.ArgumentCaptor.forClass(jakarta.mail.internet.MimeMessage.class);
        verify(mail, timeout(5000)).send(sent.capture());
        sent.getValue().saveChanges();
        assertEquals("Post parcels: 1 needs attention, 1 on the way", sent.getValue().getSubject());
    }

    @Test void trackingDownTellsTheOwnerTheStatesMayBeOld() throws Exception {
        notifications.sendTrackingDown("https://artwithgab.com/staff/deliveries?kind=post&ship=sent");
        var sent = org.mockito.ArgumentCaptor.forClass(jakarta.mail.internet.MimeMessage.class);
        verify(mail, timeout(5000)).send(sent.capture());
        sent.getValue().saveChanges();
        assertEquals("Post parcels: post.at is not answering", sent.getValue().getSubject());
        assertTrue(textPart(sent.getValue(), "text/plain").contains("may be old"));
    }

    @Test void shipmentUpdateGoesToTheOwnerWithEscapedNamesAndTheLateCount() throws Exception {
        var changes = List.of(
                new com.artwithgab.awg_tracking.service.PostTrackingService.Change("AWG1", "<b>Ana</b>", "On the way", "Delivered", "PLZ 1130", java.time.Instant.parse("2026-12-16T15:17:00Z"), false),
                new com.artwithgab.awg_tracking.service.PostTrackingService.Change("AWG2", "Ben", null, "At post office", "PLZ 1210", null, true));
        notifications.sendShipmentUpdate(changes, 2, "https://artwithgab.com/staff/deliveries?kind=post&ship=sent", java.time.ZoneId.of("Europe/Vienna"));
        var sent = org.mockito.ArgumentCaptor.forClass(jakarta.mail.internet.MimeMessage.class);
        verify(mail, timeout(5000)).send(sent.capture());
        var message = sent.getValue();
        message.saveChanges();
        assertEquals("owner@example.com", recipient(message));
        assertEquals("Post parcels: 1 delivered, 1 needs attention", message.getSubject());
        String text = textPart(message, "text/plain");
        String html = textPart(message, "text/html");
        assertTrue(text.contains("AWG1 · <b>Ana</b>: Delivered (16 Dec 16:17, PLZ 1130)"));
        assertTrue(text.contains("AWG2 · Ben: At post office (PLZ 1210) — needs attention"));
        assertTrue(text.contains("2 orders are late to hand to Post."));
        assertTrue(html.contains("&lt;b&gt;Ana&lt;/b&gt;") && !html.contains("<b>Ana</b>"));
        assertTrue(html.contains("ship=sent"));
    }

    @Test void salePaymentAndCancellationAreSentAfterCommit() {
        var piece = new com.artwithgab.awg_tracking.model.MarketOrnament();
        piece.setId("RM" + UUID.randomUUID().toString().substring(0, 6));
        piece.setStatus("painted");
        marketStock.saveAndFlush(piece);
        var item = new CreateSaleItemRequest(ItemKind.GENERIC, false, null, null, null, null, null, null, DeliveryKind.MARKET, null, null, null, null, piece.getId());
        var order = orders.createSale(new CreateSaleRequest(null, "<b>Customer</b>", "", "customer@example.com", List.of(item), null, null));
        UUID id = UUID.fromString(order.id());
        try {
            orders.updatePaymentState(id, PaymentState.PAID, PaymentMethod.CASH, null);
        } finally {
            orders.cancelOrder(id);
        }
        // Owner notices (sale created, payment, cancellation) and customer mails are all HTML now; the
        // customer gets one e-mail per event, plus the invoice (seller data is configured in this test).
        var all = org.mockito.ArgumentCaptor.forClass(jakarta.mail.internet.MimeMessage.class);
        verify(mail, timeout(5000).times(7)).send(all.capture());
        var notices = all.getAllValues().stream().filter(m -> "owner@example.com".equals(recipient(m))).toList();
        assertEquals(3, notices.size());
        assertTrue(notices.stream().allMatch(m -> subjectOf(m).startsWith("ArtWithGab: ") && subjectOf(m).endsWith(order.code())));
        var mime = new Object() { List<jakarta.mail.internet.MimeMessage> getAllValues() {
            return all.getAllValues().stream().filter(m -> "customer@example.com".equals(recipient(m))).toList(); } };
        assertEquals(4, mime.getAllValues().size());
        try {
            var bySubject = new java.util.HashMap<String, jakarta.mail.internet.MimeMessage>();
            for (var m : mime.getAllValues()) { m.saveChanges(); bySubject.put(m.getSubject(), m); }
            assertTrue(bySubject.containsKey("Deine Bestellung " + order.code() + " ist bestätigt"));
            assertTrue(bySubject.containsKey("Zahlung erhalten · " + order.code()));
            assertTrue(bySubject.containsKey("Deine Bestellung " + order.code() + " wurde storniert"));
            var invoiceMail = bySubject.entrySet().stream().filter(e -> e.getKey().startsWith("Rechnung ")).findFirst().orElseThrow().getValue();
            assertEquals("customer@example.com", invoiceMail.getAllRecipients()[0].toString());
            String plain = textPart(invoiceMail, "text/plain");
            String html = textPart(invoiceMail, "text/html");
            assertTrue(plain.contains("Offener Betrag: 0,00 EUR") && plain.contains(order.code()));
            assertTrue(html.contains("<pre") && html.contains(order.code()));
            assertTrue(plain.contains("<b>Customer</b>"));
            assertTrue(html.contains("&lt;b&gt;Customer&lt;/b&gt;") && !html.contains("<b>Customer</b>"));
            for (String subject : List.of("Deine Bestellung " + order.code() + " ist bestätigt", "Zahlung erhalten · " + order.code())) {
                var customerMail = bySubject.get(subject);
                assertEquals("customer@example.com", customerMail.getAllRecipients()[0].toString());
                String customerHtml = textPart(customerMail, "text/html");
                String customerText = textPart(customerMail, "text/plain");
                assertTrue(customerHtml.contains("/track/" + order.code()) && customerText.contains("/track/" + order.code()));
                assertTrue(customerHtml.contains("@art_withgab_") && customerHtml.contains("artwithgab@gmail.com"));
                assertFalse(customerHtml.contains("<b>Customer</b>"));
            }
        } catch (Exception e) { throw new AssertionError(e); }
    }
    // Since 2026-12-19 a parcel never leaves without its number (POST_NUMBER_REQUIRED): only the case with one is left.
    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings = "AT12345678")
    void customerGetsOneShippedMailAfterEveryPostItemIsHandedOver(String trackingNumber) {
        var address = new com.artwithgab.awg_tracking.dto.common.AddressDto("Hauptplatz 1", null, "Linz", "4020");
        var finishedPost = new CreateSaleItemRequest(ItemKind.GENERIC, false, null, null, null, null, null, null,
                DeliveryKind.POST, null, null, null, address, readyMarketPiece());
        // The shipped order is committed, so each invocation needs a different paint slot.
        LocalDate paintDate = LocalDate.of(2026, 11, trackingNumber == null ? 25 : 26);
        var customPost = new CreateSaleItemRequest(ItemKind.CUSTOM, false, CustomColor.RED, CustomFinish.SHINY, com.artwithgab.awg_tracking.enums.OrnamentSize.BIG,
                paintDate, 10.0, 11.0, DeliveryKind.POST, null, null, null, address, null);
        var pickup = new CreateSaleItemRequest(ItemKind.GENERIC, false, null, null, null, null, null, null,
                DeliveryKind.MARKET, null, null, null, null, readyMarketPiece());
        var order = orders.createSale(new CreateSaleRequest(null, "Customer", "", "customer@example.com", List.of(pickup, finishedPost, customPost), null, null));
        UUID id = UUID.fromString(order.id());
        String subject = "Deine Bestellung ist unterwegs · " + order.code();
        var firstPost = List.of(UUID.fromString(order.itemIds().get(1)));
        var lastPost = List.of(UUID.fromString(order.itemIds().get(2)));
        // Paid beforehand without a mail of its own (a parcel never leaves with money owed): only the shipping mails count here.
        transactions.executeWithoutResult(tx -> {
            var stored = storedOrders.findById(id).orElseThrow();
            stored.setPaymentState(com.artwithgab.awg_tracking.enums.PaymentState.PAID);
            stored.setAmountPaid(stored.getTotal());
            stored.setPaymentMethod(com.artwithgab.awg_tracking.enums.PaymentMethod.CASH);
        });
        orders.setHandedOver(id, true, firstPost, trackingNumber);
        verify(mail, after(300).never()).send(org.mockito.ArgumentMatchers.<jakarta.mail.internet.MimeMessage>argThat(m -> subject.equals(subjectOf(m))));

        orders.setItemStatus(id, lastPost.getFirst(), ProductionStatus.FINISHED);
        orders.setHandedOver(id, true, lastPost);
        orders.setHandedOver(id, true, lastPost);
        // Customer: order confirmed, ready for the market pickup, and exactly one "on its way".
        // Owner notices go to another address; wait until the customer's three mails were sent.
        var customer = customerMails(3);
        assertEquals(3, customer.size(), "order confirmed, ready for the market pickup, on its way");
        var shipped = customer.stream().filter(m -> subject.equals(subjectOf(m))).toList();
        assertEquals(1, shipped.size());
        try {
            String text = textPart(shipped.getFirst(), "text/plain");
            assertTrue(text.contains("3.–4. Dezember 2026"));
            assertEquals(trackingNumber != null, text.contains("https://www.post.at/s/sendungsdetails?snr=AT12345678"));
        } catch (Exception e) { throw new AssertionError(e); }
        assertFalse(orders.getOrder(id).handedOver());
        assertTrue(invoices.findByOrderIdOrderByNumberAsc(id).isEmpty());
    }

    @Test void rolledBackSaleDoesNotSend() {
        var piece = new com.artwithgab.awg_tracking.model.MarketOrnament();
        piece.setId("RM" + UUID.randomUUID().toString().substring(0, 6));
        piece.setStatus("painted");
        marketStock.saveAndFlush(piece);
        var item = new CreateSaleItemRequest(ItemKind.GENERIC, false, null, null, null, null, null, null, DeliveryKind.MARKET, null, null, null, null, piece.getId());
        long before = invoices.count();
        long numberBefore = counters.findById(1L).orElseThrow().getLastNumber();
        transactions.executeWithoutResult(status -> {
            var order = orders.createSale(new CreateSaleRequest(null, "Customer", "", "customer@example.com", List.of(item), null, null));
            orders.updatePaymentState(UUID.fromString(order.id()), PaymentState.DEPOSIT, PaymentMethod.CASH, null);
            assertEquals(before + 1, invoices.count());
            status.setRollbackOnly();
        });
        assertEquals(before, invoices.count());
        assertEquals(numberBefore, counters.findById(1L).orElseThrow().getLastNumber());
        verify(mail, after(300).never()).send(any(jakarta.mail.internet.MimeMessage.class));
    }

    private String readyMarketPiece() {
        var piece = new com.artwithgab.awg_tracking.model.MarketOrnament();
        piece.setId("RM" + UUID.randomUUID().toString().substring(0, 6));
        piece.setStatus("painted");
        return marketStock.saveAndFlush(piece).getId();
    }

    /** Polls the async mail sends until {@code expected} customer mails arrived (or 5 s passed), then waits for strays. */
    private List<jakarta.mail.internet.MimeMessage> customerMails(int expected) {
        long end = System.currentTimeMillis() + 5000;
        List<jakarta.mail.internet.MimeMessage> found = List.of();
        while (System.currentTimeMillis() < end) {
            found = org.mockito.Mockito.mockingDetails(mail).getInvocations().stream()
                    .filter(i -> i.getMethod().getName().equals("send") && i.getArgument(0) instanceof jakarta.mail.internet.MimeMessage)
                    .map(i -> (jakarta.mail.internet.MimeMessage) i.getArgument(0))
                    .filter(m -> "customer@example.com".equals(recipient(m))).toList();
            if (found.size() >= expected) break;
            try { Thread.sleep(50); } catch (InterruptedException e) { Thread.currentThread().interrupt(); break; }
        }
        try { Thread.sleep(300); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
        return org.mockito.Mockito.mockingDetails(mail).getInvocations().stream()
                .filter(i -> i.getMethod().getName().equals("send") && i.getArgument(0) instanceof jakarta.mail.internet.MimeMessage)
                .map(i -> (jakarta.mail.internet.MimeMessage) i.getArgument(0))
                .filter(m -> "customer@example.com".equals(recipient(m))).toList();
    }

    /**
     * The stall story of 28 Nov 2026: a sale is made, the customer asks for two ornaments, the sale is made
     * again with a negotiated price and only then the customer fills the QR form.
     */
    @Test void remadeStallSaleMailsOnlyTheNewOrderAtTheNegotiatedPrice() throws Exception {
        var address = new com.artwithgab.awg_tracking.dto.common.AddressDto("Hauptplatz 1", null, "Linz", "4020");
        LocalDate paintDate = LocalDate.of(2026, 11, 27);
        java.util.function.BiFunction<Double, CustomFinish, CreateSaleItemRequest> ball = (start, finish) ->
                new CreateSaleItemRequest(ItemKind.CUSTOM, false, CustomColor.RED, finish, com.artwithgab.awg_tracking.enums.OrnamentSize.MEDIUM,
                        paintDate, start, start + 1, DeliveryKind.POST, null, null, null, address, null);

        // First sale: one ornament, no contact data yet. Cancelling it mails nobody and switches its QR form off.
        var first = orders.createSale(new CreateSaleRequest(null, null, null, null, List.of(ball.apply(10.0, CustomFinish.MATTE)), null, null));
        orders.cancelOrder(UUID.fromString(first.id()));
        var gone = assertThrows(com.artwithgab.awg_tracking.exception.ResourceNotFoundException.class,
                () -> submitForm(first, "customer@example.com"));
        assertEquals("FORM_CANCELLED", gone.getCode());

        // Second sale: two ornaments, 45 + 45 + 5 shipping = 95 list, agreed at 85 in front of the customer.
        var second = orders.createSale(new CreateSaleRequest(null, null, null, null,
                List.of(ball.apply(10.0, CustomFinish.MATTE), ball.apply(11.0, CustomFinish.SHINY)), null, new BigDecimal("85")));
        assertEquals(0, new BigDecimal("85.00").compareTo(second.total()));
        verify(mail, after(300).never()).send(org.mockito.ArgumentMatchers.<jakarta.mail.internet.MimeMessage>argThat(m -> "customer@example.com".equals(recipient(m))));

        // The customer's first e-mail arrives when the form is saved and already carries the negotiated price.
        submitForm(second, "customer@example.com");
        var afterForm = customerMails(1);
        assertEquals(List.of("Deine Bestellung " + second.code() + " ist bestätigt"), afterForm.stream().map(NotificationServiceTests::subjectOf).toList());
        String confirmation = textPart(afterForm.getFirst(), "text/plain");
        assertTrue(confirmation.contains("Rabatt: −10,00 €") && confirmation.contains("85,00 €"), confirmation);
        assertFalse(confirmation.contains(first.code()), "the cancelled first order never reaches the customer");

        // A further price change while nothing is paid sends no e-mail; the next one (payment) shows it.
        UUID id = UUID.fromString(second.id());
        orders.updateChargedTotal(id, new BigDecimal("80"));
        assertEquals(1, customerMails(1).size(), "no e-mail for a price change on an unpaid order");
        orders.updatePaymentState(id, PaymentState.DEPOSIT, PaymentMethod.CARD, new BigDecimal("40"));
        var paid = customerMails(2).stream().filter(m -> ("Zahlung erhalten · " + second.code()).equals(subjectOf(m))).toList();
        assertEquals(1, paid.size());
        String payment = textPart(paid.getFirst(), "text/plain");
        assertTrue(payment.contains("Gesamt: 80,00 €") && payment.contains("Bezahlt: 40,00 €") && payment.contains("Offen: 40,00 €"), payment);
    }

    @Autowired com.artwithgab.awg_tracking.service.FormService forms;

    private void submitForm(OrderDto order, String email) {
        var photos = new java.util.HashMap<String, org.springframework.web.multipart.MultipartFile>();
        var items = new java.util.ArrayList<com.artwithgab.awg_tracking.dto.form.ItemFormRequest>();
        for (String itemId : order.itemIds()) {
            String photo = "p" + items.size();
            photos.put("photo-" + photo, new org.springframework.mock.web.MockMultipartFile("photo-" + photo, "pet.jpg", "image/jpeg", TestImages.jpeg()));
            items.add(new com.artwithgab.awg_tracking.dto.form.ItemFormRequest(UUID.fromString(itemId), "Luna", null, "",
                    List.of(new com.artwithgab.awg_tracking.dto.form.FormPhotoRef(photo, "pet.jpg"))));
        }
        forms.submit(order.formToken(), new com.artwithgab.awg_tracking.dto.form.CustomerFormRequest("Eva Kundin", "+43 660 1234567", email, items, null, "de"), photos);
    }

    @Test void collectingTheRestAtHandoverSendsOnlyTheThankYou() {
        var piece = readyMarketPiece();
        var item = new CreateSaleItemRequest(ItemKind.GENERIC, false, null, null, null, null, null, null, DeliveryKind.MARKET, null, null, null, null, piece);
        var order = orders.createSale(new CreateSaleRequest(null, "Customer", "", "customer@example.com", List.of(item), null, null));
        UUID id = UUID.fromString(order.id());
        orders.setHandedOver(id, true, null, null, PaymentMethod.CASH);
        var subjects = customerMails(2).stream().map(NotificationServiceTests::subjectOf).toList();
        assertTrue(subjects.contains("Deine Bestellung " + order.code() + " ist bestätigt"), subjects.toString());
        assertTrue(subjects.stream().anyMatch(s -> s.startsWith("Danke für deinen Besuch")), subjects.toString());
        assertFalse(subjects.stream().anyMatch(s -> s.startsWith("Zahlung erhalten")), "the thank-you already shows the payment: " + subjects);
        assertEquals(PaymentState.PAID, orders.getOrder(id).paymentState());
    }

    private static String recipient(jakarta.mail.internet.MimeMessage m) {
        try { return m.getRecipients(jakarta.mail.Message.RecipientType.TO)[0].toString(); }
        catch (jakarta.mail.MessagingException e) { throw new IllegalStateException(e); }
    }

    private static String subjectOf(jakarta.mail.internet.MimeMessage message) {
        try { return message == null ? null : message.getSubject(); } catch (jakarta.mail.MessagingException e) { throw new AssertionError(e); }
    }

    private static String textPart(jakarta.mail.Part part, String type) throws Exception {
        if (part instanceof jakarta.mail.internet.MimeMessage message) message.saveChanges();
        if (part.isMimeType(type)) return (String) part.getContent();
        if (part.getContent() instanceof jakarta.mail.Multipart parts) {
            for (int i = 0; i < parts.getCount(); i++) {
                String found = textPart(parts.getBodyPart(i), type);
                if (found != null) return found;
            }
        }
        return null;
    }

    @Test void noMailIsSentWithoutHost() {
        @SuppressWarnings("unchecked") ObjectProvider<JavaMailSender> provider = mock(ObjectProvider.class);
        when(provider.getIfAvailable()).thenReturn(mail);
        AwgProperties properties = mock(AwgProperties.class);
        AwgProperties.Shop shop = mock(AwgProperties.Shop.class);
        when(properties.shop()).thenReturn(shop);
        when(shop.publicBaseUrl()).thenReturn("https://example.com");
        when(properties.mail()).thenReturn(new AwgProperties.Mail("shop@example.com", "owner@example.com"));
        var invoiceDelivery = mock(com.artwithgab.awg_tracking.service.InvoiceService.class);
        NotificationService service = new NotificationService(provider, properties, invoiceDelivery, new com.artwithgab.awg_tracking.security.RateLimiter(java.time.Clock.systemUTC()));
        ReflectionTestUtils.setField(service, "host", "");
        service.onOrderNotification(new OrderNotification(OrderNotification.Kind.CANCELLED, "AWG1234", "Customer", "customer@example.com",
                BigDecimal.TEN, BigDecimal.ZERO, "UNPAID", "", "", null, false, null, null, null, false, false, false));
        var invoice = new com.artwithgab.awg_tracking.model.Invoice();
        invoice.setNumber(1L);
        invoice.setRecipient("customer@example.com");
        invoice.setSubject("Rechnung 1");
        invoice.setBody("Invoice body");
        doAnswer(invocation -> {
            java.util.function.Function<com.artwithgab.awg_tracking.model.Invoice, Boolean> send = invocation.getArgument(1);
            org.junit.jupiter.api.Assertions.assertNull(send.apply(invoice));
            return null;
        }).when(invoiceDelivery).deliver(eq(1L), any());
        service.onInvoiceIssued(new com.artwithgab.awg_tracking.service.InvoiceIssued(1L));
        verifyNoInteractions(mail);
    }
}
