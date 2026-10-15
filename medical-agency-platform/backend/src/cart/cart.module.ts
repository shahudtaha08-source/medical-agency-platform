import { Module } from "@nestjs/common";
import { CartController } from "./cart.controller";
import { CartService } from "./cart.service";

/**
 * Customer Cart module (Phase 3.1 — backend foundation only).
 *
 * PrismaModule is @Global, so PrismaService is available without an import.
 * No orders/checkout/payments here — the intended flow later is
 * Shop Catalog → Cart → Order → Checkout → Inventory Deduction, and this
 * module stops at Cart.
 */
@Module({
  controllers: [CartController],
  providers: [CartService],
})
export class CartModule {}
