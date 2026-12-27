package commerce.payment.api.controller

import commerce.payment.domain.port.inbound.PaymentConfirmCommandIn
import commerce.payment.domain.port.inbound.PaymentCreateCommandIn
import commerce.payment.domain.port.inbound.PaymentGetQueryIn
import commerce.support.AllowCallers
import io.swagger.v3.oas.annotations.Operation
import io.swagger.v3.oas.annotations.Parameter
import io.swagger.v3.oas.annotations.responses.ApiResponse
import io.swagger.v3.oas.annotations.tags.Tag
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
@RequestMapping("/api/v1/payments")
@Tag(name = "payment")
class PaymentController(
    private val paymentCreate: PaymentCreateCommandIn,
    private val paymentConfirm: PaymentConfirmCommandIn,
    private val paymentGet: PaymentGetQueryIn,
) {
    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    @AllowCallers("order")
    @Operation(operationId = "createPayment", summary = "결제 생성")
    @ApiResponse(responseCode = "201", description = "성공")
    @ApiResponse(responseCode = "409", description = "현재 상태와 충돌")
    fun create(@RequestHeader("Idempotency-Key") key: String, @Valid @RequestBody request: CreateRequest): PaymentResponse =
        PaymentResponse.of(
            paymentCreate.create(
                request.orderId, request.memberId, request.amount!!, request.method!!, request.expiresAt!!,
            ),
        )

    @PostMapping("/{paymentId}/confirm")
    @Operation(operationId = "confirmPayment", summary = "결제 승인")
    @ApiResponse(responseCode = "200", description = "성공")
    @ApiResponse(responseCode = "404", description = "대상 없음")
    @ApiResponse(responseCode = "409", description = "현재 상태와 충돌")
    @ApiResponse(responseCode = "422", description = "업무 규칙 위반")
    fun confirm(
        @PathVariable paymentId: String,
        @Parameter(description = "호출 서비스가 인증을 마친 회원") @RequestHeader("X-Member-Id") memberId: String,
        @RequestHeader("Idempotency-Key") key: String,
        @Valid @RequestBody request: ConfirmRequest,
    ): PaymentResponse = PaymentResponse.of(paymentConfirm.confirm(paymentId, memberId, request.pgToken))

    @GetMapping("/{paymentId}")
    @Operation(operationId = "getPayment", summary = "결제 조회")
    @ApiResponse(responseCode = "200", description = "성공")
    @ApiResponse(responseCode = "404", description = "대상 없음")
    fun get(@PathVariable paymentId: String): PaymentResponse = PaymentResponse.of(paymentGet.get(paymentId))
}
