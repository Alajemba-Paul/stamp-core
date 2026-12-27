import { createHmac, timingSafeEqual } from "node:crypto";
import type {
  EmailIngressAdapter,
  NormalizedInboundEmail,
} from "../../shared/adapters/email-ingress.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function timingSafeEqualUtf8(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.byteLength !== bufB.byteLength) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Verifies inbound webhook authentication using either:
 *  - `Authorization: Bearer <secret>`
 *  - `X-Stamp-Signature: sha256=<hmac-hex>` (or raw `<hmac-hex>`) over the raw body
 */
export function verifyInboundWebhookAuth(params: {
  secret: string | undefined;
  rawBody: string;
  authorizationHeader: string | null;
  signatureHeader: string | null;
}): { ok: boolean; error?: string } {
  const secret = params.secret?.trim();
  if (!secret) {
    return {
      ok: false,
      error: "INBOUND_WEBHOOK_SECRET is not configured on this server.",
    };
  }

  if (params.authorizationHeader) {
    const match = params.authorizationHeader.match(/^Bearer\s+(.+)$/i);
    if (match && timingSafeEqualUtf8(match[1].trim(), secret)) {
      return { ok: true };
    }
  }

  if (params.signatureHeader) {
    const providedHex = params.signatureHeader
      .trim()
      .replace(/^sha256=/i, "")
      .toLowerCase();
    const expectedHex = createHmac("sha256", secret)
      .update(params.rawBody, "utf8")
      .digest("hex");
    if (timingSafeEqualUtf8(providedHex, expectedHex)) {
      return { ok: true };
    }
  }

  return {
    ok: false,
    error: "Missing or invalid webhook authentication (Bearer token or X-Stamp-Signature HMAC-SHA256).",
  };
}

function parseHeadersToMap(input: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!input) return out;

  // Postmark style: [{ Name, Value }] or [{ key, value }]
  if (Array.isArray(input)) {
    for (const item of input) {
      if (Array.isArray(item) && item.length >= 2) {
        // Mailgun style: [["Header-Name", "value"], ...]
        out[String(item[0]).toLowerCase()] = String(item[1]).trim();
      } else if (isRecord(item)) {
        const key = item.Name ?? item.name ?? item.key;
        const val = item.Value ?? item.value;
        if (typeof key === "string" && val !== undefined && val !== null) {
          out[key.toLowerCase()] = String(val).trim();
        }
      }
    }
    return out;
  }

  if (isRecord(input)) {
    for (const [k, v] of Object.entries(input)) {
      if (v !== undefined && v !== null) {
        out[k.toLowerCase()] = Array.isArray(v) ? v.join("; ") : String(v).trim();
      }
    }
  }

  return out;
}

function extractUntrustedHints(rawHeaders: Record<string, string>): Record<string, string> {
  const hints: Record<string, string> = {};
  for (const [k, v] of Object.entries(rawHeaders)) {
    if (k.toLowerCase().startsWith("x-stamp-")) {
      hints[k.toLowerCase()] = v;
    }
  }
  return hints;
}

export function parseAuthHeader(
  authHeader: string | undefined,
  authservId?: string
): {
  dkimPass: boolean;
  dmarcPass: boolean;
  present: boolean;
  authservMatched: boolean;
} {
  const trimmed = authHeader?.trim() ?? "";
  if (!trimmed) {
    return { dkimPass: false, dmarcPass: false, present: false, authservMatched: false };
  }

  const expected = authservId?.trim().toLowerCase() ?? "";
  if (expected) {
    const lower = trimmed.toLowerCase();
    const startsWithId =
      lower.startsWith(expected) &&
      (lower.length === expected.length ||
        lower[expected.length] === ";" ||
        /\s/.test(lower[expected.length]));
    if (!startsWithId) {
      return { dkimPass: false, dmarcPass: false, present: true, authservMatched: false };
    }
  }

  const semiIdx = trimmed.indexOf(";");
  const clauseSource = semiIdx === -1 ? trimmed : trimmed.slice(semiIdx + 1);
  const clauses = clauseSource
    .split(";")
    .map((c) => c.trim().toLowerCase())
    .filter((c) => c.length > 0);

  let dkimPass = false;
  let dkimFailed = false;
  let dmarcPass = false;
  let dmarcFailed = false;

  for (const clause of clauses) {
    const dkimMatch = clause.match(/^dkim\s*=\s*([a-z]+)/);
    if (dkimMatch) {
      if (dkimMatch[1] === "pass") dkimPass = true;
      else dkimFailed = true;
    }
    const dmarcMatch = clause.match(/^dmarc\s*=\s*([a-z]+)/);
    if (dmarcMatch) {
      if (dmarcMatch[1] === "pass") dmarcPass = true;
      else dmarcFailed = true;
    }
  }

  return {
    dkimPass: dkimPass && !dkimFailed,
    dmarcPass: dmarcPass && !dmarcFailed,
    present: true,
    authservMatched: true,
  };
}

