import { Controller, Get, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiResponse, ApiTags } from "@nestjs/swagger";
import { PaymentProvider, PaymentStatus, Role } from "@prisma/client";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { RolesGuard } from "../common/guards/roles.guard";
import { Roles } from "../common/decorators/roles.decorator";
import { PaymentsService } from "./payments.service";
import { QueryPaymentsDto } from "./dto/query-payments.dto";

/**
 * Payment/refund reconciliation register — GET /api/payments (Phase 5.11).
 *
 * STAFF/ADMIN ONLY (CUSTOMER → 403, unauthenticated → 401). A read-only,
 * server-side paginated list of the stored payments with safe filters.
 * Deliberately separate from the order-scoped PaymentsController
 * (`/api/orders/:id/payment` etc.) and the unauthenticated Razorpay webhook.
 *
 * SAFETY: rows reuse the existing customer-safe `formatPayment` shape (status/
 * provider/amount/refund-reconciliation fields) but NEVER include checkout
 * info — no public key id, no Razorpay order id, no amount intent — so the
 * register cannot be used to drive a checkout and exposes no secret. Payment
 * rows contain no credentials/signatures.
 */
@ApiTags("payments")
@Controller("payments")
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class PaymentsRegisterController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Get()
  @Roles(Role.STAFF, Role.ADMIN)
  @ApiOperation({
    summary: "Payment/refund reconciliation register — STAFF/ADMIN only",
    description:
      "Returns a paginated list of stored payments (`data` + `meta`) with safe filters: status, provider, " +
      "exact order id, exact payment id, and creation-date range. Includes the Phase 5.8 refund reconciliation " +
      "metadata (providerRefundId / refundedAt / refundAmount / refundCurrency) but never any checkout or " +
      "secret. Read-only.",
  })
  @ApiQuery({ name: "page", required: false, type: Number })
  @ApiQuery({ name: "pageSize", required: false, type: Number })
  @ApiQuery({ name: "status", required: false, enum: PaymentStatus })
  @ApiQuery({ name: "provider", required: false, enum: PaymentProvider })
  @ApiQuery({ name: "orderId", required: false, type: Number })
  @ApiQuery({ name: "paymentId", required: false, type: Number })
  @ApiQuery({ name: "fromDate", required: false, type: String })
  @ApiQuery({ name: "toDate", required: false, type: String })
  @ApiResponse({ status: 200, description: "Paginated payment register" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Only STAFF/ADMIN may read the payment register" })
  findAll(@Query() query: QueryPaymentsDto) {
    return this.paymentsService.findAllRegister(query);
  }
}