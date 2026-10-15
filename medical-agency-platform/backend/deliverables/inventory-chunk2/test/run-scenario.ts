/**
 * Executes the EXACT scenario from the task spec against the pure logic
 * in stock-movement-logic.ts — no NestJS, no Prisma, no database. This is
 * runnable right now with `ts-node run-scenario.ts` and is NOT a
 * simulation of the result — it's the real computation.
 *
 * The full service (with NestJS exceptions, DI, and Prisma transactions)
 * cannot be executed in this workspace since @nestjs/common and
 * @prisma/client aren't installed here — that part is covered by
 * stock-movements.service.spec.ts (Jest) for you to run locally instead.
 */
import * as assert from "assert";
import {
  computeAdjustment,
  computeStockIn,
  computeStockOut,
  InsufficientStockError,
  InvalidQuantityError,
} from "../stock-movement-logic";

let quantity = 100;
console.log(`Initial quantity: ${quantity}`);
assert.strictEqual(quantity, 100);

// Stock IN +50 -> expect 150
const stockIn = computeStockIn(quantity, 50);
quantity = stockIn.quantityAfter;
console.log(`After stock-in +50: ${quantity} (expected 150)`);
assert.strictEqual(quantity, 150);

// Stock OUT -30 -> expect 120
const stockOut1 = computeStockOut(quantity, 30);
quantity = stockOut1.quantityAfter;
console.log(`After stock-out -30: ${quantity} (expected 120)`);
assert.strictEqual(quantity, 120);

// Stock OUT -200 -> expect rejected, quantity still 120
let rejected = false;
try {
  computeStockOut(quantity, 200);
} catch (err) {
  rejected = err instanceof InsufficientStockError;
  console.log(`Stock-out -200 rejected as expected: "${(err as Error).message}"`);
}
assert.strictEqual(rejected, true, "expected stock-out of 200 to be rejected");
assert.strictEqual(quantity, 120, "quantity must be unchanged after a rejected stock-out");
console.log(`Quantity after rejected stock-out: ${quantity} (expected 120, unchanged)`);

// Adjustment targetQuantity = 80 -> expect 80
const adjustment = computeAdjustment(quantity, 80);
quantity = adjustment.quantityAfter;
console.log(`After adjustment to 80: ${quantity} (expected 80), delta was ${adjustment.delta} (expected -40)`);
assert.strictEqual(quantity, 80);
assert.strictEqual(adjustment.delta, -40);

// Extra validation checks from the spec
let zeroRejected = false;
try {
  computeStockIn(quantity, 0);
} catch (err) {
  zeroRejected = err instanceof InvalidQuantityError;
}
assert.strictEqual(zeroRejected, true, "zero quantity must be rejected");
console.log("Zero quantity correctly rejected.");

let negativeRejected = false;
try {
  computeStockOut(quantity, -5);
} catch (err) {
  negativeRejected = err instanceof InvalidQuantityError;
}
assert.strictEqual(negativeRejected, true, "negative quantity must be rejected");
console.log("Negative quantity correctly rejected.");

let negativeAdjustRejected = false;
try {
  computeAdjustment(quantity, -1);
} catch (err) {
  negativeAdjustRejected = err instanceof InvalidQuantityError;
}
assert.strictEqual(negativeAdjustRejected, true, "negative adjustment target must be rejected");
console.log("Negative adjustment target correctly rejected.");

console.log("\nALL SCENARIO ASSERTIONS PASSED.");
