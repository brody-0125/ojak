package commerce.payment.infrastructure.repository

import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneOffset

internal fun at(instant: Instant?): OffsetDateTime? = instant?.atOffset(ZoneOffset.UTC)
