import { Module } from "@nestjs/common";
import { ShopCatalogController } from "./shop-catalog.controller";
import { CustomerCatalogController } from "./customer-catalog.controller";
import { ShopCatalogService } from "./shop-catalog.service";

@Module({
  controllers: [ShopCatalogController, CustomerCatalogController],
  providers: [ShopCatalogService],
})
export class ShopCatalogModule {}
