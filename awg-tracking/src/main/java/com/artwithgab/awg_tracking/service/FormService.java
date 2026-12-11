package com.artwithgab.awg_tracking.service;

import com.artwithgab.awg_tracking.dto.form.*;
import com.artwithgab.awg_tracking.dto.order.OrderItemDto;
import com.artwithgab.awg_tracking.enums.DeliveryKind;
import com.artwithgab.awg_tracking.enums.ItemKind;
import com.artwithgab.awg_tracking.enums.ProductionStatus;
import com.artwithgab.awg_tracking.exception.BadRequestException;
import com.artwithgab.awg_tracking.exception.ConflictException;
import com.artwithgab.awg_tracking.exception.ResourceNotFoundException;
import com.artwithgab.awg_tracking.model.*;
import com.artwithgab.awg_tracking.repository.OrderRepository;
import com.artwithgab.awg_tracking.repository.StoredPhotoRepository;
import com.artwithgab.awg_tracking.support.AustrianPost;
import com.artwithgab.awg_tracking.support.ViennaAddress;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

import java.util.*;

/** Customer form opened from the QR code (/form/{formToken}). */
@Service
@RequiredArgsConstructor
public class FormService {
    private final OrderRepository orderRepository;
    private final org.springframework.context.ApplicationEventPublisher events;
    private final StoredPhotoRepository photoRepository;
    private final PhotoStorageService photoStorage;
    private final CalendarService calendarService;
    private final ViewMapper mapper;
    private final FormLinkPolicy formLinks;
    private final PricingService pricingService;

    private Order find(String token) {
        if (token == null || token.length() < 20 || token.length() > 100) throw new ResourceNotFoundException("This form link is not valid.");
        Order order = orderRepository.findByFormToken(token).orElseThrow(() -> new ResourceNotFoundException("This form link is not valid."));
        return requireActiveForm(order);
    }

    private Order requireActiveForm(Order order) {
        // A sale made again at the stall leaves the first QR in the customer's hand: say so instead of "expired".
        if (order.isCancelled()) {
            throw new ResourceNotFoundException("This order was cancelled.").code("FORM_CANCELLED");
        }
        if (formLinks.isExpired(order)) {
            throw new ResourceNotFoundException("This form link has expired.").code("FORM_EXPIRED");
        }
        return order;
    }

    @Transactional(readOnly = true)
    public CustomerFormViewDto getForm(String token) {
        return toView(find(token), false);
    }

    /** {@code staff}: the staff details form also gets the No e-mail / No phone flags; the public form never does. */
    private CustomerFormViewDto toView(Order order, boolean staff) {
        CalendarIndex index = calendarService.snapshot();
        List<OrderItem> items = order.getOrderItems();
        if (items.isEmpty()) throw new ResourceNotFoundException("Form data missing");
        OrderItem main = items.stream().filter(i -> i.getItemKind() == ItemKind.CUSTOM).findFirst().orElse(items.getFirst());
        List<OrderItemDto> itemDtos = items.stream().map(i -> mapper.customerItem(i, index)).toList();
        return new CustomerFormViewDto(
                items.stream().map(i -> mapper.when(i, index)).toList(),
                order.getTotal(),
                order.getPaymentState(),
                itemDtos,
                order.getFormToken(),
                order.getCode(),
                items.stream().anyMatch(OrderItem::isWithName),
                order.isFormSubmitted(),
                publicCustomer(order.getCustomer(), staff),
                mapper.customerItem(main, index),
                needsAddress(order),
                mapper.address(order.getDeliveryAddress()),
                isEditable(order),
                order.getDiscount() == null ? java.math.BigDecimal.ZERO : order.getDiscount());
    }

    private com.artwithgab.awg_tracking.dto.common.CustomerDto publicCustomer(Customer c, boolean staff) {
        var dto = mapper.customer(c);
        return new com.artwithgab.awg_tracking.dto.common.CustomerDto(dto.id(), c.publicName(), dto.phone(), dto.email(),
                staff && dto.noEmail(), staff && dto.noPhone());
    }

