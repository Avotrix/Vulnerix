// Look and sender of every mail Vulnerix sends. The same file is in each function that sends mail
// (a function can only import files from its own folder); tests/mail.test.ts checks that the copies are equal.
import nodemailer from "npm:nodemailer";

export const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));

const LOGO_CID = "vulnerix-logo";
const LOGO_PNG = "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";
// The logo travels inside the mail, so it also shows when the server is not reachable from the internet.
export const graphLogo = {
  "@odata.type": "#microsoft.graph.fileAttachment",
  name: "vulnerix.png", contentType: "image/png", contentBytes: LOGO_PNG, contentId: LOGO_CID, isInline: true,
};
export const smtpLogo = {
  filename: "vulnerix.png", contentType: "image/png", content: LOGO_PNG, encoding: "base64", cid: LOGO_CID, contentDisposition: "inline",
};

// Sender name for SMTP. With Microsoft Graph, Exchange always shows the display name of the mailbox.
// "Vulnerix" is what configure_mail.py saved before; a name the server owner chose is kept.
export function sender(address: string): { name: string; address: string } {
  const own = (Deno.env.get("SMTP_SENDER_NAME") || "").trim();
  return { name: own && own !== "Vulnerix" ? own : "Vulnerix by Avotrix", address };
}

export const FONT = "font-family:'Segoe UI',Arial,sans-serif;";
export const p = (html: string) => `<p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#334155;">${html}</p>`;
export const button = (href: string, label: string) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:4px 0 18px;"><tr><td style="background:#082245;border-radius:6px;">` +
  `<a href="${esc(href)}" style="display:inline-block;padding:11px 22px;font-size:14px;font-weight:600;color:#ffffff;text-decoration:none;">${esc(label)}</a></td></tr></table>`;
export const codeBox = (code: unknown) =>
  `<div style="margin:0 0 16px;padding:14px 20px;background:#f1f5f9;border:1px solid #e2e8f0;border-radius:8px;text-align:center;font-size:30px;font-weight:700;letter-spacing:8px;color:#082245;">${esc(code)}</div>`;
// Label / value table; values are HTML, so callers escape them.
export const details = (rows: [string, string][]) =>
  `<table cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;margin:0 0 18px;">${rows.map(([k, v]) =>
    `<tr><td style="padding:9px 12px;border:1px solid #e2e8f0;background:#f8fafc;font-size:13px;font-weight:600;color:#475569;width:130px;vertical-align:top;">${esc(k)}</td>` +
    `<td style="padding:9px 12px;border:1px solid #e2e8f0;font-size:13px;color:#0f172a;">${v}</td></tr>`).join("")}</table>`;

// The frame around every mail: logo, "Vulnerix by Avotrix", heading, content, Avotrix footer.
export function brand(heading: string, bodyHtml: string, opts: { sub?: string; width?: number; footer?: string } = {}): string {
  const width = opts.width ?? 600;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#eef2f7;">
<div style="${FONT}background:#eef2f7;padding:24px 10px;">
  <div style="max-width:${width}px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-top:4px solid #082245;border-radius:10px;overflow:hidden;">
    <div style="padding:18px 24px;border-bottom:1px solid #e2e8f0;">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr>
        <td style="padding-right:12px;vertical-align:middle;"><img src="cid:${LOGO_CID}" width="28" height="40" alt="" style="display:block;border:0;"></td>
        <td style="vertical-align:middle;"><div style="font-size:20px;line-height:22px;font-weight:700;color:#082245;">Vulnerix</div><div style="font-size:12px;line-height:16px;color:#64748b;">by Avotrix</div></td>
      </tr></table>
    </div>
    <div style="padding:22px 24px 8px;">
      <h1 style="margin:0 0 ${opts.sub ? 4 : 14}px;font-size:19px;line-height:1.35;color:#0f172a;">${esc(heading)}</h1>
      ${opts.sub ? `<p style="margin:0 0 16px;font-size:13px;color:#64748b;">${esc(opts.sub)}</p>` : ""}
      ${bodyHtml}
    </div>
    <div style="padding:14px 24px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;line-height:1.6;color:#64748b;">
      Sent by <strong style="color:#475569;">Vulnerix</strong>, vulnerability intelligence by <a href="https://avotrix.com" style="color:#0866ce;text-decoration:none;font-weight:600;">Avotrix</a>${opts.footer ? `<br>${opts.footer}` : ""}
    </div>
  </div>
</div>
</body></html>`;
}

export function hasGraph(): boolean {
  return !!(Deno.env.get("MS_TENANT_ID") && Deno.env.get("MS_CLIENT_ID") && Deno.env.get("MS_CLIENT_SECRET"));
}

async function graphToken(): Promise<string> {
  const res = await fetch(`https://login.microsoftonline.com/${Deno.env.get("MS_TENANT_ID")}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: Deno.env.get("MS_CLIENT_ID")!,
      client_secret: Deno.env.get("MS_CLIENT_SECRET")!,
      scope: "https://graph.microsoft.com/.default",
      grant_type: "client_credentials",
    }).toString(),
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) throw new Error(`Failed to get Graph token (${res.status})`);
  return data.access_token as string;
}

// Microsoft Graph when MS_* is set, otherwise SMTP (port 465 = implicit TLS, else STARTTLS).
// keepCopy=false: codes, reset links and sign-in details must not be stored in the shared mailbox.
export async function deliver(from: string, to: string[], subject: string, html: string, keepCopy: boolean): Promise<string> {
  if (hasGraph()) {
    const token = await graphToken();
    const res = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(from)}/sendMail`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        message: {
          subject, body: { contentType: "HTML", content: html },
          toRecipients: to.map((address) => ({ emailAddress: { address } })), attachments: [graphLogo],
        },
        saveToSentItems: keepCopy,
      }),
    });
    if (res.status !== 202) throw new Error(`Graph sendMail failed (${res.status})`);
    return "microsoft-graph";
  }
  const user = Deno.env.get("SMTP_USER");
  const pass = Deno.env.get("SMTP_PASS");
  if (!user || !pass) throw new Error("No mail provider configured: set MS_* (Graph) or SMTP_* (SMTP)");
  const port = parseInt(Deno.env.get("SMTP_PORT") || "587");
  const transporter = nodemailer.createTransport({
    host: Deno.env.get("SMTP_HOST") || "smtp.gmail.com",
    port,
    secure: port === 465,
    auth: { user, pass },
    tls: Deno.env.get("SMTP_TLS_INSECURE") === "true" ? { rejectUnauthorized: false } : undefined,
  });
  await transporter.sendMail({ from: sender(from), to: to.join(","), subject, html, attachments: [smtpLogo] });
  return "smtp";
}
