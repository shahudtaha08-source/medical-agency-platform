import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { ValidationPipe } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { AppModule } from "./app.module";

async function bootstrap() {
  // `rawBody: true` keeps the exact request bytes on `req.rawBody` while
  // still parsing JSON for every other route — required so the Razorpay
  // webhook can be signature-verified against the untouched raw body.
  const app = await NestFactory.create(AppModule, { rawBody: true });
  const config = app.get(ConfigService);

  app.setGlobalPrefix("api");
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );
  // CORS origins stay environment-driven — no deployment URL is hardcoded.
  //
  // CORS_ORIGIN accepts a COMMA-SEPARATED list so one running service can
  // serve more than one known frontend origin without a code change, e.g.
  // "http://localhost:3000,https://<netlify-site>.netlify.app". A wildcard is
  // NOT supported here: the client sends `withCredentials` and a Bearer token,
  // so the response must name exact origins. A Netlify deploy-preview origin
  // is added to the list as an env var, never baked into this file.
  const corsOrigins = (
    config.get<string>("CORS_ORIGIN", "http://localhost:3000") ?? ""
  )
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  app.enableCors({
    origin: corsOrigins.length > 0 ? corsOrigins : "http://localhost:3000",
    credentials: true,
  });

  const swaggerConfig = new DocumentBuilder()
    .setTitle("Medical Agency Platform API")
    .setDescription("REST API for the Medical Agency Management System")
    .setVersion("0.1.0")
    .addTag("medicines")
    .build();
  const swaggerDocument = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup("api/docs", app, swaggerDocument);

  const port = config.get<number>("PORT", 4000);
  await app.listen(port);
  // eslint-disable-next-line no-console
  console.log(`Backend running on http://localhost:${port}/api`);
  // eslint-disable-next-line no-console
  console.log(`Swagger docs at http://localhost:${port}/api/docs`);
}

bootstrap();
