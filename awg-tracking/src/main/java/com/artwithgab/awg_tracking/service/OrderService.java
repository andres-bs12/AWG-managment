package com.artwithgab.awg_tracking.service;

import com.artwithgab.awg_tracking.dto.agenda.MoveSuggestionDto;
import com.artwithgab.awg_tracking.dto.agenda.TimeBlockDto;
import com.artwithgab.awg_tracking.dto.common.AddressDto;
import com.artwithgab.awg_tracking.dto.order.*;
import com.artwithgab.awg_tracking.enums.*;
import com.artwithgab.awg_tracking.exception.BadRequestException;
import com.artwithgab.awg_tracking.exception.ConflictException;
import com.artwithgab.awg_tracking.exception.ResourceNotFoundException;
import com.artwithgab.awg_tracking.model.*;
import com.artwithgab.awg_tracking.repository.CustomerRepository;
import com.artwithgab.awg_tracking.repository.OrderRepository;
import com.artwithgab.awg_tracking.support.AustrianPost;
import com.artwithgab.awg_tracking.support.PostShipping;
import com.artwithgab.awg_tracking.support.Hours;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;
import java.util.*;

@lombok.extern.slf4j.Slf4j
@Service
@RequiredArgsConstructor
public class OrderService {

    private final OrderRepository orderRepository;
    private final CustomerRepository customerRepository;
    private final OrderCodeGenerator codeGenerator;
    private final InventoryService inventoryService;
    private final MarketStockService marketStockService;
    private final PricingService pricingService;
    private final ShippingService shippingService;
    private final CalendarService calendarService;
    private final AgendaService agendaService;
    private final ViewMapper mapper;
    private final Clock clock;
    private final org.springframework.context.ApplicationEventPublisher events;
    private final com.artwithgab.awg_tracking.repository.StoredPhotoRepository photoRepository;
    private final PhotoStorageService photoStorage;
    private final com.artwithgab.awg_tracking.payment.StripeClient stripe;
    private final OnlinePaymentService onlinePayments;

    Order findOrderOrThrow(UUID id) {
        return orderRepository.findById(id).orElseThrow(() -> new ResourceNotFoundException("Order not found"));
    }

    // ─── Reads ──────────────────────────────────────────────────────────────

    @Transactional(readOnly = true)
    public OrderDto getOrder(UUID id) {
        return mapper.order(findOrderOrThrow(id));
    }

    @Transactional(readOnly = true)
    public OrderDto getOrderByCode(String code) {
        return orderRepository.findByCodeIgnoreCase(code.trim())
                .map(mapper::order)
                .orElseThrow(() -> new ResourceNotFoundException("Order not found. Check the code.").code("ORDER_NOT_FOUND"));
    }

    @Transactional(readOnly = true)
    public OrderBundleDto getOrderBundle(UUID id) {
        Order order = findOrderOrThrow(id);
        CalendarIndex index = calendarService.snapshot();
        List<OrderItemDto> items = order.getOrderItems().stream().map(i -> mapper.item(i, index)).toList();
        List<TimeBlockDto> blocks = mapper.blocks(order.getOrderItems(), index);
        return new OrderBundleDto(mapper.order(order), mapper.customer(order.getCustomer()), items, blocks,
                PostTrackingService.parcel(order, clock.instant(), clock.getZone()));
    }

    // ─── Create sale ────────────────────────────────────────────────────────

    /**
     * Creates the order at the stall. Port of createSale in the mock store plus the backend rules:
     * server-side prices, stock deduction, painting slot checks and the optional planned move of
     * another block (re-validated so a stale suggestion is rejected).
     */
    /** Result of a staff sale: created=false when the Idempotency-Key was already used. */
    public record SaleResult(OrderDto order, boolean created) {
    }

    @Transactional
    public OrderDto createSale(CreateSaleRequest req) {
        return createSale(req, null).order();
    }

    /**
     * Same as createSale, but a repeated idempotencyKey (double tap, retry after a lost response)
     * returns the order created the first time instead of selling twice. Checked under the schedule lock.
     */
    @Transactional
    public SaleResult createSale(CreateSaleRequest req, String idempotencyKey) {
        calendarService.lockSchedule();
        if (idempotencyKey != null) {
            Optional<Order> existing = orderRepository.findByIdempotencyKey(idempotencyKey);
            if (existing.isPresent()) return new SaleResult(mapper.order(existing.get()), false);
        }
        return new SaleResult(doCreateSale(req, idempotencyKey), true);
    }

