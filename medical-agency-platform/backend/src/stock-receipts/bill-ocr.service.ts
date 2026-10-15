import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createHash } from "node:crypto";
import {
  BillExtractionError,
  type BillDocumentInput,
  type BillExtraction,
  type BillOcrProvider,
  type BillOcrProviderId,
} from "./bill-ocr.types";
import { parseBillText } from "./bill-text-parser";

/**
 * Bill OCR service — the provider seam (Phase 6, Phase 2 & 12).
 *
 * PROVIDERS (selected by `BILL_OCR_PROVIDER`, default `TEXT`):
 *
 *   TEXT      Zero-dependency default. Reads the bill's text directly. Works
 *             for a digital invoice saved as .txt, a bill whose text layer the
 *             client copied out, and the bundled demo bill. Fully offline.
 *
 *   HTTP_OCR  A generic REST OCR gateway — Google Cloud Vision, AWS Textract,
 *             Azure Document Intelligence or a self-hosted engine all expose
 *             exactly this shape. Configured purely by env vars
 *             (BILL_OCR_ENDPOINT / BILL_OCR_API_KEY / BILL_OCR_TIMEOUT_MS), so
 *             no SDK, no new infrastructure and no code change is required to
 *             switch it on. Only the TEXT EXTRACTION step is delegated; the
 *             structure is always produced by parseBillText, so behaviour is
 *             identical whichever engine produced the characters.
 *
 *   MANUAL    No document at all — staff type the bill in on the review screen.
 *             Enforced by the API, not by this service (the create-without-
 *             document path skips extraction entirely).
 *
 * WHY SYNCHRONOUS FOR NOW: the project has no queue, worker or scheduler
 * infrastructure. Extraction is therefore run inside the request, but it is
 * always bounded (see BILL_OCR_TIMEOUT_MS) and it NEVER holds a database
 * transaction open — the receipt is committed as PROCESSING first, so a slow
 * or failing engine can never roll back or lock business data. Moving to a
 * background worker later is a change to this class only: the statuses
 * (UPLOADED → PROCESSING → REVIEW_REQUIRED/FAILED) already model the
 * asynchronous lifecycle, and re-extraction is exposed as a normal endpoint.
 */

/** Text-ish media types the built-in TEXT provider can read directly. */
const TEXT_MIMETYPES = new Set([
  "text/plain",
  "text/csv",
  "application/csv",
  "application/octet-stream",
]);

function extensionOf(originalName: string): string {
  const match = /\.[a-z0-9]+$/i.exec(originalName ?? "");
  return match ? match[0].toLowerCase() : "";
}

/** Accepts any text-bearing upload: a text MIME type OR a text-ish extension. */
function isTextDocument(input: BillDocumentInput): boolean {
  const mime = (input.mimeType ?? "").toLowerCase().split(";")[0].trim();
  if (mime.startsWith("text/")) return true;
  const ext = extensionOf(input.originalName);
  if (ext === ".txt" || ext === ".text" || ext === ".csv" || ext === ".log" || ext === ".md") {
    return true;
  }
  // Scanners and some mobile browsers send a generic type for plain text; the
  // bytes themselves are checked by the caller rejecting binary NUL content.
  return TEXT_MIMETYPES.has(mime) && ext !== ".pdf";
}

/** Strip NUL bytes / replacement noise that proves the payload is binary. */
function looksBinary(buffer: Buffer): boolean {
  const sample = buffer.subarray(0, Math.min(buffer.length, 2048));
  for (const byte of sample) {
    if (byte === 0) return true;
  }
  return false;
}

const TEXT_PROVIDER: BillOcrProvider = {
  id: "TEXT",
  supports(input) {
    if (looksBinary(input.buffer)) return false;
    return isTextDocument(input);
  },
  async extract(input) {
    if (looksBinary(input.buffer)) {
      throw new BillExtractionError(
        "The uploaded file is a binary image/PDF with no extractable text layer. " +
          "Configure BILL_OCR_PROVIDER=HTTP_OCR, or create the receipt without a " +
          "document and enter the bill lines manually.",
        "TEXT",
      );
    }
    const text = input.buffer.toString("utf8");
    if (!text.trim()) {
      throw new BillExtractionError("The uploaded document contains no readable text.", "TEXT");
    }
    return parseBillText(text);
  },
};

const MANUAL_PROVIDER: BillOcrProvider = {
  id: "MANUAL",
  supports() {
    return false;
  },
  async extract() {
    throw new BillExtractionError(
      "No extraction provider is configured. Enter the bill lines manually.",
      "MANUAL",
    );
  },
};

