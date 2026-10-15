import { Injectable } from "@nestjs/common";
import { PrismaService } from "./prisma/prisma.service";

@Injectable()
export class AppService {
  constructor(private readonly prisma: PrismaService) {}

  async getHealth() {
    let database: "connected" | "unreachable" = "unreachable";
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      database = "connected";
    } catch {
      database = "unreachable";
    }

    return {
      status: "ok",
      service: "medical-agency-platform-backend",
      timestamp: new Date().toISOString(),
      database,
    };
  }
}
