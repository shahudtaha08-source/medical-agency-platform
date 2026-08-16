import { validate } from "class-validator";
import { plainToInstance } from "class-transformer";
import { RegisterDto } from "./register.dto";

async function errorsFor(body: Record<string, unknown>) {
  const dto = plainToInstance(RegisterDto, body);
  return validate(dto);
}

const VALID_BODY = {
  email: "customer@example.com",
  password: "password123",
  fullName: "Asha Patil",
};

describe("RegisterDto validation", () => {
  it("accepts a valid body with no phone", async () => {
    const errors = await errorsFor(VALID_BODY);
    expect(errors).toHaveLength(0);
  });

  it("accepts a valid body with a valid phone", async () => {
    const errors = await errorsFor({ ...VALID_BODY, phone: "+919876543210" });
    expect(errors).toHaveLength(0);
  });

  it("rejects an invalid email", async () => {
    const errors = await errorsFor({ ...VALID_BODY, email: "not-an-email" });
    expect(errors.some((e) => e.property === "email")).toBe(true);
  });

  it("rejects a missing email", async () => {
    const { email, ...rest } = VALID_BODY;
    const errors = await errorsFor(rest);
    expect(errors.some((e) => e.property === "email")).toBe(true);
  });

  it("rejects a password shorter than 8 characters", async () => {
    const errors = await errorsFor({ ...VALID_BODY, password: "short1" });
    expect(errors.some((e) => e.property === "password")).toBe(true);
  });

  it("rejects a missing password", async () => {
    const { password, ...rest } = VALID_BODY;
    const errors = await errorsFor(rest);
    expect(errors.some((e) => e.property === "password")).toBe(true);
  });

  it("rejects a missing fullName", async () => {
    const { fullName, ...rest } = VALID_BODY;
    const errors = await errorsFor(rest);
    expect(errors.some((e) => e.property === "fullName")).toBe(true);
  });

  it("rejects a fullName that's just one character", async () => {
    const errors = await errorsFor({ ...VALID_BODY, fullName: "A" });
    expect(errors.some((e) => e.property === "fullName")).toBe(true);
  });

  it("rejects a malformed phone number when provided", async () => {
    const errors = await errorsFor({ ...VALID_BODY, phone: "not-a-phone-number" });
    expect(errors.some((e) => e.property === "phone")).toBe(true);
  });

  it("does not reject when phone is omitted (it's optional)", async () => {
    const errors = await errorsFor(VALID_BODY);
    expect(errors.some((e) => e.property === "phone")).toBe(false);
  });
});
