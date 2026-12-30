import { EmailMessage } from "cloudflare:email";
import { DurableObject } from "cloudflare:workers";
import PostalMime, { type Attachment } from "postal-mime";
import type { Address, Hex } from "viem";
import {
  buildEip3009Domain,
  checkAuthorizationStateOnChain,
  getUsdcContractForNetwork,
  parseEip3009Signature,
  submitTransferWithAuthorizationOnChain,
  verifyTransferWithAuthorizationSignature,
} from "../../relay/src/eip3009";
import { renderCheckoutHtml } from "./checkout";
import { renderSandboxHtml } from "./sandbox";

export interface Env {
  QUARANTINE_DO: DurableObjectNamespace<QuarantineDO>;
  ASSETS?: Fetcher;
  RELAY_SERVICE?: Fetcher;
  RELAY_URL?: string;
  RELAY_GATEWAY_TOKEN?: string;
  QUARANTINE_TTL_HOURS?: string;
  DEFAULT_NETWORK?: string;
  DEFAULT_PRICE_USDC?: string;
  PAY_DOMAIN?: string;
  ALLOW_LOCAL_PAY_DOMAIN?: string;
  ALCHEMY_RPC_URL?: string;
  BASE_SEPOLIA_USDC_CONTRACT?: string;
  RELAY_PAY_TO_ADDRESS?: string;
  RELAY_FACILITATOR_PRIVATE_KEY?: string;
  ALLOWLIST_SENDERS?: string;
  ALLOWLIST_JSON?: string;
  GATEWAY_SIG_PUBKEY?: string;
  PRIVY_APP_ID?: string;
  AUTHSERV_ID?: string;
  OPERATOR_API_TOKEN?: string;
  CORS_ORIGINS?: string;
}

