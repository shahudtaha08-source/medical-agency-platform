import { Module } from "@nestjs/common";
import { MedicinesController } from "./medicines.controller";
import { MedicinesService } from "./medicines.service";
import { MedicineTaxClassificationController } from "./tax-classification/medicine-tax-classification.controller";
import { MedicineTaxClassificationService } from "./tax-classification/medicine-tax-classification.service";

@Module({
  controllers: [MedicinesController, MedicineTaxClassificationController],
  providers: [MedicinesService, MedicineTaxClassificationService],
})
export class MedicinesModule {}
