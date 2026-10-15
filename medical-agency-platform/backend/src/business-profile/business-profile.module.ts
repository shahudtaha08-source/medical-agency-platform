import { Module } from "@nestjs/common";
import { BusinessProfileController } from "./business-profile.controller";
import { BusinessProfileService } from "./business-profile.service";

/**
 * Business / seller profile module (Phase 5.2 — GST & invoice configuration
 * foundation).
 *
 * PrismaModule and ConfigModule are global, so PrismaService is available
 * without an import. This is intentionally a small, isolated module: it reads
 * and updates a SINGLE seller-configuration row and touches nothing else.
 * No tax engine, no invoice generation, no HSN/GST-rate logic in this phase.
 */
@Module({
  controllers: [BusinessProfileController],
  providers: [BusinessProfileService],
})
export class BusinessProfileModule {}