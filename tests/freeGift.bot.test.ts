import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response } from "express";

vi.mock("../src/utils/logger", () => ({ default: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("../src/app/modules/FreeGift/freeGift.service", () => ({
  FreeGiftService: {
    signup: vi.fn(async () => ({ id: "x1", token: "t".repeat(64) })),
    sendConfirmation: vi.fn(),
    confirm: vi.fn(),
    sendAutomatically: vi.fn(),
  },
}));

vi.mock("../src/utils/turnstile", () => ({ verifyTurnstile: vi.fn(async () => "ok") }));

import { verifyTurnstile } from "../src/utils/turnstile";
import { FreeGiftController } from "../src/app/modules/FreeGift/freeGift.controller";
import { FreeGiftService } from "../src/app/modules/FreeGift/freeGift.service";
import { FreeGiftValidation } from "../src/app/modules/FreeGift/freeGift.validation";

const svc = FreeGiftService as unknown as Record<string, ReturnType<typeof vi.fn>>;

const run = async (body: Record<string, unknown>) => {
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis() } as unknown as Response;
  const next = vi.fn();
  await FreeGiftController.signup({ body } as Request, res, next);
  return { res, next };
};

const person = { firstName: "A", lastName: "B", email: "a@b.com" };

describe("free gift sign-up bot protection", () => {
  beforeEach(() => vi.clearAllMocks());

  it("the form fields for the traps pass validation and are kept", () => {
    const r = FreeGiftValidation.signupValidationSchema.safeParse({ body: { ...person, contactRef: "", openedMs: 5000 } });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.body).toMatchObject({ contactRef: "", openedMs: 5000 });
  });

  it("a real sign-up (form open for a few seconds, trap empty) is stored and the link mailed", async () => {
    const { res, next } = await run({ ...person, contactRef: "", openedMs: 6000 });
    expect(next).not.toHaveBeenCalled();
    expect(svc.signup).toHaveBeenCalledWith(person);
    expect(svc.sendConfirmation).toHaveBeenCalledOnce();
    expect(res.status).toHaveBeenCalledWith(200);
  });

  it("a filled hidden field gets a normal answer but nothing is stored or mailed", async () => {
    const { res, next } = await run({ ...person, contactRef: "http://spam.test", openedMs: 9000 });
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(200);
    expect(svc.signup).not.toHaveBeenCalled();
    expect(svc.sendConfirmation).not.toHaveBeenCalled();
  });

  it("a post that is too fast is refused with a reload message", async () => {
    const { next } = await run({ ...person, contactRef: "", openedMs: 200 });
    expect(svc.signup).not.toHaveBeenCalled();
    const err = next.mock.calls[0][0];
    expect(err.statusCode).toBe(400);
    expect(err.message).toMatch(/reload/i);
  });

  it("a post without the timing field (a script, or an old cached page) is refused", async () => {
    const { next } = await run({ ...person });
    expect(svc.signup).not.toHaveBeenCalled();
    expect(next.mock.calls[0][0].statusCode).toBe(400);
  });

  it("a failed Turnstile check refuses the sign-up", async () => {
    (verifyTurnstile as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce("invalid");
    const { next } = await run({ ...person, contactRef: "", openedMs: 6000, turnstileToken: "bad" });
    expect(svc.signup).not.toHaveBeenCalled();
    const err = next.mock.calls[0][0];
    expect(err.statusCode).toBe(400);
    expect(err.message).toMatch(/security check/i);
  });

  it("when Cloudflare cannot be reached the person is let through", async () => {
    (verifyTurnstile as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce("unavailable");
    const { next } = await run({ ...person, contactRef: "", openedMs: 6000, turnstileToken: "t" });
    expect(next).not.toHaveBeenCalled();
    expect(svc.signup).toHaveBeenCalledOnce();
  });

  it("the token is not passed on as part of the person", async () => {
    await run({ ...person, contactRef: "", openedMs: 6000, turnstileToken: "tok" });
    expect(svc.signup).toHaveBeenCalledWith(person);
  });
});
