package com.artwithgab.awg_tracking.service.mail;

import com.artwithgab.awg_tracking.config.AwgProperties;
import com.artwithgab.awg_tracking.enums.CheckoutStatus;
import com.artwithgab.awg_tracking.enums.OrderSource;
import com.artwithgab.awg_tracking.model.Customer;
import com.artwithgab.awg_tracking.model.Order;
import com.artwithgab.awg_tracking.repository.MarketDayRepository;
import com.artwithgab.awg_tracking.repository.OrderRepository;
import com.artwithgab.awg_tracking.security.RateLimiter;
import com.artwithgab.awg_tracking.service.InvoiceService;
import com.artwithgab.awg_tracking.service.OrderNotification;
import org.junit.jupiter.api.Test;
import org.springframework.context.ApplicationEventPublisher;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;

class CustomerMailComposerTests {
    private final OrderRepository orders = mock(OrderRepository.class);
    private final MarketDayRepository days = mock(MarketDayRepository.class);
    private final AwgProperties props = mock(AwgProperties.class);
    private final ApplicationEventPublisher events = mock(ApplicationEventPublisher.class);
    private final Clock clock = Clock.fixed(Instant.parse("2026-11-22T10:00:00Z"), ZoneId.of("Europe/Vienna"));
    private final CustomerMailComposer composer = new CustomerMailComposer(orders, days, props, new RateLimiter(clock), events, clock);

    private Order order(String email) {
        Order order = new Order();
        order.setId(UUID.randomUUID());
        order.setCode("AWGTEST12");
        Customer customer = new Customer();
        customer.setName("Luna Test");
        customer.setEmail(email);
        order.setCustomer(customer);
        order.setTotal(BigDecimal.TEN);
        when(orders.findById(order.getId())).thenReturn(Optional.of(order));
        var shop = mock(AwgProperties.Shop.class);
        when(shop.publicBaseUrl()).thenReturn("https://artwithgab.com");
        when(props.shop()).thenReturn(shop);
        when(props.zone()).thenReturn("Europe/Vienna");
        when(props.mail()).thenReturn(new AwgProperties.Mail("hello@artwithgab.com", "owner@example.com"));
        when(days.findAllWithMarket()).thenReturn(List.of());
        return order;
    }

    @Test void sendLinkHoldsTheConfirmationUntilTheOnlinePayment() {
        Order order = order("luna@example.com");
        order.setOnlinePaymentMode(com.artwithgab.awg_tracking.enums.OnlinePaymentMode.FULL);
        assertThat(CustomerMailComposer.choose(OrderNotification.Kind.FORM_COMPLETED, order)).isNull();
        assertThat(CustomerMailComposer.choose(OrderNotification.Kind.SALE_CREATED, order)).isNull();
        assertThat(CustomerMailComposer.choose(OrderNotification.Kind.ONLINE_PAID, order)).isEqualTo(CustomerMailComposer.Template.CONFIRMED);
        assertThat(CustomerMailComposer.choose(OrderNotification.Kind.ORDER_CONFIRMED, order)).isEqualTo(CustomerMailComposer.Template.CONFIRMED);
        assertThat(CustomerMailComposer.choose(OrderNotification.Kind.ONLINE_PAYMENT_REVIEW, order)).isNull();
        order.setOnlinePaymentMode(null);
        assertThat(CustomerMailComposer.choose(OrderNotification.Kind.FORM_COMPLETED, order)).isEqualTo(CustomerMailComposer.Template.CONFIRMED);
    }

    @Test void anOnlinePaymentAfterTheConfirmationSendsThePaymentMail() {
        Order order = order("luna@example.com");
        order.setConfirmationSent(true);
        assertThat(CustomerMailComposer.choose(OrderNotification.Kind.ONLINE_PAID, order)).isEqualTo(CustomerMailComposer.Template.PAYMENT);
    }

    /** Neon review: staff typed the e-mail in New sale (confirmed at once), then sent the link: no second confirmation. */
    @Test void oneConfirmationPerOrderAcrossSaleOnlinePaymentAndForm() {
        Order order = order("luna@example.com");
        var sale = OrderNotification.from(order, OrderNotification.Kind.SALE_CREATED);
        assertThat(CustomerMailComposer.choose(sale, order)).isEqualTo(CustomerMailComposer.Template.CONFIRMED);
        assertThat(order.isConfirmationSent()).isTrue();
        var paid = OrderNotification.from(order, OrderNotification.Kind.ONLINE_PAID);
        assertThat(CustomerMailComposer.choose(paid, order)).isEqualTo(CustomerMailComposer.Template.PAYMENT);
        var form = OrderNotification.from(order, OrderNotification.Kind.FORM_COMPLETED);
        assertThat(CustomerMailComposer.choose(form, order)).isNull();
    }

