import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Role } from "@prisma/client";
import { CurrentUser } from "../common/decorators/current-user.decorator";
import { Roles } from "../common/decorators/roles.decorator";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { RolesGuard } from "../common/guards/roles.guard";
import type { AuthenticatedUser } from "../auth/jwt-payload.interface";
import { CreateOfflineSaleDto } from "./dto/create-offline-sale.dto";
import { QueryOfflineSalesDto } from "./dto/query-offline-sales.dto";
import { OfflineSalesService } from "./offline-sales.service";

/**
 * Counter / offline sales (STAFF + ADMIN).
 *
 *   POST /api/offline-sales          record a sale  staff+admin
 *   GET  /api/offline-sales          list            staff+admin
 *   GET  /api/offline-sales/:id      one sale        staff+admin
 *   POST /api/offline-sales/:id/void reverse a sale  ADMIN ONLY
 *
 * These routes do NOT own any stock. They call the shared StockAllocationService,
 * which is the same code path an online order uses, so a counter sale and a
 * website order compete for the same units in the same `inventory_batches`
 * rows. A CUSTOMER is excluded: selling stock is a staff action.
 */
@ApiTags("offline-sales")
@ApiBearerAuth()
@Controller("offline-sales")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.STAFF, Role.ADMIN)
export class OfflineSalesController {
  constructor(private readonly offlineSalesService: OfflineSalesService) {}

  @Post()
  @HttpCode(201)
  @ApiOperation({
    summary: "Record a counter / offline sale",
    description:
      "Deducts real stock from the shared inventory balance and returns the " +
      "reference number, the batches each line drew from, and the stock " +
      "before/after per line. Rejects the whole sale if any line exceeds the " +
      "live available quantity — negative stock is impossible.",
  })
  create(@Body() dto: CreateOfflineSaleDto, @CurrentUser() user: AuthenticatedUser) {
    return this.offlineSalesService.create(dto, { id: user.id, email: user.email });
  }

  @Get()
  @ApiOperation({ summary: "List counter sales (paginated)" })
  findAll(@Query() query: QueryOfflineSalesDto) {
    return this.offlineSalesService.findAll(query);
  }

  @Get(":id")
  @ApiOperation({ summary: "One counter sale in full" })
  findOne(@Param("id", ParseIntPipe) id: number) {
    return this.offlineSalesService.findOne(id);
  }

  @Post(":id/void")
  @HttpCode(200)
  @Roles(Role.ADMIN)
  @ApiOperation({
    summary: "Void a counter sale, returning stock to its original batches (admin only)",
    description:
      "Appends an INWARD reversal against the sale's own movements. The " +
      "original record is never edited or deleted, so the audit trail shows " +
      "both the sale and its reversal.",
  })
  void(
    @Param("id", ParseIntPipe) id: number,
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: { reason?: string },
  ) {
    return this.offlineSalesService.void(id, { id: user.id, email: user.email }, body?.reason);
  }
}
