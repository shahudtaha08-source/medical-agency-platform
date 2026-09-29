import { Module } from "@nestjs/common";
import { StockReceiptsController } from "./stock-receipts.controller";
import { StockReceiptsService } from "./stock-receipts.service";
import { ReceiptDocumentService } from "./receipt-document.service";
import { BillOcrService } from "./bill-ocr.service";

/**
 * Supplier bill receipt workflow.
 *
 * Everything here is private to the staff/admin side of the app. The module
 * owns the OCR seam (`BillOcrService`), private document storage
 * (`ReceiptDocumentService`) and the workflow itself (`StockReceiptsService`),
 * and exports nothing: no other module needs to create a receipt or read a
 * stored bill. Keeping the surface closed means there is exactly one path to
 * the stock ledger, and it runs through `approve()`.
 */
@Module({
  controllers: [StockReceiptsController],
  providers: [StockReceiptsService, ReceiptDocumentService, BillOcrService],
})
export class StockReceiptsModule {}
