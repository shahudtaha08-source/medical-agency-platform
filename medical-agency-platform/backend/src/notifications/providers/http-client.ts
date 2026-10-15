import * as http from "node:http";
import * as https from "node:https";

/**
 * Minimal JSON-over-HTTP POST helper for notification providers.
 *
 * Deliberately dependency-free: it uses Node's built-in http/https modules
 * (the same philosophy as the supplier-bill OCR endpoint) so the platform can
 * talk to ANY configured Email / WhatsApp / SMS gateway over a plain REST
 * contract without shipping a vendor SDK. It is NOT a general HTTP client —
 * it does one thing: POST a JSON body and return the status + text.
 *
 * Rejects only on transport failure / timeout. A non-2xx HTTP response is
 * returned to the caller as data so the provider can turn it into an honest
 * FAILED notification record rather than a thrown crash.
 */
export interface HttpJsonResponse {
  status: number;
  body: string;
}

export function postJson(
  url: string,
  payload: unknown,
  headers: Record<string, string>,
  timeoutMs: number,
): Promise<HttpJsonResponse> {
  return new Promise<HttpJsonResponse>((resolve, reject) => {
    let target: URL;
    try {
      target = new URL(url);
    } catch {
      reject(new Error("Notification provider URL is not a valid absolute URL"));
      return;
    }

    const body = Buffer.from(JSON.stringify(payload), "utf8");
    const transport = target.protocol === "http:" ? http : https;
    const port = target.port || (target.protocol === "http:" ? "80" : "443");

    const req = transport.request(
      {
        protocol: target.protocol,
        hostname: target.hostname,
        port,
        path: `${target.pathname}${target.search}`,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": String(body.length),
          ...headers,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () =>
          resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }),
        );
      },
    );

    req.on("error", reject);
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`Notification provider timed out after ${timeoutMs}ms`));
    });
    req.write(body);
    req.end();
  });
}
