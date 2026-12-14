import { OrderEventType, OutboxEvent, OutboxStatus, Prisma } from "@prisma/client";
import prisma from "../../../shared/prisma";
import logger from "../../../utils/logger";
import config from "../../../config";

import fs from "fs";
import path from "path";
import {
  HEADER_CID,
  orderConfirmationTemplate,
  orderConfirmationText,
} from "../../../helpers/email/orderConfirmation.template";
import { sendMail } from "../../../emails/sendMail";

export const ORDER_CONFIRMATION = "ORDER_CONFIRMATION";
export const ALERT = "ALERT";

const MAX_ATTEMPTS = 5;
const BATCH_SIZE = 10;
const POLL_INTERVAL_MS = 15 * 1000;
const LOCK_TIMEOUT_MS = 5 * 60 * 1000;

interface IOrderConfirmationPayload {
  orderId: string;
  orderNumber?: number | string | null;
  customerEmail: string;
  customerName: string | null;
  totalAmount: number;
  currency: string;
  /** ISO time the order was paid. Missing on receipts queued before this field existed. */
  orderDate?: string | null;
  items: {
    title: string;
    itemNumber?: string | null;
    quantity: number;
    unitPrice?: number;
    deliveryUrl?: string | null;
  }[];
  /** Billing details for the seller's copy. Missing on older receipts. */
  customer?: {
    phone?: string | null;
    address?: string | null;
    mailingList?: boolean;
    comment?: string | null;
  };
  /** Set once the buyer's mail went out, so a retry after a failed seller copy does not mail the buyer twice. */
  buyerSent?: boolean;
}

/**
 * markOrderPaid er transaction er bhitore call hobe.
 * Outbox row, order PAID er sathe ek-i transaction e save hoy.
 * Download link email e jay na: client receipt er item number dekhe nije link pathay.
 * @@unique([orderId, type]) er karone 2 bar email queue hobe na.
 */
const enqueueOrderConfirmation = async (
  tx: Prisma.TransactionClient,
  orderId: string
) => {
  const order = await tx.order.findUnique({
    where: { id: orderId },
    include: { items: true },
  });

  if (!order) {
    throw new Error(`Order ${orderId} not found while enqueueing email`);
  }

  const payload: IOrderConfirmationPayload = {
    orderId: order.id,
    orderNumber: order.orderNumber,
    customerEmail: order.customerEmail,
    customerName: order.customerName,
    totalAmount: order.totalAmount,
    currency: order.currency,
    orderDate: (order.paidAt ?? order.createdAt ?? new Date()).toISOString(),
    items: order.items.map((item) => ({
      title: item.itemTitle,
      itemNumber: item.itemNumber,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      deliveryUrl: item.deliveryUrl,
    })),
    customer: {
      phone: order.phone,
      address: [order.city, order.state, order.postalCode, order.country].filter(Boolean).join(", ") || null,
      mailingList: order.mailingListOptIn,
      comment: order.comment,
    },
  };

  await tx.outboxEvent.create({
    data: {
      type: ORDER_CONFIRMATION,
      orderId: order.id,
      payload: payload as unknown as Prisma.InputJsonValue,
    },
  });
};

// Looked up from the project folder, which is where the server is started.
const HEADER_IMAGE = path.join(process.cwd(), "assets", "email", "header.jpg");

const sendOrderConfirmation = async (
  payload: IOrderConfirmationPayload,
  markBuyerSent: () => Promise<void>
) => {
  const content = {
    orderId: payload.orderId,
    orderNumber: payload.orderNumber,
    orderDate: payload.orderDate,
    customerName: payload.customerName,
    totalAmount: payload.totalAmount,
    currency: payload.currency,
    items: payload.items.map((item) => ({
      title: item.title,
      itemNumber: item.itemNumber,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      deliveryUrl: item.deliveryUrl,
    })),
    siteUrl: config.url.frontend_url,
    hasHeaderImage: fs.existsSync(HEADER_IMAGE),
  };
  const attachments = content.hasHeaderImage
    ? { attachments: [{ filename: "header.jpg", path: HEADER_IMAGE, cid: HEADER_CID }] }
    : {};

  // 1. The buyer's receipt. Skipped on a retry when it already went out.
  if (!payload.buyerSent) {
    await sendMail({
      to: payload.customerEmail,
      subject: `Purchase receipt - ${config.emailSender.from_name}`,
      html: orderConfirmationTemplate(content),
      text: orderConfirmationText(content),
      ...attachments,
    });
    await markBuyerSent();
  }

  // 2. The seller's copy: the same receipt plus the customer's details.
  const sellerCopy = config.emailSender.order_copy_email;
  if (sellerCopy) {
    const sellerContent = {
      ...content,
      customerInfo: {
        name: payload.customerName,
        email: payload.customerEmail,
        phone: payload.customer?.phone,
        address: payload.customer?.address,
        mailingList: payload.customer?.mailingList ?? false,
        comment: payload.customer?.comment,
      },
    };
    const number = payload.orderNumber ? ` #${Number(payload.orderNumber)}` : "";
    await sendMail({
      to: sellerCopy,
      subject: `Purchase receipt copy${number} - ${payload.customerName || payload.customerEmail}`,
      html: orderConfirmationTemplate(sellerContent),
      text: orderConfirmationText(sellerContent),
      ...attachments,
    });
  }
};

