import { describe, it, expect, vi, beforeEach } from "vitest";
import prisma from "../src/shared/prisma";
import { OutboxService, ORDER_CONFIRMATION } from "../src/app/modules/Outbox/outbox.service";
import { orderConfirmationTemplate, orderConfirmationText } from "../src/helpers/email/orderConfirmation.template";
import { sendMail } from "../src/emails/sendMail";
import { OutboxStatus } from "@prisma/client";

// Mock dependencies
vi.mock("../src/shared/prisma", () => ({
  default: {
    order: {
      findUnique: vi.fn(),
      updateMany: vi.fn(),
    },
    outboxEvent: {
      create: vi.fn(),
      findMany: vi.fn(),
      updateMany: vi.fn(),
      update: vi.fn(),
    },
  },
}));

vi.mock("../src/emails/sendMail", () => ({
  sendMail: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../src/config/redis", () => ({
  default: {
    set: vi.fn().mockResolvedValue("OK"),
    get: vi.fn(),
    del: vi.fn().mockResolvedValue(1),
    ping: vi.fn().mockResolvedValue("PONG"),
    quit: vi.fn().mockResolvedValue("OK"),
  },
}));

describe("Step 3: Transactional Outbox Verification", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("orderConfirmation.template", () => {
    it("renders safe HTML and escapes dangerous scripts", () => {
      const html = orderConfirmationTemplate({
        orderId: "order_test_999",
        orderNumber: 10001,
        customerName: '<script>alert("xss")</script>',
        totalAmount: 197.0,
        currency: "USD",
        items: [
          {
            title: "<b>Seminar 1</b>",
            quantity: 1,
            unitPrice: 197.0,
          },
        ],
      });

      expect(html).not.toContain('<script>alert("xss")</script>');
      expect(html).toContain("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;");
      expect(html).toContain("&lt;b&gt;Seminar 1&lt;/b&gt;");
      expect(html).toContain("197.00");
      expect(html).toContain("#10001");
      expect(html).not.toContain("setmore");
    });

    const twoItems = {
      orderId: "ord_1",
      orderNumber: 15001,
      orderDate: "2026-12-12T15:00:00.000Z",
      customerName: "Daniel Metraux",
      totalAmount: 69.94,
      currency: "USD",
      items: [
        { title: "Creating Your Greatest Future", itemNumber: "118", quantity: 1, unitPrice: 34.97, deliveryUrl: "https://galexisspirit.com/downloads/118ok.html" },
        { title: "The Happiness Mindset", itemNumber: "117", quantity: 1, unitPrice: 34.97, deliveryUrl: "https://galexisspirit.com/downloads/117sc.html" },
      ],
    };

    it("receipt follows the client's format: #order number, date, items with links, total, notes", () => {
      const html = orderConfirmationTemplate(twoItems);
      const text = orderConfirmationText(twoItems);

      for (const out of [html, text]) {
        expect(out).toContain("#15001");
        expect(out).not.toContain("15,001");
        expect(out).toContain("December 12, 2026");
        expect(out).toContain("#118 \u2013 Creating Your Greatest Future");
        expect(out).toContain("#117 \u2013 The Happiness Mindset");
        expect(out).toContain("https://galexisspirit.com/downloads/118ok.html");
        expect(out).toContain("https://galexisspirit.com/downloads/117sc.html");
        expect(out).toContain("USD 34.97");
        expect(out).toContain("USD 69.94");
        expect(out).toContain("To access your sound files, please click on the link below the title(s)");
        expect(out).toContain("If you have any issues or concerns, please email Daniel at");
        expect(out).toContain("daniel@giniel.com");
        // The buyer's copy has no customer block.
        expect(out).not.toContain("Customer Information");
      }
      expect(html).toContain('href="https://galexisspirit.com/downloads/118ok.html"');
      // Items stay in the order they were bought.
      expect(text.indexOf("#118")).toBeLessThan(text.indexOf("#117"));
    });

    it("a private session has no link line, and the access note is dropped when no item has a link", () => {
      const session = {
        ...twoItems,
        totalAmount: 150,
        items: [{ title: "Private Session", itemNumber: "S1", quantity: 1, unitPrice: 150, deliveryUrl: null }],
      };
      const html = orderConfirmationTemplate(session);
      const text = orderConfirmationText(session);
      expect(html).toContain("#S1 \u2013 Private Session");
      expect(html).not.toContain("<a href=\"http");
      expect(html).not.toContain("To access your sound files");
      expect(text).not.toContain("To access your sound files");
      expect(text).not.toContain("http");
    });

    it("only real web links become links", () => {
      const html = orderConfirmationTemplate({
        ...twoItems,
        items: [{ title: "X", quantity: 1, unitPrice: 5, deliveryUrl: "javascript:alert(1)" }],
        totalAmount: 5,
      });
      expect(html).not.toContain("javascript:");
    });

    it("the seller's copy adds the Customer Information block", () => {
      const copy = {
        ...twoItems,
        customerInfo: {
          name: "Daniel Metraux",
          email: "daniel@giniel.com",
          phone: "3525544594",
          address: "Gainesville, Florida, 32653, US",
          mailingList: true,
        },
      };
      const html = orderConfirmationTemplate(copy);
      const text = orderConfirmationText(copy);
      for (const out of [html, text]) {
        expect(out).toContain("Customer Information");
        expect(out).toContain("3525544594");
        expect(out).toContain("Gainesville, Florida, 32653, US");
      }
      expect(html).toContain("Mailing List:</strong> Yes");
      expect(text).toContain("Mailing List: Yes");
    });
  });

  describe("OutboxService", () => {
    it("enqueueOrderConfirmation: creates outbox row inside the transaction", async () => {
      const mockTx = {
        order: {
          findUnique: vi.fn().mockResolvedValue({
            id: "ord_1",
            customerEmail: "user@example.com",
            customerName: "Jane Doe",
            totalAmount: 95.0,
            currency: "USD",
            items: [{ id: "item_1", itemTitle: "Part 1", quantity: 1 }],
          }),
        },
        outboxEvent: {
          create: vi.fn().mockResolvedValue({ id: "outbox_1" }),
        },
      } as any;

      await OutboxService.enqueueOrderConfirmation(mockTx, "ord_1");

      expect(mockTx.outboxEvent.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            type: ORDER_CONFIRMATION,
            orderId: "ord_1",
            payload: expect.objectContaining({
              customerEmail: "user@example.com",
            }),
          }),
        })
      );
    });

    it("processOutbox: claims event, sends email, and marks it SENT", async () => {
      const event = {
        id: "evt_1",
        type: ORDER_CONFIRMATION,
        orderId: "ord_1",
        status: OutboxStatus.PENDING,
        attempts: 0,
        payload: {
          orderId: "ord_1",
          customerEmail: "user@example.com",
          customerName: "Jane Doe",
          totalAmount: 95.0,
          currency: "USD",
          items: [{ title: "Part 1", itemNumber: "401", quantity: 1 }],
        },
      };

      (prisma.outboxEvent.findMany as any).mockResolvedValue([event]);
      (prisma.outboxEvent.updateMany as any).mockResolvedValue({ count: 1 });
      (prisma.outboxEvent.update as any).mockResolvedValue({});

      await OutboxService.processOutbox();

      // Buyer's receipt first, then the seller's copy to ORDER_COPY_EMAIL.
      expect(sendMail).toHaveBeenCalledTimes(2);
      expect(sendMail).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ to: "user@example.com", subject: "Purchase receipt - Galexis" })
      );
      expect((sendMail as any).mock.calls[0][0].bcc).toBeUndefined();
      expect(sendMail).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ to: "daniel@giniel.com" })
      );
      expect((sendMail as any).mock.calls[1][0].html).toContain("Customer Information");

      // The receipt carries no download token any more, so the payload is kept
      // (it lets the receipt be sent again later).
      expect(prisma.outboxEvent.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "evt_1" },
          data: expect.objectContaining({
            status: OutboxStatus.SENT,
          }),
        })
      );
      const updateArgs = (prisma.outboxEvent.update as any).mock.calls.at(-1)[0];
      expect(updateArgs.data.payload).toBeUndefined();
    });

    it("processOutbox: a retry after a failed seller copy does not mail the buyer again", async () => {
      const event = {
        id: "evt_2",
        type: ORDER_CONFIRMATION,
        orderId: "ord_2",
        status: OutboxStatus.PENDING,
        attempts: 1,
        payload: {
          orderId: "ord_2",
          customerEmail: "user@example.com",
          customerName: "Jane Doe",
          totalAmount: 95.0,
          currency: "USD",
          items: [{ title: "Part 1", itemNumber: "401", quantity: 1 }],
          buyerSent: true,
        },
      };
      (prisma.outboxEvent.findMany as any).mockResolvedValue([event]);
      (prisma.outboxEvent.updateMany as any).mockResolvedValue({ count: 1 });
      (prisma.outboxEvent.update as any).mockResolvedValue({});

      await OutboxService.processOutbox();

      expect(sendMail).toHaveBeenCalledTimes(1);
      expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ to: "daniel@giniel.com" }));
    });

    it("enqueueOrderConfirmation keeps each item's delivery link, the paid date and the billing details", async () => {
      const paidAt = new Date("2026-12-12T15:00:00.000Z");
      const mockTx = {
        order: {
          findUnique: vi.fn().mockResolvedValue({
            id: "ord_3",
            orderNumber: 15001,
            customerEmail: "user@example.com",
            customerName: "Jane Doe",
            totalAmount: 34.97,
            currency: "USD",
            paidAt,
            createdAt: paidAt,
            phone: "3525544594",
            city: "Gainesville",
            state: "Florida",
            postalCode: "32653",
            country: "US",
            mailingListOptIn: true,
            comment: null,
            items: [{ itemTitle: "Part 1", itemNumber: "118", quantity: 1, unitPrice: 34.97, deliveryUrl: "https://galexisspirit.com/downloads/118ok.html" }],
          }),
        },
        outboxEvent: { create: vi.fn().mockResolvedValue({}) },
      } as any;

      await OutboxService.enqueueOrderConfirmation(mockTx, "ord_3");

      const payload = mockTx.outboxEvent.create.mock.calls[0][0].data.payload;
      expect(payload.orderDate).toBe("2026-12-12T15:00:00.000Z");
      expect(payload.items[0].deliveryUrl).toBe("https://galexisspirit.com/downloads/118ok.html");
      expect(payload.customer).toEqual({
        phone: "3525544594",
        address: "Gainesville, Florida, 32653, US",
        mailingList: true,
        comment: null,
      });
    });
  });
});
