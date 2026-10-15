import { ReceiptStatus } from "@prisma/client";
import {
  isAllowedReceiptTransition,
  isEditableStatus,
  isLockedStatus,
  RECEIPT_STATUS_TRANSITIONS,
} from "../receipt-status-workflow";

/**
 * Status workflow tests (Phase 6, Phase 12).
 *
 * The most important assertions here are the NEGATIVE ones: they prove there is
 * no edge that lets a receipt reach APPROVED without passing through human
 * review and owner approval, and that an APPROVED receipt is immutable.
 */
describe("receipt status workflow", () => {
  const everyStatus = Object.values(ReceiptStatus);

  it("defines an entry for every status", () => {
    for (const status of everyStatus) {
      expect(RECEIPT_STATUS_TRANSITIONS[status]).toBeDefined();
    }
  });

  describe("the review invariant", () => {
    it("has NO edge that skips straight to APPROVED from any unapproved state", () => {
      for (const status of everyStatus) {
        if (status === ReceiptStatus.PENDING_APPROVAL) continue;
        expect(RECEIPT_STATUS_TRANSITIONS[status]).not.toContain(ReceiptStatus.APPROVED);
      }
    });

    it("only allows APPROVED from PENDING_APPROVAL, and only by an owner", () => {
      const sources = everyStatus.filter((s) =>
        RECEIPT_STATUS_TRANSITIONS[s].includes(ReceiptStatus.APPROVED),
      );
      expect(sources).toEqual([ReceiptStatus.PENDING_APPROVAL]);
    });

    it("requires PENDING_APPROVAL before APPROVED -- review cannot approve", () => {
      expect(isAllowedReceiptTransition(ReceiptStatus.REVIEW_REQUIRED, ReceiptStatus.APPROVED)).toBe(
        false,
      );
      expect(isAllowedReceiptTransition(ReceiptStatus.UPLOADED, ReceiptStatus.APPROVED)).toBe(false);
      expect(isAllowedReceiptTransition(ReceiptStatus.PROCESSING, ReceiptStatus.APPROVED)).toBe(
        false,
      );
    });
  });

  describe("the happy path", () => {
    it("walks UPLOADED -> PROCESSING -> REVIEW_REQUIRED -> PENDING_APPROVAL -> APPROVED", () => {
      const path = [
        ReceiptStatus.UPLOADED,
        ReceiptStatus.PROCESSING,
        ReceiptStatus.REVIEW_REQUIRED,
        ReceiptStatus.PENDING_APPROVAL,
        ReceiptStatus.APPROVED,
      ];
      for (let i = 0; i < path.length - 1; i += 1) {
        expect(isAllowedReceiptTransition(path[i], path[i + 1])).toBe(true);
      }
    });

    it("allows a manual receipt to go straight from UPLOADED to review", () => {
      // No document was uploaded, so there is nothing to extract.
      expect(isAllowedReceiptTransition(ReceiptStatus.UPLOADED, ReceiptStatus.REVIEW_REQUIRED)).toBe(
        true,
      );
    });
  });

  describe("failure and retry", () => {
    it("can fail from any in-flight state", () => {
      expect(isAllowedReceiptTransition(ReceiptStatus.UPLOADED, ReceiptStatus.FAILED)).toBe(true);
      expect(isAllowedReceiptTransition(ReceiptStatus.PROCESSING, ReceiptStatus.FAILED)).toBe(true);
      expect(isAllowedReceiptTransition(ReceiptStatus.REVIEW_REQUIRED, ReceiptStatus.FAILED)).toBe(
        true,
      );
    });

    it("can be retried after a failure", () => {
      expect(isAllowedReceiptTransition(ReceiptStatus.FAILED, ReceiptStatus.PROCESSING)).toBe(true);
      expect(isAllowedReceiptTransition(ReceiptStatus.FAILED, ReceiptStatus.REVIEW_REQUIRED)).toBe(
        true,
      );
    });

    it("cannot be failed once it is awaiting the owner", () => {
      expect(
        isAllowedReceiptTransition(ReceiptStatus.PENDING_APPROVAL, ReceiptStatus.FAILED),
      ).toBe(false);
    });
  });

  describe("rejection", () => {
    it("allows the owner to reject, and staff to re-open and correct", () => {
      expect(isAllowedReceiptTransition(ReceiptStatus.PENDING_APPROVAL, ReceiptStatus.REJECTED)).toBe(
        true,
      );
      expect(isAllowedReceiptTransition(ReceiptStatus.REJECTED, ReceiptStatus.REVIEW_REQUIRED)).toBe(
        true,
      );
    });
  });

  describe("immutability of a posted receipt", () => {
    it("allows no transition out of APPROVED at all", () => {
      expect(RECEIPT_STATUS_TRANSITIONS[ReceiptStatus.APPROVED]).toEqual([]);
    });

    it("rejects every attempt to leave APPROVED", () => {
      for (const to of everyStatus) {
        expect(isAllowedReceiptTransition(ReceiptStatus.APPROVED, to)).toBe(false);
      }
    });

    it("does not allow a rejected receipt to be approved without re-review", () => {
      expect(isAllowedReceiptTransition(ReceiptStatus.REJECTED, ReceiptStatus.APPROVED)).toBe(false);
      expect(isAllowedReceiptTransition(ReceiptStatus.REJECTED, ReceiptStatus.PENDING_APPROVAL)).toBe(
        false,
      );
    });
  });

  describe("editing and locking", () => {
    it("allows editing in the states where a human is still working", () => {
      expect(isEditableStatus(ReceiptStatus.UPLOADED)).toBe(true);
      expect(isEditableStatus(ReceiptStatus.REVIEW_REQUIRED)).toBe(true);
      expect(isEditableStatus(ReceiptStatus.REJECTED)).toBe(true);
      expect(isEditableStatus(ReceiptStatus.FAILED)).toBe(true);
    });

    it("locks the data once it is with the owner, and after approval", () => {
      // PENDING_APPROVAL is locked so the owner approves exactly the data the
      // staff member reviewed, not an edited version.
      expect(isLockedStatus(ReceiptStatus.PENDING_APPROVAL)).toBe(true);
      expect(isLockedStatus(ReceiptStatus.APPROVED)).toBe(true);
      expect(isEditableStatus(ReceiptStatus.PENDING_APPROVAL)).toBe(false);
      expect(isEditableStatus(ReceiptStatus.APPROVED)).toBe(false);
    });
  });
});
