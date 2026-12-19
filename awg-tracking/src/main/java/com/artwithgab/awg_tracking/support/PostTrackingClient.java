package com.artwithgab.awg_tracking.support;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.Map;

/**
 * Reads a parcel's state from the public tracking behind post.at's "Sendungsdetails" page (no account, no key).
 * It is not a documented API: when Post changes it, {@link #fetch} returns empty, the parcel keeps its last known
 * state and the post.at link still works. Only the tracking number is sent; Post already holds it.
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class PostTrackingClient {
    static final String ENDPOINT = "https://api.post.at/sendungen/sv/graphql/public";
    private static final String QUERY = "query getShipment($shipmentNumber: String!) { shipment(shipmentNumber: $shipmentNumber) {"
            + " shipmentOverview { trackingStateKey trackingState shipmentEventStatus }"
            + " shipmentHistoryDetails { trackingStateKey trackingState trackingDesc eventDateTime eventPlaceName } } }";
    private static final DateTimeFormatter EVENT_TIME = DateTimeFormatter.ofPattern("dd.MM.yyyy HH:mm");
    private static final ZoneId VIENNA = ZoneId.of("Europe/Vienna");

    private final ObjectMapper objectMapper;
    private final RestClient restClient = RestClient.builder()
            .baseUrl(ENDPOINT)
            .requestFactory(timeouts())
            .defaultHeader("apollographql-client-name", "postweb")
            .defaultHeader("Accept-Language", "de")
            .build();

    private static org.springframework.http.client.SimpleClientHttpRequestFactory timeouts() {
        var f = new org.springframework.http.client.SimpleClientHttpRequestFactory();
        f.setConnectTimeout(java.time.Duration.ofSeconds(5));
        f.setReadTimeout(java.time.Duration.ofSeconds(10));
        return f;
    }

    /**
     * The parcel's current state: {@code key} is post.at's state key (aviso, deliveryHandOver, inDistribution,
     * inDelivery, notReachable, readyForPickUp, delivered, ...), {@code label} its German text, {@code place} and
     * {@code at} the latest event's place and time (null when Post has none yet), {@code detail} Post's one-line
     * description of that event ("Sendung an Empfänger∗in übergeben", "Sendung wurde zugestellt"). {@code returning}:
     * some event of the parcel's whole history says it goes back to the sender; such a parcel ends "delivered" too.
     */
    public record Status(String key, String label, String place, Instant at, String detail, boolean returning) {
        public Status(String key, String label, String place, Instant at) { this(key, label, place, at, null); }

        /** {@code returning} is read from the words of this one event. */
        public Status(String key, String label, String place, Instant at, String detail) {
            this(key, label, place, at, detail, comingBack(key, label, detail));
        }

        public boolean delivered() { return "delivered".equals(key); }
    }

    /**
     * What post.at answered. {@code reached} is false when it could not be asked or answered something unexpected
     * (down, blocked, changed): the parcel keeps its last state. Reached with no {@code status}: post.at does not
     * know the number yet.
     */
    public record Lookup(boolean reached, Status status) {
        static final Lookup FAILED = new Lookup(false, null);
        static final Lookup UNKNOWN = new Lookup(true, null);
    }

    public Lookup fetch(String trackingNumber) {
        try {
            String body = restClient.post()
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(Map.of("query", QUERY, "variables", Map.of("shipmentNumber", trackingNumber)))
                    .retrieve()
                    .body(String.class);
            return parse(body == null ? null : objectMapper.readTree(body));
        } catch (RuntimeException e) {
            log.warn("Post tracking unavailable: {}", e.getClass().getSimpleName());
            return Lookup.FAILED;
        }
    }

    /**
     * The state is the latest event with a time (by time, not by position). When the overview marks "delivered" as
     * completed, the parcel is delivered, at the time of its delivery event. Without any event yet, the overview step
     * in progress stands for the state.
     */
    static Lookup parse(JsonNode root) {
        if (root == null || !root.path("errors").isMissingNode() && !root.path("errors").isEmpty()) return Lookup.FAILED;
        JsonNode data = root.path("data");
        if (!data.isObject() || !data.has("shipment")) return Lookup.FAILED;
        JsonNode shipment = data.path("shipment");
        if (shipment.isNull()) return Lookup.UNKNOWN;
        if (!shipment.isObject()) return Lookup.FAILED;

        JsonNode latest = null;
        Instant latestAt = null;
        JsonNode deliveredEvent = null;
        boolean returning = false;
        for (JsonNode event : shipment.path("shipmentHistoryDetails")) {
            // The whole history counts: a return that finished between two checks shows only in an older event.
            if (comingBack(text(event.path("trackingStateKey"), 40), text(event.path("trackingState"), 80), text(event.path("trackingDesc"), 200))) returning = true;
            Instant at = time(event.path("eventDateTime").asString(""));
            if (at == null || text(event.path("trackingStateKey"), 40) == null) continue;
            if ("delivered".equals(text(event.path("trackingStateKey"), 40)) && deliveredEvent == null) deliveredEvent = event;
            if (latestAt == null || at.isAfter(latestAt)) { latest = event; latestAt = at; }
        }
        boolean delivered = false;
        JsonNode inProgress = null;
        String deliveredLabel = null;
        for (JsonNode step : shipment.path("shipmentOverview")) {
            String key = text(step.path("trackingStateKey"), 40);
            String state = step.path("shipmentEventStatus").asString("");
            if ("delivered".equals(key) && "COMPLETED".equals(state)) { delivered = true; deliveredLabel = text(step.path("trackingState"), 80); }
            if ("INPROGRESS".equals(state) && inProgress == null) inProgress = step;
        }
        // Delivered needs its own dated event: until post.at lists it, the parcel keeps the state of its latest scan
        // and is asked about again (the time and the words of another event must never pass for the delivery's).
        if (delivered && (deliveredEvent != null || latest == null)) {
            String label = deliveredLabel != null ? deliveredLabel : "Zugestellt";
            return new Lookup(true, new Status("delivered", label,
                    deliveredEvent == null ? null : text(deliveredEvent.path("eventPlaceName"), 120),
                    deliveredEvent == null ? null : time(deliveredEvent.path("eventDateTime").asString("")),
                    deliveredEvent == null ? null : text(deliveredEvent.path("trackingDesc"), 200), returning));
        }
        if (latest != null) {
            String key = text(latest.path("trackingStateKey"), 40);
            String label = text(latest.path("trackingState"), 80);
            return new Lookup(true, new Status(key, label == null ? key : label, text(latest.path("eventPlaceName"), 120), latestAt,
                    text(latest.path("trackingDesc"), 200), returning));
        }
        if (inProgress != null && text(inProgress.path("trackingStateKey"), 40) != null) {
            String key = text(inProgress.path("trackingStateKey"), 40);
            String label = text(inProgress.path("trackingState"), 80);
            return new Lookup(true, new Status(key, label == null ? key : label, null, null, null, returning || comingBack(key, label, null)));
        }
        return Lookup.UNKNOWN;
    }

    /** Words in post.at's key or text of an event that mean the parcel travels back to the sender. */
    private static final java.util.List<String> RETURN_WORDS = java.util.List.of("retour", "return", "rücksend", "zurückgesend", "zurück an",
            "an absender", "verweigert", "unzustellbar", "nicht behoben");

    static boolean comingBack(String key, String label, String detail) {
        String words = String.join(" ", key == null ? "" : key, label == null ? "" : label, detail == null ? "" : detail).toLowerCase(java.util.Locale.ROOT);
        return RETURN_WORDS.stream().anyMatch(words::contains);
    }

    private static String text(JsonNode node, int max) {
        String value = node.isString() ? node.asString().strip() : "";
        if (value.isEmpty()) return null;
        return value.length() > max ? value.substring(0, max) : value;
    }

    /** "16.12.2026 16:17 Uhr" in Vienna time. */
    static Instant time(String raw) {
        String value = raw.replace("Uhr", "").strip();
        try {
            return LocalDateTime.parse(value, EVENT_TIME).atZone(VIENNA).toInstant();
        } catch (DateTimeParseException e) {
            return null;
        }
    }
}
