const escapeHtml = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

export const freeGiftSubject = "Your two free gifts from Galexis";

export const freeGiftText = (firstName: string, url: string) =>
  `Hello ${firstName},\n\nThank you for signing up. Here are your two free gifts: the Love and Healing Seminar "The Luminous Human, Your New Blueprint" and the transcript of the Galexis talk "A Galexis Message for Your Future".\n\nOpen your gifts: ${url}\n\nWith love,\nGalexis`;

export const freeGiftTemplate = (firstName: string, url: string) => `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>${escapeHtml(freeGiftSubject)}</title></head>
<body style="margin:0;padding:0;background:#f6f3fa;font-family:'Segoe UI',Tahoma,Geneva,Verdana,sans-serif;line-height:1.6;color:#2a1b3d;">
  <div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;">
    <div style="background:#6b21a8;padding:28px 20px;text-align:center;">
      <h1 style="margin:0;font-size:24px;font-weight:600;color:#ffffff;">Your two free gifts</h1>
    </div>
    <div style="padding:28px 24px;">
      <p style="font-size:17px;margin:0 0 14px;">Hello ${escapeHtml(firstName)},</p>
      <p style="font-size:16px;margin:0 0 14px;">Thank you for signing up. Here are your two free gifts:</p>
      <p style="font-size:16px;margin:0 0 6px;">The Love and Healing Seminar &ldquo;The Luminous Human, Your New Blueprint&rdquo;</p>
      <p style="font-size:16px;margin:0 0 22px;">The transcript of the Galexis talk &ldquo;A Galexis Message for Your Future&rdquo;</p>
      <p style="text-align:center;margin:0 0 22px;">
        <a href="${escapeHtml(url)}" style="display:inline-block;background:#7e22ce;color:#ffffff;text-decoration:none;padding:12px 28px;border-radius:8px;font-size:16px;font-weight:600;">Open your gifts</a>
      </p>
      <p style="font-size:14px;color:#6f6082;margin:0;">With love,<br>Galexis</p>
    </div>
  </div>
</body>
</html>`;


export const freeGiftConfirmSubject = "Please confirm your email for your free gifts";

export const freeGiftConfirmText = (firstName: string, url: string) =>
  `Hello ${firstName},\n\nThank you for asking for your two free gifts. Please confirm your email address by opening this link:\n\n${url}\n\nAs soon as you confirm, your gifts are sent to you. The link works for 7 days. If you did not ask for this, you can ignore this email and nothing will happen.\n\nWith love,\nGalexis`;

export const freeGiftConfirmTemplate = (firstName: string, url: string) => `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>${escapeHtml(freeGiftConfirmSubject)}</title></head>
<body style="margin:0;padding:0;background:#f5f0fa;font-family:Georgia,'Times New Roman',serif;color:#2a1b3d;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f5f0fa;padding:24px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border-radius:12px;padding:32px 28px;">
        <tr><td>
          <p style="font-size:17px;margin:0 0 14px;">Hello ${escapeHtml(firstName)},</p>
          <p style="font-size:16px;line-height:1.6;margin:0 0 20px;">Thank you for asking for your two free gifts. Please confirm your email address and they will be sent to you right away.</p>
          <p style="margin:0 0 22px;text-align:center;"><a href="${escapeHtml(url)}" style="display:inline-block;background:#7e22ce;color:#ffffff;text-decoration:none;padding:12px 28px;border-radius:8px;font-size:16px;font-weight:600;">Confirm my email</a></p>
          <p style="font-size:14px;line-height:1.6;margin:0 0 8px;color:#6b5b7e;">The link works for 7 days. If you did not ask for this, you can ignore this email and nothing will happen.</p>
          <p style="font-size:16px;margin:18px 0 0;">With love,<br>Galexis</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