    private OrderDto doCreateSale(CreateSaleRequest req, String idempotencyKey) {
        AgendaService.Snapshot s = agendaService.snapshot();
        CalendarIndex index = s.index();

        var prices = pricingService.current();
        Set<String> marketIds = new HashSet<>();
        for (int n = 0; n < req.items().size(); n++) {
            CreateSaleItemRequest row = req.items().get(n);
            if (row.deliveryKind() == DeliveryKind.DELIVERY) {
                throw new BadRequestException("Choose Post shipping or market pickup.")
                        .code("VALIDATION").field("items[" + n + "].deliveryKind");
            }
            String marketId = row.marketOrnamentId();
            if (row.kind() == ItemKind.GENERIC) {
                if (marketId == null || marketId.isBlank()) {
                    throw new BadRequestException("Choose a numbered ornament.").code("VALIDATION").field("marketOrnamentId");
                }
                if (!marketIds.add(marketId)) {
                    throw new BadRequestException("Choose each numbered ornament only once.").code("VALIDATION").field("marketOrnamentId");
                }
            } else if (marketId != null) {
                throw new BadRequestException("Custom ornaments cannot use numbered market stock.").code("VALIDATION").field("marketOrnamentId");
            }
            if (row.kind() == ItemKind.CUSTOM && row.color() != null && !row.color().isOffered()) {
                throw new BadRequestException("This color is no longer sold.").code("VALIDATION").field("items[" + n + "].color");
            }
        }
        var postItems = req.items().stream().filter(row -> row.deliveryKind() == DeliveryKind.POST).toList();
        PostShipping.Window shippingWindow = null;
        Address shippingAddress = null;
        if (!postItems.isEmpty()) {
            boolean hasFinishedPost = postItems.stream().anyMatch(row -> row.kind() == ItemKind.GENERIC);
            boolean hasCustomPost = postItems.stream().anyMatch(row -> row.kind() == ItemKind.CUSTOM);
            if (hasFinishedPost && (!prices.finishedWithCustom() || !hasCustomPost)) {
                throw new BadRequestException("Finished ornaments can only ship with a custom Post item when enabled.")
                        .code("SHIPPING_NEEDS_CUSTOM").field("delivery");
            }
            // Only the parcel's own ornaments decide when it is ready; market pickups painted later do not delay it.
            var readyOn = postItems.stream().filter(row -> row.kind() == ItemKind.CUSTOM && row.paintDate() != null)
                    .map(CreateSaleItemRequest::paintDate).max(LocalDate::compareTo).orElse(index.today());
            shippingWindow = shippingService.calendar(prices).windowAfter(shippingService.withPaintFloor(readyOn))
                    .orElseThrow(() -> new BadRequestException("Post shipping is no longer available.")
                            .code("SHIPPING_UNAVAILABLE").field("delivery"));
            shippingAddress = shippingAddress(postItems);
        }

        // Planned move: recompute and require the exact same suggestion.
        MoveSuggestionDto move = req.plannedMove();
        OrderItem moving = null;
        MarketDay moveDestination = null;
        if (move != null) {
            UUID movingId = parseUuid(move.blockId());
            moving = s.items().stream().filter(i -> i.getId().equals(movingId)).findFirst().orElse(null);
            moveDestination = index.dayByDate(LocalDate.parse(move.to().date())).orElse(null);
            CreateSaleItemRequest intoSlot = req.items().stream()
                    .filter(r -> r.paintDate() != null && r.paintDate().toString().equals(move.freedSlot().date())
                            && r.paintStart() != null && Math.abs(r.paintStart() - move.freedSlot().startHour()) < Hours.EPS)
                    .findFirst().orElse(null);
            MarketDay deliveryDay = intoSlot == null || intoSlot.deliveryKind() == DeliveryKind.POST
                    ? null : index.byId(intoSlot.marketDayId()).orElse(null);
            Double beforeHour = intoSlot != null && intoSlot.deliveryKind() == DeliveryKind.MARKET && deliveryDay != null
                    && deliveryDay.getDate().toString().equals(move.freedSlot().date()) && intoSlot.pickupHour() != null
                    ? intoSlot.pickupHour() : null;
            MarketDay pickup = intoSlot != null && intoSlot.deliveryKind() == DeliveryKind.MARKET ? deliveryDay : null;
            s.assertPaintingLocation(LocalDate.parse(move.freedSlot().date()), pickup);
            if (moving != null && moveDestination != null) {
                s.assertPaintingLocation(moving, moveDestination.getDate());
            }
            MoveSuggestionDto fresh = agendaService.findMoveSuggestion(s,
                    LocalDate.parse(move.from().date()),
                    move.freedSlot().endHour() - move.freedSlot().startHour(),
                    intoSlot != null && intoSlot.deliveryKind() == DeliveryKind.POST ? shippingWindow.collectionDate()
                            : deliveryDay != null ? deliveryDay.getDate() : LocalDate.parse(move.freedSlot().date()),
                    beforeHour, pickup);
            if (moving == null || moveDestination == null || !move.equals(fresh)) {
                throw new ConflictException("Pickup or agenda changed. Recalculate the painting plan.");
            }
        }

        Customer customer = new Customer();
        customer.setName(trimOr(req.customerName(), Customer.PLACEHOLDER_NAME));
        customer.setPhone(trimOr(req.phone(), ""));
        customer.setEmail(trimOr(req.email(), ""));
        customerRepository.save(customer);

        Order order = new Order();
        order.setCode(codeGenerator.generateCode());
        order.setFormToken(codeGenerator.generateFormToken());
        order.setCustomer(customer);
        order.setPaymentState(PaymentState.UNPAID);
        order.setCreatedAt(clock.instant());
        // Staff created the sale themselves, so there is nothing new to review.
        order.setReviewedAt(order.getCreatedAt());
        if (shippingWindow != null) {
            order.setDeliveryAddress(shippingAddress);
            order.setDeliveryFee(prices.shippingFee());
        }

        MarketDay soldOn = saleMarketDay(index, req.soldOnMarketDayId());
        List<double[]> newBlocks = new ArrayList<>();
        List<LocalDate> newBlockDates = new ArrayList<>();
        BigDecimal total = shippingWindow == null ? BigDecimal.ZERO : prices.shippingFee();
        int position = 0;

        for (CreateSaleItemRequest row : req.items()) {
            OrderItem item = new OrderItem();
            boolean custom = row.kind() == ItemKind.CUSTOM;
            boolean withName = custom && row.withName();
            item.setItemKind(row.kind());
            item.setWithName(withName);
            item.setCustomColor(custom ? (row.color() == null ? CustomColor.RED : row.color()) : null);
            item.setCustomFinish(custom ? (row.finish() == null ? com.artwithgab.awg_tracking.enums.CustomFinish.SHINY : row.finish()) : null);
            item.setOrnamentSize(PricingService.requireSize(row.kind(), row.size(), "items[" + (position) + "].size"));
            item.setCost(pricingService.itemCost(row.kind(), item.getOrnamentSize(), withName));
            item.setNameExtra(pricingService.nameExtraFor(row.kind(), withName));
            item.setProductionStatus(custom ? ProductionStatus.NOT_STARTED : ProductionStatus.FINISHED);
            item.setSoldOnDay(soldOn);
            item.setStaffNote(staffNote(row.staffNote()));
            item.setPosition(position++);

            // Handoff
            item.setDeliveryKind(row.deliveryKind());
            boolean post = row.deliveryKind() == DeliveryKind.POST;
            MarketDay handoffDay = post ? null : index.byId(row.marketDayId()).orElse(null);
            if (!post && row.marketDayId() != null && handoffDay == null) {
                throw new BadRequestException("Choose a calendar day.").code("VALIDATION")
                        .field("items[" + (position - 1) + "].marketDayId");
            }
            LocalDate handoff;
            if (post) {
                handoff = shippingWindow.collectionDate();
                item.setArrivalFrom(shippingWindow.arrivalFrom());
                item.setArrivalTo(shippingWindow.arrivalTo());
            } else if (handoffDay != null) {
                // A finished ornament may be handed over on the spot on any day.
                if (custom && handoffDay.getMarket().getKind() != MarketKind.MARKET) {
                    throw new BadRequestException("Choose a market day for the pickup");
                }
                handoff = handoffDay.getDate();
            } else if (!custom && row.deliveryKind() == DeliveryKind.MARKET) {
                handoff = index.today(); // finished ornament handed over on the spot
                handoffDay = soldOn;
            } else {
                throw new BadRequestException("Choose a pickup day");
            }
            if (handoff.isBefore(index.today())) throw new BadRequestException("That pickup day has already passed");
            item.setHandoffDate(handoff);
            if (row.deliveryKind() == DeliveryKind.MARKET && handoffDay != null
                    && handoffDay.getMarket().getKind() == MarketKind.MARKET) {
                item.setHandoffDay(handoffDay);
            }
            Double pickupHour = row.deliveryKind() == DeliveryKind.MARKET && row.pickupHour() != null ? Hours.snap(row.pickupHour()) : null;
            if (pickupHour != null && handoffDay != null) {
                double open = Hours.of(handoffDay.getOpenTime());
                double close = Hours.of(handoffDay.getCloseTime());
                if (pickupHour < open - Hours.EPS || pickupHour >= close) throw new BadRequestException("Pickup hour is outside market hours");
                if (index.isToday(handoffDay) && pickupHour < index.nowHour() - Hours.EPS) throw new BadRequestException("That pickup hour has already passed");
            }
            item.setPickUpTime(pickupHour == null ? null : Hours.toTime(pickupHour));

            // Painting
            if (custom) {
                if (row.deliveryKind() == DeliveryKind.MARKET && pickupHour == null) {
                    throw new BadRequestException("Choose a pickup hour before planning the painting time");
                }
                if (row.paintDate() == null || row.paintStart() == null || row.paintEnd() == null) {
                    throw new BadRequestException("Custom ornament needs a paint slot");
                }
                s.assertPaintingLocation(row.paintDate(), item.getHandoffDay());
                double start = Hours.snap(row.paintStart());
                double end = Hours.snap(row.paintEnd());
                MarketDay md = index.dayByDate(row.paintDate(), row.marketId()).or(() -> index.dayByDate(row.paintDate()))
                        .orElseThrow(() -> new BadRequestException("Cannot place paint block: no market day"));
                String movingId = moving == null ? null : moving.getId().toString();
                boolean clashExisting = s.busyOn(md.getDate(), movingId).stream().anyMatch(b -> Hours.overlap(start, end, b.start(), b.end()));
                // By count: while the day is open and has a slot left, the session may end after the painting hours.
                LocalDate paintDay = md.getDate();
                long sameDayNew = newBlockDates.stream().filter(paintDay::equals).count();
                boolean slotLeft = s.paintingOpen(paintDay) && s.paintingsOn(paintDay, movingId) + sameDayNew < s.maxPaintings(paintDay);
                boolean outside = end <= start
                        || start < s.paintingOpenHour(md.getDate()) - Hours.EPS
                        || end > (slotLeft ? s.latestPaintEnd(paintDay) : s.paintingCloseHour(paintDay)) + Hours.EPS
                        || md.getDate().isBefore(index.today())
                        || (index.isToday(md) && start < index.nowHour())
                        || (move != null && moveDestination.getDate().equals(md.getDate())
                            && Hours.overlap(start, end, move.to().startHour(), move.to().endHour()));
                if (outside) throw new BadRequestException("Choose a paint time before pickup, within working hours.");
                AgendaService.assertBeforeHandoff(row.deliveryKind(), handoff, pickupHour, md.getDate(), end, false);
                boolean clashNew = false;
                for (int k = 0; k < newBlocks.size(); k++) {
                    if (newBlockDates.get(k).equals(md.getDate()) && Hours.overlap(start, end, newBlocks.get(k)[0], newBlocks.get(k)[1])) clashNew = true;
                }
                if (clashExisting || clashNew) throw new ConflictException("That hour is taken · change / place on board");
                newBlocks.add(new double[]{start, end});
                newBlockDates.add(md.getDate());
                item.setPaintStart(md.getDate().atTime(Hours.toTime(start)));
                item.setPaintEnd(md.getDate().atTime(Hours.toTime(end)));
            }

            if (custom) inventoryService.deductItem(item);
            else item.setMarketOrnament(marketStockService.sell(row.marketOrnamentId()));
            total = total.add(item.getCost());
            item.setOrder(order);
            order.getOrderItems().add(item);
        }
        if (req.chargedTotal() != null) {
            BigDecimal charged = req.chargedTotal().setScale(2, java.math.RoundingMode.HALF_UP);
            if (charged.compareTo(total) > 0) {
                throw new BadRequestException("The sale price can't be higher than the list price.")
                        .code("VALIDATION").field("chargedTotal");
            }
            order.setDiscount(total.subtract(charged));
            total = charged;
        }
        order.setTotal(total);

        if (moving != null) {
            LocalDate to = moveDestination.getDate();
            moving.setPaintStart(to.atTime(Hours.toTime(move.to().startHour())));
            moving.setPaintEnd(to.atTime(Hours.toTime(move.to().endHour())));
        }
        order.setIdempotencyKey(idempotencyKey);
        orderRepository.save(order);
        events.publishEvent(OrderNotification.from(order, OrderNotification.Kind.SALE_CREATED));
        return mapper.order(order);
    }

    private static Address shippingAddress(List<CreateSaleItemRequest> postItems) {
        Address address = null;
        for (var item : postItems) {
            if (item.address() == null) continue;
            AustrianPost.requireAddress(item.address());
            Address candidate = toAddress(item.address());
            if (address != null && !address.equals(candidate)) {
                throw new BadRequestException("Use one shipping address per order.").code("VALIDATION").field("address");
            }
            address = candidate;
        }
        // Owner, 2026-12-10: the address is never asked in New sale; it comes from Customer details or the QR form
        // (a ready-made piece only travels with a personalised one, which waits for the form anyway).
        return address;
    }

