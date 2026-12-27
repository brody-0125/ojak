package commerce.settlement.api.controller

import commerce.settlement.domain.model.SettlementRun
import commerce.settlement.domain.model.Terms
import commerce.settlement.domain.port.inbound.SettlementRunCommandIn
import commerce.settlement.domain.port.inbound.StatementGetQueryIn
import commerce.settlement.domain.port.inbound.StatementListQueryIn
import commerce.settlement.domain.port.inbound.TermsPutCommandIn
import commerce.support.AllowCallers
import jakarta.validation.Valid
import java.time.LocalDate
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PathVariable
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.PutMapping
import org.springframework.web.bind.annotation.RequestBody
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RequestParam
import org.springframework.web.bind.annotation.RestController

@RestController
@RequestMapping("/api/v1")
class SettlementController(
    private val termsPut: TermsPutCommandIn,
    private val settlementRun: SettlementRunCommandIn,
    private val statementList: StatementListQueryIn,
    private val statementGet: StatementGetQueryIn,
) {
    @PutMapping("/sellers/{sellerId}/terms/{effectiveFrom}")
    @AllowCallers("backoffice")
    fun putTerms(
        @PathVariable sellerId: String,
        @PathVariable effectiveFrom: LocalDate,
        @Valid @RequestBody request: TermsRequest,
    ): Terms = termsPut.put(Terms(sellerId, effectiveFrom, request.commissionBasisPoints!!))

    @PostMapping("/settlement-runs")
    @AllowCallers("backoffice")
    fun run(@Valid @RequestBody request: RunRequest): SettlementRun = settlementRun.run(request.periodStart!!)

    @GetMapping("/statements")
    @AllowCallers("backoffice")
    fun list(
        @RequestParam(required = false) sellerId: String?,
        @RequestParam(required = false) periodStart: LocalDate?,
    ): StatementListResponse =
        StatementListResponse(statementList.list(sellerId, periodStart).map { StatementResponse.of(it, null) })

    @GetMapping("/statements/{statementId}")
    @AllowCallers("backoffice")
    fun get(@PathVariable statementId: String): StatementResponse {
        val statement = statementGet.get(statementId)
        return StatementResponse.of(statement, statement.lines.map { LineResponse.of(statement, it) })
    }
}
