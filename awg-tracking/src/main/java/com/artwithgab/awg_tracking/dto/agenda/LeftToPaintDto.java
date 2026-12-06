package com.artwithgab.awg_tracking.dto.agenda;

import java.util.List;

/** Everything still to paint. `today` is the Vienna date the rows were read on. Mirrors `LeftToPaint`. */
public record LeftToPaintDto(String today, List<LeftToPaintRowDto> rows) {
}