    private static MarketDay saleMarketDay(CalendarIndex index, UUID id) {
        List<MarketDay> openStalls = index.marketDaysOn(index.today());
        if (id == null && openStalls.size() <= 1) return openStalls.stream().findFirst().orElse(null);
        return openStalls.stream().filter(day -> day.getId().equals(id)).findFirst()
                .orElseThrow(() -> new BadRequestException("Choose the market where this sale took place.")
                        .code("VALIDATION").field("soldOnMarketDayId"));
    }

    // ─── Updates ────────────────────────────────────────────────────────────

    @Transactional
    public OrderDto updatePaymentState(UUID orderId, PaymentState state, PaymentMethod method, BigDecimal amountPaid) {
        // Same lock and row lock as the Send link webhook and pay page, so a card payment cannot land in between.
        calendarService.lockSchedule();
        Order order = orderRepository.findForHandover(orderId).orElseThrow(() -> new ResourceNotFoundException("Order not found"));
        requireActive(order);
        if (order.isAwaitingPayment()) throw new ConflictException("This web order is waiting for its online payment.").code("PAYMENT_PENDING");
        // Staff checked a mismatched Stripe payment by hand: recording a payment (paid or deposit) resolves the review.
        if (order.isPaymentReview()) {
            if (state == PaymentState.UNPAID) {
                throw new ConflictException("Check this payment in Stripe first, then record it as paid or deposit.").code("PAYMENT_PENDING");
            }
            order.setCheckoutStatus(com.artwithgab.awg_tracking.enums.CheckoutStatus.CONFIRMED);
        }
        received(order, state, amountPaid); // validate before anything reaches Stripe
        // Owner, 2026-12-11: with a payment link open, staff never record cash or card from the payment panel (the
        // customer could pay twice). The money is taken at handover ("collect and hand over"), or staff stop the
        // online payment first. Recording money that already arrived online and is under review stays allowed.
        if (state != PaymentState.UNPAID && order.isAwaitingOnlinePayment() && !order.isOnlinePaymentReview()) {
            throw new ConflictException("The customer has a payment link open. Take the money at handover, or stop the online payment first.")
                    .code("ONLINE_PAYMENT_OPEN");
        }
        boolean confirmationOwed = false;
        if (state != PaymentState.UNPAID) {
            // Online money checked in Stripe ends the Send link request; a held confirmation goes out with it.
            confirmationOwed = onlinePayments.clearRequest(order);
            // Staff checked the online payment in Stripe and recorded it by hand.
            order.setOnlinePaymentReview(false);
        } else if (order.isAwaitingOnlinePayment()) {
            // What is owed online changes with what was received: the open page closes, the link opens a new one.
            onlinePayments.closeBeforeChange(order);
        }
        boolean changed = applyPayment(order, state, method, amountPaid);
        if (confirmationOwed) events.publishEvent(OrderNotification.from(order, OrderNotification.Kind.ORDER_CONFIRMED));
        else if (changed) events.publishEvent(OrderNotification.from(order, OrderNotification.Kind.PAYMENT_CHANGED));
        return mapper.order(order);
    }

    /**
     * Staff changes what a stall sale costs after the fact (a discount given at the stall, or undoing one).
     * The list price (total + discount) never changes; payments follow the new total so revenue stays right.
     */
    @Transactional
    public OrderDto updateChargedTotal(UUID orderId, BigDecimal chargedTotal) {
        calendarService.lockSchedule();
        Order order = orderRepository.findForHandover(orderId).orElseThrow(() -> new ResourceNotFoundException("Order not found"));
        requireActive(order);
        if (order.getSource() == com.artwithgab.awg_tracking.enums.OrderSource.WEB) {
            throw new ConflictException("Web shop orders were paid online; their price can't be changed here.").code("WEB_ORDER_PRICE");
        }
        BigDecimal discount = order.getDiscount() == null ? BigDecimal.ZERO : order.getDiscount();
        BigDecimal list = order.getTotal().add(discount);
        BigDecimal charged = chargedTotal.setScale(2, java.math.RoundingMode.HALF_UP);
        if (charged.signum() < 0 || charged.compareTo(list) > 0) {
            throw new BadRequestException("The sale price can't be higher than the list price.").code("VALIDATION").field("chargedTotal");
        }
        BigDecimal oldTotal = order.getTotal();
        // An open Send link page would charge the old amount: closed before the change (a page paid meanwhile refuses it).
        if (order.isAwaitingOnlinePayment() && oldTotal.compareTo(charged) != 0) onlinePayments.closeBeforeChange(order);
        PaymentState oldState = order.getPaymentState();
        BigDecimal received = order.getAmountPaid() == null ? BigDecimal.ZERO : order.getAmountPaid();
        order.setDiscount(list.subtract(charged));
        order.setTotal(charged);
        // Keep received money consistent with the new total, but never record money that was not received:
        // raising the price on a paid order leaves the rest open as a deposit.
        if (received.compareTo(charged) >= 0 && (oldState == PaymentState.PAID || oldState == PaymentState.DEPOSIT)) {
            order.setPaymentState(PaymentState.PAID);
            order.setAmountPaid(charged);
        } else if (oldState == PaymentState.PAID) {
            order.setPaymentState(received.signum() > 0 ? PaymentState.DEPOSIT : PaymentState.UNPAID);
        }
        boolean changed = oldTotal.compareTo(charged) != 0 || oldState != order.getPaymentState()
                || received.compareTo(order.getAmountPaid() == null ? BigDecimal.ZERO : order.getAmountPaid()) != 0;
        // Nothing left to pay online (paid by the new price, or free): the request ends and a held confirmation goes out.
        boolean confirmationOwed = order.getOnlinePaymentMode() != null
                && (order.getPaymentState() == PaymentState.PAID || charged.signum() == 0) && onlinePayments.clearRequest(order);
        if (confirmationOwed) events.publishEvent(OrderNotification.from(order, OrderNotification.Kind.ORDER_CONFIRMED));
        // Same event as a payment change, so the invoice and the customer's payment mail follow the new price.
        else if (changed && oldState != PaymentState.UNPAID) events.publishEvent(OrderNotification.from(order, OrderNotification.Kind.PAYMENT_CHANGED));
        return mapper.order(order);
    }

    /**
     * Staff move a stall sale to the market it really happened at (e.g. the market was loaded after the sale).
     * Only a market open on the sale's own day can be chosen; finished pieces handed over at the sale move with it.
     * Custom pickups and painting are not touched.
     */
    @Transactional
    public OrderDto changeSaleMarket(UUID orderId, UUID marketDayId) {
        Order order = findOrderOrThrow(orderId);
        requireActive(order);
        if (order.getSource() == com.artwithgab.awg_tracking.enums.OrderSource.WEB) {
            throw new ConflictException("Web shop orders are not sold at a stall.").code("WEB_ORDER_MARKET");
        }
        CalendarIndex index = calendarService.snapshot();
        MarketDay target = index.byId(marketDayId)
                .orElseThrow(() -> new BadRequestException("Choose a market day.").code("VALIDATION").field("marketDayId"));
        if (target.getMarket().getKind() != MarketKind.MARKET) {
            throw new BadRequestException("Choose a stall market, not a home day.").code("VALIDATION").field("marketDayId");
        }
        LocalDate saleDate = order.getCreatedAt().atZone(java.time.ZoneId.of("Europe/Vienna")).toLocalDate();
        if (!target.getDate().equals(saleDate)) {
            throw new BadRequestException("Choose a market that was open on the day of the sale (" + saleDate + ").")
                    .code("VALIDATION").field("marketDayId");
        }
        for (OrderItem item : order.getOrderItems()) {
            MarketDay previous = item.getSoldOnDay();
            item.setSoldOnDay(target);
            boolean handedOverAtSale = item.getItemKind() != ItemKind.CUSTOM && item.getDeliveryKind() == DeliveryKind.MARKET
                    && saleDate.equals(item.getHandoffDate())
                    && (item.getHandoffDay() == null || item.getHandoffDay().equals(previous));
            if (handedOverAtSale) item.setHandoffDay(target);
        }
        return mapper.order(order);
    }

    /** Sets the payment fields; returns whether the state or amount changed. Publishes nothing. */
    private boolean applyPayment(Order order, PaymentState state, PaymentMethod method, BigDecimal amountPaid) {
        BigDecimal received = received(order, state, amountPaid);
        boolean changed = order.getPaymentState() != state || order.getAmountPaid().compareTo(received) != 0;
        order.setPaymentState(state);
        order.setAmountPaid(received);
        if (state == PaymentState.UNPAID) order.setPaymentMethod(null);
        else if (method != null) order.setPaymentMethod(method);
        return changed;
    }

    /** What a payment state means in euros for this order; refuses an impossible deposit. Changes nothing. */
    private static BigDecimal received(Order order, PaymentState state, BigDecimal amountPaid) {
        BigDecimal total = order.getTotal();
        BigDecimal received = switch (state) {
            case UNPAID -> BigDecimal.ZERO;
            case PAID -> total;
            // 50 % by default; a customer may leave more (or less) when there is no change.
            case DEPOSIT -> amountPaid == null ? total.divide(BigDecimal.TWO, 2, java.math.RoundingMode.HALF_UP)
                    : amountPaid.setScale(2, java.math.RoundingMode.HALF_UP);
        };
        if (state == PaymentState.DEPOSIT && (received.signum() <= 0 || received.compareTo(total) >= 0)) {
            throw new BadRequestException("A deposit must be more than 0 and less than the total.");
        }
        return received;
    }

