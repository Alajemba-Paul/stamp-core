import { DurableObject } from "cloudflare:workers";
import type { Address, Hex } from "viem";
import {
  buildEip3009Domain,
  checkAuthorizationStateOnChain,
  getUsdcContractForNetwork,
  parseEip3009Signature,
  submitTransferWithAuthorizationOnChain,
  verifyTransferWithAuthorizationSignature,
  type ParsedEip3009Signature,
} from "./eip3009";
import {
  getCryptoRegistryCapabilities,
  getEncryptionAdapter,
  getSignatureAdapter,
  type EncAlg,
  type SigAlg,
} from "./crypto";

export type { SigAlg, EncAlg };

export interface Env {
  INBOX_DO: DurableObjectNamespace<InboxDO>;
  LOCK_DO: DurableObjectNamespace<PaymentLockDO>;
  DEFAULT_NETWORK: string;
  DEFAULT_PRICE_USDC: string;
  ALCHEMY_RPC_URL?: string;
  BASE_SEPOLIA_USDC_CONTRACT?: string;
  OWNER_SIG_PUBKEY?: string;
  RELAY_PAY_TO_ADDRESS?: string;
  RELAY_FACILITATOR_PRIVATE_KEY?: string;
  CORS_ORIGINS?: string;
  RELAY_GATEWAY_TOKEN?: string;
}

export type EnvelopeType = "peer_handoff" | "external_dm";
export type TrustLevel = "owner_verified" | "untrusted_external";
export type PaymentLockStatus = "PENDING" | "CONFIRMED" | "REVERTED";

export interface EnvelopeMetadata {
  content_type?: string;
  payload_kind?: "state_snapshot" | "message" | "draft_approval";
  compression?: "none" | "gzip" | "brotli" | "zstd";
  size_bytes?: number;
  ttl_seconds?: number;
}

export interface StampEnvelope {
  version: "1.0";
  type: EnvelopeType;
  sender_id: string;
  recipient_handle: string;
  thread_id: string;
  timestamp: string;
  action_ref: string;
  payload_hash: string;
  sig_alg: SigAlg;
  enc_alg: EncAlg;
  sender_pubkey: string;
  signature: string;
  ciphertext: string;
  nonce: string;
  ephemeral_pubkey?: string;
  encapsulated_key?: string;
  is_same_owner: boolean;
  trust_level?: TrustLevel;
  metadata?: EnvelopeMetadata;
}

export interface AckRequest {
  action_ref: string;
  recipient_handle: string;
  timestamp: string;
  sig_alg: SigAlg;
  recipient_pubkey: string;
  signature: string;
}

export interface X402PaymentPayload {
  x402Version?: number;
  network?: string;
  scheme?: string;
  accepted?: {
    scheme?: string;
    network?: string;
    amount?: string;
    asset?: string;
    payTo?: string;
  };
  payload?: {
    authorization?: {
      from?: string;
      to?: string;
      value?: string;
      validAfter?: string | number;
      validBefore?: string | number;
      nonce?: string;
    };
    signature?: string;
    v?: number | string;
    r?: string;
    s?: string;
  };
  // Also allow flat exact scheme fields directly for compact clients.
  from?: string;
  to?: string;
  value?: string;
  validAfter?: string | number;
  validBefore?: string | number;
  nonce?: string;
  signature?: string;
  v?: number | string;
  r?: string;
  s?: string;
}

interface NormalizedExactPayment {
  network: string;
  tokenContract: Address;
  from: Address;
  to: Address;
  value: string;
  validAfter: number;
  validBefore: number;
  nonce: Hex;
  sig: ParsedEip3009Signature;
}

interface PaymentLockRow {
  [key: string]: SqlStorageValue;
  lock_key: string;
  network: string;
  payment_from: string;
  nonce: string;
  action_ref: string;
  amount: string;
  status: PaymentLockStatus;
  tx_hash: string | null;
  error_reason: string | null;
  created_at: number;
  updated_at: number;
}

interface ReceiptRow {
  [key: string]: SqlStorageValue;
  action_ref: string;
  recipient_handle: string;
  sender_id: string;
  thread_id: string;
  payload_hash: string;
  type: EnvelopeType;
  payment_status: string;
  payment_lock_key: string | null;
  payment_tx_hash: string | null;
  trust_level: TrustLevel;
  received_at: number;
  acked_at: number | null;
}

interface MessageRow {
  [key: string]: SqlStorageValue;
  action_ref: string;
  version: string;
  type: EnvelopeType;
  sender_id: string;
  recipient_handle: string;
  thread_id: string;
  timestamp: string;
  payload_hash: string;
  sig_alg: SigAlg;
  enc_alg: EncAlg;
  sender_pubkey: string;
  signature: string;
  ciphertext: string;
  nonce: string;
  ephemeral_pubkey: string | null;
  encapsulated_key: string | null;
  is_same_owner: number;
  payment_status: string;
  payment_lock_key: string | null;
  payment_tx_hash: string | null;
  trust_level: TrustLevel;
  metadata_json: string | null;
  received_at: number;
  acked_at: number | null;
}

export interface DeliveryReceipt {
  action_ref: string;
  recipient_handle: string;
  sender_id: string;
  thread_id: string;
  payload_hash: string;
  type: EnvelopeType;
  payment_status: string;
  payment_lock_key: string | null;
  payment_tx_hash: string | null;
  trust_level: TrustLevel;
  received_at: number;
  acked_at: number | null;
}

export interface StoredInboxMessage {
  action_ref: string;
  version: string;
  type: EnvelopeType;
  sender_id: string;
  recipient_handle: string;
  thread_id: string;
  timestamp: string;
  payload_hash: string;
  sig_alg: SigAlg;
  enc_alg: EncAlg;
  sender_pubkey: string;
  signature: string;
  ciphertext: string;
  nonce: string;
  ephemeral_pubkey?: string;
  encapsulated_key?: string;
  is_same_owner: boolean;
  payment_status: string;
  payment_tx_hash?: string;
  trust_level: TrustLevel;
  metadata?: EnvelopeMetadata;
  received_at: number;
}

interface AcquireLockInput {
  lock_key: string;
  network: string;
  payment_from: string;
  nonce: string;
  action_ref: string;
  amount: string;
}

interface AcquireLockResult {
  acquired: boolean;
  lock: PaymentLockRow;
}

interface StoreMessageInput {
  envelope: StampEnvelope;
  payment_status: string;
  payment_lock_key: string | null;
  payment_tx_hash: string | null;
  trust_level: TrustLevel;
}

interface StoreMessageResult {
  inserted: boolean;
  receipt: DeliveryReceipt;
}

interface SettlementOutcome {
  ok: boolean;
  definitiveRevert: boolean;
  txHash?: string;
  mode: "eip3009_onchain_settled";
  error?: string;
}

const MAX_CIPHERTEXT_BYTES = 256 * 1024; // 256 KiB decoded ciphertext cap
const MAX_REQUEST_BODY_BYTES = 512 * 1024; // 512 KiB raw JSON body cap
const AUTH_TIMESTAMP_SKEW_MS = 5 * 60 * 1000; // ±5 minutes replay window

const SUPPORTED_SIG_ALGS = new Set<SigAlg>(["ed25519", "ml-dsa-65"]);
const SUPPORTED_ENC_ALGS = new Set<EncAlg>([
  "x25519-aes256gcm",
  "ml-kem-768",
  "ml-kem-768-aes256gcm",
]);
const SUPPORTED_NETWORKS = new Set(["eip155:84532", "eip155:8453"]);
const FORBIDDEN_PLAINTEXT_FIELDS = [
  "plaintext",
  "body",
  "text",
  "message",
  "content",
  "html",
] as const;
const HANDLE_PATTERN = /^[a-zA-Z0-9._-]+(@[a-zA-Z0-9.-]+)?$/;
const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/;
const EVM_ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/;
const BYTES32_HEX_PATTERN = /^0x[0-9a-fA-F]{64}$/;
const UINT_STRING_PATTERN = /^[0-9]+$/;
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const DEFAULT_BASE_SEPOLIA_USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();

