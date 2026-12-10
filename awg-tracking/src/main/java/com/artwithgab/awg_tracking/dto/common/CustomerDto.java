package com.artwithgab.awg_tracking.dto.common;



/** Mirrors `Customer`. */
public record CustomerDto(String id, String name, String phone, String email, boolean noEmail, boolean noPhone) {
}
