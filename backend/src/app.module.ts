import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { AppController } from "./app.controller";
import { AppService } from "./app.service";
import { PrismaModule } from "./prisma/prisma.module";
import { MedicinesModule } from "./medicines/medicines.module";
import { AuthModule } from "./auth/auth.module";
import { InventoryModule } from "./inventory/inventory.module";
import { SuppliersModule } from "./suppliers/suppliers.module";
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
    // Remaining business modules (orders, ...) are
    // registered here as each is implemented.
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
