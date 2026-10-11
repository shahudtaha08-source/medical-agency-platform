import { Module } from "@nestjs/common";
import { PaymentsController } from "./payments.controller";
import { PaymentsRegisterController } from "./payments-register.controller";
import { RazorpayWebhookController } from "./razorpay-webhook.controller";
import { PaymentsService } from "./payments.service";
import { RazorpayGateway } from "./razorpay/razorpay.gateway";
import { NotificationsModule } from "../notifications/notifications.module";

/**
 * Payments module (Phase 4.2 — Razorpay gateway integration over the 4.1
 * payment-intent foundation; Phase 5.11 adds the STAFF/ADMIN register).
 *
 * PrismaModule and ConfigModule are global, so PrismaService / ConfigService
 * are available without an import. RazorpayGateway is the ONLY holder of the
 * Razorpay SDK + credentials; controllers/services never see the secret.
 *
 * The Razorpay webhook controller intentionally has NO auth guard — its
 * authenticity comes from the webhook signature, verified in the service.
 * The order-cancellation coupling (PENDING/PROCESSING payment → CANCELLED in
 * the same transaction) remains in OrdersService.cancelOrder. The register
 * controller is JWT guarded and STAFF/ADMIN only; it exposes no checkout or
 * secret surface.
 *
 * NotificationsModule imports allow the service to dispatch
 * `PAYMENT_SUCCESSFUL` notices on successful verification/webhook capture —
 * dispatched after the write commits, non-blocking and with @Optional()
 * injection for unit tests.
 */
@Module({
  imports: [NotificationsModule],
  controllers: [PaymentsController, PaymentsRegisterController, RazorpayWebhookController],
  providers: [PaymentsService, RazorpayGateway],
})
export class PaymentsModule {}