package com.artwithgab.awg_tracking.dto.shop;

import java.math.BigDecimal;
import java.util.List;

/**
 * Public prices, available colors/finishes and whether online orders are open. Only custom ornaments
 * are sold online. deliveriesFrom: no Post collection before this date (null = no limit).
 * deliveryFee is the Post shipping fee. The hours are for legacy Vienna deliveries.
 */
public record ShopConfigDto(boolean enabled,
                            /* Big (10 cm) and medium (8 cm) personalised ornament. */
                            BigDecimal customPrice, BigDecimal customMediumPrice, BigDecimal finishedPrice, BigDecimal nameExtra,
                            /* Letters allowed in the name painted on the back (staff setting). */
                            int backNameMax,
                            BigDecimal deliveryFee, int maxItems, List<ShopColorOptionDto> colors,
                            String seasonEnd, boolean seasonOver, String deliveriesFrom,
                            String deliveryWindowStart, String deliveryWindowEnd,
                            /* True when the server can send the order confirmation e-mail (SMTP configured). */
                            boolean confirmationEmail,
                            /*
                             * Pre-orders have taken over (staff set a day and the season has no room left or is
                             * over): orders are painted from preorderFrom on and sent by Post; preorderShipsFrom
                             * is the day a parcel ordered now would leave (null when none can be planned). Both null while the season still has room.
                             */
                            String preorderFrom, String preorderShipsFrom) {
}
