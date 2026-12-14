package com.artwithgab.awg_tracking.service;

import com.artwithgab.awg_tracking.config.AwgProperties;
import com.artwithgab.awg_tracking.dto.agenda.LeftToPaintDto;
import com.artwithgab.awg_tracking.dto.pricing.PricesDto;
import com.artwithgab.awg_tracking.dto.shop.PostCollectionDayDto;
import com.artwithgab.awg_tracking.dto.shop.ShippingWindowDto;
import com.artwithgab.awg_tracking.exception.BadRequestException;
import com.artwithgab.awg_tracking.model.PostCollectionDay;
import com.artwithgab.awg_tracking.repository.PostCollectionDayRepository;
import com.artwithgab.awg_tracking.support.AustrianHolidays;
import com.artwithgab.awg_tracking.support.PostShipping;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Locale;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
public class ShippingService {
    private final AwgProperties props;
    private final PricingService pricing;
    private final CalendarService calendarService;
    private final PostCollectionDayRepository overrides;
    private final Clock clock;

    PostShipping calendar(PricesDto prices) {
        var config = props.post();
        LocalDate seasonEnd = props.shop().seasonEnd() == null ? LocalDate.of(2026, 12, 24) : props.shop().seasonEnd();
        return calendar(prices, config.lastArrival() == null ? seasonEnd.minusDays(1) : config.lastArrival());
    }

    /**
     * The calendar of the web shop. In pre-order mode the parcels are promised for after the season, so the
     * "arrives before Christmas" limit does not apply; the shop's own planning horizon bounds the dates.
     */
    PostShipping shopCalendar(PricesDto prices) {
        return prices.preorderFrom() == null ? calendar(prices) : calendar(prices, LocalDate.MAX);
    }

    private PostShipping calendar(PricesDto prices, LocalDate lastArrival) {
        var config = props.post();
        var weekdays = prices.postCollectionDays().stream()
                .map(day -> DayOfWeek.valueOf(day.toUpperCase(Locale.ROOT)))
                .collect(Collectors.toSet());
        var byDate = overrides.findAll().stream()
                .collect(Collectors.toMap(PostCollectionDay::getDate, PostCollectionDay::isOpen));
        return new PostShipping(weekdays, config.collectionFrom(), config.transitMinDays(),
                config.transitMaxDays(), lastArrival, byDate);
    }

    @Transactional(readOnly = true)
    public ShippingWindowDto window(LocalDate readyOn) {
        LocalDate today = LocalDate.now(clock);
        return ShippingWindowDto.from(calendar(pricing.current()).windowAfter(withPaintFloor(readyOn.isBefore(today) ? today : readyOn)));
    }

    /**
     * The last day, from `today` on, whose painting still makes a Post collection that arrives by the last arrival
     * day, with that collection. The Free slots screen draws its "Last Post before Christmas" line after it.
     */
    @Transactional(readOnly = true)
    public LeftToPaintDto.PostCutoff postCutoff(LocalDate today) {
        PostShipping calendar = calendar(pricing.current());
        LocalDate lastPaint = null;
        LocalDate collection = null;
        for (LocalDate day = today; day.isBefore(calendar.lastArrival()); day = day.plusDays(1)) {
            var window = calendar.windowAfter(withPaintFloor(day));
            if (window.isPresent()) {
                lastPaint = day;
                collection = window.get().collectionDate();
            }
        }
        return new LeftToPaintDto.PostCutoff(lastPaint == null ? null : lastPaint.toString(),
                collection == null ? null : collection.toString(), calendar.lastArrival().toString());
    }

    /** A Post parcel is never ready before awg.post.paint-from (no Post painting before the first market). */
    LocalDate withPaintFloor(LocalDate readyOn) {
        LocalDate floor = props.post().paintFrom();
        return floor != null && readyOn.isBefore(floor) ? floor : readyOn;
    }

    @Transactional
    public List<PostCollectionDayDto> collectionDays(LocalDate from, LocalDate to) {
        if (to.isBefore(from) || ChronoUnit.DAYS.between(from, to) >= 400) {
            throw new BadRequestException("Choose a collection date range of at most 400 days.").code("VALIDATION");
        }
        calendarService.lockSchedule();
        var calendar = calendar(pricing.current());
        return from.datesUntil(to.plusDays(1))
                .map(date -> new PostCollectionDayDto(date, calendar.isCollectionOn(date), calendar.overrides().get(date)))
                .filter(day -> day.open() || day.override() != null)
                .toList();
    }

    @Transactional
    public void setCollectionDay(LocalDate date, Boolean open) {
        if (Boolean.TRUE.equals(open) && !AustrianHolidays.isWorkingDay(date)) {
            throw new BadRequestException("Post collections must be on a working day.").code("VALIDATION").field("open");
        }
        calendarService.lockSchedule();
        if (open == null) {
            overrides.deleteById(date);
        } else {
            overrides.save(new PostCollectionDay(date, open));
        }
    }
}