    private static boolean needsAddress(Order order) {
        return order.getOrderItems().stream().anyMatch(i -> i.getDeliveryKind() != DeliveryKind.MARKET);
    }

    /** The customer may change the form until painting starts and the order is not handed over. */
    private static boolean isEditable(Order order) {
        return !order.isUnconfirmedWeb() && !order.isHandedOver() && order.getOrderItems().stream()
                .noneMatch(i -> i.getItemKind() == ItemKind.CUSTOM && i.getProductionStatus() != ProductionStatus.NOT_STARTED);
    }

    /**
     * Saves contact data, pet names, notes, back names and photos. New photos arrive as multipart parts
     * named {@code photo-{id}}; photos already stored are kept by id. Re-submitting is allowed until
     * painting starts.
     */
    @Transactional
    public SubmitFormResponse submit(String token, CustomerFormRequest payload, Map<String, MultipartFile> files) {
        // Row lock only (photos are decoded in this transaction): enough to serialise with the Send link webhook.
        if (token == null || token.length() < 20 || token.length() > 100) throw new ResourceNotFoundException("This form link is not valid.");
        UUID id = orderRepository.findIdByFormToken(token).orElseThrow(() -> new ResourceNotFoundException("This form link is not valid."));
        Order order = requireActiveForm(orderRepository.findForHandover(id).orElseThrow(() -> new ResourceNotFoundException("This form link is not valid.")));
        requireEditable(order);
        applyCustomer(order.getCustomer(), payload.customerName(), payload.phone(), payload.email());
        java.util.List<String> addressBefore = addressKey(order.getDeliveryAddress());
        applyAddress(order, payload.address(), true);
        applyItems(order, payload.items(), files == null ? Map.of() : files, true);
        boolean first = !order.isFormSubmitted();
        order.setFormSubmitted(true);
        if (payload.locale() != null) order.setLocale(payload.locale());
        boolean confirmedBefore = order.isConfirmationSent();
        events.publishEvent(OrderNotification.from(order, first ? OrderNotification.Kind.FORM_COMPLETED : OrderNotification.Kind.FORM_SUBMITTED));
        // A move of the parcel is confirmed to the customer: on a later edit, or on the first form when the order
        // confirmation already went out (staff typed the e-mail and address in New sale), since it is not sent again.
        if ((!first || confirmedBefore) && addressBefore != null && !addressBefore.equals(addressKey(order.getDeliveryAddress()))) {
            events.publishEvent(OrderNotification.from(order, OrderNotification.Kind.ADDRESS_CHANGED));
        }
        return new SubmitFormResponse(order.getCode());
    }

    /**
     * Pre-fills whatever customer details and reference photos staff already received (e.g. via WhatsApp)
     * before sharing the form link. Never marks the form submitted, changes locale or sends e-mails.
     */
    @Transactional
    public CustomerFormViewDto saveCustomerDetails(UUID orderId, StaffCustomerDetailsRequest payload, Map<String, MultipartFile> files) {
        Order order = requireActiveForm(orderRepository.findForHandover(orderId).orElseThrow(() -> new ResourceNotFoundException("Order not found")));
        // Per ornament: once its painting has started, its photos, back name and note are fixed (a new photo for it is
        // refused, other changes to it are ignored); an ornament not started yet still changes. Staff can always correct
        // the contact and add the Post address (a parcel never leaves without one); everything is fixed once handed over.
        if (order.isUnconfirmedWeb() || order.isHandedOver()) requireEditable(order);
        if (payload == null) throw new BadRequestException("The request could not be read.");
        applyCustomer(order.getCustomer(), payload.customerName(), payload.phone(), payload.email());
        applyMissing(order.getCustomer(), payload);
        applyAddress(order, payload.address(), false);
        applyItems(order, payload.items(), files == null ? Map.of() : files, false);
        return toView(order, true);
    }

