import { describe, it, expect, vi, beforeEach } from "vitest";
import prisma from "../src/shared/prisma";
import { FreeGiftValidation } from "../src/app/modules/FreeGift/freeGift.validation";
import { FreeGiftService } from "../src/app/modules/FreeGift/freeGift.service";
import { sendMail } from "../src/emails/sendMail";

vi.mock("../src/shared/prisma", () => ({
  default: {
    freeGiftSignup: {
      upsert: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
      update: vi.fn(),
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
    },
    mailingListSubscriber: { upsert: vi.fn() },
    $transaction: vi.fn(async (ops: unknown[]) => Promise.all(ops)),
  },
}));
vi.mock("../src/emails/sendMail", () => ({ sendMail: vi.fn() }));
vi.mock("../src/config", () => ({ default: { url: { frontend_url: "https://site.test" } } }));

const db = (prisma as unknown as { freeGiftSignup: Record<string, ReturnType<typeof vi.fn>> }).freeGiftSignup;
const mail = sendMail as unknown as ReturnType<typeof vi.fn>;

describe("free gift sign-up validation", () => {
  const parse = (body: unknown) => FreeGiftValidation.signupValidationSchema.safeParse({ body });

  it("lower-cases and trims the email and drops unknown fields", () => {
    const r = parse({ firstName: " Jane ", lastName: "Doe", email: "  Jane@Example.COM ", sentAt: "2020-01-01" });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.body).toEqual({ firstName: "Jane", lastName: "Doe", email: "jane@example.com" });
    }
  });

  it("rejects a missing name or a bad email", () => {
    expect(parse({ firstName: " ", lastName: "Doe", email: "a@b.com" }).success).toBe(false);
    expect(parse({ firstName: "A", lastName: "", email: "a@b.com" }).success).toBe(false);
    expect(parse({ firstName: "A", lastName: "B", email: "nope" }).success).toBe(false);
  });

  it("limits a bulk send to 25 people", () => {
    const ids = Array.from({ length: 26 }, (_, i) => `id${i}`);
    expect(FreeGiftValidation.bulkSendValidationSchema.safeParse({ body: { ids } }).success).toBe(false);
    expect(FreeGiftValidation.bulkSendValidationSchema.safeParse({ body: { ids: [] } }).success).toBe(false);
    expect(FreeGiftValidation.bulkSendValidationSchema.safeParse({ body: { ids: ["a"] } }).success).toBe(true);
  });
});

