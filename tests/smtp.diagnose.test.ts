import { describe, it, expect, vi, afterAll } from "vitest";
import net from "net";

const cfg = vi.hoisted(() => ({ smtp_host: "", smtp_connect_host: "", smtp_port: 0 }));
vi.mock("../src/config", () => ({ default: { emailSender: cfg } }));

import { diagnoseSmtp } from "../src/utils/smtpDiagnose";

const server = net.createServer((s) => s.end());
afterAll(() => server.close());

describe("diagnoseSmtp", () => {
  it("reports reachable for an open port and blocked (ECONNREFUSED) for a closed one", async () => {
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const open = (server.address() as net.AddressInfo).port;
    cfg.smtp_host = "127.0.0.1";
    cfg.smtp_port = open;
    const results = await diagnoseSmtp();
    const mine = results.find((r) => r.target === `127.0.0.1:${open}`);
    expect(mine?.ok).toBe(true);
    const closed = results.find((r) => r.target === "127.0.0.1:587");
    expect(closed?.ok).toBe(false);
    expect(closed?.error).toBe("ECONNREFUSED");
  });
  it("says so when no SMTP host is set", async () => {
    cfg.smtp_host = "";
    const r = await diagnoseSmtp();
    expect(r[0].ok).toBe(false);
  });
});