    private static void requireEditable(Order order) {
        if (order.isUnconfirmedWeb()) {
            throw new ConflictException("Payment must be confirmed before changing the order.").code("PAYMENT_PENDING");
        }
        if (!isEditable(order)) {
            throw new ConflictException("Painting has already started. Contact us to change the details.").code("FORM_LOCKED");
        }
    }

    private static void applyCustomer(Customer customer, String name, String phone, String email) {
        if (name != null && !name.isBlank()) customer.setName(name.trim());
        if (phone != null && !phone.isBlank()) {
            customer.setPhone(phone.trim());
            customer.setNoPhone(false);
        }
        if (email != null && !email.isBlank()) {
            customer.setEmail(email.trim());
            customer.setNoEmail(false);
        }
    }

    /** Staff's "No e-mail" / "No phone": ticking clears the stored value; a value typed in the same save wins. */
    private static void applyMissing(Customer customer, StaffCustomerDetailsRequest payload) {
        boolean emailTyped = payload.email() != null && !payload.email().isBlank();
        boolean phoneTyped = payload.phone() != null && !payload.phone().isBlank();
        if (payload.noEmail() != null && !emailTyped) {
            customer.setNoEmail(payload.noEmail());
            if (payload.noEmail()) customer.setEmail("");
        }
        if (payload.noPhone() != null && !phoneTyped) {
            customer.setNoPhone(payload.noPhone());
            if (payload.noPhone()) customer.setPhone("");
        }
    }

    private static void applyAddress(Order order, com.artwithgab.awg_tracking.dto.common.AddressDto address, boolean required) {
        boolean post = !order.postItems().isEmpty();
        if (post) {
            if (address != null || (required && order.getDeliveryAddress() == null)) {
                AustrianPost.requireAddress(address);
                order.setDeliveryAddress(OrderService.toAddress(address));
            }
        } else if (needsAddress(order)) {
            // Legacy Vienna delivery: a blank street keeps the stored address (the customer submit requires one).
            if (address == null || address.line1() == null || address.line1().isBlank()) {
                if (required && order.getDeliveryAddress() == null) {
                    throw new BadRequestException("Add the delivery address in Vienna.").code("VALIDATION").field("address");
                }
            } else {
                if (!ViennaAddress.isViennaPostal(address.postalCode())) {
                    throw new BadRequestException("We only deliver inside Vienna (postal codes 1010–1230).")
                            .code("POSTAL_OUTSIDE_VIENNA").field("address.postalCode");
                }
                order.setDeliveryAddress(OrderService.toAddress(address));
            }
        }
    }

