import { EmailMessage } from "cloudflare:email";
import { DurableObject } from "cloudflare:workers";
import PostalMime, { type Attachment } from "postal-mime";
import type { Address, Hex } from "viem";
import {
  buildEip3009Domain,
  checkAuthorizationStateOnChain,
  getUsdcContractForNetwork,
  parseEip3009Signature,
  verifyTransferWithAuthorizationSignature,
} from "../../relay/src/eip3009";
import { renderCheckoutHtml } from "./checkout";

export interface Env {
  QUARANTINE_DO: DurableObjectNamespace<QuarantineDO>;
  RELAY_SERVICE?: Fetcher;
  RELAY_URL?: string;
  QUARANTINE_TTL_HOURS?: string;
  DEFAULT_NETWORK?: string;
  DEFAULT_PRICE_USDC?: string;
  PAY_DOMAIN?: string;
  ALCHEMY_RPC_URL?: string;
  BASE_SEPOLIA_USDC_CONTRACT?: string;
  RELAY_PAY_TO_ADDRESS?: string;
  ALLOWLIST_SENDERS?: string;
  ALLOWLIST_JSON?: string;
  GATEWAY_SIG_PUBKEY?: string;
  PRIVY_APP_ID?: string;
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

export interface SynthesizedStampEnvelope {
  version: "1.0";
  type: "external_dm";
  sender_id: string;
  recipient_handle: string;
  thread_id: string;
  in_reply_to: string | null;
  references_first: string | null;
  message_id: string | null;
  timestamp: string;
  action_ref: string;
  payload_hash: string;
  sig_alg: "ed25519";
  enc_alg: "x25519-aes256gcm";
  sender_pubkey: string;
  signature: string;
  ciphertext: string;
  nonce: string;
  is_same_owner: false;
  trust_level: "untrusted_external";
  metadata: {
    content_type: string;
    payload_kind: "message";
    compression: "none";
    size_bytes: number;
  };
}

export interface QuarantineEntryInput {
  envelope_id: string;
  mail_from: string;
  rcpt_to: string;
  message_id: string | null;
  in_reply_to: string | null;
  references_first: string | null;
  thread_id: string;
  subject: string | null;
  from_address: string | null;
  to_addresses: string[];
  text_body: string | null;
  html_body: string | null;
  stamp_envelope_json: string;
  has_embedded_stamp_envelope: boolean;
  auth_results: EmailAuthResults;
  untrusted_stamp_hints: Record<string, string>;
  attachments: QuarantineAttachmentSummary[];
  ttl_ms: number;
}

export type QuarantineStatus = "UNPAID_QUARANTINED" | "SETTLED";

export interface QuarantineRecord {
  envelope_id: string;
  mail_from: string;
  rcpt_to: string;
  message_id: string | null;
  in_reply_to: string | null;
  references_first: string | null;
  thread_id: string;
  subject: string | null;
  from_address: string | null;
  to_addresses: string[];
  text_body: string | null;
  html_body: string | null;
  stamp_envelope_json: string;
  has_embedded_stamp_envelope: boolean;
  dkim_pass: boolean;
  dmarc_pass: boolean;
  auth_results: EmailAuthResults;
  untrusted_stamp_hints: Record<string, string>;
  trust_level: "untrusted_external";
  payment_status: QuarantineStatus;
  settlement_tx_hash: string | null;
  received_at: number;
  expires_at: number;
  settled_at: number | null;
  attachments: QuarantineAttachmentSummary[];
}

interface QuarantineEntryRow {
  [key: string]: SqlStorageValue;
  envelope_id: string;
  mail_from: string;
  rcpt_to: string;
  message_id: string | null;
  in_reply_to: string | null;
  references_first: string | null;
  thread_id: string;
  subject: string | null;
  from_address: string | null;
  to_addresses_json: string;
  text_body: string | null;
  html_body: string | null;
  stamp_envelope_json: string;
  has_embedded_stamp_envelope: number;
  dkim_pass: number;
  dmarc_pass: number;
  auth_results_json: string;
  untrusted_stamp_hints_json: string;
  trust_level: "untrusted_external";
  payment_status: QuarantineStatus;
  settlement_tx_hash: string | null;
  received_at: number;
  expires_at: number;
  settled_at: number | null;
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
const DEFAULT_RELAY_URL = "https://stamp-relay.paulthepundit.workers.dev";
const DEFAULT_PAY_DOMAIN = "stamp.local";
const MAX_RAW_EMAIL_BYTES = 10 * 1024 * 1024; // 10 MiB safety cap
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const SUPPORTED_NETWORKS = new Set(["eip155:84532", "eip155:8453"]);
const EVM_ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/;
const BYTES32_HEX_PATTERN = /^0x[0-9a-fA-F]{64}$/;
const UINT_STRING_PATTERN = /^[0-9]+$/;

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();

// ---------------------------------------------------------------------------
// Pure Web Standard Helpers (zero Node APIs)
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

function base64ToBytes(b64: string): Uint8Array {
  const normalized = b64.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function encodeJsonBase64(value: unknown): string {
  return bytesToBase64(TEXT_ENCODER.encode(JSON.stringify(value)));
}

function decodeJsonBase64<T>(b64: string): T {
  return JSON.parse(TEXT_DECODER.decode(base64ToBytes(b64))) as T;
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

async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const bytes = typeof input === "string" ? TEXT_ENCODER.encode(input) : input;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy.buffer);
  return bytesToHex(new Uint8Array(digest));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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

function getHeaderValue(
  headers: Array<{ key: string; value: string }>,
  name: string
): string | null {
  const target = name.toLowerCase();
  const hit = headers.find((h) => h.key.toLowerCase() === target);
  return hit?.value ? hit.value.trim() : null;
}

function parseReferencesFirst(rawReferences: string | null): string | null {
  if (!rawReferences) return null;
  const tokens = rawReferences
    .trim()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
  return tokens.length > 0 ? tokens[0] : null;
}

function normalizeHandleFromEmail(address: string): string {
  return address
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._@-]/g, "_");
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

/**
 * Checks whether `sender` is allowlisted for `recipient` via either `ALLOWLIST_SENDERS`
 * (comma-separated emails or `@domain` entries) or `ALLOWLIST_JSON` (`{ rcpt: [senders...] }`).
 */
export function isSenderAllowlisted(
  sender: string,
  recipient: string,
  env: Env
): boolean {
  const senderLower = sender.trim().toLowerCase();
  const recipientLower = recipient.trim().toLowerCase();
  const senderDomain = senderLower.includes("@")
    ? `@${senderLower.split("@")[1]}`
    : "";

  const matches = (entry: string): boolean => {
    const normalized = entry.trim().toLowerCase();
    if (!normalized) return false;
    if (normalized === "*") return false; // Never allow wildcard bypass
    if (normalized.startsWith("@")) {
      return senderDomain === normalized;
    }
    return senderLower === normalized;
  };

  if (env.ALLOWLIST_SENDERS) {
    const entries = env.ALLOWLIST_SENDERS.split(",");
    if (entries.some(matches)) return true;
  }

  if (env.ALLOWLIST_JSON) {
    try {
      const map = JSON.parse(env.ALLOWLIST_JSON) as Record<string, string[]>;
      const list = map[recipientLower] ?? map["default"];
      if (Array.isArray(list) && list.some(matches)) {
        return true;
      }
    } catch {
      // Malformed allowlist fails closed.
    }
  }

  return false;
}

/**
 * Deterministically maps `References[0]`, `In-Reply-To`, and `Message-ID` into
 * `thread_id` and `in_reply_to`.
 */
export async function deriveEmailThreadIds(params: {
  messageId: string | null;
  inReplyTo: string | null;
  referencesHeader: string | null;
  mailFrom: string;
  rcptTo: string;
}): Promise<{
  thread_id: string;
  in_reply_to: string | null;
  references_first: string | null;
}> {
  const referencesFirst = parseReferencesFirst(params.referencesHeader);
  const inReplyTo = params.inReplyTo?.trim() || null;
  const messageId = params.messageId?.trim() || null;
  const anchor =
    referencesFirst ?? inReplyTo ?? messageId ?? `${params.mailFrom}|${params.rcptTo}`;
  const threadHash = await sha256Hex(anchor.toLowerCase());
  return {
    thread_id: `email_${threadHash.slice(0, 32)}`,
    in_reply_to: inReplyTo,
    references_first: referencesFirst,
  };
}

/**
 * Extracts an optional `application/stamp-envelope+json` MIME part if attached/embedded.
 */
function extractEmbeddedStampEnvelope(
  attachments: Attachment[]
): Record<string, unknown> | null {
  for (const att of attachments) {
    if (att.mimeType.toLowerCase().includes("application/stamp-envelope+json")) {
      try {
        const bytes = attachmentToBytes(att.content);
        const parsed = JSON.parse(TEXT_DECODER.decode(bytes)) as unknown;
        if (isRecord(parsed)) {
          return parsed;
        }
      } catch {
        return null;
      }
    }
  }
  return null;
}

/**
 * Synthesizes a minimal STAMP v1.0 envelope from parsed SMTP content when no
 * `application/stamp-envelope+json` part is provided.
 */
export async function synthesizeStampEnvelope(params: {
  mailFrom: string;
  rcptTo: string;
  messageId: string | null;
  inReplyTo: string | null;
  referencesFirst: string | null;
  threadId: string;
  subject: string | null;
  textBody: string | null;
  htmlBody: string | null;
  env: Env;
}): Promise<SynthesizedStampEnvelope> {
  const recipientHandle = normalizeHandleFromEmail(params.rcptTo);
  const senderId = `smtp:${params.mailFrom.trim().toLowerCase()}`;
  const normalizedPayload = JSON.stringify({
    subject: params.subject ?? "",
    text: params.textBody ?? "",
    html: params.htmlBody ?? "",
    message_id: params.messageId,
    in_reply_to: params.inReplyTo,
    references_first: params.referencesFirst,
  });
  const payloadBytes = TEXT_ENCODER.encode(normalizedPayload);
  const payloadHash = await sha256Hex(payloadBytes);
  const actionRef = await sha256Hex(
    `${senderId}${recipientHandle}${payloadHash}${params.threadId}`
  );
  const nonceBytes = crypto.getRandomValues(new Uint8Array(12));

  return {
    version: "1.0",
    type: "external_dm",
    sender_id: senderId,
    recipient_handle: recipientHandle,
    thread_id: params.threadId,
    in_reply_to: params.inReplyTo,
    references_first: params.referencesFirst,
    message_id: params.messageId,
    timestamp: new Date().toISOString(),
    action_ref: actionRef,
    payload_hash: payloadHash,
    sig_alg: "ed25519",
    enc_alg: "x25519-aes256gcm",
    sender_pubkey: params.env.GATEWAY_SIG_PUBKEY || "00".repeat(32),
    signature: "00".repeat(64),
    ciphertext: bytesToBase64(payloadBytes),
    nonce: bytesToBase64(nonceBytes),
    is_same_owner: false,
    trust_level: "untrusted_external",
    metadata: {
      content_type: "application/json",
      payload_kind: "message",
      compression: "none",
      size_bytes: payloadBytes.byteLength,
    },
  };
}

function resolveTtlMs(env: Env): number {
  const hours = Number(env.QUARANTINE_TTL_HOURS ?? DEFAULT_TTL_HOURS);
  const safeHours = Number.isFinite(hours) && hours > 0 ? hours : DEFAULT_TTL_HOURS;
  return Math.floor(safeHours * 60 * 60 * 1000);
}

function buildPayUrl(envelopeId: string, env: Env): string {
  const domain = (env.PAY_DOMAIN || DEFAULT_PAY_DOMAIN).replace(/^https?:\/\//, "").replace(/\/$/, "");
  return `https://pay.${domain}/pay/${envelopeId}`;
}

function buildPaymentRequiredChallenge(
  envelopeId: string,
  env: Env,
  resourceUrl: string
): {
  headerBase64: string;
  challenge: Record<string, unknown>;
} {
  const network = env.DEFAULT_NETWORK || "eip155:84532";
  const amount = env.DEFAULT_PRICE_USDC || "50000";
  const asset = getUsdcContractForNetwork(
    network,
    network === "eip155:84532" ? env.BASE_SEPOLIA_USDC_CONTRACT : undefined
  );
  const payTo = env.RELAY_PAY_TO_ADDRESS || ZERO_ADDRESS;

  const challenge = {
    x402Version: 2,
    error: "PAYMENT_REQUIRED",
    resource: {
      url: resourceUrl,
      description: `STAMP email-gateway release fee for envelope ${envelopeId}`,
      mimeType: "application/json",
    },
    accepts: [
      {
        scheme: "exact",
        network,
        amount,
        asset,
        payTo,
        maxTimeoutSeconds: 300,
        extra: { name: "USDC", version: "2" },
      },
    ],
  };

  return { headerBase64: encodeJsonBase64(challenge), challenge };
}

function buildHoldAndChallengeReplyRaw(params: {
  from: string;
  to: string;
  originalSubject: string | null;
  originalMessageId: string | null;
  payUrl: string;
  priceUsdc: string;
  network: string;
}): string {
  const subject = params.originalSubject
    ? params.originalSubject.toLowerCase().startsWith("re:")
      ? params.originalSubject
      : `Re: ${params.originalSubject}`
    : "Re: STAMP Payment Required to Deliver Your Email";
  const amountDollars = (Number(params.priceUsdc) / 1_000_000).toFixed(2);
  const headers = [
    `From: ${params.from}`,
    `To: ${params.to}`,
    `Subject: ${subject}`,
    ...(params.originalMessageId
      ? [`In-Reply-To: ${params.originalMessageId}`, `References: ${params.originalMessageId}`]
      : []),
    `Auto-Submitted: auto-replied`,
    `MIME-Version: 1.0`,
    `Content-Type: text/plain; charset="utf-8"`,
  ];
  const body = [
    `Your message is held in STAMP Quarantine for 48 hours pending spam-bond payment.`,
    ``,
    `1-click checkout link (${amountDollars} USDC on ${params.network}):`,
    params.payUrl,
    ``,
    `If unpaid after 48 hours, your message is automatically purged.`,
  ].join("\r\n");

  return `${headers.join("\r\n")}\r\n\r\n${body}\r\n`;
}

async function forwardToRelay(
  env: Env,
  stampEnvelope: Record<string, unknown>,
  paymentSignatureHeader?: string
): Promise<Response> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (paymentSignatureHeader) {
    headers["PAYMENT-SIGNATURE"] = paymentSignatureHeader;
  }

  const init: RequestInit = {
    method: "POST",
    headers,
    body: JSON.stringify(stampEnvelope),
  };

  if (env.RELAY_SERVICE) {
    return env.RELAY_SERVICE.fetch("https://stamp-relay/v1/send", init);
  }

  const baseUrl = (env.RELAY_URL || DEFAULT_RELAY_URL).replace(/\/$/, "");
  return fetch(`${baseUrl}/v1/send`, init);
}

// ---------------------------------------------------------------------------
// Durable Object: QuarantineDO (keyed strictly by quarantine:{envelope_id})
// Holds unpaid inbound SMTP emails for 48 hours via DO Alarm before auto-purge.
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
          in_reply_to TEXT,
          references_first TEXT,
          thread_id TEXT NOT NULL,
          subject TEXT,
          from_address TEXT,
          to_addresses_json TEXT NOT NULL,
          text_body TEXT,
          html_body TEXT,
          stamp_envelope_json TEXT NOT NULL,
          has_embedded_stamp_envelope INTEGER NOT NULL,
          dkim_pass INTEGER NOT NULL,
          dmarc_pass INTEGER NOT NULL,
          auth_results_json TEXT NOT NULL,
          untrusted_stamp_hints_json TEXT NOT NULL,
          trust_level TEXT NOT NULL CHECK (trust_level = 'untrusted_external'),
          payment_status TEXT NOT NULL CHECK (payment_status IN ('UNPAID_QUARANTINED', 'SETTLED')),
          settlement_tx_hash TEXT,
          received_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL,
          settled_at INTEGER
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
            envelope_id, mail_from, rcpt_to, message_id, in_reply_to, references_first,
            thread_id, subject, from_address, to_addresses_json, text_body, html_body,
            stamp_envelope_json, has_embedded_stamp_envelope, dkim_pass, dmarc_pass,
            auth_results_json, untrusted_stamp_hints_json, trust_level, payment_status,
            settlement_tx_hash, received_at, expires_at, settled_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'untrusted_external', 'UNPAID_QUARANTINED', NULL, ?, ?, NULL)
          RETURNING envelope_id`,
          input.envelope_id,
          input.mail_from,
          input.rcpt_to,
          input.message_id,
          input.in_reply_to,
          input.references_first,
          input.thread_id,
          input.subject,
          input.from_address,
          JSON.stringify(input.to_addresses),
          input.text_body,
          input.html_body,
          input.stamp_envelope_json,
          input.has_embedded_stamp_envelope ? 1 : 0,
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

    if (rows.length === 0) return null;

    const row = rows[0];
    if (row.payment_status === "UNPAID_QUARANTINED" && Date.now() >= row.expires_at) {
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
      in_reply_to: row.in_reply_to,
      references_first: row.references_first,
      thread_id: row.thread_id,
      subject: row.subject,
      from_address: row.from_address,
      to_addresses: JSON.parse(row.to_addresses_json) as string[],
      text_body: row.text_body,
      html_body: row.html_body,
      stamp_envelope_json: row.stamp_envelope_json,
      has_embedded_stamp_envelope: row.has_embedded_stamp_envelope === 1,
      dkim_pass: row.dkim_pass === 1,
      dmarc_pass: row.dmarc_pass === 1,
      auth_results: JSON.parse(row.auth_results_json) as EmailAuthResults,
      untrusted_stamp_hints: JSON.parse(row.untrusted_stamp_hints_json) as Record<
        string,
        string
      >,
      trust_level: "untrusted_external",
      payment_status: row.payment_status,
      settlement_tx_hash: row.settlement_tx_hash,
      received_at: row.received_at,
      expires_at: row.expires_at,
      settled_at: row.settled_at,
      attachments: attachmentRows.map((a) => ({
        filename: a.filename,
        mime_type: a.mime_type,
        disposition: a.disposition,
        size_bytes: a.size_bytes,
        content_base64: a.content_base64,
      })),
    };
  }

  async markSettled(
    envelopeId: string,
    txHash: string | null
  ): Promise<{ updated: boolean }> {
    const now = Date.now();
    const updated = this.ctx.storage.transactionSync(() => {
      // Remove hot body/attachments after release to relay InboxDO.
      this.ctx.storage.sql.exec(
        `DELETE FROM quarantine_attachments WHERE envelope_id = ?`,
        envelopeId
      );
      const rows = this.ctx.storage.sql
        .exec<{ envelope_id: string }>(
          `UPDATE quarantine_entries
           SET payment_status = 'SETTLED',
               settlement_tx_hash = ?,
               settled_at = ?,
               text_body = NULL,
               html_body = NULL
           WHERE envelope_id = ? AND payment_status = 'UNPAID_QUARANTINED'
           RETURNING envelope_id`,
          txHash,
          now,
          envelopeId
        )
        .toArray();
      return rows.length === 1;
    });

    if (updated) {
      await this.ctx.storage.deleteAlarm();
    }
    return { updated };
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
          `DELETE FROM quarantine_entries WHERE payment_status = 'UNPAID_QUARANTINED' RETURNING envelope_id`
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
// Route Handlers
// ---------------------------------------------------------------------------

const CORS_HEADERS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
  "access-control-allow-headers": "Content-Type, PAYMENT-SIGNATURE",
  "access-control-expose-headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE",
};

function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders?: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

async function handleInboundEmail(
  message: ForwardableEmailMessage,
  env: Env
): Promise<void> {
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
    authHeaders.push({ key: "authentication-results", value: envelopeAuthHeader });
  }

  // Extract all X-STAMP-* headers strictly as untrusted hints.
  const untrustedHints = extractUntrustedStampHints(authHeaders);
  message.headers.forEach((value, key) => {
    const keyLower = key.toLowerCase();
    if (keyLower.startsWith("x-stamp-") && !(keyLower in untrustedHints)) {
      untrustedHints[keyLower] = value.trim();
    }
  });

  // Strict DKIM/DMARC enforcement from Authentication-Results only.
  const authResults = parseAuthenticationResults(authHeaders);
  if (!authResults.dkim_pass || !authResults.dmarc_pass) {
    console.log(
      JSON.stringify({
        event: "email_rejected_auth",
        from: message.from,
        to: message.to,
        dkim_pass: authResults.dkim_pass,
        dmarc_pass: authResults.dmarc_pass,
      })
    );
    message.setReject(
      `STAMP email-gateway rejected: Authentication-Results must include dkim=pass and dmarc=pass (got dkim=${authResults.dkim_pass}, dmarc=${authResults.dmarc_pass}).`
    );
    return;
  }

  const inReplyTo = getHeaderValue(authHeaders, "in-reply-to");
  const referencesHeader = getHeaderValue(authHeaders, "references");
  const threadInfo = await deriveEmailThreadIds({
    messageId: parsed.messageId ?? null,
    inReplyTo,
    referencesHeader,
    mailFrom: message.from,
    rcptTo: message.to,
  });

  const embeddedEnvelope = extractEmbeddedStampEnvelope(parsed.attachments);
  const stampEnvelope: Record<string, unknown> =
    embeddedEnvelope ??
    ((await synthesizeStampEnvelope({
      mailFrom: message.from,
      rcptTo: message.to,
      messageId: parsed.messageId ?? null,
      inReplyTo: threadInfo.in_reply_to,
      referencesFirst: threadInfo.references_first,
      threadId: threadInfo.thread_id,
      subject: parsed.subject ?? null,
      textBody: parsed.text ?? null,
      htmlBody: parsed.html ?? null,
      env,
    })) as unknown as Record<string, unknown>);

  // Allowlist bypass: skip quarantine and forward directly to relay/.
  if (isSenderAllowlisted(message.from, message.to, env)) {
    const relayResp = await forwardToRelay(env, stampEnvelope);
    console.log(
      JSON.stringify({
        event: "email_allowlisted_forwarded",
        from: message.from,
        to: message.to,
        thread_id: threadInfo.thread_id,
        relay_status: relayResp.status,
        has_embedded_envelope: embeddedEnvelope !== null,
      })
    );
    return;
  }

  // Unpaid non-allowlisted: Hold-and-Challenge inside QuarantineDO (48h TTL alarm).
  const ttlMs = resolveTtlMs(env);
  const envelopeId = await sha256Hex(
    `${message.from}|${message.to}|${parsed.messageId ?? ""}|${crypto.randomUUID()}`
  );

  const attachments: QuarantineAttachmentSummary[] = parsed.attachments.map((att) => {
    const bytes = attachmentToBytes(att.content);
    return {
      filename: att.filename ?? null,
      mime_type: att.mimeType,
      disposition: att.disposition ?? null,
      size_bytes: bytes.byteLength,
      content_base64: bytesToBase64(bytes),
    };
  });

  const fromAddress = parsed.from?.address ?? message.from;
  const toAddresses = (parsed.to ?? [])
    .map((addr) => addr.address)
    .filter((a): a is string => typeof a === "string" && a.length > 0);

  const stub = env.QUARANTINE_DO.getByName(`quarantine:${envelopeId}`);
  const stored = await stub.storeQuarantinedEmail({
    envelope_id: envelopeId,
    mail_from: message.from,
    rcpt_to: message.to,
    message_id: parsed.messageId ?? null,
    in_reply_to: threadInfo.in_reply_to,
    references_first: threadInfo.references_first,
    thread_id: threadInfo.thread_id,
    subject: parsed.subject ?? null,
    from_address: fromAddress,
    to_addresses: toAddresses.length > 0 ? toAddresses : [message.to],
    text_body: parsed.text ?? null,
    html_body: parsed.html ?? null,
    stamp_envelope_json: JSON.stringify(stampEnvelope),
    has_embedded_stamp_envelope: embeddedEnvelope !== null,
    auth_results: authResults,
    untrusted_stamp_hints: untrustedHints,
    attachments,
    ttl_ms: ttlMs,
  });

  const payUrl = buildPayUrl(envelopeId, env);
  const rawReply = buildHoldAndChallengeReplyRaw({
    from: message.to,
    to: message.from,
    originalSubject: parsed.subject ?? null,
    originalMessageId: parsed.messageId ?? null,
    payUrl,
    priceUsdc: env.DEFAULT_PRICE_USDC || "50000",
    network: env.DEFAULT_NETWORK || "eip155:84532",
  });

  await message.reply(new EmailMessage(message.to, message.from, rawReply));

  console.log(
    JSON.stringify({
      event: "email_quarantined_challenge_sent",
      envelope_id: envelopeId,
      rcpt_to: message.to,
      thread_id: threadInfo.thread_id,
      dkim_pass: authResults.dkim_pass,
      dmarc_pass: authResults.dmarc_pass,
      pay_url: payUrl,
      expires_at: stored.expires_at,
    })
  );
}

async function handleGetPay(
  envelopeId: string,
  request: Request,
  env: Env
): Promise<Response> {
  if (!/^[0-9a-f]{64}$/.test(envelopeId)) {
    return jsonResponse({ error: "invalid_envelope_id", message: "Expected 64-char hex envelope_id." }, 400);
  }

  const stub = env.QUARANTINE_DO.getByName(`quarantine:${envelopeId}`);
  const record = await stub.getQuarantineRecord(envelopeId);
  if (!record) {
    return jsonResponse({ error: "not_found", message: "Quarantined email not found or expired." }, 404);
  }

  const wantsHtml = (request.headers.get("accept") ?? "").includes("text/html");
  const network = env.DEFAULT_NETWORK || "eip155:84532";
  const amountAtomic = env.DEFAULT_PRICE_USDC || "50000";
  const asset = getUsdcContractForNetwork(
    network,
    network === "eip155:84532" ? env.BASE_SEPOLIA_USDC_CONTRACT : undefined
  );
  const payTo = env.RELAY_PAY_TO_ADDRESS || ZERO_ADDRESS;
  const cspHeader =
    "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'";

  if (record.payment_status === "SETTLED") {
    if (wantsHtml) {
      return new Response(
        renderCheckoutHtml({
          envelopeId,
          sender: record.from_address ?? record.mail_from,
          subject: record.subject,
          status: "SETTLED",
          amountAtomic,
          network,
          asset,
          payTo,
          dkimPass: record.dkim_pass,
          dmarcPass: record.dmarc_pass,
          expiresAt: record.expires_at,
          settlementTxHash: record.settlement_tx_hash,
          settledAt: record.settled_at,
        }),
        {
          status: 200,
          headers: {
            "content-type": "text/html; charset=utf-8",
            "content-security-policy": cspHeader,
          },
        }
      );
    }

    return jsonResponse({
      ok: true,
      envelope_id: envelopeId,
      status: "SETTLED",
      settlement_tx_hash: record.settlement_tx_hash,
      settled_at: record.settled_at,
    });
  }

  const { headerBase64, challenge } = buildPaymentRequiredChallenge(
    envelopeId,
    env,
    request.url
  );

  if (wantsHtml) {
    return new Response(
      renderCheckoutHtml({
        envelopeId,
        sender: record.from_address ?? record.mail_from,
        subject: record.subject,
        status: "UNPAID_QUARANTINED",
        amountAtomic,
        network,
        asset,
        payTo,
        dkimPass: record.dkim_pass,
        dmarcPass: record.dmarc_pass,
        expiresAt: record.expires_at,
        privyAppId: env.PRIVY_APP_ID,
        settleUrl: new URL(`/pay/${envelopeId}/settle`, request.url).toString(),
      }),
      {
        status: 402,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "content-security-policy": cspHeader,
          "PAYMENT-REQUIRED": headerBase64,
        },
      }
    );
  }

  return jsonResponse(
    {
      ok: false,
      envelope_id: envelopeId,
      status: record.payment_status,
      pay_url: buildPayUrl(envelopeId, env),
      thread_id: record.thread_id,
      dkim_pass: record.dkim_pass,
      dmarc_pass: record.dmarc_pass,
      expires_at: record.expires_at,
      payment_required: challenge,
    },
    402,
    { "PAYMENT-REQUIRED": headerBase64 }
  );
}

async function handleSettlePay(
  envelopeId: string,
  request: Request,
  env: Env
): Promise<Response> {
  if (!/^[0-9a-f]{64}$/.test(envelopeId)) {
    return jsonResponse({ error: "invalid_envelope_id", message: "Expected 64-char hex envelope_id." }, 400);
  }

  const stub = env.QUARANTINE_DO.getByName(`quarantine:${envelopeId}`);
  const record = await stub.getQuarantineRecord(envelopeId);
  if (!record) {
    return jsonResponse({ error: "not_found", message: "Quarantined email not found or expired." }, 404);
  }

  if (record.payment_status === "SETTLED") {
    return jsonResponse({
      ok: true,
      already_settled: true,
      envelope_id: envelopeId,
      settlement_tx_hash: record.settlement_tx_hash,
    });
  }

  let paymentHeader = request.headers.get("PAYMENT-SIGNATURE");
  if (!paymentHeader) {
    try {
      const body = (await request.json()) as { paymentSignature?: string };
      if (typeof body?.paymentSignature === "string") {
        paymentHeader = body.paymentSignature;
      }
    } catch {
      // No JSON body provided.
    }
  }

  if (!paymentHeader) {
    const { headerBase64 } = buildPaymentRequiredChallenge(envelopeId, env, request.url);
    return jsonResponse(
      { error: "payment_required", message: "Missing x402 v2 PAYMENT-SIGNATURE header." },
      402,
      { "PAYMENT-REQUIRED": headerBase64 }
    );
  }

  let decoded: Record<string, unknown>;
  try {
    decoded = decodeJsonBase64<Record<string, unknown>>(paymentHeader);
  } catch {
    return jsonResponse({ error: "invalid_payment_signature", message: "Invalid Base64 JSON PAYMENT-SIGNATURE." }, 400);
  }

  const payloadObj = isRecord(decoded.payload) ? decoded.payload : decoded;
  const authObj = isRecord(payloadObj.authorization) ? payloadObj.authorization : decoded;
  const acceptedObj = isRecord(decoded.accepted) ? decoded.accepted : {};

  const network = String(
    acceptedObj.network ?? decoded.network ?? env.DEFAULT_NETWORK ?? "eip155:84532"
  ).toLowerCase();
  if (!SUPPORTED_NETWORKS.has(network)) {
    return jsonResponse({ error: "unsupported_network", message: `Unsupported network '${network}'.` }, 400);
  }

  const from = authObj.from;
  const to = authObj.to;
  const value = authObj.value;
  const validAfterRaw = authObj.validAfter;
  const validBeforeRaw = authObj.validBefore;
  const nonce = authObj.nonce;

  if (typeof from !== "string" || !EVM_ADDRESS_PATTERN.test(from)) {
    return jsonResponse({ error: "invalid_payment_signature", message: "Invalid x402 'from' address." }, 400);
  }
  if (typeof to !== "string" || !EVM_ADDRESS_PATTERN.test(to)) {
    return jsonResponse({ error: "invalid_payment_signature", message: "Invalid x402 'to' address." }, 400);
  }
  if (typeof value !== "string" || !UINT_STRING_PATTERN.test(value)) {
    return jsonResponse({ error: "invalid_payment_signature", message: "Invalid x402 'value'." }, 400);
  }
  if (typeof nonce !== "string" || !BYTES32_HEX_PATTERN.test(nonce)) {
    return jsonResponse({ error: "invalid_payment_signature", message: "Invalid x402 'nonce'." }, 400);
  }

  const validAfter = Number(validAfterRaw);
  const validBefore = Number(validBeforeRaw);
  const nowSec = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(validAfter) || !Number.isFinite(validBefore) || nowSec < validAfter || nowSec > validBefore) {
    return jsonResponse({ error: "invalid_payment_window", message: "x402 authorization window invalid or expired." }, 400);
  }

  const requiredPrice = BigInt(env.DEFAULT_PRICE_USDC || "50000");
  if (BigInt(value) < requiredPrice) {
    return jsonResponse({ error: "insufficient_amount", message: `Minimum required is ${requiredPrice.toString()}.` }, 400);
  }

  if (env.RELAY_PAY_TO_ADDRESS && env.RELAY_PAY_TO_ADDRESS.toLowerCase() !== to.toLowerCase()) {
    return jsonResponse({ error: "pay_to_mismatch", message: "x402 'to' does not match RELAY_PAY_TO_ADDRESS." }, 400);
  }

  const sigParsed = parseEip3009Signature({
    signature: payloadObj.signature ?? decoded.signature,
    v: payloadObj.v ?? decoded.v,
    r: payloadObj.r ?? decoded.r,
    s: payloadObj.s ?? decoded.s,
  });
  if (!sigParsed.ok) {
    return jsonResponse({ error: "invalid_payment_signature", message: sigParsed.error }, 400);
  }

  const tokenContract = getUsdcContractForNetwork(
    network,
    network === "eip155:84532" ? env.BASE_SEPOLIA_USDC_CONTRACT : undefined
  );
  const domain = buildEip3009Domain(network, tokenContract);
  const sigValid = await verifyTransferWithAuthorizationSignature(
    {
      from: from.toLowerCase() as Address,
      to: to.toLowerCase() as Address,
      value: BigInt(value),
      validAfter: BigInt(validAfter),
      validBefore: BigInt(validBefore),
      nonce: nonce.toLowerCase() as Hex,
    },
    sigParsed.sig.signature,
    domain
  );
  if (!sigValid) {
    return jsonResponse({ error: "invalid_eip3009_signature", message: "EIP-712 TransferWithAuthorization signature invalid." }, 403);
  }

  if (env.ALCHEMY_RPC_URL && env.ALCHEMY_RPC_URL.trim().length > 0) {
    const authState = await checkAuthorizationStateOnChain(
      env.ALCHEMY_RPC_URL,
      tokenContract,
      from.toLowerCase() as Address,
      nonce.toLowerCase() as Hex
    );
    if (!authState.ok) {
      return jsonResponse({ error: "rpc_unavailable", message: authState.error }, 502);
    }
    if (authState.used) {
      return jsonResponse({ error: "authorization_already_used", message: "EIP-3009 nonce already consumed on-chain." }, 402);
    }
  }

  // Forward to relay/ (via Service Binding or HTTP RELAY_URL) with PAYMENT-SIGNATURE so
  // relay PaymentLockDO + InboxDO stay authoritative.
  const stampEnvelopeObj = JSON.parse(record.stamp_envelope_json) as Record<string, unknown>;
  const relayResp = await forwardToRelay(env, stampEnvelopeObj, paymentHeader);
  if (!relayResp.ok) {
    const errText = await relayResp.text();
    return jsonResponse(
      { error: "relay_release_failed", relay_status: relayResp.status, message: errText },
      relayResp.status >= 400 ? relayResp.status : 502
    );
  }

  const relayJson = (await relayResp.json().catch(() => ({}))) as {
    receipt?: { payment_tx_hash?: string | null };
  };
  const txHash = relayJson.receipt?.payment_tx_hash ?? null;
  await stub.markSettled(envelopeId, txHash);

  console.log(
    JSON.stringify({
      event: "quarantine_settled_released",
      envelope_id: envelopeId,
      tx_hash: txHash,
      network,
    })
  );

  return jsonResponse(
    {
      ok: true,
      envelope_id: envelopeId,
      status: "SETTLED",
      settlement_tx_hash: txHash,
      released_to_relay: true,
    },
    200,
    {
      "PAYMENT-RESPONSE": encodeJsonBase64({
        x402Version: 2,
        success: true,
        network,
        payer: from.toLowerCase(),
        transaction: txHash,
        envelope_id: envelopeId,
      }),
    }
  );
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

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (request.method === "GET" && pathname === "/health") {
      return jsonResponse({
        ok: true,
        service: "stamp-email-gateway",
        quarantine_ttl_hours: Number(env.QUARANTINE_TTL_HOURS ?? DEFAULT_TTL_HOURS),
        pay_domain: env.PAY_DOMAIN || DEFAULT_PAY_DOMAIN,
        relay_mode: env.RELAY_SERVICE ? "service_binding" : "http",
      });
    }

    const settleMatch = pathname.match(/^\/pay\/([0-9a-f]{64})\/settle$/);
    if (request.method === "POST" && settleMatch) {
      return await handleSettlePay(settleMatch[1], request, env);
    }

    const payMatch = pathname.match(/^\/pay\/([0-9a-f]{64})$/);
    if (request.method === "GET" && payMatch) {
      return await handleGetPay(payMatch[1], request, env);
    }

    if (pathname.startsWith("/v1/quarantine/")) {
      const envelopeId = decodeURIComponent(pathname.slice("/v1/quarantine/".length));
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
          return jsonResponse({ error: "not_found", message: "Quarantine record not found or expired." }, 404);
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
