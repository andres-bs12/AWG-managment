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

    /** post.at lists the steps to come as history entries without a time ("Zugestellt", null): they are not events. */
    @Test
    void aPlannedDeliveryWithoutATimeIsNotADelivery() {
        var status = parse("""
                {"data":{"shipment":{"shipmentOverview":[
                  {"trackingStateKey":"delivered","trackingState":"Zugestellt","shipmentEventStatus":"SCHEDULED"},
                  {"trackingStateKey":"inDelivery","trackingState":"In Zustellung","shipmentEventStatus":"INPROGRESS"},
                  {"trackingStateKey":"inDistribution","trackingState":"In Verteilung","shipmentEventStatus":"COMPLETED"}],
                 "shipmentHistoryDetails":[
                  {"trackingStateKey":"delivered","trackingState":"Zugestellt","eventDateTime":null,"eventPlaceName":null},
                  {"trackingStateKey":"inDelivery","trackingState":"In Zustellung","eventDateTime":"18.12.2026 08:01 Uhr","eventPlaceName":"Zustellbasis Wien, PLZ 1725"},
                  {"trackingStateKey":"inDistribution","trackingState":"In Verteilung","eventDateTime":"18.12.2026 01:41 Uhr","eventPlaceName":"Logistikzentrum Wien"}]}}}
                """);
        assertThat(status.delivered()).isFalse();
        assertThat(status.key()).isEqualTo("inDelivery");
        assertThat(status.place()).isEqualTo("Zustellbasis Wien, PLZ 1725");
    }

    /** Post's own line tells a hand-over to the recipient from a delivery of another kind. */
    @Test
    void theDeliveryCarriesPostsOwnDescription() {
        var status = parse("""
                {"data":{"shipment":{"shipmentOverview":[
                  {"trackingStateKey":"delivered","trackingState":"Zugestellt","shipmentEventStatus":"COMPLETED"}],
                 "shipmentHistoryDetails":[
                  {"trackingStateKey":"delivered","trackingState":"Zugestellt","trackingDesc":"Sendung an Empfänger∗in übergeben","eventDateTime":"18.12.2026 14:31 Uhr","eventPlaceName":"PLZ 2320"},
                  {"trackingStateKey":"inDelivery","trackingState":"In Zustellung","trackingDesc":"Sendung in Zustellung","eventDateTime":"18.12.2026 08:01 Uhr","eventPlaceName":"Zustellbasis Wien, PLZ 1725"}]}}}
                """);
        assertThat(status.delivered()).isTrue();
        assertThat(status.detail()).isEqualTo("Sendung an Empfänger∗in übergeben");
        assertThat(status.at()).isEqualTo(Instant.parse("2026-12-18T13:31:00Z"));
    }

    /** A parcel that went back ends "delivered" as well: the older event tells it apart. */
    @Test
    void aReturnIsReadFromTheWholeHistory() {
        var status = parse("""
                {"data":{"shipment":{"shipmentOverview":[
                  {"trackingStateKey":"delivered","trackingState":"Zugestellt","shipmentEventStatus":"COMPLETED"}],
                 "shipmentHistoryDetails":[
                  {"trackingStateKey":"delivered","trackingState":"Zugestellt","trackingDesc":"Sendung wurde zugestellt","eventDateTime":"18.12.2026 14:31 Uhr","eventPlaceName":"PLZ 1210"},
                  {"trackingStateKey":"returnToSender","trackingState":"Retour","trackingDesc":"Sendung wird an Absender∗in zurückgesendet","eventDateTime":"16.12.2026 10:00 Uhr","eventPlaceName":"PLZ 1180"},
                  {"trackingStateKey":"deliveryHandOver","trackingState":"Aufgegeben","trackingDesc":"Sendung in Post-Geschäftsstelle zum Versand angenommen","eventDateTime":"14.12.2026 18:10 Uhr","eventPlaceName":"PLZ 1213"}]}}}
                """);
        assertThat(status.delivered()).isTrue();
        assertThat(status.returning()).isTrue();
        // The real answers of 18 Dec carry no such word.
        assertThat(PostTrackingClient.comingBack("deliveryHandOver", "Aufgegeben", "Sendung in Post-Geschäftsstelle zum Versand angenommen")).isFalse();
        assertThat(PostTrackingClient.comingBack("notReachable", "Nicht persönlich übergeben", "Sendung konnte nicht an der Lieferadresse zugestellt werden. Weitere Info folgt in Kürze.")).isFalse();
        assertThat(PostTrackingClient.comingBack("delivered", "Zugestellt", "Sendung an Empfänger∗in übergeben")).isFalse();
        assertThat(PostTrackingClient.comingBack("delivered", "Zugestellt", "Sendung an Absender∗in übergeben")).isTrue();
    }

    /** The overview can say delivered before the delivery event is listed: no other event lends it its time or words. */
    @Test
    void deliveredWithoutItsOwnDatedEventIsNotYetDelivered() {
        var status = parse("""
                {"data":{"shipment":{"shipmentOverview":[
                  {"trackingStateKey":"delivered","trackingState":"Zugestellt","shipmentEventStatus":"COMPLETED"}],
                 "shipmentHistoryDetails":[
                  {"trackingStateKey":"delivered","trackingState":"Zugestellt","eventDateTime":null,"eventPlaceName":null},
                  {"trackingStateKey":"inDelivery","trackingState":"In Zustellung","trackingDesc":"Sendung in Zustellung","eventDateTime":"18.12.2026 08:01 Uhr","eventPlaceName":"Zustellbasis Wien, PLZ 1725"}]}}}
                """);
        assertThat(status.delivered()).isFalse();
        assertThat(status.key()).isEqualTo("inDelivery");
        // With no dated event at all, delivered stands, undated (no after-delivery e-mail goes out for it).
        var bare = parse("""
                {"data":{"shipment":{"shipmentOverview":[
                  {"trackingStateKey":"delivered","trackingState":"Zugestellt","shipmentEventStatus":"COMPLETED"}],
                 "shipmentHistoryDetails":[]}}}
                """);
        assertThat(bare.delivered()).isTrue();
        assertThat(bare.at()).isNull();
    }

    /** Only undated entries and a step in progress: a return among them is not lost. */
    @Test
    void aReturnAmongUndatedEventsSurvivesTheStepInProgress() {
        var status = parse("""
                {"data":{"shipment":{"shipmentOverview":[
                  {"trackingStateKey":"inDistribution","trackingState":"In Verteilung","shipmentEventStatus":"INPROGRESS"}],
                 "shipmentHistoryDetails":[
                  {"trackingStateKey":"inDistribution","trackingState":"In Verteilung","trackingDesc":"Sendung wird an Absender∗in zurückgesendet","eventDateTime":null,"eventPlaceName":null}]}}}
                """);
        assertThat(status.key()).isEqualTo("inDistribution");
        assertThat(status.returning()).isTrue();
    }
}
