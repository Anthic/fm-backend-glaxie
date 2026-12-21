import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const cfg = vi.hoisted(() => ({ turnstile: { secret_key: "" } }));
vi.mock("../src/config", () => ({ default: cfg }));
vi.mock("../src/utils/logger", () => ({ default: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { verifyTurnstile, turnstileEnabled } from "../src/utils/turnstile";

const realFetch = globalThis.fetch;
const fetchMock = vi.fn();

describe("verifyTurnstile", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    cfg.turnstile.secret_key = "";
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("is off, and lets everyone through, without a secret key", async () => {
    expect(turnstileEnabled()).toBe(false);
    expect(await verifyTurnstile(undefined)).toBe("ok");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a missing token when it is on", async () => {
    cfg.turnstile.secret_key = "s";
    expect(await verifyTurnstile(undefined)).toBe("invalid");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends the secret, token and IP to Cloudflare and accepts a success", async () => {
    cfg.turnstile.secret_key = "s3cret";
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ success: true }) });
    expect(await verifyTurnstile("tok", "1.2.3.4")).toBe("ok");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://challenges.cloudflare.com/turnstile/v0/siteverify");
    const body = init.body as URLSearchParams;
    expect(body.get("secret")).toBe("s3cret");
    expect(body.get("response")).toBe("tok");
    expect(body.get("remoteip")).toBe("1.2.3.4");
  });

  it("rejects when Cloudflare says the token is not valid", async () => {
    cfg.turnstile.secret_key = "s";
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ success: false, "error-codes": ["invalid-input-response"] }) });
    expect(await verifyTurnstile("tok")).toBe("invalid");
  });

  it("reports unavailable, not invalid, when Cloudflare cannot be reached or errors", async () => {
    cfg.turnstile.secret_key = "s";
    fetchMock.mockRejectedValueOnce(new Error("network down"));
    expect(await verifyTurnstile("tok")).toBe("unavailable");
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) });
    expect(await verifyTurnstile("tok")).toBe("unavailable");
  });
});
