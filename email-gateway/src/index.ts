import { DurableObject } from "cloudflare:workers";
import PostalMime, { type Attachment } from "postal-mime";

export interface Env {
  QUARANTINE_DO: DurableObjectNamespace<QuarantineDO>;
  QUARANTINE_TTL_HOURS?: string;
  DEFAULT_NETWORK?: string;
  DEFAULT_PRICE_USDC?: string;
}

export interface EmailAuthResults {
  dkim_pass: boolean;
  dmarc_pass: boolean;
  raw_headers: string[];
}

export interface QuarantineAttachmentSummary {
  filename: string | null;
  mime_type: string;
  disposition: string | null;
  size_bytes: number;
  content_base64: string;
}

export interface QuarantineEntryInput {
  envelope_id: string;
  mail_from: string;
  rcpt_to: string;
  message_id: string | null;
  subject: string | null;
  from_address: string | null;
  to_addresses: string[];
  text_body: string | null;
  html_body: string | null;
  auth_results: EmailAuthResults;
  untrusted_stamp_hints: Record<string, string>;
  attachments: QuarantineAttachmentSummary[];
  ttl_ms: number;
}

export interface QuarantineRecord {
  envelope_id: string;
  mail_from: string;
  rcpt_to: string;
  message_id: string | null;
  subject: string | null;
  from_address: string | null;
  to_addresses: string[];
  text_body: string | null;
  html_body: string | null;
  dkim_pass: boolean;
  dmarc_pass: boolean;
  auth_results: EmailAuthResults;
  untrusted_stamp_hints: Record<string, string>;
  trust_level: "untrusted_external";
  payment_status: "UNPAID_QUARANTINED";
  received_at: number;
  expires_at: number;
  attachments: QuarantineAttachmentSummary[];
}

interface QuarantineEntryRow {
  [key: string]: SqlStorageValue;
  envelope_id: string;
  mail_from: string;
  rcpt_to: string;
  message_id: string | null;
  subject: string | null;
  from_address: string | null;
  to_addresses_json: string;
  text_body: string | null;
  html_body: string | null;
  dkim_pass: number;
  dmarc_pass: number;
  auth_results_json: string;
  untrusted_stamp_hints_json: string;
  trust_level: "untrusted_external";
  payment_status: "UNPAID_QUARANTINED";
  received_at: number;
  expires_at: number;
}

interface QuarantineAttachmentRow {
  [key: string]: SqlStorageValue;
  filename: string | null;
  mime_type: string;
  disposition: string | null;
  size_bytes: number;
  content_base64: string;
}

const DEFAULT_TTL_HOURS = 48;
const MAX_RAW_EMAIL_BYTES = 10 * 1024 * 1024; // 10 MiB safety cap
const TEXT_ENCODER = new TextEncoder();

// ---------------------------------------------------------------------------
// Pure Web Standard Helpers (no Node APIs)
// ---------------------------------------------------------------------------

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function attachmentToBytes(content: Attachment["content"]): Uint8Array {
  if (typeof content === "string") {
    return TEXT_ENCODER.encode(content);
  }
  if (content instanceof ArrayBuffer) {
    return new Uint8Array(content);
  }
  return new Uint8Array(content.buffer, content.byteOffset, content.byteLength);
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = TEXT_ENCODER.encode(input);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy.buffer);
  return bytesToHex(new Uint8Array(digest));
}

async function readStreamWithLimit(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number
): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error(`Inbound email exceeds maximum size of ${maxBytes} bytes.`);
    }
    chunks.push(value);
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/**
 * Parses `Authentication-Results` headers strictly for `dkim=pass` and `dmarc=pass`.
 * Never inspects or trusts `X-STAMP-*` headers.
 */
export function parseAuthenticationResults(
  headers: Array<{ key: string; value: string }>
): EmailAuthResults {
  const rawHeaders = headers
    .filter((h) => h.key.toLowerCase() === "authentication-results")
    .map((h) => h.value.trim())
    .filter((v) => v.length > 0);

  let dkimPass = false;
  let dmarcPass = false;

  for (const headerVal of rawHeaders) {
    if (/\bdkim\s*=\s*pass\b/i.test(headerVal)) {
      dkimPass = true;
    }
    if (/\bdmarc\s*=\s*pass\b/i.test(headerVal)) {
      dmarcPass = true;
    }
  }

  return {
    dkim_pass: dkimPass,
    dmarc_pass: dmarcPass,
    raw_headers: rawHeaders,
  };
}