    @Transactional
    public void setHandedOver(UUID orderId, boolean handedOver, List<UUID> itemIds) {
        setHandedOver(orderId, handedOver, itemIds, null);
    }

    @Transactional
    public void setHandedOver(UUID orderId, boolean handedOver, List<UUID> itemIds, String trackingNumber) {
        setHandedOver(orderId, handedOver, itemIds, trackingNumber, null);
    }

    /**
     * Hands items over; with {@code collectMethod} the rest is recorded as paid in the same transaction, so the
     * customer gets one e-mail: the thank-you (which shows the payment) or, for a parcel, "on its way" plus the payment.
     */
    @Transactional
    public void setHandedOver(UUID orderId, boolean handedOver, List<UUID> itemIds, String trackingNumber, PaymentMethod collectMethod) {
        setHandedOver(orderId, handedOver, itemIds, trackingNumber, collectMethod, false);
    }

    /**
     * {@code byHand}: the owner brings the Post parcel to the customer himself (owner, 2026-12-19). No "on its way
     * with Austrian Post" e-mail and no tracking number: the parcel is delivered at once and the customer gets only the
     * thank-you e-mail, once.
     */
    @Transactional
    public void setHandedOver(UUID orderId, boolean handedOver, List<UUID> itemIds, String trackingNumber, PaymentMethod collectMethod,
                              boolean byHand) {
        if (byHand && !handedOver) throw new BadRequestException("Only a handover can be by hand.").code("VALIDATION");
        if (byHand && trackingNumber != null && !trackingNumber.isBlank()) {
            throw new BadRequestException("A parcel delivered by hand has no tracking number.").code("VALIDATION").field("trackingNumber");
        }
        calendarService.lockSchedule();
        Order order = orderRepository.findForHandover(orderId).orElseThrow(() -> new ResourceNotFoundException("Order not found"));
        requireActive(order);
        var items = order.getOrderItems();
        var selected = itemIds == null ? items : items.stream().filter(i -> itemIds.contains(i.getId())).toList();
        if (itemIds != null && (itemIds.isEmpty() || selected.size() != new java.util.HashSet<>(itemIds).size() || selected.size() != itemIds.size())) {
            throw new BadRequestException("Select valid items from this order.");
        }
        if (handedOver && selected.stream().anyMatch(i -> i.getProductionStatus() != ProductionStatus.FINISHED)) {
            throw new ConflictException("Finish all ornaments before marking handed over");
        }
        // Since 2026-12-10 a Post sale may start without an address (Customer details or the QR form add it later):
        // a parcel never leaves without one.
        boolean shipsNow = handedOver && selected.stream().anyMatch(i -> i.getDeliveryKind() == DeliveryKind.POST && !i.isHandedOver());
        if (byHand && !shipsNow) throw new BadRequestException("Select the Post parcel to deliver by hand.").code("VALIDATION");
        if (byHand && order.postItems().stream().anyMatch(i -> !i.isHandedOver() && !selected.contains(i))) {
            throw new BadRequestException("The whole Post parcel is delivered by hand at once.").code("VALIDATION");
        }
        if (byHand && order.getTrackingNumber() != null) {
            throw new ConflictException("This parcel has a Post tracking number: Austrian Post delivers it.").code("POST_HAS_NUMBER");
        }
        // By hand the owner knows where to go: the address may still be missing.
        if (shipsNow && !byHand && !hasShippingAddress(order)) {
            throw new ConflictException("Add the Post address in Customer details before handing the parcel to Post.").code("POST_ADDRESS_MISSING");
        }
        // Owner, 2026-12-19: a parcel goes to Post only with its tracking number (without one the owner delivers it by
        // hand), and a parcel with Post keeps its number: a blank one never wipes it.
        boolean numberNeeded = !byHand && !order.isDeliveredByHand() && !order.isPostClosed() && (shipsNow
                || handedOver && selected.stream().anyMatch(i -> i.getDeliveryKind() == DeliveryKind.POST && i.isHandedOver()));
        // A Post parcel that stays with Post after this call (e.g. only a Market ornament is undone) keeps its number:
        // a blank one must not wipe it and stop the post.at check.
        boolean postStaysShipped = !order.postItems().isEmpty()
                && order.postItems().stream().allMatch(i -> selected.contains(i) ? handedOver : i.isHandedOver());
        boolean keepsNumber = !byHand && !order.isDeliveredByHand() && !order.isPostClosed() && postStaysShipped
                && order.getTrackingNumber() != null;
        if (trackingNumber != null) {
            if (items.stream().noneMatch(i -> i.getDeliveryKind() == DeliveryKind.POST)) {
                throw new BadRequestException("This order has no Post shipment.").code("VALIDATION").field("trackingNumber");
            }
            if (order.getAnonymizedAt() != null) {
                throw new ConflictException("The shipment details have expired.").field("trackingNumber");
            }
            String number = AustrianPost.trackingNumber(trackingNumber);
            if (number != null && order.isDeliveredByHand()) {
                throw new ConflictException("This parcel was delivered by hand: it has no tracking number.").code("POST_BY_HAND").field("trackingNumber");
            }
            // Closed by V30 without a number: a number now would follow it again and write to the customer.
            if (number != null && order.isPostClosed()) {
                throw new ConflictException("This parcel is already delivered.").code("POST_DELIVERED").field("trackingNumber");
            }
            if (number == null && (numberNeeded || keepsNumber)) throw numberRequired();
            // Post numbers are case-insensitive: only a different number is a different parcel.
            boolean same = number == null ? order.getTrackingNumber() == null : number.equalsIgnoreCase(order.getTrackingNumber());
            // What the customer was told stays with the old number (Order.postMailNumber): PostTrackingService sends
            // the new one once post.at knows it, so a typo fixed a minute later never reaches the customer.
            if (!same) order.clearPostStatus();
            order.setTrackingNumber(number);
        }
        if (numberNeeded && order.getTrackingNumber() == null) throw numberRequired();
        boolean paid = false;
        boolean confirmationOwed = false;
        if (handedOver && collectMethod == null && order.isAwaitingOnlinePayment()) {
            throw new ConflictException("This order is waiting for its online payment. Collect the payment or stop the online payment first.")
                    .code("ONLINE_PAYMENT_PENDING");
        }
        // The rest of a Post order is paid before the parcel leaves (the iPad asks for it; a stale screen or another
        // device must not skip it, e.g. after an online deposit).
        if (shipsNow && collectMethod == null && order.balanceDue().signum() > 0) {
            throw new ConflictException("Collect the remaining balance before handing the parcel to Post.").code("POST_BALANCE_DUE");
        }
        if (handedOver && collectMethod != null) {
            if (order.isAwaitingPayment() || order.isPaymentReview() || order.isOnlinePaymentReview()) {
                throw new ConflictException("Check the online payment in Stripe before handover.").code("PAYMENT_PENDING");
            }
            // Collected at the stall: the Send link request ends (the handover e-mail confirms everything).
            confirmationOwed = onlinePayments.clearRequest(order);
            // A stale dialog must not rewrite a payment another device already recorded.
            if (order.getPaymentState() != PaymentState.PAID) paid = applyPayment(order, PaymentState.PAID, collectMethod, null);
        }
        boolean alreadyShipped = order.isPostShipped();
        if (shipsNow && order.isPreorder()) {
            // A pre-order was planned months ahead and shown as a month: from here on the customer reads dates,
            // so they are counted from the day the parcel really leaves.
            LocalDate leaves = LocalDate.now(clock);
            PostShipping.Window real = shippingService.preorderCalendar(pricingService.current()).arrivalFor(leaves);
            selected.stream().filter(i -> i.getDeliveryKind() == DeliveryKind.POST && !i.isHandedOver()).forEach(i -> {
                i.setHandoffDate(leaves);
                i.setArrivalFrom(real.arrivalFrom());
                i.setArrivalTo(real.arrivalTo());
            });
        }
        if (!handedOver) restorePreorderPlan(order, selected);
        selected.forEach(i -> i.setHandedOver(handedOver));
        boolean completed = updateHandover(order);
        boolean shipped = !alreadyShipped && order.isPostShipped();
        // The thank-you and "on its way" mails show the payment; a partial hand-over still confirms the collected rest.
        if (paid && !shipped && !completed) {
            events.publishEvent(OrderNotification.from(order, confirmationOwed ? OrderNotification.Kind.ORDER_CONFIRMED : OrderNotification.Kind.PAYMENT_CHANGED));
        }
        if (shipped && byHand) {
            deliveredByHand(order, paid, confirmationOwed);
        } else if (shipped) {
            // "On its way" carries the number saved now: the customer has been told it, if there is one and they have
            // an e-mail address. Otherwise what they were told before stands (a re-sent parcel is not announced twice).
            String mail = order.getCustomer() == null ? null : order.getCustomer().getEmail();
            if (order.getTrackingNumber() != null && mail != null && !mail.isBlank()) order.markPostNumberTold();
            events.publishEvent(OrderNotification.from(order, OrderNotification.Kind.POST_SHIPPED));
        } else if (completed) {
            events.publishEvent(OrderNotification.from(order, OrderNotification.Kind.HANDED_OVER));
        }
    }

