import crypto from "crypto";
import httpStatus from "http-status";
import { Prisma } from "@prisma/client";
import prisma from "../../../shared/prisma";
import ApiError from "../../../errors/ApiErrors";
import config from "../../../config";
import logger from "../../../utils/logger";
import { csvCell } from "../../../utils/csv";
import { sendMail } from "../../../emails/sendMail";
import {
  freeGiftConfirmSubject,
  freeGiftConfirmTemplate,
  freeGiftConfirmText,
  freeGiftSubject,
  freeGiftTemplate,
  freeGiftText,
} from "../../../helpers/email/freeGift.template";

// The client's existing free gift page (named in their Dec 2026 notes). FREE_GIFT_URL overrides it.
const DEFAULT_GIFT_URL = "https://www.galexisspirit.com/downloads/freegift.html";
// Every gift email is also copied to the client. FREE_GIFT_COPY_EMAIL overrides it, "none" turns it off.
const DEFAULT_COPY_EMAIL = "daniel@giniel.com";
const AUTO_SENDER = "automatic";
// A claim older than this is a crashed send, so it can be taken again.
const CLAIM_TIMEOUT_MS = 5 * 60 * 1000;

const giftUrl = () => {
  const url = (process.env.FREE_GIFT_URL || "").trim();
  return /^https?:\/\//i.test(url) ? url : DEFAULT_GIFT_URL;
};

interface ISignup {
  firstName: string;
  lastName: string;
  email: string;
}

/**
 * The same email twice is not an error and does not reveal that it was already there.
 * An existing row is left as it is, so signing up again never resets "sent".
 */
const copyEmail = () => {
  const value = (process.env.FREE_GIFT_COPY_EMAIL ?? DEFAULT_COPY_EMAIL).trim();
  return value && value.toLowerCase() !== "none" ? value : undefined;
};

const autoSendEnabled = () => (process.env.FREE_GIFT_AUTO_SEND || "true").trim().toLowerCase() !== "false";

// The confirmation link works this long, and a new one is mailed at most this often per address.
const CONFIRM_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const CONFIRM_RESEND_MS = 10 * 60 * 1000;

const hashToken = (token: string) => crypto.createHash("sha256").update(token).digest("hex");

const confirmUrl = (token: string) => {
  const base = (config.url.frontend_url || "http://localhost:3000").replace(/\/+$/, "");
  return `${base}/free-gift/confirm?token=${token}`;
};

/**
 * Double opt-in: signing up only stores the person and mails a confirmation link. The gift and the
 * mailing list follow when the link is opened (see confirm). The answer never reveals whether the
 * address was already there, and a confirmed person is never mailed again.
 */
const signup = async (input: ISignup): Promise<{ id?: string; token?: string }> => {
  const existing = await prisma.freeGiftSignup.findUnique({
    where: { email: input.email },
    select: { id: true, confirmedAt: true, confirmSentAt: true },
  });

  if (existing?.confirmedAt) return {};
  if (existing?.confirmSentAt && Date.now() - existing.confirmSentAt.getTime() < CONFIRM_RESEND_MS) return {};

  const token = crypto.randomBytes(32).toString("hex");
  const tokenFields = { confirmTokenHash: hashToken(token), confirmSentAt: new Date() };

  const row = existing
    ? await prisma.freeGiftSignup.update({ where: { id: existing.id }, data: tokenFields, select: { id: true } })
    : await prisma.freeGiftSignup.create({ data: { ...input, ...tokenFields }, select: { id: true } });
  return { id: row.id, token };
};

/** Mails the confirmation link. Runs after the form has been answered; a failure is only logged. */
const sendConfirmation = async (input: { id?: string; token?: string }) => {
  if (!input.id || !input.token) return;
  try {
    const person = await prisma.freeGiftSignup.findUniqueOrThrow({
      where: { id: input.id },
      select: { email: true, firstName: true },
    });
    const url = confirmUrl(input.token);
    await sendMail({
      to: person.email,
      subject: freeGiftConfirmSubject,
      html: freeGiftConfirmTemplate(person.firstName, url),
      text: freeGiftConfirmText(person.firstName, url),
    });
  } catch (error) {
    logger.error(`Free gift confirmation email failed for signup ${input.id}: ${shortError(error)}`);
  }
};

