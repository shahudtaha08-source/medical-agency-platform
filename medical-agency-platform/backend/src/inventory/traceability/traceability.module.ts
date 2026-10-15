import { Module } from "@nestjs/common";
import { PrismaModule } from "../../prisma/prisma.module";
import { SupplierTraceabilityController } from "./supplier-traceability.controller";
import { TraceabilityController } from "./traceability.controller";
import { TraceabilityService } from "./traceability.service";

/**
 * Admin-only supplier traceability and batch stock ledger.
 *
 * Imported on its own (rather than folded into InventoryModule) so the entire
 * sensitive surface — supplier contacts, GSTIN, approver identity, audit
 * context — sits behind one module boundary that can be reviewed, and removed,
 * as a unit.
 */
@Module({
  imports: [PrismaModule],
  controllers: [TraceabilityController, SupplierTraceabilityController],
  providers: [TraceabilityService],
})
export class TraceabilityModule {}
