package com.artwithgab.awg_tracking.support;

import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;

import java.time.Instant;

import static org.assertj.core.api.Assertions.assertThat;

/** Answers copied from post.at's public tracking on 2026-12-18 (numbers replaced). */
class PostTrackingClientTests {
    private final ObjectMapper json = new ObjectMapper();

    private PostTrackingClient.Status parse(String body) {
        var lookup = PostTrackingClient.parse(json.readTree(body));
        assertThat(lookup.reached()).isTrue();
        return lookup.status();
    }

    @Test
    void onTheWayTakesTheStepInProgressAndTheLatestScan() {
        var status = parse("""
                {"data":{"shipment":{"shipmentOverview":[
                  {"trackingStateKey":"delivered","trackingState":"Zugestellt","shipmentEventStatus":"SCHEDULED"},
                  {"trackingStateKey":"inDelivery","trackingState":"In Zustellung","shipmentEventStatus":"SCHEDULED"},
                  {"trackingStateKey":"inDistribution","trackingState":"In Verteilung","shipmentEventStatus":"INPROGRESS"},
                  {"trackingStateKey":"aviso","trackingState":"Angekündigt","shipmentEventStatus":"COMPLETED"}],
                 "shipmentHistoryDetails":[
                  {"trackingStateKey":"delivered","trackingState":"Zugestellt","eventDateTime":null,"eventPlaceName":null},
                  {"trackingStateKey":"inDistribution","trackingState":"In Verteilung","eventDateTime":"18.12.2026 08:53 Uhr","eventPlaceName":"Logistikzentrum Niederösterreich"},
                  {"trackingStateKey":"deliveryHandOver","trackingState":"Aufgegeben","eventDateTime":"17.12.2026 16:07 Uhr","eventPlaceName":"PLZ 1213"}]}}}
                """);
        assertThat(status.key()).isEqualTo("inDistribution");
        assertThat(status.label()).isEqualTo("In Verteilung");
        assertThat(status.place()).isEqualTo("Logistikzentrum Niederösterreich");
        assertThat(status.at()).isEqualTo(Instant.parse("2026-12-18T07:53:00Z"));
        assertThat(status.delivered()).isFalse();
    }

    @Test
    void waitingAtThePostOfficeIsReadyForPickUp() {
        var status = parse("""
                {"data":{"shipment":{"shipmentOverview":[
                  {"trackingStateKey":"readyForPickUp","trackingState":"Abholbereit","shipmentEventStatus":"INPROGRESS"},
                  {"trackingStateKey":"inDelivery","trackingState":"In Zustellung","shipmentEventStatus":"COMPLETED"}],
                 "shipmentHistoryDetails":[
                  {"trackingStateKey":"readyForPickUp","trackingState":"Abholbereit","eventDateTime":"16.12.2026 17:55 Uhr","eventPlaceName":"PLZ 1210"},
                  {"trackingStateKey":"notReachable","trackingState":"Nicht persönlich übergeben","eventDateTime":"16.12.2026 12:47 Uhr","eventPlaceName":"PLZ 1180"}]}}}
                """);
        assertThat(status.key()).isEqualTo("readyForPickUp");
        assertThat(status.place()).isEqualTo("PLZ 1210");
    }

    @Test
    void deliveredWhenTheLastStepIsCompleted() {
        var status = parse("""
                {"data":{"shipment":{"shipmentOverview":[
                  {"trackingStateKey":"delivered","trackingState":"Zugestellt","shipmentEventStatus":"COMPLETED"},
                  {"trackingStateKey":"inDelivery","trackingState":"In Zustellung","shipmentEventStatus":"COMPLETED"}],
                 "shipmentHistoryDetails":[
                  {"trackingStateKey":"delivered","trackingState":"Zugestellt","eventDateTime":"16.12.2026 16:17 Uhr","eventPlaceName":"PLZ 1130"}]}}}
                """);
        assertThat(status.delivered()).isTrue();
        assertThat(status.at()).isEqualTo(Instant.parse("2026-12-16T15:17:00Z"));
    }

    @Test
    void unknownNumberIsReachedWithoutStateAndAnUnexpectedAnswerIsAFailure() {
        assertThat(parse("{\"data\":{\"shipment\":null}}")).isNull();
        assertThat(parse("{\"data\":{\"shipment\":{\"shipmentOverview\":[],\"shipmentHistoryDetails\":[]}}}")).isNull();
        assertThat(PostTrackingClient.parse(json.readTree("{\"errors\":[{\"message\":\"boom\"}]}")).reached()).isFalse();
        assertThat(PostTrackingClient.parse(json.readTree("{\"data\":{}}")).reached()).isFalse();
        assertThat(PostTrackingClient.parse(json.readTree("{\"data\":{\"shipment\":\"x\"}}")).reached()).isFalse();
        assertThat(PostTrackingClient.parse(null).reached()).isFalse();
        assertThat(PostTrackingClient.time("gestern")).isNull();
    }

    @Test
    void theLatestEventWinsByTimeAndBlankEntriesAreSkipped() {
        var status = parse("""
                {"data":{"shipment":{"shipmentOverview":[
                  {"trackingStateKey":"inDistribution","trackingState":"In Verteilung","shipmentEventStatus":"INPROGRESS"}],
                 "shipmentHistoryDetails":[
                  {"trackingStateKey":"","trackingState":null,"eventDateTime":"19.12.2026 09:00 Uhr","eventPlaceName":"x"},
                  {"trackingStateKey":"deliveryHandOver","trackingState":"Aufgegeben","eventDateTime":"17.12.2026 16:07 Uhr","eventPlaceName":"PLZ 1213"},
                  {"trackingStateKey":"inDistribution","trackingState":"In Verteilung","eventDateTime":"18.12.2026 08:53 Uhr","eventPlaceName":"Logistikzentrum Wien"}]}}}
                """);
        assertThat(status.key()).isEqualTo("inDistribution");
        assertThat(status.place()).isEqualTo("Logistikzentrum Wien");
    }

    @Test
    void deliveredUsesTheDeliveryEventEvenWhenALaterScanIsListed() {
        var status = parse("""
                {"data":{"shipment":{"shipmentOverview":[
                  {"trackingStateKey":"delivered","trackingState":"Zugestellt","shipmentEventStatus":"COMPLETED"}],
                 "shipmentHistoryDetails":[
                  {"trackingStateKey":"inDistribution","trackingState":"Scan","eventDateTime":"17.12.2026 20:00 Uhr","eventPlaceName":"Depot"},
                  {"trackingStateKey":"delivered","trackingState":"Zugestellt","eventDateTime":"17.12.2026 14:31 Uhr","eventPlaceName":"PLZ 1130"}]}}}
                """);
        assertThat(status.delivered()).isTrue();
        assertThat(status.place()).isEqualTo("PLZ 1130");
        assertThat(status.at()).isEqualTo(Instant.parse("2026-12-17T13:31:00Z"));
    }

    @Test
    void announcedParcelWithoutEventsTakesTheStepInProgress() {
        var status = parse("""
                {"data":{"shipment":{"shipmentOverview":[
                  {"trackingStateKey":"aviso","trackingState":"Angekündigt","shipmentEventStatus":"INPROGRESS"}],
                 "shipmentHistoryDetails":[]}}}
                """);
        assertThat(status.key()).isEqualTo("aviso");
        assertThat(status.at()).isNull();
    }
}