/** Opening the link: marks the address as confirmed and joins the mailing list. Safe to repeat. */
const confirm = async (token: string): Promise<{ id: string; firstName: string; newlyConfirmed: boolean }> => {
  const row = await prisma.freeGiftSignup.findUnique({
    where: { confirmTokenHash: hashToken(token) },
    select: { id: true, email: true, firstName: true, lastName: true, confirmedAt: true, confirmSentAt: true },
  });
  if (!row) throw new ApiError(httpStatus.BAD_REQUEST, "This confirmation link is not valid. Please sign up again.");

  if (row.confirmedAt) return { id: row.id, firstName: row.firstName, newlyConfirmed: false };

  if (!row.confirmSentAt || Date.now() - row.confirmSentAt.getTime() > CONFIRM_TTL_MS) {
    throw new ApiError(httpStatus.BAD_REQUEST, "This confirmation link has expired. Please sign up again.");
  }

  await prisma.$transaction([
    prisma.freeGiftSignup.update({ where: { id: row.id }, data: { confirmedAt: new Date() } }),
    prisma.mailingListSubscriber.upsert({
      where: { email: row.email },
      create: { email: row.email, firstName: row.firstName, lastName: row.lastName, source: "free-gift" },
      update: {},
    }),
  ]);
  return { id: row.id, firstName: row.firstName, newlyConfirmed: true };
};

/**
 * The gift goes out as soon as the person has confirmed their email. This runs after the form has been answered, so
 * a slow mail server never slows the page. A failure is kept on the row ("Not sent" plus the error)
 * and the admin can send it again. Someone already sent is never sent a second time.
 */
const sendAutomatically = async (id: string | undefined) => {
  if (!id || !autoSendEnabled()) return;
  try {
    const result = await sendOne(id, AUTO_SENDER);
    if (!result.ok && result.message !== "Already sent") {
      logger.warn(`Automatic free gift for signup ${id} not sent: ${result.message}`);
    }
  } catch (error) {
    logger.error(`Automatic free gift for signup ${id} crashed: ${shortError(error)}`);
  }
};

type GiftStatus = "all" | "pending" | "sent" | "unconfirmed";

// "pending" is confirmed people still waiting for their gift; "unconfirmed" never clicked the link.
const statusCondition = (status: GiftStatus): Prisma.FreeGiftSignupWhereInput =>
  status === "pending"
    ? { sentAt: null, confirmedAt: { not: null } }
    : status === "sent"
      ? { sentAt: { not: null } }
      : status === "unconfirmed"
        ? { confirmedAt: null }
        : {};

const EXPORT_LIMIT = 50000;

/** Everyone on the list (or just those waiting / already sent) as CSV. */
const exportCsv = async (status: GiftStatus) => {
  const rows = await prisma.freeGiftSignup.findMany({
    where: statusCondition(status),
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: EXPORT_LIMIT,
    select: { email: true, firstName: true, lastName: true, createdAt: true, confirmedAt: true, sentAt: true, sentByEmail: true },
  });
  const lines = [["Email", "First name", "Last name", "Signed up", "Email confirmed", "Gift sent", "Sent by"].map(csvCell).join(",")];
  for (const r of rows) {
    lines.push(
      [
        r.email,
        r.firstName,
        r.lastName,
        r.createdAt.toISOString(),
        r.confirmedAt ? r.confirmedAt.toISOString() : "",
        r.sentAt ? r.sentAt.toISOString() : "",
        r.sentByEmail ?? "",
      ]
        .map(csvCell)
        .join(",")
    );
  }
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
};

const getAdminList = async (
  filter: { status: GiftStatus; searchTerm?: string },
  pagination: { page: number; limit: number }
) => {
  const conditions: Prisma.FreeGiftSignupWhereInput[] = [statusCondition(filter.status)];
  if (filter.searchTerm) {
    conditions.push({
      OR: [
        { email: { contains: filter.searchTerm, mode: "insensitive" } },
        { firstName: { contains: filter.searchTerm, mode: "insensitive" } },
        { lastName: { contains: filter.searchTerm, mode: "insensitive" } },
      ],
    });
  }
  const where: Prisma.FreeGiftSignupWhereInput = { AND: conditions };

  const [rows, total] = await Promise.all([
    prisma.freeGiftSignup.findMany({
      where,
      // Waiting lists: oldest first, so nobody is forgotten. "Sent" and "All": newest first, so a new sign-up is seen at once.
      orderBy: [{ createdAt: filter.status === "sent" || filter.status === "all" ? "desc" : "asc" }, { id: "asc" }],
      skip: (pagination.page - 1) * pagination.limit,
      take: pagination.limit,
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        createdAt: true,
        confirmedAt: true,
        sentAt: true,
        sentByEmail: true,
        sendAttempts: true,
        lastError: true,
      },
    }),
    prisma.freeGiftSignup.count({ where }),
  ]);

  return {
    data: rows,
    meta: { page: pagination.page, limit: pagination.limit, total },
  };
};