describe("free gift service", () => {
  beforeEach(() => vi.clearAllMocks());

  it("a new sign-up is stored unconfirmed with a hashed token and is not on the mailing list yet", async () => {
    const list = (prisma as unknown as { mailingListSubscriber: { upsert: ReturnType<typeof vi.fn> } }).mailingListSubscriber;
    db.findUnique.mockResolvedValue(null);
    db.create.mockResolvedValue({ id: "x1" });

    const r = await FreeGiftService.signup({ firstName: "A", lastName: "B", email: "a@b.com" });

    expect(r.id).toBe("x1");
    expect(r.token).toMatch(/^[a-f0-9]{64}$/);
    const data = db.create.mock.calls[0][0].data;
    expect(data.email).toBe("a@b.com");
    expect(data.confirmTokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(data.confirmTokenHash).not.toBe(r.token);
    expect(data.confirmedAt).toBeUndefined();
    expect(list.upsert).not.toHaveBeenCalled();
  });

  it("signing up again after confirming changes nothing and sends nothing", async () => {
    db.findUnique.mockResolvedValue({ id: "x1", confirmedAt: new Date(), confirmSentAt: new Date(0) });
    const r = await FreeGiftService.signup({ firstName: "A", lastName: "B", email: "a@b.com" });
    expect(r).toEqual({});
    expect(db.create).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
  });

  it("does not mail a new link within 10 minutes of the last one", async () => {
    db.findUnique.mockResolvedValue({ id: "x1", confirmedAt: null, confirmSentAt: new Date() });
    expect(await FreeGiftService.signup({ firstName: "A", lastName: "B", email: "a@b.com" })).toEqual({});
    expect(db.update).not.toHaveBeenCalled();
  });

  it("mails a fresh link to someone who never confirmed", async () => {
    db.findUnique.mockResolvedValue({ id: "x1", confirmedAt: null, confirmSentAt: new Date(Date.now() - 3600_000) });
    db.update.mockResolvedValue({ id: "x1" });
    const r = await FreeGiftService.signup({ firstName: "A", lastName: "B", email: "a@b.com" });
    expect(r.token).toBeDefined();
    expect(db.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "x1" }, data: expect.objectContaining({ confirmTokenHash: expect.any(String) }) })
    );
  });

  it("the confirmation email links to the site and does not copy the client", async () => {
    db.findUniqueOrThrow.mockResolvedValue({ email: "a@b.com", firstName: "Ann" });
    mail.mockResolvedValue(undefined);
    await FreeGiftService.sendConfirmation({ id: "x1", token: "t".repeat(64) });
    const sent = mail.mock.calls[0][0];
    expect(sent.to).toBe("a@b.com");
    expect(sent.bcc).toBeUndefined();
    expect(sent.html).toContain(`https://site.test/free-gift/confirm?token=${"t".repeat(64)}`);
  });

  it("confirming marks the address confirmed and joins the mailing list without overwriting a subscriber", async () => {
    const list = (prisma as unknown as { mailingListSubscriber: { upsert: ReturnType<typeof vi.fn> } }).mailingListSubscriber;
    db.findUnique.mockResolvedValue({
      id: "x1", email: "a@b.com", firstName: "Ann", lastName: "B", confirmedAt: null, confirmSentAt: new Date(),
    });
    db.update.mockResolvedValue({});
    const r = await FreeGiftService.confirm("a".repeat(64));
    expect(r).toEqual({ id: "x1", firstName: "Ann", newlyConfirmed: true });
    expect(db.update).toHaveBeenCalledWith(expect.objectContaining({ data: { confirmedAt: expect.any(Date) } }));
    expect(list.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ where: { email: "a@b.com" }, update: {}, create: expect.objectContaining({ source: "free-gift" }) })
    );
  });

  it("opening the link a second time is harmless and does not trigger another send", async () => {
    db.findUnique.mockResolvedValue({ id: "x1", email: "a@b.com", firstName: "Ann", lastName: "B", confirmedAt: new Date(), confirmSentAt: new Date() });
    const r = await FreeGiftService.confirm("a".repeat(64));
    expect(r.newlyConfirmed).toBe(false);
    expect(db.update).not.toHaveBeenCalled();
  });

  it("rejects an unknown or expired link", async () => {
    db.findUnique.mockResolvedValue(null);
    await expect(FreeGiftService.confirm("a".repeat(64))).rejects.toThrow("not valid");
    db.findUnique.mockResolvedValue({
      id: "x1", email: "a@b.com", firstName: "A", lastName: "B", confirmedAt: null, confirmSentAt: new Date(Date.now() - 8 * 24 * 3600_000),
    });
    await expect(FreeGiftService.confirm("a".repeat(64))).rejects.toThrow("expired");
  });

  it("never sends the gift to someone who has not confirmed", async () => {
    db.updateMany.mockResolvedValue({ count: 0 });
    db.findUnique.mockResolvedValue({ sentAt: null, confirmedAt: null });
    const [r] = await FreeGiftService.sendMany(["x1"], "admin@x.com");
    expect(r).toEqual({ id: "x1", ok: false, message: "Email not confirmed yet" });
    expect(mail).not.toHaveBeenCalled();
    expect(db.updateMany.mock.calls[0][0].where.confirmedAt).toEqual({ not: null });
  });

  it("sends automatically after confirmation, copies daniel@giniel.com and records who sent it", async () => {
    db.updateMany.mockResolvedValue({ count: 1 });
    db.findUniqueOrThrow.mockResolvedValue({ email: "a@b.com", firstName: "Ann" });
    db.update.mockResolvedValue({});
    mail.mockResolvedValue(undefined);

    await FreeGiftService.sendAutomatically("x1");

    expect(mail).toHaveBeenCalledTimes(1);
    expect(mail.mock.calls[0][0].to).toBe("a@b.com");
    expect(mail.mock.calls[0][0].bcc).toBe("daniel@giniel.com");
    expect(mail.mock.calls[0][0].html).toContain("https://www.galexisspirit.com/downloads/freegift.html");
    expect(db.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ sentByEmail: "automatic" }) })
    );
  });

  it("does not send a second time to someone already sent", async () => {
    db.updateMany.mockResolvedValue({ count: 0 });
    db.findUnique.mockResolvedValue({ sentAt: new Date() });
    await FreeGiftService.sendAutomatically("x1");
    expect(mail).not.toHaveBeenCalled();
  });

  it("an email failure on auto-send never throws and leaves the person as not sent", async () => {
    db.updateMany.mockResolvedValue({ count: 1 });
    db.findUniqueOrThrow.mockResolvedValue({ email: "a@b.com", firstName: "Ann" });
    db.update.mockResolvedValue({});
    mail.mockRejectedValue(new Error("smtp down"));
    await expect(FreeGiftService.sendAutomatically("x1")).resolves.toBeUndefined();
    expect(db.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ lastError: "smtp down", sendingAt: null }) })
    );
  });

  it("can be switched off with FREE_GIFT_AUTO_SEND=false", async () => {
    process.env.FREE_GIFT_AUTO_SEND = "false";
    try {
      await FreeGiftService.sendAutomatically("x1");
      expect(mail).not.toHaveBeenCalled();
    } finally {
      delete process.env.FREE_GIFT_AUTO_SEND;
    }
  });

  it("exports a CSV with a header, defusing spreadsheet formulas", async () => {
    db.findMany.mockResolvedValue([
      { email: "a@b.com", firstName: "=cmd", lastName: 'O"Neil', createdAt: new Date("2026-12-01T00:00:00Z"), confirmedAt: null, sentAt: null, sentByEmail: null },
    ]);
    const csv = await FreeGiftService.exportCsv("all");
    const [header, row] = csv.replace("\uFEFF", "").trim().split("\r\n");
    expect(header).toBe('"Email","First name","Last name","Signed up","Email confirmed","Gift sent","Sent by"');
    expect(row).toContain("\"'=cmd\"");
    expect(row).toContain('"O""Neil"');
  });

  it("marks a person as sent only after the email went out", async () => {
    db.updateMany.mockResolvedValue({ count: 1 });
    db.findUniqueOrThrow.mockResolvedValue({ email: "a@b.com", firstName: "Ann" });
    db.update.mockResolvedValue({});
    mail.mockResolvedValue(undefined);

    const results = await FreeGiftService.sendMany(["x1"], "admin@x.com");

    expect(results).toEqual([{ id: "x1", ok: true }]);
    expect(mail).toHaveBeenCalledTimes(1);
    expect(mail.mock.calls[0][0].to).toBe("a@b.com");
    expect(db.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ sentByEmail: "admin@x.com", sendingAt: null }) })
    );
  });

  it("leaves a person as not sent when the email fails", async () => {
    db.updateMany.mockResolvedValue({ count: 1 });
    db.findUniqueOrThrow.mockResolvedValue({ email: "a@b.com", firstName: "Ann" });
    db.update.mockResolvedValue({});
    mail.mockRejectedValue(new Error("smtp down"));

    const [r] = await FreeGiftService.sendMany(["x1"], "admin@x.com");

    expect(r.ok).toBe(false);
    const data = db.update.mock.calls[0][0].data;
    expect(data.sentAt).toBeUndefined();
    expect(data.lastError).toContain("smtp down");
  });

  it("does not send twice when the person was already claimed or sent", async () => {
    db.updateMany.mockResolvedValue({ count: 0 });
    db.findUnique.mockResolvedValue({ sentAt: new Date() });

    const [r] = await FreeGiftService.sendMany(["x1", "x1"], "admin@x.com");

    expect(r).toEqual({ id: "x1", ok: false, message: "Already sent" });
    expect(mail).not.toHaveBeenCalled();
  });
});

