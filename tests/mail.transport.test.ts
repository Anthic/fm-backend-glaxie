import { describe, it, expect, vi, beforeEach } from "vitest";
import nodemailer from "nodemailer";
import { freeGiftTemplate, freeGiftText } from "../src/helpers/email/freeGift.template";

const sendMailMock = vi.fn().mockResolvedValue({ response: "250 OK" });
vi.mock("nodemailer", () => ({
  default: { createTransport: vi.fn(() => ({ sendMail: sendMailMock })) },
}));

const loadSender = async (env: Record<string, string>) => {
  vi.resetModules();
  Object.assign(process.env, env);
  return (await import("../src/helpers/emailSender/emailSender")).default;
};

describe("SMTP transport settings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.SMTP_CONNECT_HOST;
  });

  it("connects to SMTP_CONNECT_HOST but checks the certificate against SMTP_HOST", async () => {
    const send = await loadSender({
      EMAIL: "daniel@giniel.com",
      APP_PASS: "x",
      SMTP_HOST: "mail.giniel.com",
      SMTP_CONNECT_HOST: "127.0.0.1",
      SMTP_PORT: "465",
      SMTP_SECURE: "true",
    });
    await send("s", "a@b.com", "<p>x</p>");
    const opts = (nodemailer.createTransport as any).mock.calls.at(-1)[0];
    expect(opts.host).toBe("127.0.0.1");
    expect(opts.port).toBe(465);
    expect(opts.secure).toBe(true);
    expect(opts.tls.servername).toBe("mail.giniel.com");
  });

  it("without SMTP_CONNECT_HOST it connects to SMTP_HOST", async () => {
    const send = await loadSender({
      EMAIL: "daniel@giniel.com",
      APP_PASS: "x",
      SMTP_HOST: "mail.giniel.com",
      SMTP_PORT: "465",
      SMTP_SECURE: "true",
    });
    await send("s", "a@b.com", "<p>x</p>");
    const opts = (nodemailer.createTransport as any).mock.calls.at(-1)[0];
    expect(opts.host).toBe("mail.giniel.com");
  });
});

describe("Free gift email text (client wording)", () => {
  const url = "https://www.galexisspirit.com/downloads/freegift.html";
  it("html has a linkable click here plus the link in parentheses", () => {
    const html = freeGiftTemplate("Ann", url);
    expect(html).toContain("Hi Ann,");
    expect(html).toContain(`<a href="${url}" style="color:#7e22ce;">click here</a>`);
    expect(html).toContain(`(<a href="${url}" style="color:#7e22ce;">${url}</a>)`);
    expect(html).toContain("The GalexisSpirit team.");
  });
  it("plain text has the same sentences", () => {
    const text = freeGiftText("Ann", url);
    expect(text).toContain("Please click here to access your free gifts. (" + url + ")");
    expect(text).toContain("We hope you enjoy them.");
  });
  it("escapes a name", () => {
    expect(freeGiftTemplate("<b>x", url)).not.toContain("<b>x");
  });
});