    /** Pay before the form: the payment confirms, the form completed afterwards sends nothing more. */
    @Test void paymentBeforeTheFormConfirmsOnce() {
        Order order = order("luna@example.com");
        order.setOnlinePaymentMode(com.artwithgab.awg_tracking.enums.OnlinePaymentMode.FULL);
        assertThat(CustomerMailComposer.choose(OrderNotification.from(order, OrderNotification.Kind.SALE_CREATED), order)).isNull();
        assertThat(order.isConfirmationSent()).isFalse();
        order.setOnlinePaymentMode(null);
        assertThat(CustomerMailComposer.choose(OrderNotification.from(order, OrderNotification.Kind.ONLINE_PAID), order))
                .isEqualTo(CustomerMailComposer.Template.CONFIRMED);
        assertThat(CustomerMailComposer.choose(OrderNotification.from(order, OrderNotification.Kind.FORM_COMPLETED), order)).isNull();
    }

    /** Neon, second pass: without an e-mail the event is not a confirmation either, even if one is added before the mail runs. */
    @Test void anEventWithoutEmailIsNeverAConfirmation() {
        Order order = order("");
        var sale = OrderNotification.from(order, OrderNotification.Kind.SALE_CREATED);
        assertThat(sale.confirms()).isFalse();
        order.getCustomer().setEmail("luna@example.com"); // saved by another request before the mail ran
        assertThat(CustomerMailComposer.choose(sale, order)).isNull();
    }

    /** A sale without an e-mail confirms nothing, so the customer's form still sends the confirmation. */
    @Test void aSaleWithoutEmailLeavesTheConfirmationToTheForm() {
        Order order = order("");
        OrderNotification.from(order, OrderNotification.Kind.SALE_CREATED);
        assertThat(order.isConfirmationSent()).isFalse();
        order.getCustomer().setEmail("luna@example.com");
        assertThat(CustomerMailComposer.choose(OrderNotification.from(order, OrderNotification.Kind.FORM_COMPLETED), order))
                .isEqualTo(CustomerMailComposer.Template.CONFIRMED);
    }

    /** Neon review: the mail runs after commit; what was true at publish time decides, not the order changed since. */
    @Test void theDecisionIsTakenWhenTheEventIsPublished() {
        Order order = order("luna@example.com");
        order.setOnlinePaymentMode(com.artwithgab.awg_tracking.enums.OnlinePaymentMode.FULL);
        var heldForm = OrderNotification.from(order, OrderNotification.Kind.FORM_COMPLETED);
        order.setOnlinePaymentMode(null); // staff stopped the online payment before the mail ran
        assertThat(CustomerMailComposer.choose(heldForm, order)).isNull();
    }

    /** An address edit while the confirmation waits for the payment would be the customer's first mail. */
    @Test void noAddressMailBeforeTheHeldConfirmation() {
        Order order = order("luna@example.com");
        order.setDeliveryAddress(new com.artwithgab.awg_tracking.model.Address("Hauptstraße 1", null, "Wien", "1210"));
        order.setOnlinePaymentMode(com.artwithgab.awg_tracking.enums.OnlinePaymentMode.FULL);
        assertThat(CustomerMailComposer.choose(OrderNotification.from(order, OrderNotification.Kind.ADDRESS_CHANGED), order)).isNull();
        order.setConfirmationSent(true);
        assertThat(CustomerMailComposer.choose(OrderNotification.from(order, OrderNotification.Kind.ADDRESS_CHANGED), order))
                .isEqualTo(CustomerMailComposer.Template.ADDRESS);
    }

    @Test void stallCustomerWithoutEmailYetGetsNothing() {
        composer.onOrderNotification(OrderNotification.from(order(""), OrderNotification.Kind.SALE_CREATED));
        verifyNoInteractions(events);
    }

    @Test void unconfirmedWebCheckoutNeverWritesToTheCustomer() {
        Order order = order("luna@example.com");
        order.setSource(OrderSource.WEB);
        order.setCheckoutStatus(CheckoutStatus.PENDING);
        composer.onOrderNotification(OrderNotification.from(order, OrderNotification.Kind.CANCELLED));
        verifyNoInteractions(events);
    }

    @Test void addressMailsShareAFifteenMinuteBudgetPerOrder() {
        Order order = order("luna@example.com");
        order.setDeliveryAddress(new com.artwithgab.awg_tracking.model.Address("Gasse 1", null, "Wien", "1010"));
        composer.onOrderNotification(OrderNotification.from(order, OrderNotification.Kind.ADDRESS_CHANGED));
        composer.onOrderNotification(OrderNotification.from(order, OrderNotification.Kind.ADDRESS_CHANGED));
        verify(events, times(1)).publishEvent(any(CustomerMail.class));
    }

    @Test void customerWithEmailGetsOneRenderedMail() {
        composer.onOrderNotification(OrderNotification.from(order("luna@example.com"), OrderNotification.Kind.CANCELLED));
        verify(events).publishEvent(argThat((Object e) -> e instanceof CustomerMail m && m.recipient().equals("luna@example.com")
                && m.subject().equals("Deine Bestellung AWGTEST12 wurde storniert") && m.html().contains("artwithgab@gmail.com")));
    }

