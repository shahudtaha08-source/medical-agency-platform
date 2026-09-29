import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import { Role } from "@prisma/client";
import { SuppliersService } from "./suppliers.service";
import { CreateSupplierDto } from "./dto/create-supplier.dto";
import { UpdateSupplierDto } from "./dto/update-supplier.dto";
import { QuerySuppliersDto } from "./dto/query-suppliers.dto";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { RolesGuard } from "../common/guards/roles.guard";
import { Roles } from "../common/decorators/roles.decorator";
import { CurrentUser } from "../common/decorators/current-user.decorator";
import type { AuthenticatedUser } from "../auth/jwt-payload.interface";

/**
 * All supplier endpoints require STAFF or ADMIN.
 * CUSTOMER → 403 on every route.
 * Unauthenticated → 401.
 *
 * Guards applied at class level so every route inherits them automatically.
 *
 * The service REDACTS the supplier's contact person, phone, email and address
 * for anyone who is not an ADMIN. GSTIN stays visible to staff because the
 * receipt screens use it to tell two similarly-named suppliers apart.
 */
@ApiTags("suppliers")
@Controller("suppliers")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.STAFF, Role.ADMIN)
@ApiBearerAuth()
export class SuppliersController {
  constructor(private readonly suppliersService: SuppliersService) {}

  @Get()
  @ApiOperation({ summary: "List suppliers — paginated, searchable by name — STAFF / ADMIN only" })
  @ApiResponse({ status: 200, description: "Paginated supplier list" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "CUSTOMER cannot access supplier data" })
  findAll(@Query() query: QuerySuppliersDto, @CurrentUser() user: AuthenticatedUser) {
    return this.suppliersService.findAll(query, user);
  }

  @Get(":id")
  @ApiOperation({ summary: "Get a single supplier by id — STAFF / ADMIN only" })
  @ApiParam({ name: "id", type: Number })
  @ApiResponse({ status: 200, description: "Supplier record" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Insufficient role" })
  @ApiResponse({ status: 404, description: "Supplier not found" })
  findOne(@Param("id", ParseIntPipe) id: number, @CurrentUser() user: AuthenticatedUser) {
    return this.suppliersService.findOne(id, user);
  }

  @Post()
  @ApiOperation({ summary: "Create a supplier — STAFF / ADMIN only" })
  @ApiResponse({ status: 201, description: "Supplier created" })
  @ApiResponse({ status: 400, description: "Validation error" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Insufficient role" })
  @ApiResponse({ status: 409, description: "Supplier name already exists" })
  create(@Body() dto: CreateSupplierDto) {
    return this.suppliersService.create(dto);
  }

  @Patch(":id")
  @ApiOperation({ summary: "Update a supplier — STAFF / ADMIN only" })
  @ApiParam({ name: "id", type: Number })
  @ApiResponse({ status: 200, description: "Supplier updated" })
  @ApiResponse({ status: 400, description: "Validation error" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Insufficient role" })
  @ApiResponse({ status: 404, description: "Supplier not found" })
  @ApiResponse({ status: 409, description: "Supplier name already taken" })
  update(
    @Param("id", ParseIntPipe) id: number,
    @Body() dto: UpdateSupplierDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.suppliersService.update(id, dto, user);
  }

  @Delete(":id")
  @ApiOperation({
    summary: "Delete a supplier — STAFF / ADMIN only",
    description:
      "Deleting a supplier nullifies its reference on any linked inventory batches " +
      "(onDelete: SetNull). The batches themselves are NOT deleted. " +
      "The response includes how many batches were de-linked.",
  })
  @ApiParam({ name: "id", type: Number })
  @ApiResponse({ status: 200, description: "Supplier deleted; delinkedBatches count included in response" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Insufficient role" })
  @ApiResponse({ status: 404, description: "Supplier not found" })
  remove(@Param("id", ParseIntPipe) id: number, @CurrentUser() user: AuthenticatedUser) {
    return this.suppliersService.remove(id, user);
  }
}
