import { roundMoney } from "../../utils/money";
export interface IOrderConfirmationItem {
  title: string;
  itemNumber?: string | null;
  quantity: number;
  unitPrice?: number;
  /** The private download page of the item. Empty for private sessions: no link is shown then. */
  deliveryUrl?: string | null;
}

/** Billing details typed at checkout. Only shown in the seller's copy. */
export interface IOrderCustomerInfo {
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  mailingList?: boolean;
  comment?: string | null;
}

export interface IOrderConfirmationData {
  orderId: string;
  orderNumber?: number | string | null;
  /** When the order was paid (ISO string or Date). Shown as "December 12, 2026". */
  orderDate?: string | Date | null;
  customerName?: string | null;
  totalAmount: number;
  currency: string;
  items: IOrderConfirmationItem[];
  /** Public website address. Only used by the text fallback of the header. */
  siteUrl?: string | null;
  /** True when the header picture is attached to the mail under HEADER_CID. */
  hasHeaderImage?: boolean;
  /** Set for the copy that goes to the seller: adds the "Customer Information" block. */
  customerInfo?: IOrderCustomerInfo | null;
}

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

// Light palette taken from the website: soft lilac page, white card, purple accent.
// The banner is the only dark-toned part, as on the website pages.
const COLOR = {
  page: "#F6F0FC",
  card: "#ffffff",
  panel: "#F8F1FF",
  border: "#E9DDF5",
  accent: "#7B3FC0",
  badge: "#EFE2FB",
  text: "#2A1B3D",
  muted: "#6F6082",
  bannerFallback: "#6D35B0",
};
const HEADING_FONT = "'Cooper Black','Cooper','Fraunces',Georgia,serif";
const BODY_FONT = "'DM Sans',Arial,Helvetica,sans-serif";

const CONTACT_EMAIL = "daniel@giniel.com";
const CONTACT_NAME = "Daniel";
// The client works in Florida, so the receipt date is the date there.
const RECEIPT_TIME_ZONE = "America/New_York";

/** "#15001". Plain digits with no thousands separator, as the client wrote it. */
const formatOrderNumber = (data: IOrderConfirmationData) =>
  // Never invent a number: fall back to the order id if the number is missing.
  data.orderNumber ? `#${Number(data.orderNumber)}` : data.orderId;

/** "December 12, 2026". Empty when the date is missing or not a date. */
const formatOrderDate = (value?: string | Date | null) => {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: RECEIPT_TIME_ZONE,
  }).format(date);
};

const lineTotal = (item: IOrderConfirmationItem, data: IOrderConfirmationData) =>
  roundMoney(item.unitPrice ? item.unitPrice * item.quantity : data.totalAmount).toFixed(2);

/** Only real web links are made clickable; anything else a person typed is ignored. */
const safeUrl = (value?: string | null) => {
  const url = (value || "").trim();
  return /^https?:\/\//i.test(url) ? url : "";
};

const itemLabel = (item: IOrderConfirmationItem) =>
  `${item.itemNumber ? `#${item.itemNumber} \u2013 ` : ""}${item.title}`;

const anyLinks = (data: IOrderConfirmationData) => data.items.some((item) => safeUrl(item.deliveryUrl));

const ACCESS_NOTE = "To access your sound files, please click on the link below the title(s)";

const logoBlock = (siteUrl?: string | null) => {
  const base = siteUrl && /^https?:\/\//i.test(siteUrl) ? siteUrl.replace(/\/+$/, "") : null;
  if (base) {
    return `<img src="${escapeHtml(base)}/images/mainLogo.png" alt="Galexis" width="150" style="display:block;margin:0 auto;border:0;outline:none;height:auto;max-width:150px;" />`;
  }
  return `<span style="font-family:${HEADING_FONT};font-size:30px;color:#ffffff;letter-spacing:1px;">Galexis</span>`;
};

export const HEADER_CID = "galexis-header";

