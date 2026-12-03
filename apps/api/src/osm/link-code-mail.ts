import { existsSync } from "node:fs";
import path from "node:path";

const LOGO_CID = "link-code-logo";

export type LinkCodeAttachment = {
  filename: string;
  path: string;
  cid: string;
};

export type LinkCodeMail = {
  subject: string;
  text: string;
  html: string;
  attachments: LinkCodeAttachment[];
};

/** The PNG sits in apps/api/assets and is copied next to the compiled output. */
export function linkCodeLogoPath(): string | null {
  const candidates = [
    path.resolve(__dirname, "../assets/logo-email.png"),
    path.resolve(__dirname, "../../assets/logo-email.png"),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

export function linkCodeMail(input: {
  code: string;
  siteName: string;
  pageUrl: string;
  primary: string;
  accent: string;
  showAccent: boolean;
  logoPath: string | null;
}): LinkCodeMail {
  const site = escapeHtml(input.siteName);
  const page = escapeHtml(input.pageUrl);
  const code = escapeHtml(input.code);
  const stripe = input.showAccent
    ? `<tr><td style="height:4px;background:${input.accent};font-size:0;line-height:0;">&nbsp;</td></tr>`
    : "";
  const logo = input.logoPath
    ? `<img src="cid:${LOGO_CID}" width="280" height="79" alt="" style="display:block;width:280px;height:auto;background:#ffffff;">`
    : "";
  return {
    subject: `${input.code} es tu código para ${input.siteName}`,
    text: [
      `Tu código para ${input.siteName}:`,
      "",
      input.code,
      "",
      "Caduca en 20 minutos. Si no lo pediste, ignora este mensaje.",
      "",
      `Continúa en ${input.pageUrl}`,
    ].join("\n"),
    html: `<!DOCTYPE html>
<html lang="es">
<body style="margin:0;padding:0;background:#f4f7f4;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f7f4;">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="480" cellpadding="0" cellspacing="0" style="width:100%;max-width:480px;background:#ffffff;">
<tr><td style="background:${input.primary};padding:20px 24px 16px;">
${logo}
<p style="margin:${logo ? "16px" : "0"} 0 0;font-family:Liberation Sans,Noto Sans,sans-serif;font-size:20px;font-weight:700;line-height:1.3;color:#ffffff;">${site}</p>
</td></tr>
${stripe}
<tr><td style="padding:28px 24px 8px;font-family:Liberation Sans,Noto Sans,sans-serif;font-size:16px;line-height:1.5;color:#1a1a1a;">
<p style="margin:0;">Usa este código en Mi cuenta. Caduca en 20 minutos.</p>
<p style="margin:24px 0;text-align:center;font-family:Consolas,Liberation Mono,monospace;font-size:32px;font-weight:700;letter-spacing:6px;line-height:1.2;color:${input.primary};">${code}</p>
<p style="margin:0 0 24px;">Si no lo pediste, ignora este mensaje.</p>
<p style="margin:0;text-align:center;"><a href="${page}" style="display:inline-block;background:${input.primary};color:#ffffff;font-family:Liberation Sans,Noto Sans,sans-serif;font-size:16px;font-weight:700;line-height:1.2;text-decoration:none;padding:12px 18px;border-radius:4px;">Abrir Mi cuenta</a></p>
<p style="margin:16px 0 0;text-align:center;font-size:14px;"><a href="${page}" style="color:${input.primary};">${page}</a></p>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`,
    attachments: input.logoPath ? [{ filename: "logo-email.png", path: input.logoPath, cid: LOGO_CID }] : [],
  };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