    private Order parcel(String number) {
        Order order = order("luna@example.com");
        var item = new com.artwithgab.awg_tracking.model.OrderItem();
        item.setOrder(order);
        item.setItemKind(com.artwithgab.awg_tracking.enums.ItemKind.CUSTOM);
        item.setDeliveryKind(com.artwithgab.awg_tracking.enums.DeliveryKind.POST);
        item.setHandedOver(true);
        item.setCost(BigDecimal.TEN);
        order.getOrderItems().add(item);
        order.setTrackingNumber(number);
        return order;
    }

    @Test void parcelEventsBecomeTheParcelMails() {
        Order order = parcel("1801213003469580111800");
        assertThat(CustomerMailComposer.choose(OrderNotification.Kind.POST_PICKUP, order)).isEqualTo(CustomerMailComposer.Template.PICKUP);
        assertThat(CustomerMailComposer.choose(OrderNotification.Kind.POST_TRACKING, order)).isEqualTo(CustomerMailComposer.Template.TRACKING);
        assertThat(CustomerMailComposer.choose(OrderNotification.Kind.POST_TRACKING_CORRECTED, order)).isEqualTo(CustomerMailComposer.Template.TRACKING);
        assertThat(CustomerMailComposer.choose(OrderNotification.Kind.POST_DELIVERED, order)).isEqualTo(CustomerMailComposer.Template.DELIVERED);
        composer.onOrderNotification(OrderNotification.from(order, OrderNotification.Kind.POST_PICKUP));
        verify(events).publishEvent(argThat((Object e) -> e instanceof CustomerMail m && m.recipient().equals("luna@example.com")
                && m.subject().equals("Dein Paket liegt bei der Post zur Abholung bereit · AWGTEST12")
                && m.html().contains("snr=1801213003469580111800")));
        composer.onOrderNotification(OrderNotification.from(order, OrderNotification.Kind.POST_TRACKING_CORRECTED));
        verify(events).publishEvent(argThat((Object e) -> e instanceof CustomerMail m && m.subject().equals("Neue Sendungsnummer für dein Paket · AWGTEST12")));
    }

    @Test void theMailAfterDeliverySpeaksOfTheParcelAndOfHowItArrived() {
        // One ornament by Post, one more line in the order still to collect at the stall.
        Order order = parcel("1801213003469580111800");
        var stall = new com.artwithgab.awg_tracking.model.OrderItem();
        stall.setOrder(order);
        stall.setItemKind(com.artwithgab.awg_tracking.enums.ItemKind.CUSTOM);
        stall.setDeliveryKind(com.artwithgab.awg_tracking.enums.DeliveryKind.MARKET);
        stall.setCost(BigDecimal.TEN);
        order.getOrderItems().add(stall);
        order.setPostStatusDetail("Sendung an Empfänger∗in übergeben");
        composer.onOrderNotification(OrderNotification.from(order, OrderNotification.Kind.POST_DELIVERED));
        verify(events).publishEvent(argThat((Object e) -> e instanceof CustomerMail m && m.subject().equals("Dein Paket wurde zugestellt · AWGTEST12")
                && m.text().contains("Die Post hat dir dein Paket übergeben.") && m.text().contains("wie sie dir gefällt")));
        order.setPostStatusDetail("Sendung im Briefkasten hinterlegt");
        composer.onOrderNotification(OrderNotification.from(order, OrderNotification.Kind.POST_DELIVERED));
        verify(events).publishEvent(argThat((Object e) -> e instanceof CustomerMail m && m.text().contains("in deinen Briefkasten gelegt")));
        order.setPostStatusDetail("Sendung wurde zugestellt");
        composer.onOrderNotification(OrderNotification.from(order, OrderNotification.Kind.POST_DELIVERED));
        verify(events).publishEvent(argThat((Object e) -> e instanceof CustomerMail m && m.text().contains("Die Post hat dein Paket zugestellt.")));
    }

    @Test void aParcelMailNeedsTheNumberItIsAbout() {
        Order order = parcel(null);
        composer.onOrderNotification(OrderNotification.from(order, OrderNotification.Kind.POST_PICKUP));
        composer.onOrderNotification(OrderNotification.from(order, OrderNotification.Kind.POST_TRACKING));
        verifyNoInteractions(events);
    }

    @Test void withoutSellerDataNoSeparateReceiptIsIssued() {
        var invoices = mock(com.artwithgab.awg_tracking.repository.InvoiceRepository.class);
        var counters = mock(com.artwithgab.awg_tracking.repository.InvoiceCounterRepository.class);
        var invoiceProps = mock(AwgProperties.class);
        when(invoiceProps.invoice()).thenReturn(new AwgProperties.Invoice(null, null, null, null, null));
        var service = new InvoiceService(invoices, counters, orders, days, null, invoiceProps, events, clock);
        Order order = order("luna@example.com");
        service.onOrderNotification(OrderNotification.from(order, OrderNotification.Kind.HANDED_OVER));
        verifyNoInteractions(invoices, counters, events);
    }
}
