import { Test, TestingModule } from "@nestjs/testing";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import { AppModule } from "../src/app.module";

/**
 * NOTE: like the existing app.e2e-spec.ts, this boots the real AppModule,
 * which includes PrismaModule — PrismaService.$connect() runs on
 * app.init(), so this suite needs a real, reachable DATABASE_URL to run
 * at all (same pre-existing constraint as the health-check e2e test, not
 * something new here). Run it after `prisma migrate dev` has been applied
 * locally.
 */
describe("Auth (e2e)", () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix("api");
    // mirrors main.ts's bootstrap exactly — this is what actually enforces
    // "role cannot be set on registration" at the HTTP layer
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  const uniqueEmail = () => `test-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;

  it("registers a customer and returns no passwordHash", async () => {
    const res = await request(app.getHttpServer())
      .post("/api/auth/register")
      .send({ email: uniqueEmail(), password: "password123", fullName: "Test Customer" })
      .expect(201);

    expect(res.body.user.role).toBe("CUSTOMER");
    expect(res.body.user).not.toHaveProperty("passwordHash");
    expect(JSON.stringify(res.body)).not.toContain("passwordHash");
  });

  it("rejects a registration request that includes a 'role' field, instead of honoring it", async () => {
    await request(app.getHttpServer())
      .post("/api/auth/register")
      .send({ email: uniqueEmail(), password: "password123", fullName: "Attacker", role: "STAFF" })
      .expect(400); // forbidNonWhitelisted rejects the unknown property outright
  });

  it("rejects a registration request attempting role: ADMIN the same way", async () => {
    await request(app.getHttpServer())
      .post("/api/auth/register")
      .send({ email: uniqueEmail(), password: "password123", fullName: "Attacker", role: "ADMIN" })
      .expect(400);
  });

  it("rejects an invalid email", async () => {
    await request(app.getHttpServer())
      .post("/api/auth/register")
      .send({ email: "not-an-email", password: "password123", fullName: "Test" })
      .expect(400);
  });

  it("rejects a weak/short password", async () => {
    await request(app.getHttpServer())
      .post("/api/auth/register")
      .send({ email: uniqueEmail(), password: "short", fullName: "Test" })
      .expect(400);
  });

  it("rejects a missing fullName", async () => {
    await request(app.getHttpServer())
      .post("/api/auth/register")
      .send({ email: uniqueEmail(), password: "password123" })
      .expect(400);
  });

  it("logs in and /auth/me returns safe fields only, never passwordHash", async () => {
    const email = uniqueEmail();
    await request(app.getHttpServer())
      .post("/api/auth/register")
      .send({ email, password: "password123", fullName: "Me Test" })
      .expect(201);

    const loginRes = await request(app.getHttpServer())
      .post("/api/auth/login")
      .send({ email, password: "password123" })
      .expect(200);

    const token = loginRes.body.accessToken;
    const meRes = await request(app.getHttpServer())
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);

    expect(meRes.body).toMatchObject({ email, fullName: "Me Test", role: "CUSTOMER", isActive: true });
    expect(meRes.body).not.toHaveProperty("passwordHash");
    expect(JSON.stringify(meRes.body)).not.toContain("passwordHash");
  });

  it("rejects /auth/me with no token", async () => {
    await request(app.getHttpServer()).get("/api/auth/me").expect(401);
  });

  it("blocks a CUSTOMER from the staff-only test endpoint (403)", async () => {
    const email = uniqueEmail();
    await request(app.getHttpServer())
      .post("/api/auth/register")
      .send({ email, password: "password123", fullName: "Customer Only" })
      .expect(201);

    const loginRes = await request(app.getHttpServer())
      .post("/api/auth/login")
      .send({ email, password: "password123" })
      .expect(200);

    await request(app.getHttpServer())
      .get("/api/auth/staff-only-check")
      .set("Authorization", `Bearer ${loginRes.body.accessToken}`)
      .expect(403);
  });
});
