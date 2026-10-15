import { Module } from "@nestjs/common";
import { CreditNotesController } from "./credit-notes.controller";
import { CreditNotesRegisterController } from "./credit-notes-register.controller";
import { CreditNotesService } from "./credit-notes.service";
import { CreditNotePdfService } from "./credit-note-pdf.service";

/**
 * Credit Notes module (Phase 5.9 — Credit Note Foundation; Phase 5.10 adds the
 * PDF download surface; Phase 5.11 adds the STAFF/ADMIN register).
 *
 * PrismaModule is @Global, so PrismaService needs no import here.
 *
 * A credit note is an immutable, self-contained, downstream financial document
 * that reverses an ALREADY-ISSUED Phase 5.7 invoice after the Phase 5.8 full
 * refund of the order's payment. It is created ONLY through the internal,
 * transactional CreditNotesService.createCreditNoteForRefund() (never
 * auto-triggered by the refund endpoint), or the guarded STAFF/ADMIN POST
 * route which simply invokes the same internal service with an empty body.
 * The publisher reads ONLY the refunded Payment (+ its full refund metadata)
 * and the frozen Invoice — amounts/tax are REVERSED verbatim, no GST formula
 * is re-run, and creation FAILS CLOSED on any reconciliation mismatch or
 * PENDING seller configuration. The document is immutable: no update/delete/
 * void pathway exists. The PDF download is READ-ONLY and renders the same
 * frozen stored credit note, and the register is READ-ONLY for STAFF/ADMIN.
 */
@Module({
  controllers: [CreditNotesController, CreditNotesRegisterController],
  providers: [CreditNotesService, CreditNotePdfService],
})
export class CreditNotesModule {}