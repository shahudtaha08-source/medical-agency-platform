import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { AppController } from "./app.controller";
import { AppService } from "./app.service";
import { PrismaModule } from "./prisma/prisma.module";
import { MedicinesModule } from "./medicines/medicines.module";
import { AuthModule } from "./auth/auth.module";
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
    // Remaining business modules (inventory, orders, ...) are
    // registered here as each is implemented.
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
