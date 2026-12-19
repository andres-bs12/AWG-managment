package com.artwithgab.awg_tracking.service;

import com.artwithgab.awg_tracking.enums.DeliveryKind;
import com.artwithgab.awg_tracking.enums.ProductionStatus;
import com.artwithgab.awg_tracking.model.Order;
import com.artwithgab.awg_tracking.model.OrderItem;
import com.artwithgab.awg_tracking.repository.OrderItemRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.text.Normalizer;
import java.time.LocalDate;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;

/**
 * "Whose is this one?" while packing (owner, 2026-12-18): finds painted ornaments that have not left yet by the pet's
 * name, the name on the back, the customer's name, colour, finish or size, and says how each one reaches its customer.
 */
@Service
@RequiredArgsConstructor
public class PackingService {
    static final int MAX_RESULTS = 20;

    private final OrderItemRepository items;

    /**
     * One painted ornament. {@code delivery} is "post", "market" or "vienna"; {@code day} its Post day or pickup day;
     * {@code place} the pickup market, or the Post postcode and city. {@code parcelSize} counts the ornaments that
     * leave together with it (the same order and the same way), so they are packed together.
     */
    public record Painted(String orderCode, String customerName, String petName, String backName, String color, String finish,
                          String size, String delivery, LocalDate day, String place, int parcelSize, boolean paid, String staffNote) {
    }

    /** Every search term must match; {@code text} matches the pet's name, the back name or the customer's name. */
    @Transactional(readOnly = true)
    public List<Painted> findPainted(String text, String color, String finish, String size) {
        String needle = fold(text);
        return items.findAllWithOrder().stream()
                .filter(i -> i.getProductionStatus() == ProductionStatus.FINISHED && !i.isHandedOver())
                .filter(i -> !i.getOrder().isUnconfirmedWeb() && i.getOrder().getAnonymizedAt() == null)
                .filter(i -> needle.isEmpty() || fold(i.getPetName()).contains(needle) || fold(i.getNameInOrnament()).contains(needle)
                        || fold(i.getOrder().getCustomer().getName()).contains(needle))
                .filter(i -> color == null || color.equalsIgnoreCase(colorOf(i)))
                .filter(i -> finish == null || finish.equalsIgnoreCase(finishOf(i)))
                .filter(i -> size == null || i.getOrnamentSize() != null && size.equalsIgnoreCase(i.getOrnamentSize().name()))
                .sorted(Comparator.comparing((OrderItem i) -> i.getHandoffDate() == null ? LocalDate.MAX : i.getHandoffDate())
                        .thenComparing(i -> i.getOrder().getCode()))
                .limit(MAX_RESULTS)
                .map(PackingService::view)
                .toList();
    }

    private static Painted view(OrderItem i) {
        Order o = i.getOrder();
        String delivery = switch (i.getDeliveryKind()) {
            case POST -> "post";
            case DELIVERY -> "vienna";
            default -> "market";
        };
        String place = null;
        if (i.getDeliveryKind() == DeliveryKind.POST && o.getDeliveryAddress() != null) {
            var a = o.getDeliveryAddress();
            place = String.join(" ", java.util.stream.Stream.of(a.getPostalCode(), a.getCity()).filter(v -> v != null && !v.isBlank()).toList());
        } else if (i.getHandoffDay() != null && i.getHandoffDay().getMarket() != null) {
            place = i.getHandoffDay().getMarket().getName();
        }
        // Post: the whole parcel leaves together; a pickup: what the customer collects the same day.
        int parcel = (int) o.getOrderItems().stream()
                .filter(other -> !other.isHandedOver() && other.getDeliveryKind() == i.getDeliveryKind())
                .filter(other -> i.getDeliveryKind() == DeliveryKind.POST || java.util.Objects.equals(other.getHandoffDate(), i.getHandoffDate()))
                .count();
        return new Painted(o.getCode(), o.getCustomer().getName(), blank(i.getPetName()), blank(i.getNameInOrnament()),
                colorOf(i), finishOf(i), i.getOrnamentSize() == null ? null : i.getOrnamentSize().name().toLowerCase(Locale.ROOT),
                delivery, i.getHandoffDate(), place == null || place.isBlank() ? null : place, parcel,
                o.balanceDue().signum() <= 0, blank(i.getStaffNote()));
    }

    /** A personalised ornament's colour; a numbered stock piece's from its id (R red, W wine, G green, C beige). */
    static String colorOf(OrderItem i) {
        if (i.getCustomColor() != null) return i.getCustomColor().name().toLowerCase(Locale.ROOT);
        String id = i.getMarketOrnamentId();
        if (id == null || id.isEmpty()) return null;
        return switch (id.charAt(0)) {
            case 'R' -> "red";
            case 'W' -> "wine";
            case 'G' -> "green";
            case 'C' -> "beige";
            default -> null;
        };
    }

    static String finishOf(OrderItem i) {
        if (i.getCustomFinish() != null) return i.getCustomFinish().name().toLowerCase(Locale.ROOT);
        String id = i.getMarketOrnamentId();
        if (id == null || id.length() < 2) return null;
        return id.charAt(1) == 'S' ? "shiny" : id.charAt(1) == 'M' ? "matte" : null;
    }

    /** Lower case without accents, so "lola" finds "Lóla" and "jose" finds "José". */
    public static String fold(String value) {
        if (value == null) return "";
        return Normalizer.normalize(value.strip(), Normalizer.Form.NFD).replaceAll("\\p{M}", "").toLowerCase(Locale.ROOT);
    }

    private static String blank(String value) {
        return value == null || value.isBlank() ? null : value;
    }
}