    private static com.artwithgab.awg_tracking.exception.ApiException numberRequired() {
        return new BadRequestException("Enter the Post tracking number, or deliver the parcel by hand.")
                .code("POST_NUMBER_REQUIRED").field("trackingNumber");
    }

    /**
     * Saves the Post tracking number of a parcel that already left (Deliveries: "Add number"). The customer gets it
     * from PostTrackingService at its next check, once post.at knows the number.
     */
    @Transactional
    public void setTrackingNumber(UUID orderId, String trackingNumber) {
        if (trackingNumber == null || trackingNumber.isBlank()) throw numberRequired();
        // Same lock order as every other write here (schedule, then order), or two staff actions could deadlock.
        calendarService.lockSchedule();
        Order order = orderRepository.findForHandover(orderId).orElseThrow(() -> new ResourceNotFoundException("Order not found"));
        if (!order.isPostShipped()) throw new ConflictException("The parcel has not left yet.");
        setHandedOver(orderId, true, order.postItems().stream().map(OrderItem::getId).toList(), trackingNumber.strip());
    }

    /**
     * A parcel that left without a tracking number, marked delivered by the owner: it moves to Delivered and the
     * customer gets the thank-you e-mail. Repeating it changes nothing. Since 2026-12-19 a parcel only leaves with a
     * number (POST_HAS_NUMBER here) and V30 closed the older ones as delivered (POST_DELIVERED here).
     */
    @Transactional
    public void setDeliveredByHand(UUID orderId) {
        calendarService.lockSchedule();
        Order order = orderRepository.findForHandover(orderId).orElseThrow(() -> new ResourceNotFoundException("Order not found"));
        requireActive(order);
        if (order.getAnonymizedAt() != null) throw new ConflictException("The shipment details have expired.");
        if (order.postItems().isEmpty()) throw new BadRequestException("This order has no Post parcel.").code("VALIDATION");
        if (!order.isPostShipped()) throw new ConflictException("The parcel has not left yet.");
        if (order.isDeliveredByHand()) return;
        if (order.getTrackingNumber() != null) {
            throw new ConflictException("This parcel has a Post tracking number: Austrian Post delivers it.").code("POST_HAS_NUMBER");
        }
        // Closed silently by V30: no thank-you e-mail now, weeks later.
        if (order.getPostDeliveredAt() != null) throw new ConflictException("This parcel is already delivered.").code("POST_DELIVERED");
        deliveredByHand(order, false, false);
    }

    /**
     * Delivered now by the owner. The thank-you e-mail goes once per parcel, even after an undo and a redo; the event
     * always goes, so the invoice follows the handover. A redo that collected money confirms the payment instead.
     */
    private void deliveredByHand(Order order, boolean paid, boolean confirmationOwed) {
        boolean thanked = order.getPostDeliveryMailedAt() != null;
        order.markDeliveredByHand(clock.instant());
        String mail = order.getCustomer() == null ? null : order.getCustomer().getEmail();
        boolean canMail = mail != null && !mail.isBlank();
        if (!thanked) {
            if (canMail) order.setPostDeliveryMailedAt(clock.instant());
            events.publishEvent(OrderNotification.from(order, OrderNotification.Kind.POST_BY_HAND));
        } else if (paid) {
            events.publishEvent(OrderNotification.from(order, confirmationOwed ? OrderNotification.Kind.ORDER_CONFIRMED : OrderNotification.Kind.PAYMENT_CHANGED));
        } else {
            events.publishEvent(OrderNotification.from(order, OrderNotification.Kind.POST_BY_HAND_AGAIN));
        }
    }

    private boolean updateHandover(Order order) {
        // A parcel taken back (undo, or an ornament back to painting) is followed again from scratch when it leaves.
        if (!order.isPostShipped() && (order.getPostStatusKey() != null || order.getPostDeliveredAt() != null)) order.clearPostStatus();
        boolean complete = !order.getOrderItems().isEmpty() && order.getOrderItems().stream().allMatch(OrderItem::isHandedOver);
        boolean changed = order.isHandedOver() != complete;
        order.setHandedOver(complete);
        if (changed) order.setHandedOverAt(complete ? clock.instant() : null);
        return changed && complete;
    }

    /** Changes one item's production status; un-finishing an item also undoes the handoff. */
    @Transactional
    public void setItemStatus(UUID orderId, UUID itemId, ProductionStatus status) {
        calendarService.lockSchedule();
        Order order = orderRepository.findForHandover(orderId).orElseThrow(() -> new ResourceNotFoundException("Order not found"));
        requireActive(order);
        OrderItem item = order.getOrderItems().stream().filter(i -> i.getId().equals(itemId)).findFirst()
                .orElseThrow(() -> new ResourceNotFoundException("Item not found"));
        boolean wasFinished = item.getProductionStatus() == ProductionStatus.FINISHED;
        // Owner, 2026-12-10: "solo cuando se paga se puede continuar". A painting already under way may still finish.
        if (order.isAwaitingOnlinePayment() && item.getProductionStatus() == ProductionStatus.NOT_STARTED && status != ProductionStatus.NOT_STARTED) {
            throw new ConflictException("Painting starts once the online payment is confirmed.").code("ONLINE_PAYMENT_PENDING");
        }
        if (!wasFinished && status == ProductionStatus.FINISHED) shortenFinishedSession(item);
        if (wasFinished && status != ProductionStatus.FINISHED && item.getPaintStart() != null && !order.isUnconfirmedWeb()) {
            AgendaService.Snapshot schedule = agendaService.snapshot();
            LocalDate date = item.getPaintStart().toLocalDate();
            double start = Math.max(Hours.of(item.getPaintStart().toLocalTime()), schedule.paintElapsedUntil(date));
            double end = Hours.of(item.getPaintEnd().toLocalTime());
            if (start < end && schedule.busyOn(date, itemId.toString()).stream().anyMatch(b -> Hours.overlap(start, end, b.start(), b.end()))) {
                throw new ConflictException("Another session has booked this painting time.");
            }
        }
        item.setProductionStatus(status);
        if (!wasFinished && status == ProductionStatus.FINISHED && order.getOrderItems().stream().allMatch(i -> i.getProductionStatus() == ProductionStatus.FINISHED)) {
            events.publishEvent(OrderNotification.from(order, OrderNotification.Kind.ALL_FINISHED));
        }
        if (status != ProductionStatus.FINISHED && item.isHandedOver()) {
            restorePreorderPlan(order, List.of(item));
            item.setHandedOver(false);
            updateHandover(order);
        }
    }

    /** Sets or clears (blank) one ornament's staff-only note. The customer never sees it. */
    @Transactional
    public void setItemStaffNote(UUID orderId, UUID itemId, String note) {
        Order order = orderRepository.findForHandover(orderId).orElseThrow(() -> new ResourceNotFoundException("Order not found"));
        requireActive(order);
        OrderItem item = order.getOrderItems().stream().filter(i -> i.getId().equals(itemId)).findFirst()
                .orElseThrow(() -> new ResourceNotFoundException("Item not found"));
        item.setStaffNote(staffNote(note));
    }

    /** Trimmed staff note, or null when blank. Longer than 1000 characters is refused. */
    private static String staffNote(String note) {
        if (note == null || note.isBlank()) return null;
        String trimmed = note.trim();
        if (trimmed.length() > 1000) {
            throw new BadRequestException("The staff note can be at most 1000 characters.").code("VALIDATION").field("note");
        }
        return trimmed;
    }

