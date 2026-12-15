package com.artwithgab.awg_tracking.model;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;

/** The one row of staff-edited prices (id 1). Absent until staff first save prices. */
@Entity
@Getter
@Setter
@NoArgsConstructor
public class PriceSetting {
    public static final long ID = 1L;

    @Id
    private Long id;
    /** Big (10 cm) personalised ornament. */
    @Column(nullable = false, precision = 10, scale = 2)
    private BigDecimal customPrice;
    /** Medium (8 cm) personalised ornament; null means the awg.pricing.custom-medium default. */
    @Column(precision = 10, scale = 2)
    private BigDecimal customMediumPrice;
    @Column(nullable = false, precision = 10, scale = 2)
    private BigDecimal finishedPrice;
    @Column(nullable = false, precision = 10, scale = 2)
    private BigDecimal nameExtra;
    @Column(precision = 10, scale = 2)
    private BigDecimal shippingFee;
    @Column(length = 80)
    private String postCollectionDays;
    /** Maximum letters of the name painted on the back; null means PricingService.DEFAULT_BACK_NAME_MAX. */
    private Integer backNameMax;
    /** Pre-orders after the season are painted from this day on. Null means the shop takes none. */
    private LocalDate preorderPaintFrom;
    /** Pre-orders start now, even while the season still has room. Only matters with a pre-order day. */
    @Column(nullable = false)
    private boolean preorderNow = false;
    /** Bumped on every save; the screen sends the revision it showed to detect concurrent edits. */
    @Column(nullable = false)
    private long revision;
    @Column(nullable = false)
    private Instant updatedAt;
}
