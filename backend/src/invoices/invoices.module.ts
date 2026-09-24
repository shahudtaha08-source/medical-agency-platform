import { Module } from "@nestjs/common";
import { InvoicesController } from "./invoices.controller";
import { InvoicesRegisterController } from "./invoices-register.controller";
import { InvoiceService } from "./invoice.service";
import { InvoicePdfService } from "./invoice-pdf.service";

/**
 * Invoices module (Phase 5.7 — Immutable GST Invoice Foundation; Phase 5.10
 * adds the PDF download surface; Phase 5.11 adds the STAFF/ADMIN register).
 *
 * PrismaModule is @Global, so PrismaService needs no import here.
 *
 * The service is the ONLY place an invoice can be created — through the
 * internal, transactional createInvoiceForOrder() (never auto-triggered by
 * order/payment movement and with NO public create endpoint). The HTTP routes
 * are READ-ONLY: the JSON read (CUSTOMER own order / STAFF / ADMIN), the
 * PDF download built from the same frozen stored invoice, and the register
 * (STAFF/ADMIN only). The invoice is immutable — composed from historical
 * OrderItem + frozen OrderBillingSnapshot + MedicineTaxClassification + the
 * explicit BusinessProfile tax mode, with all tax math delegated to the pure
 * Phase 5.6 GST engine.
 */
@Module({
  controllers: [InvoicesController, InvoicesRegisterController],
  providers: [InvoiceService, InvoicePdfService],
})
export class InvoicesModule {}