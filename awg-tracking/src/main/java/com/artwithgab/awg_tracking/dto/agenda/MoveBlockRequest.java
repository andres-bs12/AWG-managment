package com.artwithgab.awg_tracking.dto.agenda;

import jakarta.validation.constraints.NotNull;

import java.time.LocalDate;

/** {@code endHour} is optional: without it the session keeps its length (older clients). */
public record MoveBlockRequest(@NotNull LocalDate date, double startHour, Double endHour) {
}