/**
 * Generic REST OCR gateway. Deliberately SDK-free: any document-AI service
 * that returns `{ text }` for a base64 body works unchanged. The returned text
 * is then parsed by the SAME parseBillText, so extraction structure, confidence
 * and matching are identical to the built-in path.
 */
class HttpOcrProvider implements BillOcrProvider {
  readonly id: BillOcrProviderId = "HTTP_OCR";

  constructor(
    private readonly endpoint: string,
    private readonly apiKey: string,
    private readonly timeoutMs: number,
  ) {}

  supports(): boolean {
    return true;
  }

  async extract(input: BillDocumentInput): Promise<BillExtraction> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await fetch(this.endpoint, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}),
        },
        body: JSON.stringify({
          mimeType: input.mimeType,
          documentBase64: input.buffer.toString("base64"),
        }),
      });
      if (!response.ok) {
        throw new BillExtractionError(
          `The OCR provider responded with HTTP ${response.status}.`,
          this.id,
        );
      }
      const payload = (await response.json()) as { text?: unknown; confidence?: unknown };
      const text = typeof payload.text === "string" ? payload.text : "";
      if (!text.trim()) {
        throw new BillExtractionError("The OCR provider returned no text.", this.id);
      }
      const extraction = parseBillText(text);
      // A provider-reported per-document confidence is combined with the
      // structural confidence parseBillText derived, so a low-quality scan
      // cannot present itself as a high-confidence read.
      if (typeof payload.confidence === "number" && Number.isFinite(payload.confidence)) {
        const providerConfidence = Math.min(1, Math.max(0, payload.confidence));
        extraction.confidence =
          extraction.confidence == null
            ? providerConfidence
            : Math.round(((extraction.confidence + providerConfidence) / 2) * 100000) / 100000;
      }
      return { ...extraction, meta: { ...(extraction.meta ?? {}), ocrGateway: this.endpoint } };
    } catch (error) {
      if (error instanceof BillExtractionError) throw error;
      if ((error as Error)?.name === "AbortError") {
        throw new BillExtractionError(
          `The OCR provider timed out after ${this.timeoutMs}ms.`,
          this.id,
        );
      }
      throw new BillExtractionError(
        `The OCR provider is unreachable: ${(error as Error)?.message ?? "unknown error"}`,
        this.id,
      );
    } finally {
      clearTimeout(timer);
    }
  }
}

@Injectable()
export class BillOcrService {
  private readonly logger = new Logger(BillOcrService.name);
  private readonly provider: BillOcrProvider;

  constructor(private readonly config: ConfigService) {
    const id = (this.config.get<string>("billOcr.provider") ?? "TEXT").toUpperCase();
    const timeoutMs = this.config.get<number>("billOcr.timeoutMs") ?? 30_000;

    if (id === "HTTP_OCR") {
      const endpoint = this.config.get<string>("billOcr.endpoint") ?? "";
      if (!endpoint) {
        this.logger.warn(
          "BILL_OCR_PROVIDER=HTTP_OCR but BILL_OCR_ENDPOINT is empty — falling back to TEXT.",
        );
        this.provider = TEXT_PROVIDER;
      } else {
        this.provider = new HttpOcrProvider(
          endpoint,
          this.config.get<string>("billOcr.apiKey") ?? "",
          timeoutMs,
        );
      }
    } else if (id === "MANUAL") {
      this.provider = MANUAL_PROVIDER;
    } else {
      this.provider = TEXT_PROVIDER;
    }
  }

  /** The active provider id — stored on the receipt for the audit trail. */
  get providerId(): BillOcrProviderId {
    return this.provider.id;
  }

  /**
   * Extract structured data from an uploaded bill.
   *
   * NEVER throws for "this document is not readable" in a way the caller
   * cannot handle: infrastructure problems surface as BillExtractionError so
   * the receipt can be recorded as FAILED and retried. The caller is
   * responsible for never treating any result as approved inventory.
   */
  async extract(input: BillDocumentInput): Promise<BillExtraction> {
    if (!this.provider.supports(input)) {
      throw new BillExtractionError(
        `The configured OCR provider (${this.provider.id}) cannot read ${input.mimeType || "this file type"}.`,
        this.provider.id,
      );
    }
    return this.provider.extract(input);
  }

  /** Content hash of an upload — used for tamper evidence and dedupe checks. */
  static checksum(buffer: Buffer): string {
    return createHash("sha256").update(buffer).digest("hex");
  }
}