/**
 * Normalizes inbound email webhooks from:
 *  - Normalized JSON (`{ from, to, subject, body, rawHeaders }`)
 *  - Postmark (`From`, `To`, `Subject`, `TextBody`, `HtmlBody`, `Headers`, `MessageID`)
 *  - Mailgun (`sender`/`from`, `recipient`, `subject`, `body-plain`, `message-headers`)
 *  - Resend (`{ type, data: { from, to, subject, text, html, headers, message_id } }`)
 *
 * Security invariant (F-12):
 *  NEVER fall back to client-asserted `dkimPass` / `dmarcPass` JSON booleans.
 *  DKIM/DMARC status is derived strictly from `Authentication-Results`.
 */
export function createWebhookEmailIngressAdapter(authservId?: string): EmailIngressAdapter<unknown> {
  return {
    name: "http-webhook",
    async normalize(raw: unknown): Promise<NormalizedInboundEmail> {
      if (!isRecord(raw)) {
        throw new Error("Webhook payload must be a JSON object.");
      }

      // Unwrap Resend `{ data: { ... } }` envelope if present.
      const src = isRecord(raw.data) ? raw.data : raw;

      const fromRaw = src.from ?? src.From ?? src.sender ?? src.FromFull;
      const from =
        typeof fromRaw === "string"
          ? fromRaw.trim()
          : isRecord(fromRaw) && typeof fromRaw.Email === "string"
            ? fromRaw.Email.trim()
            : "";

      const toRaw = src.to ?? src.To ?? src.recipient ?? src.OriginalRecipient;
      const to = Array.isArray(toRaw)
        ? String(toRaw[0] ?? "").trim()
        : typeof toRaw === "string"
          ? toRaw.trim()
          : "";

      if (!from || !to) {
        throw new Error("Inbound webhook payload must include 'from' and 'to' email addresses.");
      }

      const subjectRaw = src.subject ?? src.Subject;
      const subject = typeof subjectRaw === "string" ? subjectRaw : null;

      const bodyRaw =
        src.body ?? src.TextBody ?? src.text ?? src["body-plain"] ?? "";
      const body = typeof bodyRaw === "string" ? bodyRaw : "";

      const htmlRaw = src.htmlBody ?? src.HtmlBody ?? src.html ?? src["body-html"];
      const htmlBody = typeof htmlRaw === "string" ? htmlRaw : null;

      const rawHeaders = parseHeadersToMap(
        src.rawHeaders ?? src.headers ?? src.Headers ?? src["message-headers"]
      );
      const untrustedStampHints = extractUntrustedHints(rawHeaders);

      // F-12: Strictly derive DKIM/DMARC from Authentication-Results header.
      // Missing header fails closed (false/false); client booleans are ignored.
      const authHeaderParsed = parseAuthHeader(rawHeaders["authentication-results"], authservId);
      const dkimPass = authHeaderParsed.dkimPass;
      const dmarcPass = authHeaderParsed.dmarcPass;

      const messageIdRaw = src.messageId ?? src.MessageID ?? src.message_id ?? rawHeaders["message-id"];
      const inReplyToRaw = src.inReplyTo ?? src.InReplyTo ?? rawHeaders["in-reply-to"];
      const referencesRaw = src.references ?? rawHeaders["references"];

      return {
        from,
        to,
        subject,
        body,
        htmlBody,
        rawHeaders,
        dkimPass,
        dmarcPass,
        messageId: typeof messageIdRaw === "string" ? messageIdRaw : null,
        inReplyTo: typeof inReplyToRaw === "string" ? inReplyToRaw : null,
        references: typeof referencesRaw === "string" ? referencesRaw : null,
        untrustedStampHints,
      };
    },
  };
}

export const webhookEmailIngressAdapter: EmailIngressAdapter<unknown> =
  createWebhookEmailIngressAdapter();