    /**
     * Staff re-arrange one ornament's handoff: another market day and hour for a pickup, or another Post day for
     * the order's parcel (its Post ornaments travel together). The fields sent decide the kind, so a pickup can
     * become Post ({@code postDate}) and a Post ornament a pickup ({@code marketDayId}). The paint session is
     * not touched, so it must already fit the new handoff. Price and fee stay as sold. No e-mail is sent: Track
     * shows the new day.
     */
    @Transactional
    public void changeItemHandoff(UUID orderId, UUID itemId, UUID marketDayId, Double pickupHour, LocalDate postDate) {
        if (marketDayId != null && postDate != null) {
            throw new BadRequestException("Choose either a market day or a Post day, not both.").code("VALIDATION").field("postDate");
        }
        calendarService.lockSchedule();
        Order order = orderRepository.findForHandover(orderId).orElseThrow(() -> new ResourceNotFoundException("Order not found"));
        requireActive(order);
        if (order.isUnconfirmedWeb()) {
            throw new ConflictException("This web order is waiting for its online payment.").code("PAYMENT_PENDING");
        }
        OrderItem item = order.getOrderItems().stream().filter(i -> i.getId().equals(itemId)).findFirst()
                .orElseThrow(() -> new ResourceNotFoundException("Item not found"));
        if (item.isHandedOver() || order.isHandedOver()) {
            throw new ConflictException("This ornament is already handed over.").code("ALREADY_HANDED_OVER");
        }
        if (pickupHour != null && !Double.isFinite(pickupHour)) {
            throw new BadRequestException("Choose a pickup hour.").code("VALIDATION").field("pickupHour");
        }
        if (item.getDeliveryKind() == DeliveryKind.DELIVERY) {
            throw new ConflictException("Vienna deliveries cannot be changed here.").code("HANDOFF_FIXED");
        }
        DeliveryKind current = item.getDeliveryKind();
        DeliveryKind target = postDate != null ? DeliveryKind.POST : marketDayId != null ? DeliveryKind.MARKET : current;
        AgendaService.Snapshot s = agendaService.snapshot();
        CalendarIndex index = s.index();
        switch (target) {
            case MARKET -> {
                if (marketDayId == null) throw new BadRequestException("Choose a pickup day.").code("VALIDATION").field("marketDayId");
                MarketDay day = index.byId(marketDayId).filter(d -> d.getMarket().getKind() == MarketKind.MARKET)
                        .orElseThrow(() -> new BadRequestException("Choose a market day for the pickup.").code("VALIDATION").field("marketDayId"));
                if (day.getDate().isBefore(index.today())) {
                    throw new BadRequestException("That pickup day has already passed.").code("VALIDATION").field("marketDayId");
                }
                boolean custom = item.getItemKind() == ItemKind.CUSTOM;
                if (custom && pickupHour == null) throw new BadRequestException("Choose a pickup hour.").code("VALIDATION").field("pickupHour");
                Double hour = pickupHour == null ? null : Hours.snap(pickupHour);
                if (hour != null) {
                    if (hour < Hours.of(day.getOpenTime()) - Hours.EPS || hour >= Hours.of(day.getCloseTime())) {
                        throw new BadRequestException("Pickup hour is outside market hours.").code("VALIDATION").field("pickupHour");
                    }
                    if (index.isToday(day) && hour < index.nowHour() - Hours.EPS) {
                        throw new BadRequestException("That pickup hour has already passed.").code("VALIDATION").field("pickupHour");
                    }
                }
                if (custom && item.getProductionStatus() != ProductionStatus.FINISHED && item.getPaintStart() != null) {
                    LocalDate paintDate = item.getPaintStart().toLocalDate();
                    double paintEnd = Hours.of(item.getPaintEnd().toLocalTime());
                    if (paintDate.isAfter(day.getDate()) || (paintDate.equals(day.getDate()) && hour != null && paintEnd > hour + Hours.EPS)) {
                        throw new ConflictException(paintedLaterMessage("This ornament is", paintDate, paintEnd, "pickup")).code("PAINT_AFTER_HANDOFF");
                    }
                    // A new same-day promise still needs Gaby at that stall; changing only the hour of an agreed pickup does not.
                    boolean sameDay = current == DeliveryKind.MARKET
                            && index.pickupDay(item).map(was -> was.getId().equals(day.getId())).orElse(false);
                    if (!sameDay) s.assertPaintingLocation(paintDate, day);
                }
                if (current == DeliveryKind.POST) {
                    // The rest of the parcel stays Post; finished pieces may only travel with a personalised one.
                    List<OrderItem> rest = order.getOrderItems().stream()
                            .filter(i -> i != item && i.getDeliveryKind() == DeliveryKind.POST && !i.isHandedOver()).toList();
                    if (!rest.isEmpty() && rest.stream().noneMatch(i -> i.getItemKind() == ItemKind.CUSTOM)) {
                        throw new ConflictException("Finished ornaments can only ship with a personalised ornament in the same parcel. "
                                + "Change their delivery first.").code("SHIPPING_NEEDS_CUSTOM");
                    }
                }
                item.setDeliveryKind(DeliveryKind.MARKET);
                item.setHandoffDate(day.getDate());
                item.setHandoffDay(day);
                item.setPickUpTime(hour == null ? null : Hours.toTime(hour));
                item.setArrivalFrom(null);
                item.setArrivalTo(null);
            }
            case POST -> {
                if (postDate == null) throw new BadRequestException("Choose a Post day.").code("VALIDATION").field("postDate");
                if (postDate.isBefore(index.today())) {
                    throw new BadRequestException("That day has already passed.").code("VALIDATION").field("postDate");
                }
                var prices = pricingService.current();
                // A pre-order ships after the season: the "before Christmas" limit is not its limit.
                PostShipping calendar = item.getOrder().isPreorder() ? shippingService.preorderCalendar(prices) : shippingService.calendar(prices);
                // By hand any working day works; automatic planning keeps to the collection days.
                if (!calendar.takesParcelsOn(postDate)) {
                    throw new BadRequestException("The Post does not take parcels on that day.").code("VALIDATION").field("postDate");
                }
                List<OrderItem> parcel = order.getOrderItems().stream()
                        .filter(i -> (i == item || i.getDeliveryKind() == DeliveryKind.POST) && !i.isHandedOver()).toList();
                if (current == DeliveryKind.MARKET && item.getItemKind() != ItemKind.CUSTOM
                        && (!prices.finishedWithCustom() || parcel.stream().noneMatch(i -> i.getItemKind() == ItemKind.CUSTOM))) {
                    throw new ConflictException("A finished ornament can only go by Post together with a personalised Post ornament of the same order.")
                            .code("SHIPPING_NEEDS_CUSTOM");
                }
                for (OrderItem each : parcel) {
                    if (each.getItemKind() == ItemKind.CUSTOM && each.getProductionStatus() != ProductionStatus.FINISHED
                            && each.getPaintStart() != null && each.getPaintStart().toLocalDate().isAfter(postDate)) {
                        throw new ConflictException(paintedLaterMessage("An ornament of this parcel is", each.getPaintStart().toLocalDate(),
                                Hours.of(each.getPaintEnd().toLocalTime()), "Post day")).code("PAINT_AFTER_HANDOFF");
                    }
                }
                PostShipping.Window window = calendar.arrivalFor(postDate);
                for (OrderItem each : parcel) {
                    each.setDeliveryKind(DeliveryKind.POST);
                    each.setHandoffDay(null);
                    each.setPickUpTime(null);
                    each.setHandoffDate(postDate);
                    each.setArrivalFrom(window.arrivalFrom());
                    each.setArrivalTo(window.arrivalTo());
                }
            }
            case DELIVERY -> throw new ConflictException("Vienna deliveries cannot be changed here.").code("HANDOFF_FIXED");
        }
    }

    /**
     * A pre-order's Post hand-over is undone (by mistake, or the ornament is not finished after all): the hand-in
     * day must not stay as the plan. The ornaments rejoin what is still to leave, or the next collection once
     * everything is painted. Call before clearing `handedOver`.
     */
    private void restorePreorderPlan(Order order, List<OrderItem> undone) {
        if (!order.isPreorder()) return;
        List<OrderItem> back = undone.stream().filter(i -> i.getDeliveryKind() == DeliveryKind.POST && i.isHandedOver()).toList();
        if (back.isEmpty()) return;
        OrderItem waiting = order.postItems().stream().filter(i -> !i.isHandedOver() && i.getHandoffDate() != null)
                .max(java.util.Comparator.comparing(OrderItem::getHandoffDate)).orElse(null);
        LocalDate ready = LocalDate.now(clock);
        for (OrderItem i : order.postItems()) {
            if (i.getPaintStart() != null && i.getPaintStart().toLocalDate().isAfter(ready)) ready = i.getPaintStart().toLocalDate();
        }
        var prices = pricingService.current();
        // Nothing of a pre-order leaves before the pre-orders' own start, also when no session says so.
        if (prices.preorderFrom() != null && prices.preorderFrom().isAfter(ready)) ready = prices.preorderFrom();
        PostShipping.Window plan = waiting != null
                ? new PostShipping.Window(waiting.getHandoffDate(), waiting.getArrivalFrom(), waiting.getArrivalTo())
                : shippingService.preorderCalendar(prices).windowAfter(ready).orElse(null);
        if (plan == null) return;
        back.forEach(i -> {
            i.setHandoffDate(plan.collectionDate());
            i.setArrivalFrom(plan.arrivalFrom());
            i.setArrivalTo(plan.arrivalTo());
        });
    }

    private static String paintedLaterMessage(String subject, LocalDate paintDate, double paintEnd, String handoff) {
        return subject + " painted on " + com.artwithgab.awg_tracking.support.CalendarRules.label(paintDate) + " until " + Hours.format(paintEnd)
                + ". Move its paint session first, or choose a later " + handoff + ".";
    }

    private void shortenFinishedSession(OrderItem item) {
        LocalDateTime start = item.getPaintStart();
        LocalDateTime end = item.getPaintEnd();
        LocalDateTime now = LocalDateTime.now(clock);
        if (start == null || end == null || !now.toLocalDate().equals(start.toLocalDate()) || !now.isBefore(end)) return;

        LocalDateTime midnight = start.toLocalDate().atStartOfDay();
        LocalDateTime quarter = now.truncatedTo(ChronoUnit.HOURS).plusMinutes(now.getMinute() / 15 * 15L);
        LocalDateTime recordedEnd = now.equals(quarter) && !quarter.equals(midnight) ? quarter : quarter.plusMinutes(15);
        if (!recordedEnd.isBefore(end)) return;
        if (now.isBefore(start) || !recordedEnd.isAfter(start)) item.setPaintStart(recordedEnd.minusMinutes(15));
        item.setPaintEnd(recordedEnd);
    }

