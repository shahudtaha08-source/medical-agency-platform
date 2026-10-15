import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { AppController } from "./app.controller";
import { AppService } from "./app.service";
import { PrismaModule } from "./prisma/prisma.module";
import { MedicinesModule } from "./medicines/medicines.module";
import { AuthModule } from "./auth/auth.module";
import { InventoryModule } from "./inventory/inventory.module";
import { SuppliersModule } from "./suppliers/suppliers.module";
import { ShopCatalogModule } from "./shop-catalog/shop-catalog.module";
import { CatalogImportModule } from "./catalog-import/catalog-import.module";
import { StockReceiptsModule } from "./stock-receipts/stock-receipts.module";
import { TraceabilityModule } from "./inventory/traceability/traceability.module";
import { OfflineSalesModule } from "./offline-sales/offline-sales.module";
import { CartModule } from "./cart/cart.module";
import { OrdersModule } from "./orders/orders.module";
import { PaymentsModule } from "./payments/payments.module";
import { BusinessProfileModule } from "./business-profile/business-profile.module";
import { CustomerBillingProfileModule } from "./customer-billing-profile/customer-billing-profile.module";
import { OrderBillingSnapshotModule } from "./order-billing-snapshot/order-billing-snapshot.module";
import { InvoicesModule } from "./invoices/invoices.module";
import { CreditNotesModule } from "./credit-notes/credit-notes.module";
import { NotificationsModule } from "./notifications/notifications.module";
import configuration from "./config/configuration";

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
    }),
    PrismaModule,
    MedicinesModule,
    AuthModule,
    InventoryModule,
    SuppliersModule,
    ShopCatalogModule,
    CatalogImportModule,
    StockReceiptsModule,
    TraceabilityModule,
    // Counter sales draw from the SAME batches as online orders, via the
    // shared StockAllocationService that InventoryModule exports.
    OfflineSalesModule,
    CartModule,
    OrdersModule,
    PaymentsModule,
    BusinessProfileModule,
    CustomerBillingProfileModule,
    OrderBillingSnapshotModule,
    InvoicesModule,
    CreditNotesModule,
    NotificationsModule,
    // Remaining business modules are registered here as each is implemented.
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