interface IAlertPayload {
  subject: string;
  text: string;
  to: string;
}

const sendAlertEmail = async (payload: IAlertPayload) => {
  const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  await sendMail({
    to: payload.to,
    subject: payload.subject,
    text: payload.text,
    html: `<pre style="font-family:inherit;white-space:pre-wrap">${esc(payload.text)}</pre>`,
  });
};

/** Timeline entry for the order. A failure here must never change the email result. */
const recordEmailEvent = async (orderId: string, type: OrderEventType, error?: string) => {
  try {
    await prisma.orderEvent.create({
      data: { orderId, type, meta: error ? { error: error.slice(0, 300) } : undefined },
    });
  } catch (err) {
    logger.warn(`Could not record ${type} for order ${orderId}: ${err instanceof Error ? err.message : err}`);
  }
};

const dispatch = async (event: OutboxEvent) => {
  try {
    if (event.type === ORDER_CONFIRMATION) {
      const payload = event.payload as unknown as IOrderConfirmationPayload;
      await sendOrderConfirmation(payload, async () => {
        // Remembered on the row so a retry never mails the buyer a second time.
        await prisma.outboxEvent.update({
          where: { id: event.id },
          data: { payload: { ...payload, buyerSent: true } as unknown as Prisma.InputJsonValue },
        });
      });
      await recordEmailEvent(event.orderId, OrderEventType.EMAIL_SENT);
    } else if (event.type === ALERT) {
      await sendAlertEmail(event.payload as unknown as IAlertPayload);
    } else {
      throw new Error(`Unknown outbox event type: ${event.type}`);
    }

    await prisma.outboxEvent.update({
      where: { id: event.id },
      data: {
        status: OutboxStatus.SENT,
        sentAt: new Date(),
        lockedAt: null,
        lastError: null,
      },
    });

    logger.info(`Outbox ${event.type} sent for order ${event.orderId}`);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Unknown error";
    const attempts = event.attempts + 1;

    if (attempts >= MAX_ATTEMPTS) {
      await prisma.outboxEvent.update({
        where: { id: event.id },
        data: {
          status: OutboxStatus.FAILED,
          attempts,
          lockedAt: null,
          lastError: message,
        },
      });
      logger.error(
        `OUTBOX FAILED permanently: type=${event.type} order=${event.orderId} error=${message}`
      );
      if (event.type === ORDER_CONFIRMATION) {
        await recordEmailEvent(event.orderId, OrderEventType.EMAIL_FAILED, message);
      }
      return;
    }

    const backoffMs = Math.min(2 ** attempts * 30 * 1000, 60 * 60 * 1000);

    await prisma.outboxEvent.update({
      where: { id: event.id },
      data: {
        status: OutboxStatus.PENDING,
        attempts,
        lockedAt: null,
        lastError: message,
        nextRetryAt: new Date(Date.now() + backoffMs),
      },
    });
    logger.warn(
      `Outbox retry #${attempts} scheduled: order=${event.orderId} error=${message}`
    );
  }
};

let running = false;

const processOutbox = async () => {
  if (running) return;
  running = true;

  try {
    const now = new Date();
    const staleBefore = new Date(now.getTime() - LOCK_TIMEOUT_MS);

    const candidates = await prisma.outboxEvent.findMany({
      where: {
        OR: [
          { status: OutboxStatus.PENDING, nextRetryAt: { lte: now } },
          { status: OutboxStatus.PROCESSING, lockedAt: { lt: staleBefore } },
        ],
      },
      orderBy: { createdAt: "asc" },
      take: BATCH_SIZE,
    });

    for (const event of candidates) {
      // Claim: ek-i instance process korbe
      const claimed = await prisma.outboxEvent.updateMany({
        where: {
          id: event.id,
          OR: [
            { status: OutboxStatus.PENDING },
            { status: OutboxStatus.PROCESSING, lockedAt: { lt: staleBefore } },
          ],
        },
        data: { status: OutboxStatus.PROCESSING, lockedAt: new Date() },
      });

      if (claimed.count === 0) continue;

      await dispatch(event);
    }
  } finally {
    running = false;
  }
};

/** Order PAID howar sathe sathe try kori, poller to ache-i */
const triggerOutboxSoon = () => {
  setImmediate(() => {
    processOutbox().catch((err) =>
      logger.error("Outbox trigger error:", err)
    );
  });
};

let timer: NodeJS.Timeout | null = null;

const startOutboxWorker = () => {
  if (timer) return;
  timer = setInterval(() => {
    processOutbox().catch((err) => logger.error("Outbox worker error:", err));
  }, POLL_INTERVAL_MS);
  logger.info("Outbox worker started");
};

const stopOutboxWorker = () => {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
};

/** One alert digest email per evaluator run. The pseudo order id keeps the unique key happy. */
const enqueueAlertEmail = async (payload: IAlertPayload) => {
  await prisma.outboxEvent.create({
    data: {
      type: ALERT,
      orderId: `alert-${Date.now()}`,
      payload: payload as unknown as Prisma.InputJsonValue,
    },
  });
};

export const OutboxService = {
  enqueueAlertEmail,
  enqueueOrderConfirmation,
  processOutbox,
  triggerOutboxSoon,
  startOutboxWorker,
  stopOutboxWorker,
};