describe("free gift admin delete", () => {
  beforeEach(() => vi.clearAllMocks());

  it("deletes the chosen sign-ups for good and leaves the mailing list alone", async () => {
    const list = (prisma as unknown as { mailingListSubscriber: { deleteMany?: ReturnType<typeof vi.fn> } }).mailingListSubscriber;
    db.deleteMany = vi.fn().mockResolvedValue({ count: 2 });
    const r = await FreeGiftService.removeMany(["a", "b"]);
    expect(r).toEqual({ deleted: 2 });
    expect(db.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ["a", "b"] } } });
    expect(list.deleteMany).toBeUndefined();
  });

  it("an id that no longer exists is skipped, not an error", async () => {
    db.deleteMany = vi.fn().mockResolvedValue({ count: 0 });
    expect(await FreeGiftService.removeMany(["gone"])).toEqual({ deleted: 0 });
  });

  it("validates the delete list: 1 to 100 ids", () => {
    const parse = (ids: string[]) => FreeGiftValidation.bulkDeleteValidationSchema.safeParse({ body: { ids } });
    expect(parse([]).success).toBe(false);
    expect(parse(["a"]).success).toBe(true);
    expect(parse(Array.from({ length: 101 }, (_, i) => `i${i}`)).success).toBe(false);
  });
});
