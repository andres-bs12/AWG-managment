package com.artwithgab.awg_tracking;

import com.artwithgab.awg_tracking.enums.CheckoutStatus;
import com.artwithgab.awg_tracking.enums.OrderSource;
import com.artwithgab.awg_tracking.enums.PaymentState;
import com.artwithgab.awg_tracking.model.Customer;
import com.artwithgab.awg_tracking.model.Order;
import com.artwithgab.awg_tracking.repository.CustomerRepository;
import com.artwithgab.awg_tracking.repository.OrderRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class SalesApiTests extends ApiTestSupport {
    @Autowired OrderRepository orders;
    @Autowired CustomerRepository customers;
    @Autowired com.artwithgab.awg_tracking.service.OrderService orderService;

    private Order order(String name, String phone, String createdAt, PaymentState payment, OrderSource source, CheckoutStatus checkout) {
        var customer = new Customer();
        customer.setName(name);
        customer.setPhone(phone);
        customers.save(customer);
        var order = new Order();
        // Like real codes, test codes never contain 0, so the "60" no-match query stays deterministic.
        order.setCode("AWG" + UUID.randomUUID().toString().substring(0, 6).toUpperCase().replace('0', 'Z'));
        order.setFormToken(UUID.randomUUID().toString());
        order.setCustomer(customer);
        order.setCreatedAt(Instant.parse(createdAt));
        order.setPaymentState(payment);
        order.setTotal(new BigDecimal("49.99"));
        order.setSource(source);
        order.setCheckoutStatus(checkout);
        return orders.saveAndFlush(order);
    }

    @Test
    void salesRequiresStaffAndRejectsInvalidFilters() throws Exception {
        mvc.perform(get("/api/orders")).andExpect(status().isUnauthorized());
        String token = login();
        for (var filter : new String[][]{{"state", "invalid"}, {"source", "other"}, {"page", "-1"}, {"size", "51"}, {"query", "x".repeat(101)}, {"query", "ab\0cd"}}) {
            mvc.perform(get("/api/orders").param(filter[0], filter[1]).header("Authorization", bearer(token)))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("VALIDATION"));
        }
        mvc.perform(get("/api/orders").param("from", "2026-11-25").param("to", "2026-11-24").header("Authorization", bearer(token)))
                .andExpect(status().isBadRequest());
    }

    @Test
    void salesPagesNewestFirstWithoutReturningFormTokens() throws Exception {
        String token = login();
        for (int i = 0; i < 23; i++) order("Page customer", "", "2026-11-24T10:" + String.format("%02d", i) + ":00Z", PaymentState.UNPAID, OrderSource.STALL, null);
        var first = mvc.perform(get("/api/orders").param("query", "Page customer").header("Authorization", bearer(token)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.orders.length()").value(20))
                .andExpect(jsonPath("$.totalElements").value(23)).andExpect(jsonPath("$.totalPages").value(2))
                .andExpect(jsonPath("$.orders[0].createdAt").value("2026-11-24T10:22:00Z"))
                .andExpect(jsonPath("$.orders[0].source").value("stall"))
                .andExpect(jsonPath("$.orders[0].formToken").doesNotExist()).andReturn();
        var second = mvc.perform(get("/api/orders").param("query", "Page customer").param("page", "1").header("Authorization", bearer(token)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.orders.length()").value(3)).andExpect(jsonPath("$.page").value(1)).andReturn();
        assertThat(this.<String>read(first, "$.orders[19].id")).isNotEqualTo(this.<String>read(second, "$.orders[0].id"));
        mvc.perform(get("/api/orders").param("query", "Page customer").param("page", "2").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.orders.length()").value(0)).andExpect(jsonPath("$.totalElements").value(23));
    }

    @Test
    void paymentStatesAndSourcesHaveDistinctFiltersAndLegacySourceIsStall() throws Exception {
        String token = login();
        order("State customer", "", "2026-11-24T10:00:00Z", PaymentState.UNPAID, null, null);
        order("State customer", "", "2026-11-24T11:00:00Z", PaymentState.DEPOSIT, OrderSource.STALL, null);
        order("State customer", "", "2026-11-24T12:00:00Z", PaymentState.PAID, OrderSource.WEB, CheckoutStatus.CONFIRMED);
        order("State customer", "", "2026-11-24T13:00:00Z", PaymentState.UNPAID, OrderSource.WEB, CheckoutStatus.PENDING);
        order("State customer", "", "2026-11-24T14:00:00Z", PaymentState.UNPAID, OrderSource.WEB, CheckoutStatus.REVIEW);
        for (String state : new String[]{"unpaid", "deposit", "paid", "pending", "review"}) {
            mvc.perform(get("/api/orders").param("query", "State customer").param("state", state).header("Authorization", bearer(token)))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.totalElements").value(1));
        }
        // Due = what is still to collect: the unpaid sale and the deposit, not the checkouts Stripe has not confirmed.
        mvc.perform(get("/api/orders").param("query", "State customer").param("state", "due").header("Authorization", bearer(token)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.totalElements").value(2))
                .andExpect(jsonPath("$.orders[0].paymentState").value("deposit")).andExpect(jsonPath("$.orders[1].paymentState").value("unpaid"));
        mvc.perform(get("/api/orders").param("query", "State customer").param("source", "stall").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.totalElements").value(2));
        mvc.perform(get("/api/orders").param("query", "State customer").param("source", "web").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.totalElements").value(3));
    }

    @Test
    void calendarRangeUsesViennaInclusiveDays() throws Exception {
        String token = login();
        order("Date customer", "", "2026-11-23T22:59:59Z", PaymentState.UNPAID, OrderSource.STALL, null);
        var start = order("Date customer", "", "2026-11-23T23:00:00Z", PaymentState.UNPAID, OrderSource.STALL, null);
        var end = order("Date customer", "", "2026-11-24T22:59:59Z", PaymentState.UNPAID, OrderSource.STALL, null);
        order("Date customer", "", "2026-11-24T23:00:00Z", PaymentState.UNPAID, OrderSource.STALL, null);
        mvc.perform(get("/api/orders").param("query", "Date customer").param("from", "2026-11-24").param("to", "2026-11-24").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.totalElements").value(2))
                .andExpect(jsonPath("$.orders[0].id").value(end.getId().toString()))
                .andExpect(jsonPath("$.orders[1].id").value(start.getId().toString()));
    }

    /** Owner, 2026-12-11: a cancelled order is not due and does not appear under Unpaid. */
    @Test
    void aCancelledOrderIsListedOnlyUnderCancelled() throws Exception {
        String token = login();
        var active = order("Cancel customer", "", "2026-11-24T10:00:00Z", PaymentState.UNPAID, OrderSource.STALL, null);
        var cancelledUnpaid = order("Cancel customer", "", "2026-11-24T11:00:00Z", PaymentState.UNPAID, OrderSource.STALL, null);
        var cancelledDeposit = order("Cancel customer", "", "2026-11-24T12:00:00Z", PaymentState.DEPOSIT, OrderSource.STALL, null);
        var cancelledPaid = order("Cancel customer", "", "2026-11-24T13:00:00Z", PaymentState.PAID, OrderSource.WEB, CheckoutStatus.CONFIRMED);
        var cancelledPending = order("Cancel customer", "", "2026-11-24T14:00:00Z", PaymentState.UNPAID, OrderSource.WEB, CheckoutStatus.PENDING);
        var cancelledReview = order("Cancel customer", "", "2026-11-24T15:00:00Z", PaymentState.UNPAID, OrderSource.WEB, CheckoutStatus.REVIEW);
        cancelledDeposit.setAmountPaid(new BigDecimal("20.00"));
        cancelledPaid.setAmountPaid(new BigDecimal("49.99"));
        for (Order order : new Order[]{cancelledUnpaid, cancelledDeposit, cancelledPaid, cancelledPending, cancelledReview}) order.setStatus("CANCELLED");
        orders.flush();

        // No state: the sales, without the cancelled ones.
        mvc.perform(get("/api/orders").param("query", "Cancel customer").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.totalElements").value(1))
                .andExpect(jsonPath("$.orders[0].id").value(active.getId().toString()))
                .andExpect(jsonPath("$.received.due").value(49.99))
                .andExpect(jsonPath("$.received.total").value(49.99))
                .andExpect(jsonPath("$.received.count").value(1));
        mvc.perform(get("/api/orders").param("query", "Cancel customer").param("state", "unpaid").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.totalElements").value(1))
                .andExpect(jsonPath("$.orders[0].id").value(active.getId().toString()));
        mvc.perform(get("/api/orders").param("query", "Cancel customer").param("state", "due").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.totalElements").value(1))
                .andExpect(jsonPath("$.orders[0].id").value(active.getId().toString()));
        for (String state : new String[]{"deposit", "paid", "pending", "review"}) {
            mvc.perform(get("/api/orders").param("query", "Cancel customer").param("state", state).header("Authorization", bearer(token)))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.totalElements").value(0));
        }
        // Cancelled: all five, whatever they had paid, and none of them counts as a sale or as money due.
        mvc.perform(get("/api/orders").param("query", "Cancel customer").param("state", "cancelled").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.totalElements").value(5))
                .andExpect(jsonPath("$.orders[0].status").value("CANCELLED"))
                .andExpect(jsonPath("$.orders[4].status").value("CANCELLED"))
                .andExpect(jsonPath("$.received.card").value(0)).andExpect(jsonPath("$.received.cash").value(0))
                .andExpect(jsonPath("$.received.other").value(0)).andExpect(jsonPath("$.received.due").value(0))
                .andExpect(jsonPath("$.received.total").value(0)).andExpect(jsonPath("$.received.count").value(0));
        // The source and date filters work together with it.
        mvc.perform(get("/api/orders").param("query", "Cancel customer").param("state", "cancelled").param("source", "web").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.totalElements").value(3));
        mvc.perform(get("/api/orders").param("query", "Cancel customer").param("state", "cancelled").param("from", "2026-11-25").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.totalElements").value(0));
    }

    /** The MCP list of recent orders (7 arguments) keeps showing cancelled orders, outside the totals. */
    @Test
    void theRecentOrdersListStillShowsCancelledOrders() {
        var active = order("Recent customer", "", "2026-11-24T10:00:00Z", PaymentState.UNPAID, OrderSource.STALL, null);
        var cancelled = order("Recent customer", "", "2026-11-24T11:00:00Z", PaymentState.DEPOSIT, OrderSource.STALL, null);
        cancelled.setAmountPaid(new BigDecimal("20.00"));
        cancelled.setPaymentMethod(com.artwithgab.awg_tracking.enums.PaymentMethod.CASH);
        cancelled.setStatus("CANCELLED");
        orders.flush();

        var page = orderService.listSales(null, null, null, null, 0, 50, "Recent customer");
        org.junit.jupiter.api.Assertions.assertEquals(java.util.List.of(cancelled.getId().toString(), active.getId().toString()),
                page.orders().stream().map(com.artwithgab.awg_tracking.dto.order.OrderSummaryDto::id).toList());
        org.junit.jupiter.api.Assertions.assertEquals(1, page.received().count());
        org.junit.jupiter.api.Assertions.assertEquals(0, new BigDecimal("49.99").compareTo(page.received().total()));
        org.junit.jupiter.api.Assertions.assertEquals(0, BigDecimal.ZERO.compareTo(page.received().cash()));
        // The staff Sales page (8 arguments) leaves it out.
        org.junit.jupiter.api.Assertions.assertEquals(1, orderService.listSales(null, null, null, null, 0, 50, "Recent customer", null).totalElements());
    }

    @Test
    void totalAndCountCoverEveryPageAndLeaveUnconfirmedCheckoutsOut() throws Exception {
        String token = login();
        for (int i = 0; i < 22; i++) order("Total customer", "", "2026-11-24T10:" + String.format("%02d", i) + ":00Z", PaymentState.UNPAID, OrderSource.STALL, null);
        var deposit = order("Total customer", "", "2026-11-24T11:00:00Z", PaymentState.DEPOSIT, OrderSource.STALL, null);
        deposit.setAmountPaid(new BigDecimal("20.00"));
        deposit.setPaymentMethod(com.artwithgab.awg_tracking.enums.PaymentMethod.CASH);
        var paid = order("Total customer", "", "2026-11-24T12:00:00Z", PaymentState.PAID, OrderSource.WEB, CheckoutStatus.CONFIRMED);
        paid.setAmountPaid(new BigDecimal("49.99"));
        paid.setPaymentMethod(com.artwithgab.awg_tracking.enums.PaymentMethod.CARD);
        // Listed, but not a sale yet: the customer has not paid in Stripe.
        order("Total customer", "", "2026-11-24T13:00:00Z", PaymentState.UNPAID, OrderSource.WEB, CheckoutStatus.PENDING);
        orders.flush();
        // 24 sales of 49.99 = 1199.76; received 20 cash + 49.99 card; the rest is due.
        mvc.perform(get("/api/orders").param("query", "Total customer").param("page", "1").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.totalElements").value(25)).andExpect(jsonPath("$.orders.length()").value(5))
                .andExpect(jsonPath("$.received.count").value(24))
                .andExpect(jsonPath("$.received.total").value(1199.76))
                .andExpect(jsonPath("$.received.cash").value(20.0))
                .andExpect(jsonPath("$.received.card").value(49.99))
                .andExpect(jsonPath("$.received.due").value(1129.77));
        mvc.perform(get("/api/orders").param("query", "Total customer").param("state", "paid").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.received.count").value(1)).andExpect(jsonPath("$.received.total").value(49.99))
                .andExpect(jsonPath("$.received.due").value(0));
        mvc.perform(get("/api/orders").param("query", "No such customer").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.received.count").value(0)).andExpect(jsonPath("$.received.total").value(0));
    }

    @Test
    void queryFindsNameCodeAndPhoneDigitsWithoutTreatingWildcardsAsMatches() throws Exception {
        String token = login();
        var found = order("Zoë Example", "+43 (660) 12-34/567", "2026-11-24T10:00:00Z", PaymentState.UNPAID, OrderSource.STALL, null);
        for (String query : new String[]{"zoë ex", found.getCode().toLowerCase(), "6601234", "(660) 12"}) {
            mvc.perform(get("/api/orders").param("query", query).header("Authorization", bearer(token)))
                    .andExpect(jsonPath("$.orders[0].id").value(found.getId().toString()));
        }
        // "60" is in the phone but too short for phone search; codes never contain 0, so random
        // codes from other tests cannot match it ("66" could, which made this test flaky).
        for (String query : new String[]{"60", "%_", "Q"}) {
            mvc.perform(get("/api/orders").param("query", query).header("Authorization", bearer(token)))
                    .andExpect(jsonPath("$.totalElements").value(0));
        }
        found.setAnonymizedAt(Instant.parse("2026-11-24T11:00:00Z"));
        mvc.perform(get("/api/orders").param("query", "zoë ex").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.totalElements").value(0));
    }
}
