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
import { ApiBearerAuth, ApiOperation, ApiParam, ApiResponse, ApiTags } from "@nestjs/swagger";
import { Role } from "@prisma/client";
import { MedicinesService } from "./medicines.service";
import { QueryMedicinesDto } from "./dto/query-medicines.dto";
import { CreateMedicineDto } from "./dto/create-medicine.dto";
import { UpdateMedicineDto } from "./dto/update-medicine.dto";
import { PaginationQueryDto } from "./dto/pagination-query.dto";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { RolesGuard } from "../common/guards/roles.guard";
import { Roles } from "../common/decorators/roles.decorator";

@ApiTags("medicines")
@Controller("medicines")
export class MedicinesController {
  constructor(private readonly medicinesService: MedicinesService) {}

  /**
   * Read endpoints: authenticated users of any role can browse the catalog.
   * CUSTOMER, STAFF, and ADMIN all need to see medicines.
   */
  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "List medicines — paginated, searchable, filterable" })
  @ApiResponse({ status: 200, description: "Paginated list of medicines" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  findAll(@Query() query: QueryMedicinesDto) {
    return this.medicinesService.findAll(query);
  }

  @Get("filters")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Get available manufacturer and pack-form filter options" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  getFilters() {
    return this.medicinesService.getFilterOptions();
  }

  @Get(":id")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Get a single medicine by id" })
  @ApiParam({ name: "id", type: Number })
  @ApiResponse({ status: 404, description: "Medicine not found" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  findOne(@Param("id", ParseIntPipe) id: number) {
    return this.medicinesService.findOne(id);
  }

  @Get(":id/alternatives")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Alternative medicines — same active ingredient + strength, different manufacturer",
    description:
      "Matches only on structured composition data (never on name similarity). Returns an empty list " +
      "with a note if this medicine's composition couldn't be reliably parsed.",
  })
  @ApiParam({ name: "id", type: Number })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  findAlternatives(@Param("id", ParseIntPipe) id: number, @Query() query: PaginationQueryDto) {
    return this.medicinesService.findAlternatives(id, query.page, query.pageSize);
  }

  @Get(":id/variants")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Same-company product variants — same manufacturer + product family, different strength/form/pack",
    description:
      "Product family is conservatively derived from the medicine name. Returns an empty list with a note " +
      "if a family couldn't be reliably derived.",
  })
  @ApiParam({ name: "id", type: Number })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  findVariants(@Param("id", ParseIntPipe) id: number, @Query() query: PaginationQueryDto) {
    return this.medicinesService.findVariants(id, query.page, query.pageSize);
  }

  /**
   * Write endpoints: STAFF and ADMIN only.
   * CUSTOMER must NOT be able to create, update, or delete medicines.
   */
  @Post()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.STAFF, Role.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Create a medicine — STAFF / ADMIN only" })
  @ApiResponse({ status: 403, description: "Insufficient role — CUSTOMER cannot create medicines" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  create(@Body() dto: CreateMedicineDto) {
    return this.medicinesService.create(dto);
  }

  @Patch(":id")
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.STAFF, Role.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Update a medicine — STAFF / ADMIN only" })
  @ApiParam({ name: "id", type: Number })
  @ApiResponse({ status: 403, description: "Insufficient role" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  update(@Param("id", ParseIntPipe) id: number, @Body() dto: UpdateMedicineDto) {
    return this.medicinesService.update(id, dto);
  }

  @Delete(":id")
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Delete a medicine — ADMIN only" })
  @ApiParam({ name: "id", type: Number })
  @ApiResponse({ status: 403, description: "Insufficient role — only ADMIN can delete medicines" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  remove(@Param("id", ParseIntPipe) id: number) {
    return this.medicinesService.remove(id);
  }
}
