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
} from "@nestjs/common";
import { ApiOperation, ApiParam, ApiResponse, ApiTags } from "@nestjs/swagger";
import { MedicinesService } from "./medicines.service";
import { QueryMedicinesDto } from "./dto/query-medicines.dto";
import { CreateMedicineDto } from "./dto/create-medicine.dto";
import { UpdateMedicineDto } from "./dto/update-medicine.dto";
import { PaginationQueryDto } from "./dto/pagination-query.dto";

@ApiTags("medicines")
@Controller("medicines")
export class MedicinesController {
  constructor(private readonly medicinesService: MedicinesService) {}

  @Get()
  @ApiOperation({ summary: "List medicines — paginated, searchable, filterable" })
  @ApiResponse({ status: 200, description: "Paginated list of medicines" })
  findAll(@Query() query: QueryMedicinesDto) {
    return this.medicinesService.findAll(query);
  }

  @Get("filters")
  @ApiOperation({ summary: "Get available manufacturer and pack-form filter options" })
  getFilters() {
    return this.medicinesService.getFilterOptions();
  }

  @Get(":id")
  @ApiOperation({ summary: "Get a single medicine by id" })
  @ApiParam({ name: "id", type: Number })
  @ApiResponse({ status: 404, description: "Medicine not found" })
  findOne(@Param("id", ParseIntPipe) id: number) {
    return this.medicinesService.findOne(id);
  }

  @Get(":id/alternatives")
  @ApiOperation({
    summary: "Alternative medicines — same active ingredient + strength, different manufacturer",
    description:
      "Matches only on structured composition data (never on name similarity). Returns an empty list " +
      "with a note if this medicine's composition couldn't be reliably parsed.",
  })
  @ApiParam({ name: "id", type: Number })
  findAlternatives(@Param("id", ParseIntPipe) id: number, @Query() query: PaginationQueryDto) {
    return this.medicinesService.findAlternatives(id, query.page, query.pageSize);
  }

  @Get(":id/variants")
  @ApiOperation({
    summary: "Same-company product variants — same manufacturer + product family, different strength/form/pack",
    description:
      "Product family is conservatively derived from the medicine name. Returns an empty list with a note " +
      "if a family couldn't be reliably derived.",
  })
  @ApiParam({ name: "id", type: Number })
  findVariants(@Param("id", ParseIntPipe) id: number, @Query() query: PaginationQueryDto) {
    return this.medicinesService.findVariants(id, query.page, query.pageSize);
  }

  @Post()
  @ApiOperation({ summary: "Create a medicine" })
  create(@Body() dto: CreateMedicineDto) {
    return this.medicinesService.create(dto);
  }

  @Patch(":id")
  @ApiOperation({ summary: "Update a medicine" })
  @ApiParam({ name: "id", type: Number })
  update(@Param("id", ParseIntPipe) id: number, @Body() dto: UpdateMedicineDto) {
    return this.medicinesService.update(id, dto);
  }

  @Delete(":id")
  @ApiOperation({ summary: "Delete a medicine" })
  @ApiParam({ name: "id", type: Number })
  remove(@Param("id", ParseIntPipe) id: number) {
    return this.medicinesService.remove(id);
  }
}
