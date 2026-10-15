import { Role } from "@prisma/client";
import { SuppliersService } from "./suppliers.service";

/**
 * Supplier contact data (person, phone, email, address) is ADMIN-only.
 *
 * GSTIN deliberately stays visible to STAFF: the bill-entry screens use it to
 * tell two similarly-named suppliers apart, and it is the identifier printed on
 * the bill staff are already reading. This test pins BOTH halves of that rule
 * so neither half is "tidied away" later by accident.
 */

const staff = { id: 2, email: "staff@test", role: Role.STAFF } as any;
const admin = { id: 1, email: "admin@test", role: Role.ADMIN } as any;

const supplierRow = {
  id: 5,
  name: "Sunrise Pharma",
  gstin: "24ABCDE1234F1Z5",
  contactPerson: "Ramesh Patel",
  phone: "9876543210",
  email: "ramesh@sunrise.in",
  address: "12 Market Road, Ahmedabad",
  createdAt: new Date(),
  updatedAt: new Date(),
  _count: { inventoryBatches: 3 },
};

function buildService() {
  const prisma = {
    supplier: {
      findMany: jest.fn(async () => [supplierRow]),
      findUnique: jest.fn(async () => supplierRow),
      count: jest.fn(async () => 1),
    },
  };
  return { service: new SuppliersService(prisma as any), prisma };
}

describe("SuppliersService — role-aware projection", () => {
  it("hides the contact block from STAFF but keeps the GSTIN", async () => {
    const { service } = buildService();

    const result = await service.findAll({ page: 1, pageSize: 20 } as any, staff);
    const row = result.data[0] as Record<string, any>;

    expect(row.contactPerson).toBeNull();
    expect(row.phone).toBeNull();
    expect(row.email).toBeNull();
    expect(row.address).toBeNull();
    // Staff must still be able to tell two similarly-named suppliers apart.
    expect(row.gstin).toBe("24ABCDE1234F1Z5");
    expect(row.name).toBe("Sunrise Pharma");
  });

  it("returns the full supplier to ADMIN", async () => {
    const { service } = buildService();

    const result = await service.findAll({ page: 1, pageSize: 20 } as any, admin);
    const row = result.data[0] as Record<string, any>;

    expect(row.contactPerson).toBe("Ramesh Patel");
    expect(row.phone).toBe("9876543210");
    expect(row.email).toBe("ramesh@sunrise.in");
    expect(row.address).toBe("12 Market Road, Ahmedabad");
  });

  it("redacts the single-supplier read for staff too", async () => {
    const { service } = buildService();
    const row = (await service.findOne(5, staff)) as Record<string, any>;
    expect(row.contactPerson).toBeNull();
    expect(row.gstin).toBe("24ABCDE1234F1Z5");
  });

  it("keeps the batch count, which staff need before deleting a supplier", async () => {
    const { service } = buildService();
    const row = (await service.findOne(5, staff)) as Record<string, any>;
    expect(row._count.inventoryBatches).toBe(3);
  });
});
