import * as http from "node:http";
import type { AddressInfo } from "node:net";
import { postJson } from "./http-client";

/**
 * postJson — the dependency-free JSON POST used by every notification channel.
 *
 * Its contract is narrow and load-bearing: it REJECTS only on transport failure
 * or timeout, and returns a non-2xx as DATA so the provider can record an
 * honest FAILED notification rather than crashing the dispatch. These tests use
 * a real loopback HTTP server (no database, no external network).
 */
describe("postJson", () => {
  let server: http.Server;
  let baseUrl: string;
  const received: Array<{ body: string; contentType?: string; authorization?: string }> = [];

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        received.push({
          body: Buffer.concat(chunks).toString("utf8"),
          contentType: req.headers["content-type"],
          authorization: req.headers.authorization,
        });
        if (req.url === "/ok") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end('{"ok":true}');
        } else if (req.url === "/created") {
          res.writeHead(201);
          res.end("created");
        } else if (req.url === "/bad") {
          res.writeHead(502, { "Content-Type": "text/plain" });
          res.end("upstream unavailable");
        } else if (req.url === "/slow") {
          setTimeout(() => {
            res.writeHead(200);
            res.end("late");
          }, 500);
        } else {
          res.writeHead(404);
          res.end("nope");
        }
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    received.length = 0;
  });

  it("POSTs a JSON body and returns the status + response text", async () => {
    const res = await postJson(`${baseUrl}/ok`, { hello: "world" }, { Authorization: "Bearer abc" }, 2000);

    expect(res).toEqual({ status: 200, body: '{"ok":true}' });
    expect(received[0]).toMatchObject({
      body: '{"hello":"world"}',
      contentType: "application/json",
      authorization: "Bearer abc",
    });
  });

  it("returns a non-2xx as data instead of throwing (caller decides FAILED)", async () => {
    const res = await postJson(`${baseUrl}/bad`, {}, {}, 2000);
    expect(res.status).toBe(502);
    expect(res.body).toBe("upstream unavailable");
  });

  it("accepts any 2xx status", async () => {
    const res = await postJson(`${baseUrl}/created`, {}, {}, 2000);
    expect(res.status).toBe(201);
  });

  it("rejects a malformed URL before opening a connection", async () => {
    await expect(postJson("not a url", {}, {}, 2000)).rejects.toThrow(/not a valid absolute URL/);
  });

  it("rejects on timeout", async () => {
    await expect(postJson(`${baseUrl}/slow`, {}, {}, 50)).rejects.toThrow(/timed out after 50ms/);
  });

  it("rejects when the connection is refused (transport failure)", async () => {
    // Port 1 is not listening on loopback.
    await expect(postJson("http://127.0.0.1:1/x", {}, {}, 500)).rejects.toThrow();
  });
});