export const orderConfirmationTemplate = (data: IOrderConfirmationData) => {
  const orderNumber = formatOrderNumber(data);
  const orderDate = formatOrderDate(data.orderDate);

  const itemRows = data.items
    .map((item) => {
      const url = safeUrl(item.deliveryUrl);
      const qty = ` <span style="color:${COLOR.muted};">x ${item.quantity}</span>`;
      // A private session has no link: the line under the title is simply left out.
      const linkLine = url
        ? `<div style="margin-top:6px;font-size:14px;word-break:break-all;"><a href="${escapeHtml(
            url
          )}" style="color:${COLOR.accent};text-decoration:underline;">${escapeHtml(url)}</a></div>`
        : "";

      return `<tr>
        <td style="padding:14px 0;border-bottom:1px solid ${COLOR.border};font-family:${BODY_FONT};font-size:15px;line-height:1.5;color:${COLOR.text};"><strong style="font-weight:bold;">${escapeHtml(
          itemLabel(item)
        )}</strong>${qty}${linkLine}</td>
        <td align="right" valign="top" style="padding:14px 0 14px 16px;border-bottom:1px solid ${COLOR.border};font-family:${BODY_FONT};font-size:15px;color:${COLOR.accent};white-space:nowrap;">${escapeHtml(
          data.currency
        )} ${lineTotal(item, data)}</td>
      </tr>`;
    })
    .join("\n");

  const greeting = data.customerName
    ? `<p style="margin:0 0 16px 0;font-family:${BODY_FONT};font-size:15px;color:${COLOR.muted};">Hi ${escapeHtml(
        data.customerName
      )},</p>`
    : "";

  const link = (href: string, label: string) =>
    `<a href="${href}" style="color:${COLOR.accent};text-decoration:underline;">${label}</a>`;

  const accessNote = anyLinks(data)
    ? `<p style="margin:0 0 14px 0;">${escapeHtml(ACCESS_NOTE)}</p>`
    : "";

  const info = data.customerInfo;
  const infoRow = (label: string, value?: string | null) =>
    value
      ? `<p style="margin:0 0 6px 0;"><strong>${label}:</strong> ${escapeHtml(value)}</p>`
      : "";
  const customerBlock = info
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:28px;">
                <tr>
                  <td bgcolor="${COLOR.panel}" style="background:${COLOR.panel};border:1px solid ${COLOR.border};border-radius:12px;padding:20px 22px;font-family:${BODY_FONT};font-size:15px;line-height:1.6;color:${COLOR.text};">
                    <p style="margin:0 0 12px 0;font-family:${HEADING_FONT};font-size:17px;color:${COLOR.accent};"><strong>Customer Information</strong></p>
                    ${infoRow("Name", info.name)}
                    ${infoRow("Email", info.email)}
                    ${infoRow("Phone", info.phone)}
                    ${infoRow("Address", info.address)}
                    ${infoRow("Mailing List", info.mailingList ? "Yes" : "No")}
                    ${infoRow("Comment", info.comment)}
                  </td>
                </tr>
              </table>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="color-scheme" content="light" />
  <title>Purchase receipt - Galexis</title>
</head>
<body style="margin:0;padding:0;background:${COLOR.page};" bgcolor="${COLOR.page}">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${COLOR.page}" style="background:${COLOR.page};">
    <tr>
      <td align="center" style="padding:28px 12px;">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;">
          <tr>
            ${
              data.hasHeaderImage
                ? `<td bgcolor="${COLOR.bannerFallback}" style="background:${COLOR.bannerFallback};border-radius:16px 16px 0 0;font-size:0;line-height:0;">
              <img src="cid:${HEADER_CID}" alt="Thank you for your purchase" width="600" style="display:block;width:100%;max-width:600px;height:auto;border:0;border-radius:16px 16px 0 0;font-family:${HEADING_FONT};font-size:26px;line-height:1.3;color:#ffffff;text-align:center;" />
            </td>`
                : `<td align="center" valign="middle" bgcolor="${COLOR.bannerFallback}" style="background:${COLOR.bannerFallback};border-radius:16px 16px 0 0;padding:34px 24px 38px 24px;">
              <div style="margin:0 0 18px 0;">${logoBlock(data.siteUrl)}</div>
              <h1 style="margin:0;font-family:${HEADING_FONT};font-size:30px;line-height:1.25;font-weight:bold;letter-spacing:0.5px;color:#ffffff;">Thank you for your purchase</h1>
            </td>`
            }
          </tr>
          <tr>
            <td bgcolor="${COLOR.card}" style="background:${COLOR.card};border:1px solid ${COLOR.border};border-top:0;border-radius:0 0 16px 16px;padding:30px 28px;">
              ${greeting}
              <p style="margin:0 0 4px 0;font-family:${BODY_FONT};font-size:12px;letter-spacing:1.5px;text-transform:uppercase;color:${COLOR.accent};">Receipt for order</p>
              <p style="margin:0 0 6px 0;font-family:${HEADING_FONT};font-size:26px;color:${COLOR.text};"><strong style="font-weight:normal;">${escapeHtml(
                orderNumber
              )}</strong></p>
              ${
                orderDate
                  ? `<p style="margin:0 0 20px 0;font-family:${BODY_FONT};font-size:14px;color:${COLOR.muted};">${escapeHtml(
                      orderDate
                    )}</p>`
                  : `<div style="height:14px;line-height:14px;font-size:0;">&nbsp;</div>`
              }

              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid ${COLOR.border};">
                ${itemRows}
                <tr>
                  <td style="padding:18px 0 0 0;font-family:${BODY_FONT};font-size:16px;font-weight:bold;color:${COLOR.text};">Total</td>
                  <td align="right" style="padding:18px 0 0 16px;font-family:${BODY_FONT};font-size:18px;font-weight:bold;color:${COLOR.accent};white-space:nowrap;">${escapeHtml(
                    data.currency
                  )} ${data.totalAmount.toFixed(2)}</td>
                </tr>
              </table>

              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:28px;">
                <tr>
                  <td bgcolor="${COLOR.panel}" style="background:${COLOR.panel};border:1px solid ${COLOR.border};border-radius:12px;padding:20px 22px;font-family:${BODY_FONT};font-size:15px;line-height:1.6;color:${COLOR.text};">
                    ${accessNote}
                    <p style="margin:0;">If you have any issues or concerns, please email ${CONTACT_NAME} at ${link(
                      `mailto:${CONTACT_EMAIL}`,
                      CONTACT_EMAIL
                    )}.</p>
                  </td>
                </tr>
              </table>
              ${customerBlock}
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:18px 0 0 0;font-family:${BODY_FONT};font-size:12px;color:${COLOR.muted};">Galexis</td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
};