    private void applyItems(Order order, List<ItemFormRequest> rows, Map<String, MultipartFile> files, boolean requireComplete) {
        List<ItemFormRequest> list = rows == null ? List.of() : rows;
        Set<UUID> validIds = new HashSet<>();
        for (OrderItem item : order.getOrderItems()) validIds.add(item.getId());

        Map<UUID, ItemFormRequest> byItem = new HashMap<>();
        Map<UUID, Integer> indexByItem = new HashMap<>();
        for (int i = 0; i < list.size(); i++) {
            ItemFormRequest row = list.get(i);
            // Staff saves are strict; the customer submit keeps its old leniency (unknown rows ignored, last one wins).
            if (!requireComplete && (row == null || row.orderItemId() == null || !validIds.contains(row.orderItemId()))) {
                throw new BadRequestException("Select valid items from this order.")
                        .code("VALIDATION").field("items[" + i + "].orderItemId");
            }
            if (row == null || row.orderItemId() == null) continue;
            if (byItem.put(row.orderItemId(), row) != null && !requireComplete) {
                throw new BadRequestException("Each ornament can only appear once.")
                        .code("VALIDATION").field("items[" + i + "].orderItemId");
            }
            indexByItem.put(row.orderItemId(), i);
        }

        for (OrderItem item : order.getOrderItems()) {
            ItemFormRequest row = byItem.get(item.getId());
            if (row == null) {
                if (requireComplete && item.getItemKind() == ItemKind.CUSTOM) {
                    throw new BadRequestException("Fill in every custom ornament.");
                }
                continue;
            }
            int index = indexByItem.get(item.getId());
            if (!requireComplete && itemLocked(item)) {
                boolean newPhoto = row.photos() != null && row.photos().stream().anyMatch(ref -> files.containsKey("photo-" + ref.id()));
                if (newPhoto) {
                    throw new ConflictException("Painting has already started. Contact us to change the details.").code("FORM_LOCKED");
                }
                continue;
            }
            item.setPetName(row.petName() == null ? "" : row.petName().trim());
            item.setNote(row.note() == null ? "" : row.note().trim());
            if (item.isWithName()) {
                if (requireComplete || (row.backName() != null && !row.backName().isBlank())) {
                    // A name saved under an older, higher limit may be re-sent unchanged.
                    String back = pricingService.requireBackName(row.backName(), item.getNameInOrnament(),
                            "items[" + index + "].backName");
                    item.setNameInOrnament(back);
                } else {
                    item.setNameInOrnament(null);
                }
            }
            List<FormPhotoRef> photos = row.photos() == null ? List.of() : row.photos();
            if (requireComplete && item.getItemKind() == ItemKind.CUSTOM && photos.isEmpty()) {
                throw new BadRequestException("Add at least one photo for each ornament.");
            }
            replacePhotos(item, photos, files, index);
        }
    }

    /** Staff details: an ornament whose painting has started (or that was handed over) keeps its photos and texts. */
    private static boolean itemLocked(OrderItem item) {
        return item.isHandedOver() || (item.getItemKind() == ItemKind.CUSTOM && item.getProductionStatus() != null
                && item.getProductionStatus() != com.artwithgab.awg_tracking.enums.ProductionStatus.NOT_STARTED);
    }

    private void replacePhotos(OrderItem item, List<FormPhotoRef> photos, Map<String, MultipartFile> files, int index) {
        Set<UUID> current = new HashSet<>();
        item.getPhotos().forEach(p -> current.add(p.getPhotoId()));
        List<PhotoRef> next = new ArrayList<>();
        for (FormPhotoRef ref : photos) {
            MultipartFile file = files.get("photo-" + ref.id());
            if (file != null) {
                StoredPhoto stored = photoStorage.store(file, item.getId(), ref.name(), index);
                next.add(new PhotoRef(stored.getId(), stored.getOriginalName()));
                continue;
            }
            UUID existing = parse(ref.id());
            PhotoRef kept = existing == null ? null
                    : item.getPhotos().stream().filter(p -> p.getPhotoId().equals(existing)).findFirst().orElse(null);
            if (kept == null) throw new BadRequestException("A photo could not be uploaded. Add it again.");
            next.add(kept);
        }
        Set<UUID> keep = new HashSet<>();
        next.forEach(p -> keep.add(p.getPhotoId()));
        current.removeAll(keep);
        if (!current.isEmpty()) photoRepository.findByIdIn(current).forEach(photoStorage::delete);
        item.getPhotos().clear();
        item.getPhotos().addAll(next);
    }

    private static UUID parse(String id) {
        try {
            return UUID.fromString(id);
        } catch (RuntimeException e) {
            return null;
        }
    }

    private static java.util.List<String> addressKey(com.artwithgab.awg_tracking.model.Address a) {
        if (a == null) return null;
        return java.util.stream.Stream.of(a.getLine1(), a.getLine2(), a.getPostalCode(), a.getCity()).map(v -> v == null ? "" : v.trim()).toList();
    }
}
