import { Body, Controller, HttpCode, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import { NotificationEventType, Role } from "@prisma/client";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { RolesGuard } from "../common/guards/roles.guard";
import { Roles } from "../common/decorators/roles.decorator";
import { NotificationsService } from "./notifications.service";
import { SendNotificationDto } from "./dto/send-notification.dto";

/**
 * Notification API (STAFF/ADMIN only).
 *
 *   POST /api/notifications/send  → manually (re)dispatch a notification for a
 *                                    stored document on the chosen channel(s).
 *
 * Recipients ALWAYS come from the stored document (frozen invoice buyer, order
 * billing snapshot, offline-sale customer) — never from the request body. The
 * response is the delivery-attempt ledger's honest outcome: each channel is
 * SENT / FAILED / NOT_CONFIGURED, exactly as the provider answered, and every
 * attempt is recorded. Dispatch never mutates the referenced document.
 */
@ApiTags("notifications")
@Controller("notifications")
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
@Roles(Role.STAFF, Role.ADMIN)
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Post("send")
  @HttpCode(200)
  @ApiOperation({
    summary: "Dispatch (or re-dispatch) a notification for an order / invoice / counter sale",
    description:
      "Resolves the stored document's frozen recipient, builds the message, and sends on the " +
      "requested channel(s). Returns the honest per-channel outcome (SENT / FAILED / " +
      "NOT_CONFIGURED) exactly as recorded. Never touches the referenced document. The " +
      "recipient is never client-supplied.",
  })
  @ApiResponse({ status: 200, description: "Per-channel delivery-attempt results" })
  @ApiResponse({ status: 400, description: "The document has no recipient for the requested channel" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Only STAFF/ADMIN may dispatch notifications" })
  @ApiResponse({ status: 404, description: "Referenced document not found" })
  send(@Body() dto: SendNotificationDto) {
    return this.notificationsService.dispatchForReference(
      dto.referenceType,
      dto.referenceId,
      dto.eventType ?? NotificationEventType.ORDER_ACCEPTED,
      dto.channel,
    );
  }
}