/** Plain-text twin of the receipt. Mail without a text part is scored higher by spam filters. */
export const orderConfirmationText = (data: IOrderConfirmationData) => {
  const orderDate = formatOrderDate(data.orderDate);

  const itemLines = data.items.flatMap((item) => {
    const url = safeUrl(item.deliveryUrl);
    return [
      `${itemLabel(item)} x ${item.quantity} - ${data.currency} ${lineTotal(item, data)}`,
      ...(url ? [`   ${url}`] : []),
    ];
  });

  const info = data.customerInfo;
  const infoLines = info
    ? [
        "",
        "Customer Information",
        ...[
          ["Name", info.name],
          ["Email", info.email],
          ["Phone", info.phone],
          ["Address", info.address],
        ]
          .filter(([, value]) => value)
          .map(([label, value]) => `${label}: ${value}`),
        `Mailing List: ${info.mailingList ? "Yes" : "No"}`,
        ...(info.comment ? [`Comment: ${info.comment}`] : []),
      ]
    : [];

  return [
    "Thank you for your purchase",
    "",
    data.customerName ? `Hi ${data.customerName},` : "",
    `Receipt for order ${formatOrderNumber(data)}`,
    orderDate,
    "",
    ...itemLines,
    "",
    `Total: ${data.currency} ${data.totalAmount.toFixed(2)}`,
    "",
    ...(anyLinks(data) ? [ACCESS_NOTE, ""] : []),
    `If you have any issues or concerns, please email ${CONTACT_NAME} at ${CONTACT_EMAIL}.`,
    ...infoLines,
  ]
    .filter((line, i, all) => !(line === "" && (all[i - 1] === "" || i === 0)))
    .join("\n");
};