const getSummary = async () => {
  const [pending, sent, unconfirmed] = await Promise.all([
    prisma.freeGiftSignup.count({ where: statusCondition("pending") }),
    prisma.freeGiftSignup.count({ where: statusCondition("sent") }),
    prisma.freeGiftSignup.count({ where: statusCondition("unconfirmed") }),
  ]);
  return { pending, sent, unconfirmed, total: pending + sent + unconfirmed };
};

export interface ISendResult {
  id: string;
  ok: boolean;
  message?: string;
}

const shortError = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).slice(0, 300);

/** Sends the gift email to one person and marks them as sent only if the email went out. */
const sendOne = async (id: string, adminEmail: string): Promise<ISendResult> => {
  const now = new Date();
  const staleBefore = new Date(now.getTime() - CLAIM_TIMEOUT_MS);

  // Claim the row first: of two clicks at the same moment, only one gets count 1.
  const claim = await prisma.freeGiftSignup.updateMany({
    where: {
      id,
      sentAt: null,
      confirmedAt: { not: null },
      OR: [{ sendingAt: null }, { sendingAt: { lt: staleBefore } }],
    },
    data: { sendingAt: now, sendAttempts: { increment: 1 } },
  });

  if (claim.count === 0) {
    const row = await prisma.freeGiftSignup.findUnique({ where: { id }, select: { sentAt: true, confirmedAt: true } });
    if (!row) return { id, ok: false, message: "Not found" };
    if (row.sentAt) return { id, ok: false, message: "Already sent" };
    if (!row.confirmedAt) return { id, ok: false, message: "Email not confirmed yet" };
    return { id, ok: false, message: "A send is already in progress" };
  }

  const person = await prisma.freeGiftSignup.findUniqueOrThrow({
    where: { id },
    select: { email: true, firstName: true },
  });

  try {
    const url = giftUrl();
    await sendMail({
      to: person.email,
      subject: freeGiftSubject,
      html: freeGiftTemplate(person.firstName, url),
      text: freeGiftText(person.firstName, url),
      bcc: copyEmail(),
    });
  } catch (error) {
    logger.error(`Free gift email failed for signup ${id}: ${shortError(error)}`);
    await prisma.freeGiftSignup.update({
      where: { id },
      data: { sendingAt: null, lastError: shortError(error) },
    });
    return { id, ok: false, message: "The email could not be sent. Try again." };
  }

  await prisma.freeGiftSignup.update({
    where: { id },
    data: { sentAt: new Date(), sentByEmail: adminEmail, sendingAt: null, lastError: null },
  });
  logger.info(`Free gift email sent for signup ${id} by ${adminEmail}`);
  return { id, ok: true };
};

const sendMany = async (ids: string[], adminEmail: string) => {
  const unique = Array.from(new Set(ids));
  const results: ISendResult[] = [];
  // One by one: keeps the mail server happy and a failure never stops the rest.
  for (const id of unique) results.push(await sendOne(id, adminEmail));
  return results;
};

const sendSingle = async (id: string, adminEmail: string) => {
  const result = await sendOne(id, adminEmail);
  if (!result.ok) {
    const code = result.message === "Not found" ? httpStatus.NOT_FOUND : httpStatus.CONFLICT;
    throw new ApiError(
      result.message?.startsWith("The email") ? httpStatus.BAD_GATEWAY : code,
      result.message || "Could not send"
    );
  }
  return result;
};

/**
 * Admin delete: removes the sign-ups for good, so the same address can sign up again. The mailing list is a
 * separate list and is left alone. Ids that no longer exist are simply skipped.
 */
const removeMany = async (ids: string[]): Promise<{ deleted: number }> => {
  const { count } = await prisma.freeGiftSignup.deleteMany({ where: { id: { in: ids } } });
  logger.info(`Free gift sign-ups deleted by admin: ${count}`);
  return { deleted: count };
};

export const FreeGiftService = { signup, sendConfirmation, confirm, sendAutomatically, exportCsv, getAdminList, getSummary, sendSingle, sendMany, removeMany };