/**
 * Collects all `X-STAMP-*` headers into an explicitly untrusted hint map.
 * These values MUST NEVER bypass payment, ownership, or DKIM/DMARC checks.
 */
export function extractUntrustedStampHints(
  headers: Array<{ key: string; value: string }>
): Record<string, string> {
  const hints: Record<string, string> = {};
  for (const header of headers) {
    const keyLower = header.key.toLowerCase();
    if (keyLower.startsWith("x-stamp-")) {
      hints[keyLower] = header.value.trim();
    }
  }
  return hints;
}

function resolveTtlMs(env: Env): number {
  const hours = Number(env.QUARANTINE_TTL_HOURS ?? DEFAULT_TTL_HOURS);
  const safeHours = Number.isFinite(hours) && hours > 0 ? hours : DEFAULT_TTL_HOURS;
  return Math.floor(safeHours * 60 * 60 * 1000);
}

// ---------------------------------------------------------------------------
// Durable Object: QuarantineDO (keyed strictly by quarantine:{envelope_id})
// Isolated from InboxDO with a 48-hour alarm/TTL auto-purge.
// ---------------------------------------------------------------------------

export class QuarantineDO extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS quarantine_entries (
          envelope_id TEXT PRIMARY KEY,
          mail_from TEXT NOT NULL,
          rcpt_to TEXT NOT NULL,
          message_id TEXT,
          subject TEXT,
          from_address TEXT,
          to_addresses_json TEXT NOT NULL,
          text_body TEXT,
          html_body TEXT,
          dkim_pass INTEGER NOT NULL,
          dmarc_pass INTEGER NOT NULL,
          auth_results_json TEXT NOT NULL,
          untrusted_stamp_hints_json TEXT NOT NULL,
          trust_level TEXT NOT NULL CHECK (trust_level = 'untrusted_external'),
          payment_status TEXT NOT NULL CHECK (payment_status = 'UNPAID_QUARANTINED'),
          received_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS quarantine_attachments (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          envelope_id TEXT NOT NULL,
          filename TEXT,
          mime_type TEXT NOT NULL,
          disposition TEXT,
          size_bytes INTEGER NOT NULL,
          content_base64 TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_quarantine_attachments_envelope
          ON quarantine_attachments (envelope_id);
      `);
    });
  }

  async storeQuarantinedEmail(
    input: QuarantineEntryInput
  ): Promise<{ stored: boolean; expires_at: number }> {
    const now = Date.now();
    const expiresAt = now + input.ttl_ms;

    const stored = this.ctx.storage.transactionSync(() => {
      const inserted = this.ctx.storage.sql
        .exec<{ envelope_id: string }>(
          `INSERT OR IGNORE INTO quarantine_entries (
            envelope_id, mail_from, rcpt_to, message_id, subject, from_address,
            to_addresses_json, text_body, html_body, dkim_pass, dmarc_pass,
            auth_results_json, untrusted_stamp_hints_json, trust_level,
            payment_status, received_at, expires_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'untrusted_external', 'UNPAID_QUARANTINED', ?, ?)
          RETURNING envelope_id`,
          input.envelope_id,
          input.mail_from,
          input.rcpt_to,
          input.message_id,
          input.subject,
          input.from_address,
          JSON.stringify(input.to_addresses),
          input.text_body,
          input.html_body,
          input.auth_results.dkim_pass ? 1 : 0,
          input.auth_results.dmarc_pass ? 1 : 0,
          JSON.stringify(input.auth_results),
          JSON.stringify(input.untrusted_stamp_hints),
          now,
          expiresAt
        )
        .toArray();

      if (inserted.length === 1) {
        for (const att of input.attachments) {
          this.ctx.storage.sql.exec(
            `INSERT INTO quarantine_attachments (
              envelope_id, filename, mime_type, disposition, size_bytes, content_base64
            ) VALUES (?, ?, ?, ?, ?, ?)`,
            input.envelope_id,
            att.filename,
            att.mime_type,
            att.disposition,
            att.size_bytes,
            att.content_base64
          );
        }
        return true;
      }
      return false;
    });

    if (stored) {
      await this.ctx.storage.setAlarm(expiresAt);
    }

    return { stored, expires_at: expiresAt };
  }

  getQuarantineRecord(envelopeId: string): QuarantineRecord | null {
    const rows = this.ctx.storage.sql
      .exec<QuarantineEntryRow>(
        `SELECT * FROM quarantine_entries WHERE envelope_id = ?`,
        envelopeId
      )
      .toArray();

    if (rows.length === 0) {
      return null;
    }

    const row = rows[0];
    if (Date.now() >= row.expires_at) {
      this.purgeSync(envelopeId);
      return null;
    }

    const attachmentRows = this.ctx.storage.sql
      .exec<QuarantineAttachmentRow>(
        `SELECT filename, mime_type, disposition, size_bytes, content_base64
         FROM quarantine_attachments
         WHERE envelope_id = ?`,
        envelopeId
      )
      .toArray();

    return {
      envelope_id: row.envelope_id,
      mail_from: row.mail_from,
      rcpt_to: row.rcpt_to,
      message_id: row.message_id,
      subject: row.subject,
      from_address: row.from_address,
      to_addresses: JSON.parse(row.to_addresses_json) as string[],
      text_body: row.text_body,
      html_body: row.html_body,
      dkim_pass: row.dkim_pass === 1,
      dmarc_pass: row.dmarc_pass === 1,
      auth_results: JSON.parse(row.auth_results_json) as EmailAuthResults,
      untrusted_stamp_hints: JSON.parse(row.untrusted_stamp_hints_json) as Record<
        string,
        string
      >,
      trust_level: "untrusted_external",
      payment_status: "UNPAID_QUARANTINED",
      received_at: row.received_at,
      expires_at: row.expires_at,
      attachments: attachmentRows.map((a) => ({
        filename: a.filename,
        mime_type: a.mime_type,
        disposition: a.disposition,
        size_bytes: a.size_bytes,
        content_base64: a.content_base64,
      })),
    };
  }

  async purgeQuarantineRecord(envelopeId: string): Promise<{ deleted: boolean }> {
    const deleted = this.purgeSync(envelopeId);
    await this.ctx.storage.deleteAlarm();
    return { deleted };
  }

  async alarm(): Promise<void> {
    const deletedCount = this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec(`DELETE FROM quarantine_attachments`);
      const removed = this.ctx.storage.sql
        .exec<{ envelope_id: string }>(
          `DELETE FROM quarantine_entries RETURNING envelope_id`
        )
        .toArray();
      return removed.length;
    });

    console.log(
      JSON.stringify({
        event: "quarantine_expired_purged",
        deleted_entries: deletedCount,
      })
    );
  }

  private purgeSync(envelopeId: string): boolean {
    return this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec(
        `DELETE FROM quarantine_attachments WHERE envelope_id = ?`,
        envelopeId
      );
      const removed = this.ctx.storage.sql
        .exec<{ envelope_id: string }>(
          `DELETE FROM quarantine_entries WHERE envelope_id = ? RETURNING envelope_id`,
          envelopeId
        )
        .toArray();
      return removed.length > 0;
    });
  }
}

// ---------------------------------------------------------------------------
// Helpers & Worker Entrypoints (email + fetch)
// ---------------------------------------------------------------------------

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

async function handleInboundEmail(
  message: ForwardableEmailMessage,
  env: Env
): Promise<string> {
  const rawBytes = await readStreamWithLimit(message.raw, MAX_RAW_EMAIL_BYTES);
  const parsed = await PostalMime.parse(rawBytes);

  const authHeaders: Array<{ key: string; value: string }> = [...parsed.headers];
  const envelopeAuthHeader = message.headers.get("authentication-results");
  if (
    envelopeAuthHeader &&
    !authHeaders.some(
      (h) =>
        h.key.toLowerCase() === "authentication-results" &&
        h.value.trim() === envelopeAuthHeader.trim()
    )
  ) {
    authHeaders.push({
      key: "authentication-results",
      value: envelopeAuthHeader,
    });
  }

  // Merge any X-STAMP-* headers present on message.headers as untrusted hints.
  const untrustedHints = extractUntrustedStampHints(authHeaders);
  message.headers.forEach((value, key) => {
    const keyLower = key.toLowerCase();
    if (keyLower.startsWith("x-stamp-") && !(keyLower in untrustedHints)) {
      untrustedHints[keyLower] = value.trim();
    }
  });

  const authResults = parseAuthenticationResults(authHeaders);
  const ttlMs = resolveTtlMs(env);
  const uniqueSuffix = crypto.randomUUID();
  const envelopeId = await sha256Hex(
    `${message.from}|${message.to}|${parsed.messageId ?? ""}|${uniqueSuffix}`
  );

  const attachments: QuarantineAttachmentSummary[] = parsed.attachments.map(
    (att) => {
      const bytes = attachmentToBytes(att.content);
      return {
        filename: att.filename ?? null,
        mime_type: att.mimeType,
        disposition: att.disposition ?? null,
        size_bytes: bytes.byteLength,
        content_base64: bytesToBase64(bytes),
      };
    }
  );

  const fromAddress = parsed.from?.address ?? message.from;
  const toAddresses = (parsed.to ?? [])
    .map((addr) => addr.address)
    .filter((a): a is string => typeof a === "string" && a.length > 0);

  const stub = env.QUARANTINE_DO.getByName(`quarantine:${envelopeId}`);
  const result = await stub.storeQuarantinedEmail({
    envelope_id: envelopeId,
    mail_from: message.from,
    rcpt_to: message.to,
    message_id: parsed.messageId ?? null,
    subject: parsed.subject ?? null,
    from_address: fromAddress,
    to_addresses: toAddresses.length > 0 ? toAddresses : [message.to],
    text_body: parsed.text ?? null,
    html_body: parsed.html ?? null,
    auth_results: authResults,
    untrusted_stamp_hints: untrustedHints,
    attachments,
    ttl_ms: ttlMs,
  });

  console.log(
    JSON.stringify({
      event: "email_quarantined",
      envelope_id: envelopeId,
      rcpt_to: message.to,
      dkim_pass: authResults.dkim_pass,
      dmarc_pass: authResults.dmarc_pass,
      attachment_count: attachments.length,
      untrusted_hint_count: Object.keys(untrustedHints).length,
      expires_at: result.expires_at,
    })
  );

  return envelopeId;
}

export default {
  async email(
    message: ForwardableEmailMessage,
    env: Env,
    _ctx: ExecutionContext
  ): Promise<void> {
    try {
      await handleInboundEmail(message, env);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      console.error(
        JSON.stringify({
          event: "email_quarantine_failed",
          from: message.from,
          to: message.to,
          error: reason,
        })
      );
      message.setReject(`STAMP quarantine rejected message: ${reason}`);
    }
  },

  async fetch(
    request: Request,
    env: Env,
    _ctx: ExecutionContext
  ): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    if (request.method === "GET" && pathname === "/health") {
      return jsonResponse({
        ok: true,
        service: "stamp-email-gateway",
        quarantine_ttl_hours: Number(env.QUARANTINE_TTL_HOURS ?? DEFAULT_TTL_HOURS),
        isolated_from_inbox_do: true,
      });
    }

    if (pathname.startsWith("/v1/quarantine/")) {
      const envelopeId = decodeURIComponent(
        pathname.slice("/v1/quarantine/".length)
      );
      if (!/^[0-9a-f]{64}$/.test(envelopeId)) {
        return jsonResponse(
          { error: "invalid_envelope_id", message: "Expected 64-char hex SHA-256 envelope_id." },
          400
        );
      }

      const stub = env.QUARANTINE_DO.getByName(`quarantine:${envelopeId}`);

      if (request.method === "GET") {
        const record = await stub.getQuarantineRecord(envelopeId);
        if (!record) {
          return jsonResponse(
            { error: "not_found", message: "Quarantine record not found or expired." },
            404
          );
        }
        return jsonResponse({ ok: true, record });
      }

      if (request.method === "DELETE") {
        const res = await stub.purgeQuarantineRecord(envelopeId);
        return jsonResponse({ ok: true, deleted: res.deleted });
      }
    }

    return jsonResponse(
      { error: "not_found", message: `No route for ${request.method} ${pathname}` },
      404
    );
  },
} satisfies ExportedHandler<Env>;