    /**
     * Staff cancellation: retains the order, returns eligible stock and frees its painting time.
     * Card refunds for paid web orders are done by hand in Stripe.
     */
    @Transactional
    public void cancelOrder(UUID orderId) { cancelOrder(orderId, null); }

    @Transactional
    public void cancelOrder(UUID orderId, String reason) {
        calendarService.lockSchedule();
        Order order = orderRepository.findForHandover(orderId).orElseThrow(() -> new ResourceNotFoundException("Order not found"));
        if (order.isCancelled()) return;
        if (reason != null && reason.length() > 500) throw new BadRequestException("Reason must be 500 characters or fewer.").code("VALIDATION").field("reason");
        if (order.isHandedOver() || order.getOrderItems().stream().anyMatch(OrderItem::isHandedOver)) throw new ConflictException("This order contains handed-over items.");
        if (order.isAwaitingPayment() && order.getStripeSessionId() != null) {
            // Close the Stripe page first so the customer cannot pay a cancelled order.
            if (stripe.expireOrReconcile(order.getStripeSessionId()).equals("complete")) {
                throw new ConflictException("The customer just paid this order online. Refresh before cancelling.")
                        .code("PAYMENT_PENDING");
            }
        } else if (order.getStripeSessionId() != null) {
            log.warn("Cancelled web order {} (Stripe session {}): refund it in Stripe if it was paid",
                    order.getCode(), order.getStripeSessionId());
        }
        // A Send link page must not take money for a cancelled order; one paid meanwhile refuses the cancel (409).
        onlinePayments.clearRequest(order);
        if (order.getSource() != com.artwithgab.awg_tracking.enums.OrderSource.WEB && order.getPaymentMethod() == PaymentMethod.CARD
                && order.getAmountPaid() != null && order.getAmountPaid().signum() > 0) {
            log.warn("Cancelled order {} has a card payment: refund it in Stripe if it was paid online", order.getCode());
        }
        events.publishEvent(OrderNotification.from(order, OrderNotification.Kind.CANCELLED));
        for (OrderItem item : order.getOrderItems()) {
            if (item.getMarketOrnamentId() != null) marketStockService.returnSold(item.getMarketOrnamentId());
            boolean resellable = item.getItemKind() == ItemKind.GENERIC || item.getProductionStatus() == ProductionStatus.NOT_STARTED;
            if (item.getInventory() != null && resellable) item.getInventory().setQuantity(item.getInventory().getQuantity() + 1);
        }
        order.setStatus("CANCELLED");
        order.setCancelledAt(clock.instant());
        order.setCancellationReason(reason == null || reason.isBlank() ? null : reason.trim());
    }

    private static void requireActive(Order order) {
        if (order.isCancelled()) throw new ConflictException("This order is cancelled.");
    }

    /** Deletes an order with its photos, puts unpainted ornaments back in stock and drops an orphan customer. */
    void deleteAndRestock(Order order) {
        for (OrderItem item : order.getOrderItems()) {
            // A blank whose painting started (or finished) cannot go back on the shelf; finished
            // ready-made ornaments and untouched blanks can.
            boolean resellable = item.getItemKind() == ItemKind.GENERIC || item.getProductionStatus() == ProductionStatus.NOT_STARTED;
            if (item.getInventory() != null && resellable) item.getInventory().setQuantity(item.getInventory().getQuantity() + 1);
            Set<UUID> ids = new HashSet<>();
            item.getPhotos().forEach(p -> ids.add(p.getPhotoId()));
            if (!ids.isEmpty()) photoRepository.findByIdIn(ids).forEach(photoStorage::delete);
        }
        Customer customer = order.getCustomer();
        orderRepository.delete(order);
        orderRepository.flush();
        if (customer != null && !orderRepository.existsByCustomerId(customer.getId())) customerRepository.delete(customer);
    }

    /**
     * Staff search: a code fragment, a customer name or phone digits. Short queries return nothing
     * so a single letter does not list every customer.
     */
    @Transactional(readOnly = true)
    public List<OrderSummaryDto> search(String query) {
        String q = query == null ? "" : query.trim();
        if (q.length() < 2) return List.of();
        // PostgreSQL rejects NUL bytes in text parameters; such a query can never match anyway.
        if (q.length() > 100 || q.indexOf('\0') >= 0) throw new BadRequestException("Search must contain at most 100 characters.").code("VALIDATION").field("query");
        String digits = q.replaceAll("\\D", "");
        // Without at least 3 digits the phone clause must not match everything. The sentinel holds no
        // digit, so it never occurs in a stripped phone number; PostgreSQL rejects NUL bytes in text.
        String phone = digits.length() >= 3 ? digits : "~no-phone~";
        return orderRepository.search(q, phone, org.springframework.data.domain.PageRequest.of(0, 20)).stream().map(OrderService::summary).toList();
    }

    /** Staff sales use Vienna calendar dates and bounded, deterministic database pagination. */
    @Transactional(readOnly = true)
    public SalesPageDto listSales(String state, String source, LocalDate from, LocalDate to, int page, int size, String query) {
        return listSales(state, source, from, to, page, size, query, null, true);
    }

    /** The staff Sales page: a cancelled order is not a sale, so it is listed only under {@code state=cancelled}. */
    @Transactional(readOnly = true)
    public SalesPageDto listSales(String state, String source, LocalDate from, LocalDate to, int page, int size, String query, UUID market) {
        return listSales(state, source, from, to, page, size, query, market, false);
    }

    /**
     * {@code market} keeps stall sales whose ornaments were sold on one of that market's days.
     * {@code withCancelled} lists cancelled orders next to the sales when no state is asked for (the MCP
     * list of recent orders); a payment state never matches a cancelled order.
     */
    @Transactional(readOnly = true)
    public SalesPageDto listSales(String state, String source, LocalDate from, LocalDate to, int page, int size, String query, UUID market,
                                  boolean withCancelled) {
        Set<String> states = Set.of("unpaid", "deposit", "paid", "pending", "review", "cancelled", "due");
        if (state != null && !states.contains(state)) throw new BadRequestException("Choose a valid payment state.").code("VALIDATION").field("state");
        if (source != null && !Set.of("stall", "web").contains(source)) throw new BadRequestException("Choose a valid sale source.").code("VALIDATION").field("source");
        if (page < 0 || size < 1 || size > 50) throw new BadRequestException("Choose a valid sales page (1–50 orders).").code("VALIDATION").field("page");
        if (from != null && to != null && from.isAfter(to)) throw new BadRequestException("From must be on or before To.").code("VALIDATION").field("from");
        String q = query == null ? "" : query.trim();
        if (q.length() > 100 || q.indexOf('\0') >= 0) throw new BadRequestException("Search must contain at most 100 characters.").code("VALIDATION").field("query");
        org.springframework.data.jpa.domain.Specification<Order> filters = (root, criteria, cb) -> {
            List<jakarta.persistence.criteria.Predicate> predicates = new ArrayList<>();
            // Retention erases personal data; erased orders are not returned by staff search.
            predicates.add(cb.isNull(root.get("anonymizedAt")));
            // A cancelled order owes nothing: it is never "unpaid", "deposit" or "paid" (owner, 2026-12-11).
            if ("cancelled".equals(state)) predicates.add(cb.equal(root.get("status"), "CANCELLED"));
            // orders.status is NOT NULL (V9), so a plain inequality keeps every other order.
            else if (state != null || !withCancelled) predicates.add(cb.notEqual(root.get("status"), "CANCELLED"));
            if ("cancelled".equals(state)) {
                // No payment condition: every cancelled order, whatever it had paid.
            } else if ("pending".equals(state) || "review".equals(state)) {
                predicates.add(cb.equal(root.get("checkoutStatus"), CheckoutStatus.valueOf(state.toUpperCase(Locale.ROOT))));
            } else if (state != null) {
                // "due" is everything still to collect: unpaid sales and deposits.
                predicates.add("due".equals(state) ? root.get("paymentState").in(PaymentState.UNPAID, PaymentState.DEPOSIT)
                        : cb.equal(root.get("paymentState"), PaymentState.valueOf(state.toUpperCase(Locale.ROOT))));
                // Pending/review is the displayed payment state, rather than "unpaid".
                predicates.add(cb.or(cb.isNull(root.get("checkoutStatus")), cb.equal(root.get("checkoutStatus"), CheckoutStatus.CONFIRMED)));
            }
            if ("web".equals(source)) predicates.add(cb.equal(root.get("source"), OrderSource.WEB));
            if ("stall".equals(source)) predicates.add(cb.or(cb.isNull(root.get("source")), cb.equal(root.get("source"), OrderSource.STALL)));
            if (market != null) {
                // "Sold at" is per ornament (soldOnDay); an order belongs to a market if any ornament was sold there.
                var sub = criteria.subquery(UUID.class);
                var item = sub.from(OrderItem.class);
                sub.select(item.get("id")).where(cb.equal(item.get("order"), root),
                        cb.equal(item.join("soldOnDay").get("market").get("id"), market));
                predicates.add(cb.exists(sub));
            }
            var vienna = java.time.ZoneId.of("Europe/Vienna");
            if (from != null) predicates.add(cb.greaterThanOrEqualTo(root.get("createdAt"), from.atStartOfDay(vienna).toInstant()));
            if (to != null) predicates.add(cb.lessThan(root.get("createdAt"), to.plusDays(1).atStartOfDay(vienna).toInstant()));
            if (!q.isEmpty()) {
                if (q.length() < 2) return cb.disjunction();
                String pattern = "%" + q.toLowerCase(Locale.ROOT).replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%";
                var customer = root.join("customer");
                var code = cb.like(cb.lower(root.get("code")), pattern, '\\');
                var name = cb.like(cb.lower(customer.get("name")), pattern, '\\');
                String digits = q.replaceAll("\\D", "");
                jakarta.persistence.criteria.Expression<String> phone = customer.get("phone");
                for (String mark : List.of(" ", "-", "/", "(", ")", "+", ".")) phone = cb.function("replace", String.class, phone, cb.literal(mark), cb.literal(""));
                predicates.add(digits.length() >= 3 ? cb.or(code, name, cb.like(phone, "%" + digits + "%")) : cb.or(code, name));
            }
            return cb.and(predicates.toArray(jakarta.persistence.criteria.Predicate[]::new));
        };
        var result = orderRepository.findAll(filters, org.springframework.data.domain.PageRequest.of(page, size,
                org.springframework.data.domain.Sort.by(org.springframework.data.domain.Sort.Direction.DESC, "createdAt", "id")));
        // Totals cover every page of the filters, so Today + a market shows that day's card and cash takings.
        BigDecimal card = BigDecimal.ZERO, cash = BigDecimal.ZERO, other = BigDecimal.ZERO, due = BigDecimal.ZERO, total = BigDecimal.ZERO;
        long count = 0;
        for (Order order : orderRepository.findAll(filters)) {
            if (order.isCancelled() || order.isUnconfirmedWeb()) continue;
            BigDecimal paid = order.getAmountPaid() == null ? BigDecimal.ZERO : order.getAmountPaid();
            due = due.add(order.getTotal().subtract(paid).max(BigDecimal.ZERO));
            total = total.add(order.getTotal());
            count++;
            if (paid.signum() == 0) continue;
            if (order.getPaymentMethod() == PaymentMethod.CARD) card = card.add(paid);
            else if (order.getPaymentMethod() == PaymentMethod.CASH) cash = cash.add(paid);
            else other = other.add(paid);
        }
        return new SalesPageDto(result.getContent().stream().map(order -> summary(order, true)).toList(),
                page, size, result.getTotalElements(), result.getTotalPages(), new SalesPageDto.Received(card, cash, other, due, total, count));
    }

