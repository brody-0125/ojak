package commerce.claim.api.controller

import commerce.claim.domain.model.CreateClaimCommand
import commerce.claim.domain.port.inbound.ClaimCreateCommandIn
import commerce.claim.domain.port.inbound.ClaimGetQueryIn
import jakarta.validation.Valid
import org.springframework.http.HttpStatus
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PathVariable
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.RequestBody
import org.springframework.web.bind.annotation.RequestHeader
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.ResponseStatus
import org.springframework.web.bind.annotation.RestController

@RestController
@RequestMapping("/api/v1/claims")
class ClaimController(private val claimCreate: ClaimCreateCommandIn, private val claimGet: ClaimGetQueryIn) {
    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    fun create(
        @RequestHeader("X-Member-Id") memberId: String,
        @RequestHeader("Idempotency-Key") key: String,
        @Valid @RequestBody request: CreateRequest,
    ): ClaimResponse {
        val command = CreateClaimCommand(key, memberId, request.orderId, request.type!!, request.quantities(), request.reason!!)
        return ClaimResponse.of(claimCreate.create(command))
    }

    @GetMapping("/{claimId}")
    fun get(@PathVariable claimId: String, @RequestHeader("X-Member-Id") memberId: String): ClaimResponse =
        ClaimResponse.of(claimGet.get(claimId, memberId))
}