// ---------------------------------------------------------------------------
// Encoding & Web Crypto Helpers
// ---------------------------------------------------------------------------

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const normalized = hex.startsWith("0x") || hex.startsWith("0X") ? hex.slice(2) : hex;
  if (normalized.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(normalized)) {
    throw new Error("Invalid hex encoding");
  }
  const bytes = new Uint8Array(normalized.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(normalized.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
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

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function encodeJsonBase64(value: unknown): string {
  return bytesToBase64(TEXT_ENCODER.encode(JSON.stringify(value)));
}

function decodeJsonBase64<T>(b64: string): T {
  const bytes = base64ToBytes(b64);
  return JSON.parse(TEXT_DECODER.decode(bytes)) as T;
}

function decodeFlexibleBytes(encoded: string): Uint8Array {
  const trimmed = encoded.trim();
  if (/^(0x|0X)?[0-9a-fA-F]+$/.test(trimmed) && trimmed.replace(/^0x/i, "").length % 2 === 0) {
    // Disambiguate pure-hex keys/signatures cleanly when length matches Ed25519 (32B or 64B) or prefixed with 0x.
    const rawHex = trimmed.replace(/^0x/i, "");
    if (trimmed.startsWith("0x") || trimmed.startsWith("0X") || rawHex.length === 64 || rawHex.length === 128) {
      return hexToBytes(trimmed);
    }
  }
  return base64ToBytes(trimmed);
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const bytes = typeof input === "string" ? TEXT_ENCODER.encode(input) : input;
  const digest = await crypto.subtle.digest("SHA-256", toArrayBuffer(bytes));
  return bytesToHex(new Uint8Array(digest));
}

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.byteLength; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

// ---------------------------------------------------------------------------
// Crypto-Agile Signature Verification Registry (delegates to ./crypto)
// ---------------------------------------------------------------------------

async function verifySignature(
  sigAlg: SigAlg,
  canonicalMessage: string,
  signatureEncoded: string,
  pubkeyEncoded: string
): Promise<{ ok: boolean; status?: number; errorCode?: string; error?: string }> {
  const adapter = getSignatureAdapter(sigAlg);
  if (!adapter) {
    return {
      ok: false,
      status: 501,
      errorCode: "unsupported_sig_alg",
      error: `Signature algorithm '${sigAlg}' adapter is not installed on this relay.`,
    };
  }
  try {
    const pubkeyBytes = decodeFlexibleBytes(pubkeyEncoded);
    const sigBytes = decodeFlexibleBytes(signatureEncoded);
    const msgBytes = TEXT_ENCODER.encode(canonicalMessage);
    return await adapter.verify(msgBytes, sigBytes, pubkeyBytes);
  } catch (err) {
    return {
      ok: false,
      status: 400,
      errorCode: "malformed_crypto_encoding",
      error: `Malformed key or signature encoding: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export function buildCanonicalEnvelopeSigningPayload(env: StampEnvelope): string {
  return [
    "STAMP-v1",
    env.version,
    env.type,
    env.sender_id,
    env.recipient_handle,
    env.thread_id,
    env.timestamp,
    env.action_ref,
    env.payload_hash,
    env.sig_alg,
    env.enc_alg,
    env.nonce,
    String(env.is_same_owner),
  ].join("\n");
}

export function buildCanonicalAckSigningPayload(
  ack: Pick<AckRequest, "action_ref" | "recipient_handle" | "timestamp" | "sig_alg">
): string {
  return [
    "STAMP-ACK-v1",
    ack.action_ref,
    ack.recipient_handle,
    ack.timestamp,
    ack.sig_alg,
  ].join("\n");
}

export function buildCanonicalListInboxSigningPayload(params: {
  recipient_handle: string;
  timestamp: string;
  sig_alg: SigAlg;
}): string {
  return [
    "STAMP-LIST-v1",
    params.recipient_handle,
    params.timestamp,
    params.sig_alg,
  ].join("\n");
}

export async function computeActionRef(
  senderId: string,
  recipientHandle: string,
  payloadHash: string,
  threadId: string
): Promise<string> {
  return sha256Hex(`${senderId}${recipientHandle}${payloadHash}${threadId}`);
}

// ---------------------------------------------------------------------------
// Envelope Validation & Zero-Knowledge Guardrails
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidIsoTimestamp(value: string): boolean {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed);
}

function isTimestampWithinSkew(value: string, maxSkewMs = AUTH_TIMESTAMP_SKEW_MS): boolean {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return false;
  return Math.abs(Date.now() - parsed) <= maxSkewMs;
}

async function validateEnvelope(
  raw: unknown
): Promise<{ ok: true; envelope: StampEnvelope } | { ok: false; status?: number; error: string }> {
  if (!isRecord(raw)) {
    return { ok: false, error: "Envelope must be a JSON object." };
  }

  for (const field of FORBIDDEN_PLAINTEXT_FIELDS) {
    if (field in raw) {
      return {
        ok: false,
        error: `Zero-knowledge violation: plaintext field '${field}' is forbidden on the relay.`,
      };
    }
  }

  const allowedKeys = new Set([
    "version",
    "type",
    "sender_id",
    "recipient_handle",
    "thread_id",
    "timestamp",
    "action_ref",
    "payload_hash",
    "sig_alg",
    "enc_alg",
    "sender_pubkey",
    "signature",
    "ciphertext",
    "nonce",
    "ephemeral_pubkey",
    "encapsulated_key",
    "is_same_owner",
    "trust_level",
    "metadata",
  ]);
  for (const key of Object.keys(raw)) {
    if (!allowedKeys.has(key)) {
      return { ok: false, error: `Unknown envelope property '${key}'.` };
    }
  }

  if (raw.version !== "1.0") {
    return { ok: false, error: "Envelope 'version' must be '1.0'." };
  }
  if (raw.type !== "peer_handoff" && raw.type !== "external_dm") {
    return { ok: false, error: "Envelope 'type' must be 'peer_handoff' or 'external_dm'." };
  }
  if (typeof raw.sender_id !== "string" || raw.sender_id.length < 1 || raw.sender_id.length > 256) {
    return { ok: false, error: "Invalid 'sender_id'." };
  }
  if (
    typeof raw.recipient_handle !== "string" ||
    raw.recipient_handle.length < 1 ||
    raw.recipient_handle.length > 256 ||
    !HANDLE_PATTERN.test(raw.recipient_handle)
  ) {
    return { ok: false, error: "Invalid 'recipient_handle'." };
  }
  if (typeof raw.thread_id !== "string" || raw.thread_id.length < 1 || raw.thread_id.length > 128) {
    return { ok: false, error: "Invalid 'thread_id'." };
  }
  if (typeof raw.timestamp !== "string" || !isValidIsoTimestamp(raw.timestamp)) {
    return { ok: false, error: "Invalid ISO-8601 'timestamp'." };
  }
  if (typeof raw.sig_alg !== "string" || !SUPPORTED_SIG_ALGS.has(raw.sig_alg as SigAlg)) {
    return { ok: false, error: "Invalid or missing 'sig_alg' (expected 'ed25519' or 'ml-dsa-65')." };
  }
  if (typeof raw.enc_alg !== "string" || !SUPPORTED_ENC_ALGS.has(raw.enc_alg as EncAlg)) {
    return {
      ok: false,
      error: "Invalid or missing 'enc_alg' (expected 'x25519-aes256gcm', 'ml-kem-768', or 'ml-kem-768-aes256gcm').",
    };
  }
  if (typeof raw.sender_pubkey !== "string" || raw.sender_pubkey.length < 16) {
    return { ok: false, error: "Invalid 'sender_pubkey'." };
  }
  if (typeof raw.signature !== "string" || raw.signature.length < 32) {
    return { ok: false, error: "Invalid 'signature'." };
  }
  if (typeof raw.ciphertext !== "string" || raw.ciphertext.length < 1) {
    return { ok: false, error: "Invalid 'ciphertext'." };
  }
  if (typeof raw.nonce !== "string" || raw.nonce.length < 12 || raw.nonce.length > 128) {
    return { ok: false, error: "Invalid 'nonce'." };
  }
  if (typeof raw.is_same_owner !== "boolean") {
    return { ok: false, error: "Envelope 'is_same_owner' must be a boolean." };
  }
  if (raw.type === "peer_handoff" && !raw.is_same_owner) {
    return { ok: false, error: "peer_handoff requires is_same_owner=true." };
  }
  if (raw.type === "external_dm" && raw.is_same_owner) {
    return { ok: false, error: "external_dm cannot claim is_same_owner=true." };
  }
  if (raw.payload_hash !== undefined && (typeof raw.payload_hash !== "string" || !SHA256_HEX_PATTERN.test(raw.payload_hash))) {
    return { ok: false, error: "Invalid 'payload_hash' (expected 64-char lowercase hex SHA-256)." };
  }
  if (raw.action_ref !== undefined && (typeof raw.action_ref !== "string" || !SHA256_HEX_PATTERN.test(raw.action_ref))) {
    return { ok: false, error: "Invalid 'action_ref' (expected 64-char lowercase hex SHA-256)." };
  }
  if (raw.metadata !== undefined) {
    if (!isRecord(raw.metadata)) {
      return { ok: false, error: "Envelope 'metadata' must be an object." };
    }
    const allowedMeta = new Set([
      "content_type",
      "payload_kind",
      "compression",
      "size_bytes",
      "ttl_seconds",
    ]);
    for (const k of Object.keys(raw.metadata)) {
      if (!allowedMeta.has(k)) {
        return { ok: false, error: `Unknown metadata property '${k}'.` };
      }
    }
  }

  if (raw.ciphertext.length > Math.ceil((MAX_CIPHERTEXT_BYTES * 4) / 3) + 16) {
    return {
      ok: false,
      status: 413,
      error: `Ciphertext exceeds maximum allowed size of ${MAX_CIPHERTEXT_BYTES} bytes.`,
    };
  }

  let ciphertextBytes: Uint8Array;
  try {
    ciphertextBytes = base64ToBytes(raw.ciphertext);
  } catch {
    return { ok: false, error: "Envelope 'ciphertext' must be valid Base64." };
  }

  if (ciphertextBytes.byteLength > MAX_CIPHERTEXT_BYTES) {
    return {
      ok: false,
      status: 413,
      error: `Decoded ciphertext exceeds maximum allowed size of ${MAX_CIPHERTEXT_BYTES} bytes.`,
    };
  }

  const computedPayloadHash = await sha256Hex(ciphertextBytes);
  if (typeof raw.payload_hash !== "string" || raw.payload_hash !== computedPayloadHash) {
    return { ok: false, error: "Envelope 'payload_hash' does not match SHA-256 of decoded ciphertext." };
  }

  const computedActionRef = await computeActionRef(
    raw.sender_id,
    raw.recipient_handle,
    computedPayloadHash,
    raw.thread_id
  );
  if (typeof raw.action_ref !== "string" || raw.action_ref !== computedActionRef) {
    return {
      ok: false,
      error: "Envelope 'action_ref' does not match SHA-256(sender_id + recipient_handle + payload_hash + thread_id).",
    };
  }

  const trustLevel: TrustLevel =
    raw.type === "peer_handoff" ? "owner_verified" : "untrusted_external";
  if (raw.trust_level !== undefined && raw.trust_level !== trustLevel) {
    return { ok: false, error: `Envelope 'trust_level' must be '${trustLevel}' for type '${raw.type}'.` };
  }

  return {
    ok: true,
    envelope: {
      version: "1.0",
      type: raw.type,
      sender_id: raw.sender_id,
      recipient_handle: raw.recipient_handle,
      thread_id: raw.thread_id,
      timestamp: raw.timestamp,
      action_ref: computedActionRef,
      payload_hash: computedPayloadHash,
      sig_alg: raw.sig_alg as SigAlg,
      enc_alg: raw.enc_alg as EncAlg,
      sender_pubkey: raw.sender_pubkey,
      signature: raw.signature,
      ciphertext: raw.ciphertext,
      nonce: raw.nonce,
      ephemeral_pubkey: typeof raw.ephemeral_pubkey === "string" ? raw.ephemeral_pubkey : undefined,
      encapsulated_key: typeof raw.encapsulated_key === "string" ? raw.encapsulated_key : undefined,
      is_same_owner: raw.is_same_owner,
      trust_level: trustLevel,
      metadata: raw.metadata as EnvelopeMetadata | undefined,
    },
  };
}

// ---------------------------------------------------------------------------
// x402 v2 Protocol Helpers & Base Sepolia Verification Hook
// ---------------------------------------------------------------------------

function isValidNonZeroPayee(address: string | undefined): address is Address {
  if (!address) return false;
  const trimmed = address.trim();
  return EVM_ADDRESS_PATTERN.test(trimmed) && trimmed.toLowerCase() !== ZERO_ADDRESS;
}

function isValidFacilitatorKey(key: string | undefined): key is Hex {
  if (!key) return false;
  return /^0x[0-9a-fA-F]{64}$/.test(key.trim());
}

function buildPaymentRequiredHeader(env: Env, resourceUrl: string): string | null {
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

  return encodeJsonBase64({
    x402Version: 2,
    error: "PAYMENT_REQUIRED",
    resource: {
      url: resourceUrl,
      description: "STAMP v1 external_dm relay delivery",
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
        extra: {
          name: "USDC",
          version: "2",
        },
      },
    ],
  });
}

function parsePaymentSignatureHeader(
  headerValue: string,
  env: Env,
  expectedActionRef: string
):
  | { ok: true; payment: NormalizedExactPayment }
  | { ok: false; status: number; errorCode: string; error: string } {
  if (!isValidNonZeroPayee(env.RELAY_PAY_TO_ADDRESS)) {
    return {
      ok: false,
      status: 503,
      errorCode: "payment_payee_unconfigured",
      error: "RELAY_PAY_TO_ADDRESS secret is not configured (or is zero address).",
    };
  }

  let decoded: X402PaymentPayload;
  try {
    decoded = decodeJsonBase64<X402PaymentPayload>(headerValue);
  } catch {
    return {
      ok: false,
      status: 400,
      errorCode: "invalid_payment_signature",
      error: "PAYMENT-SIGNATURE header must be valid Base64-encoded JSON.",
    };
  }

  if (typeof decoded !== "object" || decoded === null || Array.isArray(decoded)) {
    return {
      ok: false,
      status: 400,
      errorCode: "invalid_payment_signature",
      error: "PAYMENT-SIGNATURE payload must be a JSON object.",
    };
  }

  const auth = isRecord(decoded.payload?.authorization)
    ? decoded.payload.authorization
    : decoded;

  const expectedNetwork = (env.DEFAULT_NETWORK || "eip155:84532").toLowerCase();
  const network = String(
    decoded.accepted?.network ?? decoded.network ?? expectedNetwork
  ).toLowerCase();

  if (!SUPPORTED_NETWORKS.has(network)) {
    return {
      ok: false,
      status: 400,
      errorCode: "invalid_payment_network",
      error: `Unsupported CAIP-2 network '${network}'. Expected 'eip155:84532' or 'eip155:8453'.`,
    };
  }
  if (network !== expectedNetwork) {
    return {
      ok: false,
      status: 400,
      errorCode: "payment_network_mismatch",
      error: `Payment network '${network}' does not match required network '${expectedNetwork}'.`,
    };
  }

  const tokenContract = getUsdcContractForNetwork(
    network,
    network === "eip155:84532" ? env.BASE_SEPOLIA_USDC_CONTRACT : undefined
  );

  if (
    typeof decoded.accepted?.asset === "string" &&
    decoded.accepted.asset.trim().length > 0 &&
    decoded.accepted.asset.trim().toLowerCase() !== tokenContract.toLowerCase()
  ) {
    return {
      ok: false,
      status: 400,
      errorCode: "payment_asset_mismatch",
      error: `Payment asset '${decoded.accepted.asset}' does not match required USDC contract '${tokenContract}'.`,
    };
  }

  const from = auth.from;
  const to = auth.to;
  const value = auth.value;
  const validAfterRaw = auth.validAfter;
  const validBeforeRaw = auth.validBefore;
  const nonce = auth.nonce;

  const sigParsed = parseEip3009Signature({
    signature: decoded.payload?.signature ?? decoded.signature,
    v: decoded.payload?.v ?? decoded.v,
    r: decoded.payload?.r ?? decoded.r,
    s: decoded.payload?.s ?? decoded.s,
  });
  if (!sigParsed.ok) {
    return {
      ok: false,
      status: 400,
      errorCode: "invalid_payment_signature",
      error: sigParsed.error,
    };
  }

  if (typeof from !== "string" || !EVM_ADDRESS_PATTERN.test(from)) {
    return {
      ok: false,
      status: 400,
      errorCode: "invalid_payment_signature",
      error: "Invalid x402 'from' address.",
    };
  }
  if (typeof to !== "string" || !EVM_ADDRESS_PATTERN.test(to)) {
    return {
      ok: false,
      status: 400,
      errorCode: "invalid_payment_signature",
      error: "Invalid x402 'to' address.",
    };
  }
  if (from.toLowerCase() === to.toLowerCase()) {
    return {
      ok: false,
      status: 400,
      errorCode: "self_payment_not_allowed",
      error: "x402 'from' and 'to' addresses must differ.",
    };
  }
  if (typeof value !== "string" || !UINT_STRING_PATTERN.test(value)) {
    return {
      ok: false,
      status: 400,
      errorCode: "invalid_payment_signature",
      error: "Invalid x402 'value' (must be atomic unit decimal string).",
    };
  }
  if (typeof nonce !== "string" || !BYTES32_HEX_PATTERN.test(nonce)) {
    return {
      ok: false,
      status: 400,
      errorCode: "invalid_payment_signature",
      error: "Invalid x402 'nonce' (must be 32-byte 0x-prefixed hex).",
    };
  }

  // P0.2: Bind EIP-3009 authorization nonce directly to this envelope's action_ref.
  const expectedNonce = `0x${expectedActionRef.toLowerCase()}`;
  if (nonce.toLowerCase() !== expectedNonce) {
    return {
      ok: false,
      status: 400,
      errorCode: "payment_nonce_action_mismatch",
      error: "x402 'nonce' must equal '0x' + envelope.action_ref to bind payment to this message.",
    };
  }

  const validAfter = Number(validAfterRaw);
  const validBefore = Number(validBeforeRaw);
  if (!Number.isFinite(validAfter) || !Number.isFinite(validBefore)) {
    return {
      ok: false,
      status: 400,
      errorCode: "invalid_payment_signature",
      error: "Invalid x402 'validAfter' or 'validBefore' timestamp.",
    };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (nowSec < validAfter) {
    return {
      ok: false,
      status: 400,
      errorCode: "payment_not_yet_valid",
      error: "x402 authorization is not yet valid (validAfter in future).",
    };
  }
  if (nowSec > validBefore) {
    return {
      ok: false,
      status: 400,
      errorCode: "payment_expired",
      error: "x402 authorization has expired (validBefore passed).",
    };
  }

  const requiredPrice = BigInt(env.DEFAULT_PRICE_USDC || "50000");
  if (BigInt(value) < requiredPrice) {
    return {
      ok: false,
      status: 400,
      errorCode: "insufficient_payment_amount",
      error: `Insufficient x402 amount '${value}'. Minimum required is '${requiredPrice.toString()}'.`,
    };
  }

  if (env.RELAY_PAY_TO_ADDRESS.trim().toLowerCase() !== to.toLowerCase()) {
    return {
      ok: false,
      status: 400,
      errorCode: "payment_payee_mismatch",
      error: "x402 'to' address does not match relay payTo address.",
    };
  }

  return {
    ok: true,
    payment: {
      network,
      tokenContract,
      from: from.toLowerCase() as Address,
      to: to.toLowerCase() as Address,
      value,
      validAfter,
      validBefore,
      nonce: nonce.toLowerCase() as Hex,
      sig: sigParsed.sig,
    },
  };
}

/**
 * Verifies and settles EIP-3009 `transferWithAuthorization` on-chain.
 * Fail-closed invariant (P0.1):
 *   - Requires BOTH `ALCHEMY_RPC_URL` and `RELAY_FACILITATOR_PRIVATE_KEY`.
 *   - Checks `eth_chainId` and `authorizationState(from, nonce) == false`.
 *   - Submits `transferWithAuthorization` on-chain, waits for mined receipt
 *     with `status === "success"`, and re-checks `authorizationState == true`.
 *   - Never synthesizes fake tx hashes or confirms unsettled authorizations.
 */
async function verifyAndSettleX402Payment(
  payment: NormalizedExactPayment,
  _actionRef: string,
  env: Env
): Promise<SettlementOutcome & { status?: number; errorCode?: string }> {
  if (!env.ALCHEMY_RPC_URL || env.ALCHEMY_RPC_URL.trim().length === 0) {
    return {
      ok: false,
      definitiveRevert: false,
      status: 503,
      errorCode: "payment_rpc_unconfigured",
      mode: "eip3009_onchain_settled",
      error: "ALCHEMY_RPC_URL is not configured; refusing to confirm unsettled payment.",
    };
  }

  if (!isValidFacilitatorKey(env.RELAY_FACILITATOR_PRIVATE_KEY)) {
    return {
      ok: false,
      definitiveRevert: false,
      status: 503,
      errorCode: "payment_facilitator_unconfigured",
      mode: "eip3009_onchain_settled",
      error: "RELAY_FACILITATOR_PRIVATE_KEY is not configured; refusing to confirm unsettled payment.",
    };
  }

  const rpcUrl = env.ALCHEMY_RPC_URL.trim();
  const facilitatorKey = env.RELAY_FACILITATOR_PRIVATE_KEY.trim() as Hex;
  const expectedChainIdHex = payment.network === "eip155:8453" ? "0x2105" : "0x14a34";

  try {
    const rpcResp = await fetch(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "eth_chainId",
        params: [],
      }),
    });

    if (!rpcResp.ok) {
      return {
        ok: false,
        definitiveRevert: false,
        mode: "eip3009_onchain_settled",
        error: `Alchemy RPC HTTP ${rpcResp.status}`,
      };
    }

    const rpcJson = (await rpcResp.json()) as {
      result?: string;
      error?: { message?: string };
    };
    if (rpcJson.error) {
      return {
        ok: false,
        definitiveRevert: false,
        mode: "eip3009_onchain_settled",
        error: rpcJson.error.message ?? "Alchemy RPC returned an error.",
      };
    }
    if (!rpcJson.result || rpcJson.result.toLowerCase() !== expectedChainIdHex) {
      return {
        ok: false,
        definitiveRevert: true,
        mode: "eip3009_onchain_settled",
        error: `RPC chainId mismatch: expected ${expectedChainIdHex}, got ${rpcJson.result ?? "null"}.`,
      };
    }

    // On-chain EIP-3009 replay protection: authorizationState(from, nonce) must be false.
    const authState = await checkAuthorizationStateOnChain(
      rpcUrl,
      payment.tokenContract,
      payment.from,
      payment.nonce
    );
    if (!authState.ok) {
      return {
        ok: false,
        definitiveRevert: authState.definitiveRevert,
        mode: "eip3009_onchain_settled",
        error: authState.error,
      };
    }
    if (authState.used) {
      return {
        ok: false,
        definitiveRevert: true,
        mode: "eip3009_onchain_settled",
        error: "authorization_already_used: EIP-3009 authorizationState(from, nonce) is already true on-chain.",
      };
    }

    const txResult = await submitTransferWithAuthorizationOnChain({
      rpcUrl,
      network: payment.network,
      tokenContract: payment.tokenContract,
      facilitatorPrivateKey: facilitatorKey,
      auth: {
        from: payment.from,
        to: payment.to,
        value: BigInt(payment.value),
        validAfter: BigInt(payment.validAfter),
        validBefore: BigInt(payment.validBefore),
        nonce: payment.nonce,
      },
      sig: payment.sig,
    });
    if (!txResult.ok) {
      return {
        ok: false,
        definitiveRevert: txResult.definitiveRevert,
        mode: "eip3009_onchain_settled",
        error: txResult.error,
      };
    }
    if (!BYTES32_HEX_PATTERN.test(txResult.txHash)) {
      return {
        ok: false,
        definitiveRevert: false,
        mode: "eip3009_onchain_settled",
        error: "Facilitator returned malformed transaction hash.",
      };
    }

    return {
      ok: true,
      definitiveRevert: false,
      txHash: txResult.txHash,
      mode: "eip3009_onchain_settled",
    };
  } catch (err) {
    // Network ambiguity: keep PaymentLockDO in PENDING so nonce cannot be double-spent.
    return {
      ok: false,
      definitiveRevert: false,
      mode: "eip3009_onchain_settled",
      error: `Alchemy RPC unreachable: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

// ---------------------------------------------------------------------------
// Durable Object 1: PaymentLockDO (Keyed strictly by lock:{network}:{from}:{nonce})
// ---------------------------------------------------------------------------

export class PaymentLockDO extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS payment_locks (
          lock_key TEXT PRIMARY KEY,
          network TEXT NOT NULL,
          payment_from TEXT NOT NULL,
          nonce TEXT NOT NULL,
          action_ref TEXT NOT NULL,
          amount TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('PENDING', 'CONFIRMED', 'REVERTED')),
          tx_hash TEXT,
          error_reason TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
      `);
    });
  }

  /**
   * Zero-await atomic check-and-insert lock acquisition.
   * No short TTL expiry: once inserted as PENDING, the nonce stays locked until
   * explicitly resolved to CONFIRMED or REVERTED after settlement completes.
   */
  acquireLock(input: AcquireLockInput): AcquireLockResult {
    const now = Date.now();
    const insertedRows = this.ctx.storage.sql
      .exec<{ lock_key: string }>(
        `INSERT OR IGNORE INTO payment_locks (
          lock_key, network, payment_from, nonce, action_ref, amount,
          status, tx_hash, error_reason, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'PENDING', NULL, NULL, ?, ?)
        RETURNING lock_key`,
        input.lock_key,
        input.network,
        input.payment_from,
        input.nonce,
        input.action_ref,
        input.amount,
        now,
        now
      )
      .toArray();

    const row = this.ctx.storage.sql
      .exec<PaymentLockRow>(
        `SELECT * FROM payment_locks WHERE lock_key = ?`,
        input.lock_key
      )
      .one();

    return {
      acquired: insertedRows.length === 1,
      lock: row,
    };
  }

  resolveLock(
    lockKey: string,
    status: "CONFIRMED" | "REVERTED",
    txHash: string | null,
    errorReason: string | null
  ): PaymentLockRow {
    const now = Date.now();
    this.ctx.storage.sql.exec(
      `UPDATE payment_locks
       SET status = ?, tx_hash = ?, error_reason = ?, updated_at = ?
       WHERE lock_key = ? AND status = 'PENDING'`,
      status,
      txHash,
      errorReason,
      now,
      lockKey
    );

    return this.ctx.storage.sql
      .exec<PaymentLockRow>(
        `SELECT * FROM payment_locks WHERE lock_key = ?`,
        lockKey
      )
      .one();
  }

  getLock(lockKey: string): PaymentLockRow | null {
    const rows = this.ctx.storage.sql
      .exec<PaymentLockRow>(
        `SELECT * FROM payment_locks WHERE lock_key = ?`,
        lockKey
      )
      .toArray();
    return rows.length > 0 ? rows[0] : null;
  }
}

// ---------------------------------------------------------------------------
// Durable Object 2: InboxDO (Keyed strictly by inbox:{recipient_handle})
// Stores ONLY ciphertext and routing metadata. Never locks or verifies payments.
// ---------------------------------------------------------------------------

export class InboxDO extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS receipts (
          action_ref TEXT PRIMARY KEY,
          recipient_handle TEXT NOT NULL,
          sender_id TEXT NOT NULL,
          thread_id TEXT NOT NULL,
          payload_hash TEXT NOT NULL,
          type TEXT NOT NULL CHECK (type IN ('peer_handoff', 'external_dm')),
          payment_status TEXT NOT NULL,
          payment_lock_key TEXT,
          payment_tx_hash TEXT,
          trust_level TEXT NOT NULL CHECK (trust_level IN ('owner_verified', 'untrusted_external')),
          received_at INTEGER NOT NULL,
          acked_at INTEGER
        );

        CREATE TABLE IF NOT EXISTS messages (
          action_ref TEXT PRIMARY KEY,
          version TEXT NOT NULL,
          type TEXT NOT NULL CHECK (type IN ('peer_handoff', 'external_dm')),
          sender_id TEXT NOT NULL,
          recipient_handle TEXT NOT NULL,
          thread_id TEXT NOT NULL,
          timestamp TEXT NOT NULL,
          payload_hash TEXT NOT NULL,
          sig_alg TEXT NOT NULL,
          enc_alg TEXT NOT NULL,
          sender_pubkey TEXT NOT NULL,
          signature TEXT NOT NULL,
          ciphertext TEXT NOT NULL,
          nonce TEXT NOT NULL,
          ephemeral_pubkey TEXT,
          encapsulated_key TEXT,
          is_same_owner INTEGER NOT NULL,
          payment_status TEXT NOT NULL,
          payment_lock_key TEXT,
          payment_tx_hash TEXT,
          trust_level TEXT NOT NULL CHECK (trust_level IN ('owner_verified', 'untrusted_external')),
          metadata_json TEXT,
          received_at INTEGER NOT NULL,
          acked_at INTEGER
        );

        CREATE INDEX IF NOT EXISTS idx_messages_recipient_received
          ON messages (recipient_handle, received_at);
      `);
    });
  }

  getReceipt(actionRef: string): DeliveryReceipt | null {
    const rows = this.ctx.storage.sql
      .exec<ReceiptRow>(`SELECT * FROM receipts WHERE action_ref = ?`, actionRef)
      .toArray();
    return rows.length > 0 ? this.toReceipt(rows[0]) : null;
  }

  storeMessage(input: StoreMessageInput): StoreMessageResult {
    const { envelope } = input;
    const now = Date.now();

    return this.ctx.storage.transactionSync(() => {
      // Idempotency invariant: INSERT OR IGNORE on action_ref preserves original receipt
      // even after a signed ACK deletes the hot ciphertext from `messages`.
      const insertedRows = this.ctx.storage.sql
        .exec<{ action_ref: string }>(
          `INSERT OR IGNORE INTO receipts (
            action_ref, recipient_handle, sender_id, thread_id, payload_hash, type,
            payment_status, payment_lock_key, payment_tx_hash, trust_level, received_at, acked_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
          RETURNING action_ref`,
          envelope.action_ref,
          envelope.recipient_handle,
          envelope.sender_id,
          envelope.thread_id,
          envelope.payload_hash,
          envelope.type,
          input.payment_status,
          input.payment_lock_key,
          input.payment_tx_hash,
          input.trust_level,
          now
        )
        .toArray();

      const inserted = insertedRows.length === 1;

      if (inserted) {
        this.ctx.storage.sql.exec(
          `INSERT OR IGNORE INTO messages (
            action_ref, version, type, sender_id, recipient_handle, thread_id, timestamp,
            payload_hash, sig_alg, enc_alg, sender_pubkey, signature, ciphertext, nonce,
            ephemeral_pubkey, encapsulated_key, is_same_owner, payment_status,
            payment_lock_key, payment_tx_hash, trust_level, metadata_json, received_at, acked_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
          envelope.action_ref,
          envelope.version,
          envelope.type,
          envelope.sender_id,
          envelope.recipient_handle,
          envelope.thread_id,
          envelope.timestamp,
          envelope.payload_hash,
          envelope.sig_alg,
          envelope.enc_alg,
          envelope.sender_pubkey,
          envelope.signature,
          envelope.ciphertext,
          envelope.nonce,
          envelope.ephemeral_pubkey ?? null,
          envelope.encapsulated_key ?? null,
          envelope.is_same_owner ? 1 : 0,
          input.payment_status,
          input.payment_lock_key,
          input.payment_tx_hash,
          input.trust_level,
          envelope.metadata ? JSON.stringify(envelope.metadata) : null,
          now
        );
      }

      const row = this.ctx.storage.sql
        .exec<ReceiptRow>(
          `SELECT * FROM receipts WHERE action_ref = ?`,
          envelope.action_ref
        )
        .one();

      return { inserted, receipt: this.toReceipt(row) };
    });
  }

  listMessages(recipientHandle: string, limit: number): StoredInboxMessage[] {
    const safeLimit = Math.max(1, Math.min(limit, 100));
    const rows = this.ctx.storage.sql
      .exec<MessageRow>(
        `SELECT * FROM messages
         WHERE recipient_handle = ? AND acked_at IS NULL
         ORDER BY received_at ASC
         LIMIT ?`,
        recipientHandle,
        safeLimit
      )
      .toArray();

    return rows.map((row) => ({
      action_ref: row.action_ref,
      version: row.version,
      type: row.type,
      sender_id: row.sender_id,
      recipient_handle: row.recipient_handle,
      thread_id: row.thread_id,
      timestamp: row.timestamp,
      payload_hash: row.payload_hash,
      sig_alg: row.sig_alg,
      enc_alg: row.enc_alg,
      sender_pubkey: row.sender_pubkey,
      signature: row.signature,
      ciphertext: row.ciphertext,
      nonce: row.nonce,
      ephemeral_pubkey: row.ephemeral_pubkey ?? undefined,
      encapsulated_key: row.encapsulated_key ?? undefined,
      is_same_owner: row.is_same_owner === 1,
      payment_status: row.payment_status,
      payment_tx_hash: row.payment_tx_hash ?? undefined,
      trust_level: row.trust_level,
      metadata: row.metadata_json ? JSON.parse(row.metadata_json) : undefined,
      received_at: row.received_at,
    }));
  }

  ackAndDelete(
    actionRef: string,
    recipientHandle: string
  ): { found: boolean; deletedHotCopy: boolean; receipt: DeliveryReceipt | null } {
    const now = Date.now();
    return this.ctx.storage.transactionSync(() => {
      const existing = this.ctx.storage.sql
        .exec<ReceiptRow>(
          `SELECT * FROM receipts WHERE action_ref = ? AND recipient_handle = ?`,
          actionRef,
          recipientHandle
        )
        .toArray();

      if (existing.length === 0) {
        return { found: false, deletedHotCopy: false, receipt: null };
      }

      const deletedRows = this.ctx.storage.sql
        .exec<{ action_ref: string }>(
          `DELETE FROM messages WHERE action_ref = ? AND recipient_handle = ? RETURNING action_ref`,
          actionRef,
          recipientHandle
        )
        .toArray();

      this.ctx.storage.sql.exec(
        `UPDATE receipts
         SET acked_at = COALESCE(acked_at, ?)
         WHERE action_ref = ? AND recipient_handle = ?`,
        now,
        actionRef,
        recipientHandle
      );

      const updated = this.ctx.storage.sql
        .exec<ReceiptRow>(
          `SELECT * FROM receipts WHERE action_ref = ? AND recipient_handle = ?`,
          actionRef,
          recipientHandle
        )
        .one();

      return {
        found: true,
        deletedHotCopy: deletedRows.length > 0,
        receipt: this.toReceipt(updated),
      };
    });
  }

  private toReceipt(row: ReceiptRow): DeliveryReceipt {
    return {
      action_ref: row.action_ref,
      recipient_handle: row.recipient_handle,
      sender_id: row.sender_id,
      thread_id: row.thread_id,
      payload_hash: row.payload_hash,
      type: row.type,
      payment_status: row.payment_status,
      payment_lock_key: row.payment_lock_key,
      payment_tx_hash: row.payment_tx_hash,
      trust_level: row.trust_level,
      received_at: row.received_at,
      acked_at: row.acked_at,
    };
  }
}

// ---------------------------------------------------------------------------
// HTTP Route Handlers
// ---------------------------------------------------------------------------

const BASE_CORS_HEADERS: Record<string, string> = {
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
  "access-control-allow-headers":
    "Content-Type, PAYMENT-SIGNATURE, X-Stamp-Timestamp, X-Stamp-Sig-Alg, X-Stamp-Pubkey, X-Stamp-Signature, X-Stamp-Gateway-Auth",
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

// Lightweight per-isolate sliding-window rate limiter (defense in depth alongside WAF/RL).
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

async function readJsonWithCap(
  request: Request,
  maxBytes: number
): Promise<{ ok: true; data: unknown } | { ok: false; status: number; error: string; message: string }> {
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return {
        ok: false,
        status: 413,
        error: "payload_too_large",
        message: `Request body exceeds maximum allowed size of ${maxBytes} bytes.`,
      };
    }
  }

  let rawText: string;
  try {
    rawText = await request.text();
  } catch {
    return {
      ok: false,
      status: 400,
      error: "invalid_body",
      message: "Failed to read request body.",
    };
  }

  if (new TextEncoder().encode(rawText).byteLength > maxBytes) {
    return {
      ok: false,
      status: 413,
      error: "payload_too_large",
      message: `Request body exceeds maximum allowed size of ${maxBytes} bytes.`,
    };
  }

  try {
    return { ok: true, data: JSON.parse(rawText) };
  } catch {
    return {
      ok: false,
      status: 400,
      error: "invalid_json",
      message: "Request body must be valid JSON.",
    };
  }
}

function verifyGatewayAuthHeader(request: Request, env: Env): boolean {
  const configured = env.RELAY_GATEWAY_TOKEN?.trim();
  if (!configured) return true;
  const provided = request.headers.get("x-stamp-gateway-auth")?.trim();
  if (!provided) return false;
  const textEncoder = new TextEncoder();
  return timingSafeEqualBytes(textEncoder.encode(configured), textEncoder.encode(provided));
}

async function handleSend(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>
): Promise<Response> {
  const clientIp = getClientIp(request);
  const ipLimit = checkRateLimit(`send:ip:${clientIp}`, 60, 60_000);
  if (!ipLimit.allowed) {
    return jsonResponse(
      { error: "rate_limited", message: "Too many send requests from this IP." },
      429,
      corsHeaders,
      { "Retry-After": String(ipLimit.retryAfterSec) }
    );
  }

  const bodyResult = await readJsonWithCap(request, MAX_REQUEST_BODY_BYTES);
  if (!bodyResult.ok) {
    return jsonResponse(
      { error: bodyResult.error, message: bodyResult.message },
      bodyResult.status,
      corsHeaders
    );
  }

  const validation = await validateEnvelope(bodyResult.data);
  if (!validation.ok) {
    return jsonResponse(
      { error: validation.status === 413 ? "payload_too_large" : "invalid_envelope", message: validation.error },
      validation.status ?? 400,
      corsHeaders
    );
  }

  const envelope = validation.envelope;

  const handleLimit = checkRateLimit(`send:handle:${envelope.recipient_handle}`, 60, 60_000);
  if (!handleLimit.allowed) {
    return jsonResponse(
      { error: "rate_limited", message: "Too many send requests for this recipient handle." },
      429,
      corsHeaders,
      { "Retry-After": String(handleLimit.retryAfterSec) }
    );
  }

  // P2.2: If RELAY_GATEWAY_TOKEN is configured, smtp: senders must authenticate as the gateway.
  if (envelope.sender_id.startsWith("smtp:") && !verifyGatewayAuthHeader(request, env)) {
    return jsonResponse(
      {
        error: "gateway_auth_required",
        message: "smtp: sender envelopes require valid X-Stamp-Gateway-Auth header.",
      },
      403,
      corsHeaders
    );
  }

  // Validate encryption/KEM adapter via crypto-agile registry.
  const encAdapter = getEncryptionAdapter(envelope.enc_alg);
  if (!encAdapter) {
    return jsonResponse(
      {
        error: "unsupported_enc_alg",
        message: `Encryption algorithm '${envelope.enc_alg}' adapter is not installed on this relay.`,
      },
      501,
      corsHeaders
    );
  }
  try {
    const encCheck = encAdapter.validateEnvelopeParams({
      ephemeralPubkeyBytes: envelope.ephemeral_pubkey
        ? decodeFlexibleBytes(envelope.ephemeral_pubkey)
        : undefined,
      encapsulatedKeyBytes: envelope.encapsulated_key
        ? decodeFlexibleBytes(envelope.encapsulated_key)
        : undefined,
      ciphertextBytes: base64ToBytes(envelope.ciphertext),
    });
    if (!encCheck.ok) {
      return jsonResponse(
        { error: encCheck.errorCode ?? "invalid_enc_params", message: encCheck.error },
        encCheck.status ?? 400,
        corsHeaders
      );
    }
  } catch {
    return jsonResponse(
      {
        error: "malformed_crypto_encoding",
        message: "Malformed encryption key encoding.",
      },
      400,
      corsHeaders
    );
  }

  const canonicalPayload = buildCanonicalEnvelopeSigningPayload(envelope);
  const inboxStub = env.INBOX_DO.getByName(`inbox:${envelope.recipient_handle}`);

  // Invariant 4: Same-owner bypass ($0.00) when signature matches OWNER_SIG_PUBKEY.
  if (envelope.is_same_owner) {
    if (!env.OWNER_SIG_PUBKEY || env.OWNER_SIG_PUBKEY.trim().length === 0) {
      return jsonResponse(
        {
          error: "owner_pubkey_unconfigured",
          message: "OWNER_SIG_PUBKEY secret is not configured on the relay.",
        },
        503,
        corsHeaders
      );
    }

    let ownerPubBytes: Uint8Array;
    let senderPubBytes: Uint8Array;
    try {
      ownerPubBytes = decodeFlexibleBytes(env.OWNER_SIG_PUBKEY);
      senderPubBytes = decodeFlexibleBytes(envelope.sender_pubkey);
    } catch {
      return jsonResponse(
        { error: "invalid_pubkey", message: "Malformed OWNER_SIG_PUBKEY or sender_pubkey." },
        400,
        corsHeaders
      );
    }

    if (!timingSafeEqualBytes(ownerPubBytes, senderPubBytes)) {
      return jsonResponse(
        {
          error: "same_owner_key_mismatch",
          message: "is_same_owner=true rejected: sender_pubkey does not match configured owner key.",
        },
        403,
        corsHeaders
      );
    }

    const sigCheck = await verifySignature(
      envelope.sig_alg,
      canonicalPayload,
      envelope.signature,
      env.OWNER_SIG_PUBKEY
    );
    if (!sigCheck.ok) {
      return jsonResponse(
        { error: sigCheck.errorCode ?? "invalid_signature", message: sigCheck.error },
        sigCheck.status ?? 403,
        corsHeaders
      );
    }

    const stored = await inboxStub.storeMessage({
      envelope,
      payment_status: "BYPASSED_SAME_OWNER",
      payment_lock_key: null,
      payment_tx_hash: null,
      trust_level: "owner_verified",
    });

    console.log(
      JSON.stringify({
        event: "envelope_delivered",
        type: envelope.type,
        action_ref: envelope.action_ref,
        deduplicated: !stored.inserted,
        payment_status: "BYPASSED_SAME_OWNER",
        sig_alg: envelope.sig_alg,
        enc_alg: envelope.enc_alg,
      })
    );

    return jsonResponse(
      {
        ok: true,
        deduplicated: !stored.inserted,
        bypassed_x402: true,
        receipt: stored.receipt,
      },
      200,
      corsHeaders
    );
  }

  // external_dm: verify sender signature first.
  const senderSigCheck = await verifySignature(
    envelope.sig_alg,
    canonicalPayload,
    envelope.signature,
    envelope.sender_pubkey
  );
  if (!senderSigCheck.ok) {
    return jsonResponse(
      { error: senderSigCheck.errorCode ?? "invalid_signature", message: senderSigCheck.error },
      senderSigCheck.status ?? 403,
      corsHeaders
    );
  }

  // Invariant 2: Idempotency check BEFORE requesting or locking a new payment.
  // Safe retries for an already-delivered action_ref return HTTP 200 with original receipt.
  const existingReceipt = await inboxStub.getReceipt(envelope.action_ref);
  if (existingReceipt) {
    return jsonResponse(
      {
        ok: true,
        deduplicated: true,
        bypassed_x402: false,
        receipt: existingReceipt,
      },
      200,
      corsHeaders,
      {
        "PAYMENT-RESPONSE": encodeJsonBase64({
          x402Version: 2,
          success: true,
          deduplicated: true,
          transaction: existingReceipt.payment_tx_hash,
          action_ref: existingReceipt.action_ref,
        }),
      }
    );
  }

  // P0.1 / P0.2: Fail closed BEFORE issuing a challenge or acquiring a lock if
  // payee, RPC, or facilitator settlement key is missing/invalid.
  if (!isValidNonZeroPayee(env.RELAY_PAY_TO_ADDRESS)) {
    return jsonResponse(
      {
        error: "payment_payee_unconfigured",
        message: "RELAY_PAY_TO_ADDRESS secret is not configured on the relay.",
      },
      503,
      corsHeaders
    );
  }
  if (!env.ALCHEMY_RPC_URL || env.ALCHEMY_RPC_URL.trim().length === 0) {
    return jsonResponse(
      {
        error: "payment_rpc_unconfigured",
        message: "ALCHEMY_RPC_URL secret is not configured on the relay.",
      },
      503,
      corsHeaders
    );
  }
  if (!isValidFacilitatorKey(env.RELAY_FACILITATOR_PRIVATE_KEY)) {
    return jsonResponse(
      {
        error: "payment_facilitator_unconfigured",
        message: "RELAY_FACILITATOR_PRIVATE_KEY secret is not configured; refusing to accept external_dm without on-chain settlement.",
      },
      503,
      corsHeaders
    );
  }

  // Require x402 v2 PAYMENT-SIGNATURE header for external_dm.
  const paymentHeader = request.headers.get("PAYMENT-SIGNATURE");
  if (!paymentHeader) {
    const paymentRequiredHeader = buildPaymentRequiredHeader(env, request.url);
    if (!paymentRequiredHeader) {
      return jsonResponse(
        {
          error: "payment_payee_unconfigured",
          message: "RELAY_PAY_TO_ADDRESS secret is not configured on the relay.",
        },
        503,
        corsHeaders
      );
    }
    return jsonResponse(
      {
        error: "payment_required",
        message: "external_dm requires a valid x402 v2 PAYMENT-SIGNATURE header.",
        network: env.DEFAULT_NETWORK || "eip155:84532",
        amount: env.DEFAULT_PRICE_USDC || "50000",
        required_nonce: `0x${envelope.action_ref}`,
      },
      402,
      corsHeaders,
      {
        "PAYMENT-REQUIRED": paymentRequiredHeader,
      }
    );
  }

  const parsedPayment = parsePaymentSignatureHeader(paymentHeader, env, envelope.action_ref);
  if (!parsedPayment.ok) {
    return jsonResponse(
      { error: parsedPayment.errorCode, message: parsedPayment.error },
      parsedPayment.status,
      corsHeaders,
      {
        "PAYMENT-RESPONSE": encodeJsonBase64({
          x402Version: 2,
          success: false,
          errorReason: parsedPayment.error,
        }),
      }
    );
  }

  const payment = parsedPayment.payment;

  const payerLimit = checkRateLimit(`send:payer:${payment.from}`, 30, 60_000);
  if (!payerLimit.allowed) {
    return jsonResponse(
      { error: "rate_limited", message: "Too many payment attempts from this payer address." },
      429,
      corsHeaders,
      { "Retry-After": String(payerLimit.retryAfterSec) }
    );
  }

  // Verify EIP-712 typed-data signature for TransferWithAuthorization before acquiring lock.
  const eip3009Domain = buildEip3009Domain(payment.network, payment.tokenContract);
  const validEip712 = await verifyTransferWithAuthorizationSignature(
    {
      from: payment.from,
      to: payment.to,
      value: BigInt(payment.value),
      validAfter: BigInt(payment.validAfter),
      validBefore: BigInt(payment.validBefore),
      nonce: payment.nonce,
    },
    payment.sig.signature,
    eip3009Domain
  );
  if (!validEip712) {
    return jsonResponse(
      {
        error: "invalid_eip3009_signature",
        message: "EIP-712 TransferWithAuthorization signature does not recover payment.from.",
      },
      403,
      corsHeaders,
      {
        "PAYMENT-RESPONSE": encodeJsonBase64({
          x402Version: 2,
          success: false,
          errorReason: "INVALID_EIP3009_SIGNATURE",
          network: payment.network,
        }),
      }
    );
  }

  // Invariant 1: Atomic payment lock strictly inside PaymentLockDO keyed by
  // lock:{network}:{payment_from}:{nonce} (with nonce bound to action_ref).
  const lockKey = `lock:${payment.network}:${payment.from}:${payment.nonce}`;
  const lockStub = env.LOCK_DO.getByName(lockKey);

  const lockResult = await lockStub.acquireLock({
    lock_key: lockKey,
    network: payment.network,
    payment_from: payment.from,
    nonce: payment.nonce,
    action_ref: envelope.action_ref,
    amount: payment.value,
  });

  if (!lockResult.acquired) {
    const isCrossActionReuse = lockResult.lock.action_ref !== envelope.action_ref;
    console.log(
      JSON.stringify({
        event: isCrossActionReuse ? "payment_nonce_reuse" : "payment_lock_conflict",
        network: payment.network,
        existing_status: lockResult.lock.status,
      })
    );

    return jsonResponse(
      {
        error: isCrossActionReuse ? "payment_nonce_reuse" : "payment_nonce_conflict",
        message: isCrossActionReuse
          ? "Payment authorization nonce was already locked for a different message."
          : `Payment lock already held (status: ${lockResult.lock.status}).`,
        lock_status: lockResult.lock.status,
      },
      409,
      corsHeaders,
      {
        "PAYMENT-RESPONSE": encodeJsonBase64({
          x402Version: 2,
          success: false,
          errorReason: isCrossActionReuse ? "PAYMENT_NONCE_REUSE" : "PAYMENT_LOCK_CONFLICT",
          status: lockResult.lock.status,
          network: payment.network,
        }),
      }
    );
  }

  // Settle payment OUTSIDE both DOs (never hold lock inside blockConcurrencyWhile or InboxDO).
  const settlement = await verifyAndSettleX402Payment(payment, envelope.action_ref, env);

  if (!settlement.ok) {
    if (settlement.definitiveRevert) {
      await lockStub.resolveLock(lockKey, "REVERTED", null, settlement.error ?? "settlement_reverted");
      return jsonResponse(
        {
          error: settlement.errorCode ?? "payment_reverted",
          message: settlement.error ?? "x402 payment verification reverted.",
        },
        402,
        corsHeaders,
        {
          "PAYMENT-RESPONSE": encodeJsonBase64({
            x402Version: 2,
            success: false,
            errorReason: settlement.error ?? "PAYMENT_REVERTED",
            network: payment.network,
            mode: settlement.mode,
          }),
        }
      );
    }

    // Ambiguous RPC failure: intentionally leave PaymentLockDO as PENDING (no short TTL expiry).
    console.error(
      JSON.stringify({
        event: "payment_settlement_pending_error",
        network: payment.network,
        error: settlement.error,
      })
    );
    return jsonResponse(
      {
        error: settlement.errorCode ?? "payment_settlement_unavailable",
        message: settlement.error ?? "Settlement verifier unreachable; lock held PENDING for safety.",
        lock_status: "PENDING",
      },
      settlement.status ?? 502,
      corsHeaders,
      {
        "PAYMENT-RESPONSE": encodeJsonBase64({
          x402Version: 2,
          success: false,
          errorReason: "SETTLEMENT_PENDING_RETRY",
          network: payment.network,
          mode: settlement.mode,
        }),
      }
    );
  }

  // Transition PaymentLockDO to CONFIRMED BEFORE writing ciphertext into InboxDO.
  await lockStub.resolveLock(lockKey, "CONFIRMED", settlement.txHash ?? null, null);

  const stored = await inboxStub.storeMessage({
    envelope,
    payment_status: "CONFIRMED",
    payment_lock_key: lockKey,
    payment_tx_hash: settlement.txHash ?? null,
    trust_level: "untrusted_external",
  });

  console.log(
    JSON.stringify({
      event: "envelope_delivered",
      type: envelope.type,
      action_ref: envelope.action_ref,
      deduplicated: !stored.inserted,
      payment_status: "CONFIRMED",
      settlement_mode: settlement.mode,
      network: payment.network,
      sig_alg: envelope.sig_alg,
      enc_alg: envelope.enc_alg,
    })
  );

  return jsonResponse(
    {
      ok: true,
      deduplicated: !stored.inserted,
      bypassed_x402: false,
      receipt: stored.receipt,
    },
    200,
    corsHeaders,
    {
      "PAYMENT-RESPONSE": encodeJsonBase64({
        x402Version: 2,
        success: true,
        network: payment.network,
        payer: payment.from,
        transaction: settlement.txHash,
        mode: settlement.mode,
        action_ref: stored.receipt.action_ref,
      }),
    }
  );
}

async function handleListInbox(
  request: Request,
  handle: string,
  url: URL,
  env: Env,
  corsHeaders: Record<string, string>
): Promise<Response> {
  const clientIp = getClientIp(request);
  const limitCheck = checkRateLimit(`inbox:${clientIp}:${handle}`, 120, 60_000);
  if (!limitCheck.allowed) {
    return jsonResponse(
      { error: "rate_limited", message: "Too many inbox read requests." },
      429,
      corsHeaders,
      { "Retry-After": String(limitCheck.retryAfterSec) }
    );
  }

  // P1.1: Require signed recipient request headers matching OWNER_SIG_PUBKEY.
  const timestamp = request.headers.get("x-stamp-timestamp")?.trim();
  const sigAlg = request.headers.get("x-stamp-sig-alg")?.trim();
  const pubkey = request.headers.get("x-stamp-pubkey")?.trim();
  const signature = request.headers.get("x-stamp-signature")?.trim();

  if (!timestamp || !sigAlg || !pubkey || !signature) {
    return jsonResponse(
      {
        error: "auth_required",
        message:
          "Inbox reads require signed headers: X-Stamp-Timestamp, X-Stamp-Sig-Alg, X-Stamp-Pubkey, X-Stamp-Signature.",
      },
      401,
      corsHeaders
    );
  }

  if (!env.OWNER_SIG_PUBKEY || env.OWNER_SIG_PUBKEY.trim().length === 0) {
    return jsonResponse(
      {
        error: "owner_pubkey_unconfigured",
        message: "OWNER_SIG_PUBKEY secret is not configured on the relay.",
      },
      503,
      corsHeaders
    );
  }

  if (!HANDLE_PATTERN.test(handle)) {
    return jsonResponse(
      { error: "invalid_handle", message: "Invalid recipient handle." },
      400,
      corsHeaders
    );
  }

  if (!isValidIsoTimestamp(timestamp) || !isTimestampWithinSkew(timestamp)) {
    return jsonResponse(
      { error: "auth_expired", message: "X-Stamp-Timestamp must be ISO-8601 within ±5 minutes." },
      403,
      corsHeaders
    );
  }

  if (!SUPPORTED_SIG_ALGS.has(sigAlg as SigAlg)) {
    return jsonResponse(
      { error: "invalid_sig_alg", message: "Unsupported X-Stamp-Sig-Alg." },
      400,
      corsHeaders
    );
  }

  let ownerPubBytes: Uint8Array;
  let reqPubBytes: Uint8Array;
  try {
    ownerPubBytes = decodeFlexibleBytes(env.OWNER_SIG_PUBKEY);
    reqPubBytes = decodeFlexibleBytes(pubkey);
  } catch {
    return jsonResponse(
      { error: "invalid_pubkey", message: "Malformed inbox authentication public key." },
      400,
      corsHeaders
    );
  }

  if (!timingSafeEqualBytes(ownerPubBytes, reqPubBytes)) {
    return jsonResponse(
      { error: "inbox_key_mismatch", message: "Request pubkey does not match configured owner key." },
      403,
      corsHeaders
    );
  }

  const canonical = buildCanonicalListInboxSigningPayload({
    recipient_handle: handle,
    timestamp,
    sig_alg: sigAlg as SigAlg,
  });
  const sigCheck = await verifySignature(
    sigAlg as SigAlg,
    canonical,
    signature,
    env.OWNER_SIG_PUBKEY
  );
  if (!sigCheck.ok) {
    return jsonResponse(
      { error: sigCheck.errorCode ?? "invalid_signature", message: sigCheck.error },
      sigCheck.status ?? 403,
      corsHeaders
    );
  }

  const rawLimit = Number(url.searchParams.get("limit") ?? "50");
  const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(rawLimit, 100)) : 50;
  const inboxStub = env.INBOX_DO.getByName(`inbox:${handle}`);
  const envelopes = await inboxStub.listMessages(handle, limit);

  return jsonResponse(
    {
      ok: true,
      handle,
      count: envelopes.length,
      envelopes,
    },
    200,
    corsHeaders
  );
}

async function handleAck(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>
): Promise<Response> {
  const clientIp = getClientIp(request);
  const limitCheck = checkRateLimit(`ack:ip:${clientIp}`, 120, 60_000);
  if (!limitCheck.allowed) {
    return jsonResponse(
      { error: "rate_limited", message: "Too many ACK requests." },
      429,
      corsHeaders,
      { "Retry-After": String(limitCheck.retryAfterSec) }
    );
  }

  const bodyResult = await readJsonWithCap(request, 16 * 1024);
  if (!bodyResult.ok) {
    return jsonResponse(
      { error: bodyResult.error, message: bodyResult.message },
      bodyResult.status,
      corsHeaders
    );
  }

  const body = bodyResult.data;
  if (!isRecord(body)) {
    return jsonResponse(
      { error: "invalid_ack", message: "ACK body must be a JSON object." },
      400,
      corsHeaders
    );
  }

  const { action_ref, recipient_handle, timestamp, sig_alg, recipient_pubkey, signature } = body;

  if (typeof action_ref !== "string" || !SHA256_HEX_PATTERN.test(action_ref)) {
    return jsonResponse({ error: "invalid_ack", message: "Invalid 'action_ref'." }, 400, corsHeaders);
  }
  if (typeof recipient_handle !== "string" || !HANDLE_PATTERN.test(recipient_handle)) {
    return jsonResponse({ error: "invalid_ack", message: "Invalid 'recipient_handle'." }, 400, corsHeaders);
  }
  if (typeof timestamp !== "string" || !isValidIsoTimestamp(timestamp)) {
    return jsonResponse({ error: "invalid_ack", message: "Invalid ISO-8601 'timestamp'." }, 400, corsHeaders);
  }
  if (!isTimestampWithinSkew(timestamp)) {
    return jsonResponse(
      { error: "ack_expired", message: "ACK timestamp must be within ±5 minutes." },
      403,
      corsHeaders
    );
  }
  if (typeof sig_alg !== "string" || !SUPPORTED_SIG_ALGS.has(sig_alg as SigAlg)) {
    return jsonResponse({ error: "invalid_ack", message: "Invalid or unsupported 'sig_alg'." }, 400, corsHeaders);
  }
  if (typeof recipient_pubkey !== "string" || recipient_pubkey.length < 16) {
    return jsonResponse({ error: "invalid_ack", message: "Invalid 'recipient_pubkey'." }, 400, corsHeaders);
  }
  if (typeof signature !== "string" || signature.length < 32) {
    return jsonResponse({ error: "invalid_ack", message: "Invalid 'signature'." }, 400, corsHeaders);
  }

  // P0.4: Fail closed if OWNER_SIG_PUBKEY is unset; ACKs must always match configured owner key.
  if (!env.OWNER_SIG_PUBKEY || env.OWNER_SIG_PUBKEY.trim().length === 0) {
    return jsonResponse(
      {
        error: "owner_pubkey_unconfigured",
        message: "OWNER_SIG_PUBKEY secret is not configured on the relay.",
      },
      503,
      corsHeaders
    );
  }

  let ownerPubBytes: Uint8Array;
  let ackPubBytes: Uint8Array;
  try {
    ownerPubBytes = decodeFlexibleBytes(env.OWNER_SIG_PUBKEY);
    ackPubBytes = decodeFlexibleBytes(recipient_pubkey);
  } catch {
    return jsonResponse({ error: "invalid_pubkey", message: "Malformed ACK public key." }, 400, corsHeaders);
  }
  if (!timingSafeEqualBytes(ownerPubBytes, ackPubBytes)) {
    return jsonResponse(
      { error: "ack_key_mismatch", message: "ACK pubkey does not match configured owner key." },
      403,
      corsHeaders
    );
  }

  const ack: AckRequest = {
    action_ref,
    recipient_handle,
    timestamp,
    sig_alg: sig_alg as SigAlg,
    recipient_pubkey,
    signature,
  };

  const sigCheck = await verifySignature(
    ack.sig_alg,
    buildCanonicalAckSigningPayload(ack),
    ack.signature,
    ack.recipient_pubkey
  );
  if (!sigCheck.ok) {
    return jsonResponse(
      { error: sigCheck.errorCode ?? "invalid_signature", message: sigCheck.error },
      sigCheck.status ?? 403,
      corsHeaders
    );
  }

  const inboxStub = env.INBOX_DO.getByName(`inbox:${ack.recipient_handle}`);
  const result = await inboxStub.ackAndDelete(ack.action_ref, ack.recipient_handle);
  if (!result.found) {
    return jsonResponse(
      { error: "not_found", message: "No message receipt found for this action_ref and handle." },
      404,
      corsHeaders
    );
  }

  console.log(
    JSON.stringify({
      event: "envelope_acked",
      action_ref: ack.action_ref,
      recipient_handle: ack.recipient_handle,
      deleted_hot_copy: result.deletedHotCopy,
    })
  );

  return jsonResponse(
    {
      ok: true,
      deleted_hot_copy: result.deletedHotCopy,
      receipt: result.receipt,
    },
    200,
    corsHeaders
  );
}

// ---------------------------------------------------------------------------
// Worker Entrypoint
// ---------------------------------------------------------------------------

export default {
  async fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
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

    try {
      if (request.method === "GET" && pathname === "/health") {
        const capabilities = getCryptoRegistryCapabilities();
        return jsonResponse(
          {
            ok: true,
            protocol: "STAMP/1.0",
            default_network: env.DEFAULT_NETWORK || "eip155:84532",
            default_price_usdc: env.DEFAULT_PRICE_USDC || "50000",
            active_sig_algs: capabilities.active_sig_algs,
            active_enc_algs: capabilities.active_enc_algs,
            disabled_pq_adapters: capabilities.pq_adapters,
            settlement_required: true,
          },
          200,
          corsHeaders
        );
      }

      if (request.method === "POST" && pathname === "/v1/send") {
        return await handleSend(request, env, corsHeaders);
      }

      if (request.method === "GET" && pathname.startsWith("/v1/inbox/")) {
        const handle = decodeURIComponent(pathname.slice("/v1/inbox/".length));
        if (!handle || handle.includes("/")) {
          return jsonResponse(
            { error: "invalid_handle", message: "Expected /v1/inbox/:handle." },
            400,
            corsHeaders
          );
        }
        return await handleListInbox(request, handle, url, env, corsHeaders);
      }

      if (request.method === "POST" && pathname === "/v1/ack") {
        return await handleAck(request, env, corsHeaders);
      }

      return jsonResponse(
        { error: "not_found", message: `No route for ${request.method} ${pathname}` },
        404,
        corsHeaders
      );
    } catch (err) {
      console.error(
        JSON.stringify({
          event: "unhandled_error",
          method: request.method,
          path: pathname,
          error: err instanceof Error ? err.message : String(err),
        })
      );
      return jsonResponse(
        { error: "internal_error", message: "Internal relay error." },
        500,
        corsHeaders
      );
    }
  },
} satisfies ExportedHandler<Env>;