    /**
     * Orders staff must look at: new paid web orders to review, web checkouts still waiting for Stripe or paid with a
     * mismatching amount, Send link payments to check in Stripe, Send link payments not made within 48 hours, and
     * personalised ornaments still without photos two days before painting (a customer who took the QR home), and
     * Post orders still without an address from the same day on (the address is no longer asked in New sale).
     */
    @Transactional(readOnly = true)
    public List<OrderSummaryDto> needingAttention() {
        java.time.Instant overdueBefore = clock.instant().minus(Order.ONLINE_PAYMENT_ATTENTION_AFTER);
        java.time.LocalDateTime paintsBefore = LocalDate.now(clock).plusDays(PHOTOS_ATTENTION_DAYS + 1).atStartOfDay();
        java.util.Set<UUID> seen = new java.util.HashSet<>();
        return java.util.stream.Stream.of(orderRepository.findUnreviewedWebOrders(),
                        orderRepository.findByCheckoutStatusIn(List.of(CheckoutStatus.PENDING, CheckoutStatus.REVIEW)),
                        orderRepository.findByOnlinePaymentReviewTrueOrderByCreatedAtDesc(),
                        orderRepository.findOverdueOnlinePayments(overdueBefore),
                        orderRepository.findWithoutPhotosPaintingBefore(paintsBefore),
                        orderRepository.findPostWithoutAddressPaintingBefore(paintsBefore))
                .flatMap(List::stream)
                .filter(o -> seen.add(o.getId()))
                .map(OrderService::summary).toList();
    }

    /**
     * Staff confirms they saw a new paid web order; repeating it keeps the first time. Anything else
     * (an unpaid checkout, a stall sale) is left untouched, so a later payment still reaches the queue.
     */
    @Transactional
    public OrderDto markReviewed(UUID orderId) {
        calendarService.lockSchedule();
        Order order = orderRepository.findForHandover(orderId).orElseThrow(() -> new ResourceNotFoundException("Order not found"));
        if (order.getSource() == OrderSource.WEB && order.needsReview() && order.getReviewedAt() == null) order.setReviewedAt(clock.instant());
        order.setOnlinePaymentReview(false);
        return getOrder(orderId);
    }

    static OrderSummaryDto summary(Order o) {
        return summary(o, false);
    }

    private static OrderSummaryDto summary(Order o, boolean includeSaleItems) {
        String next = o.getOrderItems().stream().map(OrderItem::getHandoffDate).filter(Objects::nonNull)
                .min(Comparator.naturalOrder()).map(Object::toString).orElse(null);
        boolean web = o.getSource() == OrderSource.WEB;
        String soldAtMarketName = web ? null : o.getOrderItems().stream().map(OrderItem::getSoldOnDay)
                .filter(Objects::nonNull).map(day -> day.getMarket().getName()).findFirst().orElse(null);
        List<OrderSummaryDto.SaleItem> saleItems = includeSaleItems ? o.getOrderItems().stream().map(item ->
                new OrderSummaryDto.SaleItem(item.getId().toString(), item.getItemKind(), item.getCustomColor(),
                        item.getPhotos().isEmpty() ? null : ViewMapper.photoUrl(item.getPhotos().getFirst()),
                        item.getMarketOrnamentId())).toList() : List.of();
        return new OrderSummaryDto(o.getId().toString(), o.getCode(), o.getCustomer() == null ? "" : o.getCustomer().getName(),
                o.getCustomer() == null ? "" : o.getCustomer().getPhone(), o.getCreatedAt() == null ? null : o.getCreatedAt().toString(),
                o.getPaymentState().name().toLowerCase(Locale.ROOT), o.getCheckoutStatus() == null ? null : o.getCheckoutStatus().name().toLowerCase(Locale.ROOT),
                o.getTotal(), o.getOrderItems().size(), next, o.isHandedOver(),
                web ? "web" : "stall", o.getStatus(),
                o.getAmountPaid() == null ? BigDecimal.ZERO : o.getAmountPaid(), soldAtMarketName, saleItems, o.needsReview(),
                o.isAwaitingOnlinePayment(), o.isAwaitingOnlinePayment() && o.getOnlinePaymentRequestedAt() != null
                        ? o.getOnlinePaymentRequestedAt().toString() : null, o.isOnlinePaymentReview(), photosMissingPaintDate(o), postAddressMissing(o));
    }

    /** Owner, 2026-12-10: an ornament still without photos this many days before painting needs attention. */
    static final int PHOTOS_ATTENTION_DAYS = 2;

    /** First paint day of a personalised ornament that still has no photos and is not started; null if none. */
    /** A Post parcel of an active order is still to ship and the order has no address yet. */
    static boolean postAddressMissing(Order o) {
        if (o.isCancelled() || o.isUnconfirmedWeb() || o.getAnonymizedAt() != null || hasShippingAddress(o)) return false;
        return o.getOrderItems().stream().anyMatch(i -> i.getDeliveryKind() == DeliveryKind.POST && !i.isHandedOver());
    }

    static String photosMissingPaintDate(Order o) {
        if (o.isCancelled() || o.isUnconfirmedWeb() || o.getAnonymizedAt() != null) return null;
        return o.getOrderItems().stream()
                .filter(i -> i.getItemKind() == ItemKind.CUSTOM && i.getPhotos().isEmpty() && !i.isHandedOver()
                        && (i.getProductionStatus() == null || i.getProductionStatus() == ProductionStatus.NOT_STARTED)
                        && i.getPaintStart() != null)
                .map(i -> i.getPaintStart().toLocalDate()).min(Comparator.naturalOrder()).map(Object::toString).orElse(null);
    }

    // ─── Helpers ────────────────────────────────────────────────────────────

    static boolean hasShippingAddress(Order order) {
        Address a = order.getDeliveryAddress();
        return a != null && !isBlank(a.getLine1()) && !isBlank(a.getPostalCode()) && !isBlank(a.getCity());
    }

    private static boolean isBlank(String value) {
        return value == null || value.isBlank();
    }

    static Address toAddress(AddressDto dto) {
        return new Address(dto.line1().trim(), dto.line2() == null || dto.line2().isBlank() ? null : dto.line2().trim(),
                dto.city().trim(), dto.postalCode().trim());
    }

    private static String trimOr(String value, String fallback) {
        return value == null || value.isBlank() ? fallback : value.trim();
    }

    private static UUID parseUuid(String value) {
        try {
            return UUID.fromString(value);
        } catch (RuntimeException e) {
            throw new ConflictException("Pickup or agenda changed. Recalculate the painting plan.");
        }
    }
}
