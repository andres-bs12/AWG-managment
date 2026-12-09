package com.artwithgab.awg_tracking.dto.agenda;

import java.util.List;

/**
 * Everything still to paint. `today` is the Vienna date the rows were read on. Mirrors `LeftToPaint`.
 * `postCutoff` says until when a painted ornament still reaches its customer by Post before the last arrival day.
 */
public record LeftToPaintDto(String today, List<LeftToPaintRowDto> rows, PostCutoff postCutoff) {

    /**
     * lastPaintDate: the last day, from today on, whose painting still makes a Post collection that arrives in time;
     * collectionDate: that collection. Both null when no day does any more. lastArrival: the last arrival day.
     */
    public record PostCutoff(String lastPaintDate, String collectionDate, String lastArrival) {
    }
}
