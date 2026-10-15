import { Module } from "@nestjs/common";
import { CustomerBillingProfileController } from "./customer-billing-profile.controller";
import { CustomerBillingProfileService } from "./customer-billing-profile.service";

/**
 * Customer Billing Profile module (Phase 5.3 — billing foundation).
 *
 * PrismaModule and ConfigModule are global, so PrismaService is available
 * without an import. A small, isolated module: it reads the caller's own
 * billing row (plus read-only account identity from users) and upserts that
 * same row — nothing else. No tax engine, no invoice generation, no HSN/GST
 * rate logic, and no snapshotting onto Order/OrderItem in this phase.
 */
@Module({
  controllers: [CustomerBillingProfileController],
  providers: [CustomerBillingProfileService],
})
export class CustomerBillingProfileModule {}