export interface EmailAuthResults {
  dkim_pass: boolean;
  dmarc_pass: boolean;
  authserv_id_matched: boolean;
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
  quarantine_token_hash: string;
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
  quarantine_token_hash?: string | null;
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
  quarantine_token_hash: string | null;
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
const DEFAULT_AUTHSERV_ID = "mx.cloudflare.net";
const MAX_RAW_EMAIL_BYTES = 10 * 1024 * 1024; // 10 MiB safety cap
const MAX_SETTLE_BODY_BYTES = 16 * 1024; // 16 KiB safety cap
const MAX_DEMO_BODY_BYTES = 16 * 1024; // 16 KiB safety cap
const MAX_DEMO_FROM_LENGTH = 254;
const MAX_DEMO_SUBJECT_LENGTH = 200;
const MAX_DEMO_TEXT_LENGTH = 4000;
const DEMO_RECIPIENT = "demo@alajembapaul.cv";
const DEMO_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HTML_CSP_HEADER =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'";
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const SUPPORTED_NETWORKS = new Set(["eip155:84532", "eip155:8453"]);
const EVM_ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/;
const BYTES32_HEX_PATTERN = /^0x[0-9a-fA-F]{64}$/;
const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/;
const UINT_STRING_PATTERN = /^[0-9]+$/;
const SUPPORTED_SIG_ALGS = new Set(["ed25519", "ml-dsa-65"]);
const SUPPORTED_ENC_ALGS = new Set(["x25519-aes256gcm", "ml-kem-768", "ml-kem-768-aes256gcm"]);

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

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  let diff = 0;
  for (let i = 0; i < a.byteLength; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function isValidNonZeroPayee(address: string | undefined): address is Address {
  if (!address) return false;
  const trimmed = address.trim();
  return EVM_ADDRESS_PATTERN.test(trimmed) && trimmed.toLowerCase() !== ZERO_ADDRESS;
}

function isValidFacilitatorKey(key: string | undefined): key is Hex {
  if (!key) return false;
  return /^0x[0-9a-fA-F]{64}$/.test(key.trim());
}

/**
 * Parses a SINGLE platform-supplied `Authentication-Results` header (e.g.
 * `message.headers.get("authentication-results")`).
 *
 * Security invariant (F-05 / P2.1):
 * - NEVER merge `Authentication-Results` headers parsed from raw MIME bodies.
 * - Require the header to begin with the configured `authservId` (default
 *   `mx.cloudflare.net`), followed by `;` or whitespace.
 * - Parse semicolon-separated result clauses after the authserv-id and require
 *   both `dkim=pass` and `dmarc=pass` with no conflicting fail/softfail/none.
 */
export function parseAuthenticationResultsTrusted(
  platformHeader: string | null,
  authservId = DEFAULT_AUTHSERV_ID
): EmailAuthResults {
  const trimmed = platformHeader?.trim() ?? "";
  const expectedAuthserv = authservId.trim().toLowerCase();

  if (!trimmed || !expectedAuthserv) {
    return {
      dkim_pass: false,
      dmarc_pass: false,
      authserv_id_matched: false,
      raw_headers: [],
    };
  }

  const lower = trimmed.toLowerCase();
  const startsWithId =
    lower.startsWith(expectedAuthserv) &&
    (lower.length === expectedAuthserv.length ||
      lower[expectedAuthserv.length] === ";" ||
      /\s/.test(lower[expectedAuthserv.length]));

  if (!startsWithId) {
    return {
      dkim_pass: false,
      dmarc_pass: false,
      authserv_id_matched: false,
      raw_headers: [trimmed],
    };
  }

  // Strip authserv-id prefix and optional version/comment before the first ';'.
  const semiIdx = trimmed.indexOf(";");
  if (semiIdx === -1) {
    return {
      dkim_pass: false,
      dmarc_pass: false,
      authserv_id_matched: true,
      raw_headers: [trimmed],
    };
  }

  const clauses = trimmed
    .slice(semiIdx + 1)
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
    dkim_pass: dkimPass && !dkimFailed,
    dmarc_pass: dmarcPass && !dmarcFailed,
    authserv_id_matched: true,
    raw_headers: [trimmed],
  };
}

/**
 * Strict wrapper matching only trusted authserv-id headers.
 */
export function parseAuthenticationResults(
  headers: Array<{ key: string; value: string }>,
  authservId = DEFAULT_AUTHSERV_ID
): EmailAuthResults {
  const matching = headers.find(
    (h) =>
      h.key.toLowerCase() === "authentication-results" &&
      h.value.trim().toLowerCase().startsWith(authservId.trim().toLowerCase())
  );
  return parseAuthenticationResultsTrusted(matching?.value ?? null, authservId);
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
 * Extracts and strictly validates an optional `application/stamp-envelope+json` MIME part.
 *
 * Security invariants (F-10 / F-11 / P2.3):
 * - Rejects dummy zero signatures/pubkeys.
 * - Requires `sender_id` to equal `smtp:{mailFrom.toLowerCase()}`.
 * - Requires `recipient_handle` to match normalized `rcptTo` (or its local-part).
 * - Requires `type === "external_dm"` and `is_same_owner === false`.
 * - Rejects malformed schema fields; never falls back to treating plaintext email as ciphertext.
 */
function extractAndValidateEmbeddedStampEnvelope(
  attachments: Attachment[],
  mailFrom: string,
  rcptTo: string
): Record<string, unknown> | null {
  const expectedSender = `smtp:${mailFrom.trim().toLowerCase()}`;
  const expectedFullRcpt = normalizeHandleFromEmail(rcptTo);
  const expectedLocalPart = normalizeHandleFromEmail(rcptTo.split("@")[0] ?? rcptTo);

  for (const att of attachments) {
    if (!att.mimeType.toLowerCase().includes("application/stamp-envelope+json")) {
      continue;
    }
    try {
      const bytes = attachmentToBytes(att.content);
      const parsed = JSON.parse(TEXT_DECODER.decode(bytes)) as unknown;
      if (!isRecord(parsed)) return null;

      if (parsed.version !== "1.0" || parsed.type !== "external_dm") return null;
      if (parsed.is_same_owner !== false) return null;
      if (typeof parsed.sender_id !== "string" || parsed.sender_id.trim().toLowerCase() !== expectedSender) {
        return null;
      }
      if (typeof parsed.recipient_handle !== "string") return null;
      const handleLower = parsed.recipient_handle.trim().toLowerCase();
      if (handleLower !== expectedFullRcpt && handleLower !== expectedLocalPart) {
        return null;
      }
      if (typeof parsed.action_ref !== "string" || !SHA256_HEX_PATTERN.test(parsed.action_ref)) {
        return null;
      }
      if (typeof parsed.payload_hash !== "string" || !SHA256_HEX_PATTERN.test(parsed.payload_hash)) {
        return null;
      }
      if (typeof parsed.sig_alg !== "string" || !SUPPORTED_SIG_ALGS.has(parsed.sig_alg)) {
        return null;
      }
      if (typeof parsed.enc_alg !== "string" || !SUPPORTED_ENC_ALGS.has(parsed.enc_alg)) {
        return null;
      }
      if (
        typeof parsed.sender_pubkey !== "string" ||
        parsed.sender_pubkey.length < 32 ||
        /^0+$/.test(parsed.sender_pubkey)
      ) {
        return null;
      }
      if (
        typeof parsed.signature !== "string" ||
        parsed.signature.length < 64 ||
        /^0+$/.test(parsed.signature)
      ) {
        return null;
      }
      if (typeof parsed.ciphertext !== "string" || parsed.ciphertext.length === 0) {
        return null;
      }
      if (typeof parsed.nonce !== "string" || parsed.nonce.length < 12) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }
  return null;
}

function resolveTtlMs(env: Env): number {
  const hours = Number(env.QUARANTINE_TTL_HOURS ?? DEFAULT_TTL_HOURS);
  const safeHours = Number.isFinite(hours) && hours > 0 ? hours : DEFAULT_TTL_HOURS;
  return Math.floor(safeHours * 60 * 60 * 1000);
}

function isValidPayDomain(env: Env): { ok: true; domain: string } | { ok: false; error: string } {
  const raw = (env.PAY_DOMAIN ?? "").trim().replace(/^https?:\/\//, "").replace(/\/$/, "");
  if (!raw) {
    return { ok: false, error: "PAY_DOMAIN is not configured." };
  }
  const allowLocal = env.ALLOW_LOCAL_PAY_DOMAIN === "true";
  const lower = raw.toLowerCase();
  if (
    !allowLocal &&
    (lower === "stamp.local" ||
      lower === "localhost" ||
      lower.endsWith(".local") ||
      lower.startsWith("localhost:") ||
      !lower.includes("."))
  ) {
    return {
      ok: false,
      error: `PAY_DOMAIN '${raw}' is not a valid public hostname.`,
    };
  }
  return { ok: true, domain: raw };
}

function buildPayUrl(envelopeId: string, env: Env): string | null {
  const valid = isValidPayDomain(env);
  if (!valid.ok) return null;
  return `https://${valid.domain}/pay/${envelopeId}`;
}

function buildPaymentRequiredChallenge(
  envelopeId: string,
  env: Env,
  resourceUrl: string,
  requiredNonce: string
): {
  headerBase64: string;
  challenge: Record<string, unknown>;
} | null {
  if (!isValidNonZeroPayee(env.RELAY_PAY_TO_ADDRESS)) {
    return null;
  }

  const network = env.DEFAULT_NETWORK || "eip155:84532";
  const amount = env.DEFAULT_PRICE_USDC || "50000";
  const asset = getUsdcContractForNetwork(
    network,
    network === "eip155:84532" ? env.BASE_SEPOLIA_USDC_CONTRACT : undefined
  );
  const payTo = env.RELAY_PAY_TO_ADDRESS.trim();

  const challenge = {
    x402Version: 2,
    error: "PAYMENT_REQUIRED",
    resource: {
      url: resourceUrl,
      description: `STAMP email-gateway release fee for envelope ${envelopeId.slice(0, 12)}`,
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
        extra: { name: "USDC", version: "2", requiredNonce },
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
  quarantineToken: string;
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
    `Private quarantine management token (keep secret; needed to view status or cancel):`,
    params.quarantineToken,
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
  if (env.RELAY_GATEWAY_TOKEN && env.RELAY_GATEWAY_TOKEN.trim().length > 0) {
    headers["X-Stamp-Gateway-Auth"] = env.RELAY_GATEWAY_TOKEN.trim();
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
          quarantine_token_hash TEXT,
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
      // Migrate pre-hardening DO instances missing quarantine_token_hash.
      try {
        this.ctx.storage.sql.exec(
          `ALTER TABLE quarantine_entries ADD COLUMN quarantine_token_hash TEXT`
        );
      } catch {
        // Column already exists.
      }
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
            envelope_id, quarantine_token_hash, mail_from, rcpt_to, message_id, in_reply_to, references_first,
            thread_id, subject, from_address, to_addresses_json, text_body, html_body,
            stamp_envelope_json, has_embedded_stamp_envelope, dkim_pass, dmarc_pass,
            auth_results_json, untrusted_stamp_hints_json, trust_level, payment_status,
            settlement_tx_hash, received_at, expires_at, settled_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'untrusted_external', 'UNPAID_QUARANTINED', NULL, ?, ?, NULL)
          RETURNING envelope_id`,
          input.envelope_id,
          input.quarantine_token_hash,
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
      quarantine_token_hash: row.quarantine_token_hash ?? null,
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
      // Remove hot body/attachments after release or settlement.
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

const BASE_CORS_HEADERS: Record<string, string> = {
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
  "access-control-allow-headers":
    "Content-Type, PAYMENT-SIGNATURE, Authorization, X-Quarantine-Token",
  "access-control-expose-headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE, Retry-After",
};

function parseAllowedOrigins(env: Env): Set<string> {
  const raw = env.CORS_ORIGINS ?? "";
  const set = new Set<string>();
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (trimmed.length > 0 && trimmed !== "*") {
      set.add(trimmed);
    }
  }
  return set;
}

function buildCorsHeaders(
  request: Request,
  env: Env
): { headers: Record<string, string>; originAllowed: boolean } {
  const origin = request.headers.get("origin");
  if (!origin) {
    return { headers: { vary: "Origin" }, originAllowed: true };
  }
  const allowlist = parseAllowedOrigins(env);
  if (allowlist.has(origin)) {
    return {
      headers: {
        ...BASE_CORS_HEADERS,
        "access-control-allow-origin": origin,
        vary: "Origin",
      },
      originAllowed: true,
    };
  }
  return { headers: { vary: "Origin" }, originAllowed: false };
}

function jsonResponse(
  body: unknown,
  status = 200,
  corsHeaders: Record<string, string> = {},
  extraHeaders?: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "x-content-type-options": "nosniff",
      ...corsHeaders,
      ...extraHeaders,
    },
  });
}

// Lightweight per-isolate sliding-window rate limiter.
const MAX_RATE_LIMIT_KEYS = 10_000;
const rateLimitBuckets = new Map<string, number[]>();

function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - windowMs;
  const existing = rateLimitBuckets.get(key) ?? [];
  const active = existing.filter((ts) => ts > cutoff);

  if (active.length >= limit) {
    const oldest = active[0];
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    rateLimitBuckets.set(key, active);
    return { allowed: false, retryAfterSec };
  }

  active.push(now);
  rateLimitBuckets.set(key, active);
  if (rateLimitBuckets.size > MAX_RATE_LIMIT_KEYS) {
    const firstKey = rateLimitBuckets.keys().next().value;
    if (firstKey !== undefined) {
      rateLimitBuckets.delete(firstKey);
    }
  }
  return { allowed: true, retryAfterSec: 0 };
}

function getClientIp(request: Request): string {
  return (
    request.headers.get("cf-connecting-ip")?.trim() ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

function getRequiredNonceForRecord(record: QuarantineRecord): Hex {
  if (record.has_embedded_stamp_envelope && record.stamp_envelope_json) {
    try {
      const parsed = JSON.parse(record.stamp_envelope_json) as { action_ref?: unknown };
      if (typeof parsed.action_ref === "string" && SHA256_HEX_PATTERN.test(parsed.action_ref)) {
        return `0x${parsed.action_ref.toLowerCase()}` as Hex;
      }
    } catch {
      // Fallback to envelope_id binding below.
    }
  }
  return `0x${record.envelope_id.toLowerCase()}` as Hex;
}

function extractBearerOrQuarantineToken(request: Request): string | null {
  const auth = request.headers.get("authorization")?.trim();
  if (auth && auth.toLowerCase().startsWith("bearer ")) {
    const token = auth.slice(7).trim();
    if (token.length > 0) return token;
  }
  const qHeader = request.headers.get("x-quarantine-token")?.trim();
  if (qHeader && qHeader.length > 0) return qHeader;
  return null;
}

function isOperatorTokenMatch(provided: string, env: Env): boolean {
  const operatorToken = env.OPERATOR_API_TOKEN?.trim();
  if (!operatorToken) return false;
  return timingSafeEqualBytes(
    TEXT_ENCODER.encode(operatorToken),
    TEXT_ENCODER.encode(provided)
  );
}

function sanitizeQuarantineRecordForResponse(record: QuarantineRecord): Omit<QuarantineRecord, "quarantine_token_hash"> {
  const { quarantine_token_hash: _omit, ...rest } = record;
  return rest;
}

async function handleInboundEmail(
  message: ForwardableEmailMessage,
  env: Env
): Promise<void> {
  const rawBytes = await readStreamWithLimit(message.raw, MAX_RAW_EMAIL_BYTES);
  const parsed = await PostalMime.parse(rawBytes);

  // Extract all X-STAMP-* headers strictly as untrusted hints.
  const untrustedHints = extractUntrustedStampHints(parsed.headers);
  message.headers.forEach((value, key) => {
    const keyLower = key.toLowerCase();
    if (keyLower.startsWith("x-stamp-") && !(keyLower in untrustedHints)) {
      untrustedHints[keyLower] = value.trim();
    }
  });

  // F-05 / P2.1: Trust ONLY the platform envelope Authentication-Results header
  // verified against AUTHSERV_ID (default mx.cloudflare.net). Never inspect or
  // merge MIME-embedded Authentication-Results headers supplied by the sender.
  const platformAuthHeader = message.headers.get("authentication-results");
  const authservId = (env.AUTHSERV_ID || DEFAULT_AUTHSERV_ID).trim();
  const authResults = parseAuthenticationResultsTrusted(platformAuthHeader, authservId);

  if (!authResults.authserv_id_matched || !authResults.dkim_pass || !authResults.dmarc_pass) {
    console.log(
      JSON.stringify({
        event: "email_rejected_auth",
        authserv_matched: authResults.authserv_id_matched,
        dkim_pass: authResults.dkim_pass,
        dmarc_pass: authResults.dmarc_pass,
      })
    );
    message.setReject(
      `STAMP email-gateway rejected: trusted ${authservId} Authentication-Results must include dkim=pass and dmarc=pass.`
    );
    return;
  }

  const inReplyTo = message.headers.get("in-reply-to")?.trim() || getHeaderValue(parsed.headers, "in-reply-to");
  const referencesHeader =
    message.headers.get("references")?.trim() || getHeaderValue(parsed.headers, "references");
  const threadInfo = await deriveEmailThreadIds({
    messageId: parsed.messageId ?? null,
    inReplyTo,
    referencesHeader,
    mailFrom: message.from,
    rcptTo: message.to,
  });

  // F-10 / F-11 / P2.3: Only accept strictly validated embedded STAMP envelopes
  // bound to SMTP MAIL FROM and RCPT TO. Never convert plaintext email into fake ciphertext.
  const embeddedEnvelope = extractAndValidateEmbeddedStampEnvelope(
    parsed.attachments,
    message.from,
    message.to
  );

  // Allowlist bypass: only forward cryptographically valid embedded encrypted envelopes to relay/.
  if (isSenderAllowlisted(message.from, message.to, env)) {
    if (!embeddedEnvelope) {
      console.log(
        JSON.stringify({
          event: "email_allowlisted_rejected_no_envelope",
          thread_id: threadInfo.thread_id,
        })
      );
      message.setReject(
        "STAMP email-gateway rejected: zero-knowledge relay requires a valid application/stamp-envelope+json part bound to MAIL FROM and RCPT TO."
      );
      return;
    }

    const relayResp = await forwardToRelay(env, embeddedEnvelope);
    console.log(
      JSON.stringify({
        event: "email_allowlisted_forwarded",
        thread_id: threadInfo.thread_id,
        relay_status: relayResp.status,
      })
    );
    if (!relayResp.ok) {
      message.setReject(`STAMP relay rejected allowlisted envelope (HTTP ${relayResp.status}).`);
    }
    return;
  }

  // P2.2: Validate PAY_DOMAIN before quarantining so we never send broken stamp.local links.
  const envelopeId = await sha256Hex(
    `${message.from}|${message.to}|${parsed.messageId ?? ""}|${crypto.randomUUID()}`
  );
  const payUrl = buildPayUrl(envelopeId, env);
  if (!payUrl) {
    message.setReject("STAMP email-gateway misconfigured: PAY_DOMAIN must be a valid public hostname.");
    return;
  }

  // Generate per-quarantine secret token (SHA-256 hash stored in DO; plaintext sent only in reply).
  const quarantineToken = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
  const quarantineTokenHash = await sha256Hex(quarantineToken);

  const ttlMs = resolveTtlMs(env);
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
    quarantine_token_hash: quarantineTokenHash,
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
    stamp_envelope_json: embeddedEnvelope ? JSON.stringify(embeddedEnvelope) : "",
    has_embedded_stamp_envelope: embeddedEnvelope !== null,
    auth_results: authResults,
    untrusted_stamp_hints: untrustedHints,
    attachments,
    ttl_ms: ttlMs,
  });

  const rawReply = buildHoldAndChallengeReplyRaw({
    from: message.to,
    to: message.from,
    originalSubject: parsed.subject ?? null,
    originalMessageId: parsed.messageId ?? null,
    payUrl,
    quarantineToken,
    priceUsdc: env.DEFAULT_PRICE_USDC || "50000",
    network: env.DEFAULT_NETWORK || "eip155:84532",
  });

  await message.reply(new EmailMessage(message.to, message.from, rawReply));

  // Do NOT log full envelope_id, pay_url, or quarantineToken.
  console.log(
    JSON.stringify({
      event: "email_quarantined_challenge_sent",
      envelope_id_prefix: envelopeId.slice(0, 12),
      thread_id: threadInfo.thread_id,
      dkim_pass: authResults.dkim_pass,
      dmarc_pass: authResults.dmarc_pass,
      has_embedded_envelope: embeddedEnvelope !== null,
      expires_at: stored.expires_at,
    })
  );
}

async function handleGetPay(
  envelopeId: string,
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>
): Promise<Response> {
  if (!SHA256_HEX_PATTERN.test(envelopeId)) {
    return jsonResponse(
      { error: "invalid_envelope_id", message: "Expected 64-char hex envelope_id." },
      400,
      corsHeaders
    );
  }

  if (!isValidNonZeroPayee(env.RELAY_PAY_TO_ADDRESS)) {
    return jsonResponse(
      {
        error: "payment_payee_unconfigured",
        message: "RELAY_PAY_TO_ADDRESS secret is not configured on the email gateway.",
      },
      503,
      corsHeaders
    );
  }

  const payUrl = buildPayUrl(envelopeId, env);
  if (!payUrl) {
    return jsonResponse(
      {
        error: "pay_domain_unconfigured",
        message: "PAY_DOMAIN must be configured to a valid public hostname.",
      },
      503,
      corsHeaders
    );
  }

  const stub = env.QUARANTINE_DO.getByName(`quarantine:${envelopeId}`);
  const record = await stub.getQuarantineRecord(envelopeId);
  if (!record) {
    return jsonResponse(
      { error: "not_found", message: "Quarantined email not found or expired." },
      404,
      corsHeaders
    );
  }

  const wantsHtml = (request.headers.get("accept") ?? "").includes("text/html");
  const network = env.DEFAULT_NETWORK || "eip155:84532";
  const amountAtomic = env.DEFAULT_PRICE_USDC || "50000";
  const asset = getUsdcContractForNetwork(
    network,
    network === "eip155:84532" ? env.BASE_SEPOLIA_USDC_CONTRACT : undefined
  );
  const payTo = env.RELAY_PAY_TO_ADDRESS.trim();
  const requiredNonce = getRequiredNonceForRecord(record);
  const cspHeader = HTML_CSP_HEADER;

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
          requiredNonce,
        }),
        {
          status: 200,
          headers: {
            "content-type": "text/html; charset=utf-8",
            "content-security-policy": cspHeader,
            "x-content-type-options": "nosniff",
          },
        }
      );
    }

    return jsonResponse(
      {
        ok: true,
        envelope_id: envelopeId,
        status: "SETTLED",
        settlement_tx_hash: record.settlement_tx_hash,
        settled_at: record.settled_at,
      },
      200,
      corsHeaders
    );
  }

  const challengePack = buildPaymentRequiredChallenge(
    envelopeId,
    env,
    request.url,
    requiredNonce
  );
  if (!challengePack) {
    return jsonResponse(
      {
        error: "payment_payee_unconfigured",
        message: "RELAY_PAY_TO_ADDRESS secret is not configured on the email gateway.",
      },
      503,
      corsHeaders
    );
  }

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
        requiredNonce,
      }),
      {
        status: 402,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "content-security-policy": cspHeader,
          "x-content-type-options": "nosniff",
          "PAYMENT-REQUIRED": challengePack.headerBase64,
        },
      }
    );
  }

  return jsonResponse(
    {
      ok: false,
      envelope_id: envelopeId,
      status: record.payment_status,
      pay_url: payUrl,
      thread_id: record.thread_id,
      dkim_pass: record.dkim_pass,
      dmarc_pass: record.dmarc_pass,
      expires_at: record.expires_at,
      required_nonce: requiredNonce,
      payment_required: challengePack.challenge,
    },
    402,
    corsHeaders,
    { "PAYMENT-REQUIRED": challengePack.headerBase64 }
  );
}

async function handleSettlePay(
  envelopeId: string,
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>
): Promise<Response> {
  const clientIp = getClientIp(request);
  const ipLimit = checkRateLimit(`settle:ip:${clientIp}`, 20, 60_000);
  if (!ipLimit.allowed) {
    return jsonResponse(
      { error: "rate_limited", message: "Too many settlement attempts." },
      429,
      corsHeaders,
      { "Retry-After": String(ipLimit.retryAfterSec) }
    );
  }

  if (!SHA256_HEX_PATTERN.test(envelopeId)) {
    return jsonResponse(
      { error: "invalid_envelope_id", message: "Expected 64-char hex envelope_id." },
      400,
      corsHeaders
    );
  }

  const envLimit = checkRateLimit(`settle:env:${envelopeId}`, 10, 60_000);
  if (!envLimit.allowed) {
    return jsonResponse(
      { error: "rate_limited", message: "Too many settlement attempts for this envelope." },
      429,
      corsHeaders,
      { "Retry-After": String(envLimit.retryAfterSec) }
    );
  }

  if (!isValidNonZeroPayee(env.RELAY_PAY_TO_ADDRESS)) {
    return jsonResponse(
      {
        error: "payment_payee_unconfigured",
        message: "RELAY_PAY_TO_ADDRESS secret is not configured on the email gateway.",
      },
      503,
      corsHeaders
    );
  }

  const stub = env.QUARANTINE_DO.getByName(`quarantine:${envelopeId}`);
  const record = await stub.getQuarantineRecord(envelopeId);
  if (!record) {
    return jsonResponse(
      { error: "not_found", message: "Quarantined email not found or expired." },
      404,
      corsHeaders
    );
  }

  if (record.payment_status === "SETTLED") {
    return jsonResponse(
      {
        ok: true,
        already_settled: true,
        envelope_id: envelopeId,
        settlement_tx_hash: record.settlement_tx_hash,
      },
      200,
      corsHeaders
    );
  }

  const requiredNonce = getRequiredNonceForRecord(record);

  let paymentHeader = request.headers.get("PAYMENT-SIGNATURE");
  if (!paymentHeader) {
    const contentLen = Number(request.headers.get("content-length") ?? "0");
    if (Number.isFinite(contentLen) && contentLen > MAX_SETTLE_BODY_BYTES) {
      return jsonResponse(
        { error: "payload_too_large", message: "Settlement body exceeds size limit." },
        413,
        corsHeaders
      );
    }
    try {
      const rawText = await request.text();
      if (TEXT_ENCODER.encode(rawText).byteLength > MAX_SETTLE_BODY_BYTES) {
        return jsonResponse(
          { error: "payload_too_large", message: "Settlement body exceeds size limit." },
          413,
          corsHeaders
        );
      }
      if (rawText.trim().length > 0) {
        const body = JSON.parse(rawText) as { paymentSignature?: string };
        if (typeof body?.paymentSignature === "string") {
          paymentHeader = body.paymentSignature;
        }
      }
    } catch {
      // Malformed or empty JSON body treated as missing paymentSignature.
    }
  }

  if (!paymentHeader) {
    const challengePack = buildPaymentRequiredChallenge(
      envelopeId,
      env,
      request.url,
      requiredNonce
    );
    if (!challengePack) {
      return jsonResponse(
        { error: "payment_payee_unconfigured", message: "RELAY_PAY_TO_ADDRESS is not configured." },
        503,
        corsHeaders
      );
    }
    return jsonResponse(
      { error: "payment_required", message: "Missing x402 v2 PAYMENT-SIGNATURE header." },
      402,
      corsHeaders,
      { "PAYMENT-REQUIRED": challengePack.headerBase64 }
    );
  }

  let decoded: Record<string, unknown>;
  try {
    decoded = decodeJsonBase64<Record<string, unknown>>(paymentHeader);
  } catch {
    return jsonResponse(
      { error: "invalid_payment_signature", message: "Invalid Base64 JSON PAYMENT-SIGNATURE." },
      400,
      corsHeaders
    );
  }

  const payloadObj = isRecord(decoded.payload) ? decoded.payload : decoded;
  const authObj = isRecord(payloadObj.authorization) ? payloadObj.authorization : decoded;
  const acceptedObj = isRecord(decoded.accepted) ? decoded.accepted : {};

  const expectedNetwork = (env.DEFAULT_NETWORK || "eip155:84532").toLowerCase();
  const network = String(
    acceptedObj.network ?? decoded.network ?? expectedNetwork
  ).toLowerCase();
  if (!SUPPORTED_NETWORKS.has(network)) {
    return jsonResponse(
      { error: "unsupported_network", message: `Unsupported network '${network}'.` },
      400,
      corsHeaders
    );
  }
  if (network !== expectedNetwork) {
    return jsonResponse(
      { error: "payment_network_mismatch", message: `Expected network '${expectedNetwork}'.` },
      400,
      corsHeaders
    );
  }

  const tokenContract = getUsdcContractForNetwork(
    network,
    network === "eip155:84532" ? env.BASE_SEPOLIA_USDC_CONTRACT : undefined
  );
  if (
    typeof acceptedObj.asset === "string" &&
    acceptedObj.asset.trim().length > 0 &&
    acceptedObj.asset.trim().toLowerCase() !== tokenContract.toLowerCase()
  ) {
    return jsonResponse(
      { error: "payment_asset_mismatch", message: "x402 asset does not match configured USDC contract." },
      400,
      corsHeaders
    );
  }

  const from = authObj.from;
  const to = authObj.to;
  const value = authObj.value;
  const validAfterRaw = authObj.validAfter;
  const validBeforeRaw = authObj.validBefore;
  const nonce = authObj.nonce;

  if (typeof from !== "string" || !EVM_ADDRESS_PATTERN.test(from)) {
    return jsonResponse({ error: "invalid_payment_signature", message: "Invalid x402 'from' address." }, 400, corsHeaders);
  }
  if (typeof to !== "string" || !EVM_ADDRESS_PATTERN.test(to)) {
    return jsonResponse({ error: "invalid_payment_signature", message: "Invalid x402 'to' address." }, 400, corsHeaders);
  }
  if (from.toLowerCase() === to.toLowerCase()) {
    return jsonResponse({ error: "self_payment_not_allowed", message: "x402 'from' and 'to' must differ." }, 400, corsHeaders);
  }
  if (typeof value !== "string" || !UINT_STRING_PATTERN.test(value)) {
    return jsonResponse({ error: "invalid_payment_signature", message: "Invalid x402 'value'." }, 400, corsHeaders);
  }
  if (typeof nonce !== "string" || !BYTES32_HEX_PATTERN.test(nonce)) {
    return jsonResponse({ error: "invalid_payment_signature", message: "Invalid x402 'nonce'." }, 400, corsHeaders);
  }
  if (nonce.toLowerCase() !== requiredNonce) {
    return jsonResponse(
      {
        error: "payment_nonce_action_mismatch",
        message: "x402 'nonce' must match the required message binding nonce.",
      },
      400,
      corsHeaders
    );
  }

  const validAfter = Number(validAfterRaw);
  const validBefore = Number(validBeforeRaw);
  const nowSec = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(validAfter) || !Number.isFinite(validBefore) || nowSec < validAfter || nowSec > validBefore) {
    return jsonResponse(
      { error: "invalid_payment_window", message: "x402 authorization window invalid or expired." },
      400,
      corsHeaders
    );
  }

  const requiredPrice = BigInt(env.DEFAULT_PRICE_USDC || "50000");
  if (BigInt(value) < requiredPrice) {
    return jsonResponse(
      { error: "insufficient_amount", message: `Minimum required is ${requiredPrice.toString()}.` },
      400,
      corsHeaders
    );
  }

  if (env.RELAY_PAY_TO_ADDRESS.trim().toLowerCase() !== to.toLowerCase()) {
    return jsonResponse(
      { error: "pay_to_mismatch", message: "x402 'to' does not match RELAY_PAY_TO_ADDRESS." },
      400,
      corsHeaders
    );
  }

  const sigParsed = parseEip3009Signature({
    signature: payloadObj.signature ?? decoded.signature,
    v: payloadObj.v ?? decoded.v,
    r: payloadObj.r ?? decoded.r,
    s: payloadObj.s ?? decoded.s,
  });
  if (!sigParsed.ok) {
    return jsonResponse(
      { error: "invalid_payment_signature", message: sigParsed.error },
      400,
      corsHeaders
    );
  }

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
    return jsonResponse(
      { error: "invalid_eip3009_signature", message: "EIP-712 TransferWithAuthorization signature invalid." },
      403,
      corsHeaders
    );
  }

  if (!env.ALCHEMY_RPC_URL || env.ALCHEMY_RPC_URL.trim().length === 0) {
    return jsonResponse(
      { error: "payment_rpc_unconfigured", message: "ALCHEMY_RPC_URL secret is required to settle payments." },
      503,
      corsHeaders
    );
  }

  const authState = await checkAuthorizationStateOnChain(
    env.ALCHEMY_RPC_URL.trim(),
    tokenContract,
    from.toLowerCase() as Address,
    nonce.toLowerCase() as Hex
  );
  if (!authState.ok) {
    return jsonResponse({ error: "rpc_unavailable", message: authState.error }, 502, corsHeaders);
  }
  if (authState.used) {
    return jsonResponse(
      { error: "authorization_already_used", message: "EIP-3009 nonce already consumed on-chain." },
      402,
      corsHeaders
    );
  }

  let txHash: string | null = null;
  let releasedToRelay = false;

  if (record.has_embedded_stamp_envelope && record.stamp_envelope_json) {
    // Forward cryptographically valid encrypted envelope to relay/ (authoritative PaymentLockDO + InboxDO).
    const stampEnvelopeObj = JSON.parse(record.stamp_envelope_json) as Record<string, unknown>;
    const relayResp = await forwardToRelay(env, stampEnvelopeObj, paymentHeader);
    if (!relayResp.ok) {
      const errText = await relayResp.text();
      return jsonResponse(
        { error: "relay_release_failed", relay_status: relayResp.status, message: errText },
        relayResp.status >= 400 ? relayResp.status : 502,
        corsHeaders
      );
    }
    const relayJson = (await relayResp.json().catch(() => ({}))) as {
      receipt?: { payment_tx_hash?: string | null };
    };
    const candidateHash = relayJson.receipt?.payment_tx_hash ?? null;
    if (!candidateHash || !BYTES32_HEX_PATTERN.test(candidateHash)) {
      return jsonResponse(
        { error: "relay_missing_tx_hash", message: "Relay did not return a confirmed on-chain transaction hash." },
        502,
        corsHeaders
      );
    }
    txHash = candidateHash;
    releasedToRelay = true;
  } else {
    // Quarantine-only SMTP email (no encrypted STAMP envelope):
    // NEVER forward plaintext to the zero-knowledge relay. Settle on-chain directly.
    if (!isValidFacilitatorKey(env.RELAY_FACILITATOR_PRIVATE_KEY)) {
      return jsonResponse(
        {
          error: "payment_facilitator_unconfigured",
          message: "RELAY_FACILITATOR_PRIVATE_KEY secret is required to settle quarantined email payments.",
        },
        503,
        corsHeaders
      );
    }
    const txResult = await submitTransferWithAuthorizationOnChain({
      rpcUrl: env.ALCHEMY_RPC_URL.trim(),
      network,
      tokenContract,
      facilitatorPrivateKey: env.RELAY_FACILITATOR_PRIVATE_KEY.trim() as Hex,
      auth: {
        from: from.toLowerCase() as Address,
        to: to.toLowerCase() as Address,
        value: BigInt(value),
        validAfter: BigInt(validAfter),
        validBefore: BigInt(validBefore),
        nonce: nonce.toLowerCase() as Hex,
      },
      sig: sigParsed.sig,
    });
    if (!txResult.ok) {
      return jsonResponse(
        { error: "payment_settlement_failed", message: txResult.error },
        txResult.definitiveRevert ? 402 : 502,
        corsHeaders
      );
    }
    txHash = txResult.txHash;
  }

  await stub.markSettled(envelopeId, txHash);

  console.log(
    JSON.stringify({
      event: "quarantine_settled",
      envelope_id_prefix: envelopeId.slice(0, 12),
      released_to_relay: releasedToRelay,
      network,
    })
  );

  return jsonResponse(
    {
      ok: true,
      envelope_id: envelopeId,
      status: "SETTLED",
      settlement_tx_hash: txHash,
      released_to_relay: releasedToRelay,
    },
    200,
    corsHeaders,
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

function handleGetSandbox(env: Env): Response {
  const domainValid = isValidPayDomain(env);
  const ttlHoursRaw = Number(env.QUARANTINE_TTL_HOURS ?? DEFAULT_TTL_HOURS);
  const ttlHours =
    Number.isFinite(ttlHoursRaw) && ttlHoursRaw > 0 ? ttlHoursRaw : DEFAULT_TTL_HOURS;

  const html = renderSandboxHtml({
    payDomain: domainValid.ok ? domainValid.domain : null,
    demoRecipient: DEMO_RECIPIENT,
    amountAtomic: env.DEFAULT_PRICE_USDC || "50000",
    network: env.DEFAULT_NETWORK || "eip155:84532",
    ttlHours,
  });

  return new Response(html, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": HTML_CSP_HEADER,
      "x-content-type-options": "nosniff",
    },
  });
}

async function handlePostDemo(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>
): Promise<Response> {
  const clientIp = getClientIp(request);
  const ipLimit = checkRateLimit(`demo:ip:${clientIp}`, 10, 60_000);
  if (!ipLimit.allowed) {
    return jsonResponse(
      { error: "rate_limited", message: "Too many demo requests. Please wait a minute." },
      429,
      corsHeaders,
      { "Retry-After": String(ipLimit.retryAfterSec) }
    );
  }

  const contentLen = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLen) && contentLen > MAX_DEMO_BODY_BYTES) {
    return jsonResponse(
      { error: "payload_too_large", message: "Demo request body exceeds 16 KiB limit." },
      413,
      corsHeaders
    );
  }

  let rawText = "";
  if (request.body) {
    try {
      const bytes = await readStreamWithLimit(request.body, MAX_DEMO_BODY_BYTES);
      rawText = TEXT_DECODER.decode(bytes);
    } catch {
      return jsonResponse(
        { error: "payload_too_large", message: "Demo request body exceeds 16 KiB limit." },
        413,
        corsHeaders
      );
    }
  } else {
    rawText = await request.text();
    if (TEXT_ENCODER.encode(rawText).byteLength > MAX_DEMO_BODY_BYTES) {
      return jsonResponse(
        { error: "payload_too_large", message: "Demo request body exceeds 16 KiB limit." },
        413,
        corsHeaders
      );
    }
  }

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(rawText);
  } catch {
    return jsonResponse(
      { error: "invalid_json", message: "Request body must be valid JSON." },
      400,
      corsHeaders
    );
  }

  if (!isRecord(parsedBody)) {
    return jsonResponse(
      { error: "invalid_request", message: "Request body must be a JSON object." },
      400,
      corsHeaders
    );
  }

  const from = typeof parsedBody.from === "string" ? parsedBody.from.trim() : "";
  const subject = typeof parsedBody.subject === "string" ? parsedBody.subject.trim() : "";
  const body = typeof parsedBody.body === "string" ? parsedBody.body.trim() : "";

  if (!from || from.length > MAX_DEMO_FROM_LENGTH || /[\r\n]/.test(from) || !DEMO_EMAIL_PATTERN.test(from)) {
    return jsonResponse(
      { error: "invalid_from", message: "Provide a valid sender email address (max 254 chars)." },
      400,
      corsHeaders
    );
  }
  if (!subject || subject.length > MAX_DEMO_SUBJECT_LENGTH) {
    return jsonResponse(
      { error: "invalid_subject", message: "Subject is required (max 200 chars)." },
      400,
      corsHeaders
    );
  }
  if (!body || body.length > MAX_DEMO_TEXT_LENGTH) {
    return jsonResponse(
      { error: "invalid_body", message: "Message body is required (max 4000 chars)." },
      400,
      corsHeaders
    );
  }

  const domainValid = isValidPayDomain(env);
  if (!domainValid.ok) {
    return jsonResponse(
      {
        error: "pay_domain_unconfigured",
        message: "PAY_DOMAIN must be configured to a valid public hostname.",
      },
      503,
      corsHeaders
    );
  }

  const envelopeId = await sha256Hex(
    `${from}|${DEMO_RECIPIENT}|demo|${crypto.randomUUID()}`
  );
  const payUrl = buildPayUrl(envelopeId, env);
  if (!payUrl) {
    return jsonResponse(
      {
        error: "pay_domain_unconfigured",
        message: "PAY_DOMAIN must be configured to a valid public hostname.",
      },
      503,
      corsHeaders
    );
  }

  const quarantineToken = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
  const quarantineTokenHash = await sha256Hex(quarantineToken);
  const demoMessageId = `<demo-${envelopeId.slice(0, 16)}@${domainValid.domain}>`;
  const threadInfo = await deriveEmailThreadIds({
    messageId: demoMessageId,
    inReplyTo: null,
    referencesHeader: null,
    mailFrom: from,
    rcptTo: DEMO_RECIPIENT,
  });

  const authResults: EmailAuthResults = {
    dkim_pass: true,
    dmarc_pass: true,
    authserv_id_matched: false,
    raw_headers: ["demo-sandbox; dkim=pass; dmarc=pass; source=hosted-sandbox"],
  };

  const ttlMs = resolveTtlMs(env);
  const stub = env.QUARANTINE_DO.getByName(`quarantine:${envelopeId}`);
  const stored = await stub.storeQuarantinedEmail({
    envelope_id: envelopeId,
    quarantine_token_hash: quarantineTokenHash,
    mail_from: from,
    rcpt_to: DEMO_RECIPIENT,
    message_id: demoMessageId,
    in_reply_to: null,
    references_first: null,
    thread_id: threadInfo.thread_id,
    subject,
    from_address: from,
    to_addresses: [DEMO_RECIPIENT],
    text_body: body,
    html_body: null,
    stamp_envelope_json: "",
    has_embedded_stamp_envelope: false,
    auth_results: authResults,
    untrusted_stamp_hints: { "x-stamp-demo": "true" },
    attachments: [],
    ttl_ms: ttlMs,
  });

  console.log(
    JSON.stringify({
      event: "demo_quarantine_created",
      envelope_id_prefix: envelopeId.slice(0, 12),
      expires_at: stored.expires_at,
    })
  );

  return jsonResponse(
    {
      ok: true,
      envelope_id: envelopeId,
      pay_url: payUrl,
      expires_at: stored.expires_at,
    },
    201,
    corsHeaders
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
    const { headers: corsHeaders, originAllowed } = buildCorsHeaders(request, env);

    if (request.method === "OPTIONS") {
      if (!originAllowed) {
        return jsonResponse(
          { error: "cors_origin_denied", message: "Origin is not in CORS_ORIGINS allowlist." },
          403,
          corsHeaders
        );
      }
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    if ((request.method === "GET" || request.method === "HEAD") && pathname === "/") {
      if (env.ASSETS) {
        const assetResp = await env.ASSETS.fetch(request);
        const headers = new Headers(assetResp.headers);
        headers.set("x-content-type-options", "nosniff");
        return new Response(assetResp.body, {
          status: assetResp.status,
          statusText: assetResp.statusText,
          headers,
        });
      }
      return handleGetSandbox(env);
    }

    if (
      (request.method === "GET" || request.method === "HEAD") &&
      env.ASSETS &&
      (pathname.startsWith("/assets/") || pathname.startsWith("/originkit/"))
    ) {
      return await env.ASSETS.fetch(request);
    }

    if (request.method === "POST" && pathname === "/api/demo") {
      return await handlePostDemo(request, env, corsHeaders);
    }

    if (request.method === "GET" && pathname === "/health") {
      const domainValid = isValidPayDomain(env);
      return jsonResponse(
        {
          ok: true,
          service: "stamp-email-gateway",
          quarantine_ttl_hours: Number(env.QUARANTINE_TTL_HOURS ?? DEFAULT_TTL_HOURS),
          pay_domain_configured: domainValid.ok,
          pay_domain: domainValid.ok ? domainValid.domain : null,
          relay_mode: env.RELAY_SERVICE ? "service_binding" : "http",
          authserv_id: (env.AUTHSERV_ID || DEFAULT_AUTHSERV_ID).trim(),
          settlement_required: true,
        },
        200,
        corsHeaders
      );
    }

    const settleMatch = pathname.match(/^\/pay\/([0-9a-f]{64})\/settle$/);
    if (request.method === "POST" && settleMatch) {
      return await handleSettlePay(settleMatch[1], request, env, corsHeaders);
    }

    const payMatch = pathname.match(/^\/pay\/([0-9a-f]{64})$/);
    if (request.method === "GET" && payMatch) {
      return await handleGetPay(payMatch[1], request, env, corsHeaders);
    }

    // F-06 / P1.2: Quarantine read/delete strictly requires OPERATOR_API_TOKEN or per-quarantine token.
    // Unauthenticated callers always get 401 (no existence oracle).
    if (pathname.startsWith("/v1/quarantine/")) {
      const clientIp = getClientIp(request);
      const limitCheck = checkRateLimit(`quarantine:ip:${clientIp}`, 60, 60_000);
      if (!limitCheck.allowed) {
        return jsonResponse(
          { error: "rate_limited", message: "Too many quarantine API requests." },
          429,
          corsHeaders,
          { "Retry-After": String(limitCheck.retryAfterSec) }
        );
      }

      const providedToken = extractBearerOrQuarantineToken(request);
      if (!providedToken) {
        return jsonResponse(
          { error: "auth_required", message: "Quarantine API requires Authorization: Bearer <token> or X-Quarantine-Token." },
          401,
          corsHeaders
        );
      }

      const envelopeId = decodeURIComponent(pathname.slice("/v1/quarantine/".length));
      if (!SHA256_HEX_PATTERN.test(envelopeId)) {
        return jsonResponse(
          { error: "invalid_envelope_id", message: "Expected 64-char hex SHA-256 envelope_id." },
          400,
          corsHeaders
        );
      }

      const isOperator = isOperatorTokenMatch(providedToken, env);
      const stub = env.QUARANTINE_DO.getByName(`quarantine:${envelopeId}`);
      const record = await stub.getQuarantineRecord(envelopeId);

      if (!isOperator) {
        if (!record || !record.quarantine_token_hash) {
          return jsonResponse(
            { error: "unauthorized", message: "Invalid quarantine credentials." },
            401,
            corsHeaders
          );
        }
        const providedHash = await sha256Hex(providedToken);
        const hashMatches = timingSafeEqualBytes(
          TEXT_ENCODER.encode(record.quarantine_token_hash),
          TEXT_ENCODER.encode(providedHash)
        );
        if (!hashMatches) {
          return jsonResponse(
            { error: "unauthorized", message: "Invalid quarantine credentials." },
            401,
            corsHeaders
          );
        }
      }

      if (request.method === "GET") {
        if (!record) {
          return jsonResponse(
            { error: "not_found", message: "Quarantine record not found or expired." },
            404,
            corsHeaders
          );
        }
        return jsonResponse(
          { ok: true, record: sanitizeQuarantineRecordForResponse(record) },
          200,
          corsHeaders
        );
      }
      if (request.method === "DELETE") {
        const res = await stub.purgeQuarantineRecord(envelopeId);
        return jsonResponse({ ok: true, deleted: res.deleted }, 200, corsHeaders);
      }
    }

    return jsonResponse(
      { error: "not_found", message: `No route for ${request.method} ${pathname}` },
      404,
      corsHeaders
    );
  },
} satisfies ExportedHandler<Env>;
