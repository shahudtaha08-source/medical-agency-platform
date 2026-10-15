import { ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  IsEnum,
  IsInt,
  IsOptional,
  Min,
} from "class-validator";
import { NotificationChannel, NotificationEventType, NotificationReferenceType } from "@prisma/client";

/**
 * POST /api/notifications/send — manual notification dispatch (STAFF/ADMIN).
 *
 * `referenceType` + `referenceId` locate the stored document (an order, a
 * frozen invoice, or a counter sale) whose frozen recipient details are used —
 * never supplied by the client. `channel` restricts to one channel when the
 * user picks Email/WhatsApp/SMS; omitted = every channel that has a usable
 * recipient. `eventType` only matters for ORDER references (the lifecycle
 * event); INVOICE / OFFLINE_SALE documents always send the bill-ready notice.
 *
 * The response is the honest per-channel outcome from the delivery-attempt
 * ledger (created/updated records included).
 */
export class SendNotificationDto {
  @ApiPropertyOptional({ enum: NotificationReferenceType, description: "Which kind of document" })
  @IsEnum(NotificationReferenceType)
  readonly referenceType: NotificationReferenceType;

  @ApiPropertyOptional({ description: "Stored document id inside that reference type" })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  readonly referenceId: number;

  @ApiPropertyOptional({
    enum: NotificationEventType,
    description: "Lifecycle event for ORDER references; ignored for bill documents",
  })
  @IsOptional()
  @IsEnum(NotificationEventType)
  readonly eventType?: NotificationEventType;

  @ApiPropertyOptional({
    enum: NotificationChannel,
    description: "Restrict to one channel; default = every channel with a usable recipient",
  })
  @IsOptional()
  @IsEnum(NotificationChannel)
  readonly channel?: NotificationChannel;
}