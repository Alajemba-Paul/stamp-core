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
  mode: "stub_base_sepolia" | "eip3009_verified_rpc" | "eip3009_onchain_settled";
  error?: string;
}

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

async function validateEnvelope(
  raw: unknown
): Promise<{ ok: true; envelope: StampEnvelope } | { ok: false; error: string }> {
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

  let ciphertextBytes: Uint8Array;
  try {
    ciphertextBytes = base64ToBytes(raw.ciphertext);
  } catch {
    return { ok: false, error: "Envelope 'ciphertext' must be valid Base64." };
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

function buildPaymentRequiredHeader(env: Env, resourceUrl: string): string {
  const network = env.DEFAULT_NETWORK || "eip155:84532";
  const amount = env.DEFAULT_PRICE_USDC || "50000";
  const asset = env.BASE_SEPOLIA_USDC_CONTRACT || DEFAULT_BASE_SEPOLIA_USDC;
  const payTo = env.RELAY_PAY_TO_ADDRESS || ZERO_ADDRESS;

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
  env: Env
): { ok: true; payment: NormalizedExactPayment } | { ok: false; error: string } {
  let decoded: X402PaymentPayload;
  try {
    decoded = decodeJsonBase64<X402PaymentPayload>(headerValue);
  } catch {
    return { ok: false, error: "PAYMENT-SIGNATURE header must be valid Base64-encoded JSON." };
  }

  if (typeof decoded !== "object" || decoded === null || Array.isArray(decoded)) {
    return { ok: false, error: "PAYMENT-SIGNATURE payload must be a JSON object." };
  }

  const auth = isRecord(decoded.payload?.authorization)
    ? decoded.payload.authorization
    : decoded;

  const network = String(
    decoded.accepted?.network ?? decoded.network ?? env.DEFAULT_NETWORK ?? "eip155:84532"
  ).toLowerCase();

  if (!SUPPORTED_NETWORKS.has(network)) {
    return {
      ok: false,
      error: `Unsupported CAIP-2 network '${network}'. Expected 'eip155:84532' or 'eip155:8453'.`,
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
    return { ok: false, error: sigParsed.error };
  }

  if (typeof from !== "string" || !EVM_ADDRESS_PATTERN.test(from)) {
    return { ok: false, error: "Invalid x402 'from' address." };
  }
  if (typeof to !== "string" || !EVM_ADDRESS_PATTERN.test(to)) {
    return { ok: false, error: "Invalid x402 'to' address." };
  }
  if (typeof value !== "string" || !UINT_STRING_PATTERN.test(value)) {
    return { ok: false, error: "Invalid x402 'value' (must be atomic unit decimal string)." };
  }
  if (typeof nonce !== "string" || !BYTES32_HEX_PATTERN.test(nonce)) {
    return { ok: false, error: "Invalid x402 'nonce' (must be 32-byte 0x-prefixed hex)." };
  }

  const validAfter = Number(validAfterRaw);
  const validBefore = Number(validBeforeRaw);
  if (!Number.isFinite(validAfter) || !Number.isFinite(validBefore)) {
    return { ok: false, error: "Invalid x402 'validAfter' or 'validBefore' timestamp." };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (nowSec < validAfter) {
    return { ok: false, error: "x402 authorization is not yet valid (validAfter in future)." };
  }
  if (nowSec > validBefore) {
    return { ok: false, error: "x402 authorization has expired (validBefore passed)." };
  }

  const requiredPrice = BigInt(env.DEFAULT_PRICE_USDC || "50000");
  if (BigInt(value) < requiredPrice) {
    return {
      ok: false,
      error: `Insufficient x402 amount '${value}'. Minimum required is '${requiredPrice.toString()}'.`,
    };
  }

  if (
    env.RELAY_PAY_TO_ADDRESS &&
    env.RELAY_PAY_TO_ADDRESS.toLowerCase() !== to.toLowerCase()
  ) {
    return { ok: false, error: "x402 'to' address does not match relay payTo address." };
  }

  const tokenContract = getUsdcContractForNetwork(
    network,
    network === "eip155:84532" ? env.BASE_SEPOLIA_USDC_CONTRACT : undefined
  );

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
 * Verifies EIP-3009 `transferWithAuthorization` against Base Sepolia (`eip155:84532`)
 * or Base Mainnet (`eip155:8453`):
 *   1. Confirms `eth_chainId` matches the CAIP-2 network via `ALCHEMY_RPC_URL`.
 *   2. Checks on-chain `authorizationState(from, nonce) == false` before settling.
 *   3. When `RELAY_FACILITATOR_PRIVATE_KEY` is configured, submits
 *      `transferWithAuthorization(from, to, value, validAfter, validBefore, nonce, v, r, s)`
 *      on-chain and returns the live tx hash. Otherwise returns a verified RPC receipt.
 */
async function verifyAndSettleX402Payment(
  payment: NormalizedExactPayment,
  actionRef: string,
  env: Env
): Promise<SettlementOutcome> {
  const expectedChainIdHex = payment.network === "eip155:8453" ? "0x2105" : "0x14a34";

  if (env.ALCHEMY_RPC_URL && env.ALCHEMY_RPC_URL.trim().length > 0) {
    try {
      const rpcResp = await fetch(env.ALCHEMY_RPC_URL, {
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
          mode: "eip3009_verified_rpc",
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
          mode: "eip3009_verified_rpc",
          error: rpcJson.error.message ?? "Alchemy RPC returned an error.",
        };
      }
      if (!rpcJson.result || rpcJson.result.toLowerCase() !== expectedChainIdHex) {
        return {
          ok: false,
          definitiveRevert: true,
          mode: "eip3009_verified_rpc",
          error: `RPC chainId mismatch: expected ${expectedChainIdHex}, got ${rpcJson.result ?? "null"}.`,
        };
      }

      // On-chain EIP-3009 replay protection: authorizationState(from, nonce) must be false.
      const authState = await checkAuthorizationStateOnChain(
        env.ALCHEMY_RPC_URL,
        payment.tokenContract,
        payment.from,
        payment.nonce
      );
      if (!authState.ok) {
        return {
          ok: false,
          definitiveRevert: authState.definitiveRevert,
          mode: "eip3009_verified_rpc",
          error: authState.error,
        };
      }
      if (authState.used) {
        return {
          ok: false,
          definitiveRevert: true,
          mode: "eip3009_verified_rpc",
          error: "authorization_already_used: EIP-3009 authorizationState(from, nonce) is already true on-chain.",
        };
      }

      // If a facilitator relayer key is configured, broadcast transferWithAuthorization on-chain.
      if (
        env.RELAY_FACILITATOR_PRIVATE_KEY &&
        /^0x[0-9a-fA-F]{64}$/.test(env.RELAY_FACILITATOR_PRIVATE_KEY.trim())
      ) {
        const txResult = await submitTransferWithAuthorizationOnChain({
          rpcUrl: env.ALCHEMY_RPC_URL,
          network: payment.network,
          tokenContract: payment.tokenContract,
          facilitatorPrivateKey: env.RELAY_FACILITATOR_PRIVATE_KEY.trim() as Hex,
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
        return {
          ok: true,
          definitiveRevert: false,
          txHash: txResult.txHash,
          mode: "eip3009_onchain_settled",
        };
      }

      // EIP-712 signature + chainId + on-chain authorizationState(false) all verified.
      const receiptHash =
        "0x" +
        (await sha256Hex(
          `eip3009:${payment.network}:${payment.tokenContract}:${payment.from}:${payment.nonce}:${actionRef}`
        ));
      return {
        ok: true,
        definitiveRevert: false,
        txHash: receiptHash,
        mode: "eip3009_verified_rpc",
      };
    } catch (err) {
      // Network ambiguity: keep PaymentLockDO in PENDING so nonce cannot be double-spent.
      return {
        ok: false,
        definitiveRevert: false,
        mode: "eip3009_verified_rpc",
        error: `Alchemy RPC unreachable: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  // Local stub when ALCHEMY_RPC_URL is not configured (EIP-712 signature is still verified).
  const stubTxHash =
    "0x" +
    (await sha256Hex(
      `stub:${payment.network}:${payment.from}:${payment.nonce}:${actionRef}`
    ));
  return {
    ok: true,
    definitiveRevert: false,
    txHash: stubTxHash,
    mode: "stub_base_sepolia",
  };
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

async function handleSend(request: Request, env: Env): Promise<Response> {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonResponse({ error: "invalid_json", message: "Request body must be valid JSON." }, 400);
  }

  const validation = await validateEnvelope(rawBody);
  if (!validation.ok) {
    return jsonResponse({ error: "invalid_envelope", message: validation.error }, 400);
  }

  const envelope = validation.envelope;

  // Validate encryption/KEM adapter via crypto-agile registry.
  const encAdapter = getEncryptionAdapter(envelope.enc_alg);
  if (!encAdapter) {
    return jsonResponse(
      {
        error: "unsupported_enc_alg",
        message: `Encryption algorithm '${envelope.enc_alg}' adapter is not installed on this relay.`,
      },
      501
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
        encCheck.status ?? 400
      );
    }
  } catch (err) {
    return jsonResponse(
      {
        error: "malformed_crypto_encoding",
        message: `Malformed encryption key encoding: ${err instanceof Error ? err.message : String(err)}`,
      },
      400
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
        503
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
        400
      );
    }

    if (!timingSafeEqualBytes(ownerPubBytes, senderPubBytes)) {
      return jsonResponse(
        {
          error: "same_owner_key_mismatch",
          message: "is_same_owner=true rejected: sender_pubkey does not match configured owner key.",
        },
        403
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
        sigCheck.status ?? 403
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

    return jsonResponse({
      ok: true,
      deduplicated: !stored.inserted,
      bypassed_x402: true,
      receipt: stored.receipt,
    });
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
      senderSigCheck.status ?? 403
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

  // Require x402 v2 PAYMENT-SIGNATURE header for external_dm.
  const paymentHeader = request.headers.get("PAYMENT-SIGNATURE");
  if (!paymentHeader) {
    return jsonResponse(
      {
        error: "payment_required",
        message: "external_dm requires a valid x402 v2 PAYMENT-SIGNATURE header.",
        network: env.DEFAULT_NETWORK || "eip155:84532",
        amount: env.DEFAULT_PRICE_USDC || "50000",
      },
      402,
      {
        "PAYMENT-REQUIRED": buildPaymentRequiredHeader(env, request.url),
      }
    );
  }

  const parsedPayment = parsePaymentSignatureHeader(paymentHeader, env);
  if (!parsedPayment.ok) {
    return jsonResponse(
      { error: "invalid_payment_signature", message: parsedPayment.error },
      400,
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
  // lock:{network}:{payment_from}:{nonce}.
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
    console.log(
      JSON.stringify({
        event: "payment_lock_conflict",
        network: payment.network,
        existing_status: lockResult.lock.status,
        existing_action_ref: lockResult.lock.action_ref,
        requested_action_ref: envelope.action_ref,
      })
    );

    return jsonResponse(
      {
        error: "payment_nonce_conflict",
        message: `Payment lock already held for ${lockKey} (status: ${lockResult.lock.status}).`,
        lock_status: lockResult.lock.status,
        existing_action_ref: lockResult.lock.action_ref,
      },
      409,
      {
        "PAYMENT-RESPONSE": encodeJsonBase64({
          x402Version: 2,
          success: false,
          errorReason: "PAYMENT_LOCK_CONFLICT",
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
          error: "payment_reverted",
          message: settlement.error ?? "x402 payment verification reverted.",
        },
        402,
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
        action_ref: envelope.action_ref,
        error: settlement.error,
      })
    );
    return jsonResponse(
      {
        error: "payment_settlement_unavailable",
        message: settlement.error ?? "Settlement verifier unreachable; lock held PENDING for safety.",
        lock_status: "PENDING",
      },
      502,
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
  handle: string,
  url: URL,
  env: Env
): Promise<Response> {
  if (!HANDLE_PATTERN.test(handle)) {
    return jsonResponse({ error: "invalid_handle", message: "Invalid recipient handle." }, 400);
  }

  const rawLimit = Number(url.searchParams.get("limit") ?? "50");
  const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(rawLimit, 100)) : 50;
  const inboxStub = env.INBOX_DO.getByName(`inbox:${handle}`);
  const envelopes = await inboxStub.listMessages(handle, limit);

  return jsonResponse({
    ok: true,
    handle,
    count: envelopes.length,
    envelopes,
  });
}

async function handleAck(request: Request, env: Env): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "invalid_json", message: "Request body must be valid JSON." }, 400);
  }

  if (!isRecord(body)) {
    return jsonResponse({ error: "invalid_ack", message: "ACK body must be a JSON object." }, 400);
  }

  const { action_ref, recipient_handle, timestamp, sig_alg, recipient_pubkey, signature } = body;

  if (typeof action_ref !== "string" || !SHA256_HEX_PATTERN.test(action_ref)) {
    return jsonResponse({ error: "invalid_ack", message: "Invalid 'action_ref'." }, 400);
  }
  if (typeof recipient_handle !== "string" || !HANDLE_PATTERN.test(recipient_handle)) {
    return jsonResponse({ error: "invalid_ack", message: "Invalid 'recipient_handle'." }, 400);
  }
  if (typeof timestamp !== "string" || !isValidIsoTimestamp(timestamp)) {
    return jsonResponse({ error: "invalid_ack", message: "Invalid ISO-8601 'timestamp'." }, 400);
  }
  if (typeof sig_alg !== "string" || !SUPPORTED_SIG_ALGS.has(sig_alg as SigAlg)) {
    return jsonResponse({ error: "invalid_ack", message: "Invalid or unsupported 'sig_alg'." }, 400);
  }
  if (typeof recipient_pubkey !== "string" || recipient_pubkey.length < 16) {
    return jsonResponse({ error: "invalid_ack", message: "Invalid 'recipient_pubkey'." }, 400);
  }
  if (typeof signature !== "string" || signature.length < 32) {
    return jsonResponse({ error: "invalid_ack", message: "Invalid 'signature'." }, 400);
  }

  // If OWNER_SIG_PUBKEY is configured, enforce that ACKs deleting hot copies match the owner key.
  if (env.OWNER_SIG_PUBKEY && env.OWNER_SIG_PUBKEY.trim().length > 0) {
    let ownerPubBytes: Uint8Array;
    let ackPubBytes: Uint8Array;
    try {
      ownerPubBytes = decodeFlexibleBytes(env.OWNER_SIG_PUBKEY);
      ackPubBytes = decodeFlexibleBytes(recipient_pubkey);
    } catch {
      return jsonResponse({ error: "invalid_pubkey", message: "Malformed ACK public key." }, 400);
    }
    if (!timingSafeEqualBytes(ownerPubBytes, ackPubBytes)) {
      return jsonResponse(
        { error: "ack_key_mismatch", message: "ACK pubkey does not match configured owner key." },
        403
      );
    }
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
      sigCheck.status ?? 403
    );
  }

  const inboxStub = env.INBOX_DO.getByName(`inbox:${ack.recipient_handle}`);
  const result = await inboxStub.ackAndDelete(ack.action_ref, ack.recipient_handle);
  if (!result.found) {
    return jsonResponse(
      { error: "not_found", message: "No message receipt found for this action_ref and handle." },
      404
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

  return jsonResponse({
    ok: true,
    deleted_hot_copy: result.deletedHotCopy,
    receipt: result.receipt,
  });
}

// ---------------------------------------------------------------------------
// Worker Entrypoint
// ---------------------------------------------------------------------------

export default {
  async fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    try {
      if (request.method === "GET" && pathname === "/health") {
        const capabilities = getCryptoRegistryCapabilities();
        return jsonResponse({
          ok: true,
          protocol: "STAMP/1.0",
          default_network: env.DEFAULT_NETWORK || "eip155:84532",
          default_price_usdc: env.DEFAULT_PRICE_USDC || "50000",
          ...capabilities,
        });
      }

      if (request.method === "POST" && pathname === "/v1/send") {
        return await handleSend(request, env);
      }

      if (request.method === "GET" && pathname.startsWith("/v1/inbox/")) {
        const handle = decodeURIComponent(pathname.slice("/v1/inbox/".length));
        if (!handle || handle.includes("/")) {
          return jsonResponse({ error: "invalid_handle", message: "Expected /v1/inbox/:handle." }, 400);
        }
        return await handleListInbox(handle, url, env);
      }

      if (request.method === "POST" && pathname === "/v1/ack") {
        return await handleAck(request, env);
      }

      return jsonResponse({ error: "not_found", message: `No route for ${request.method} ${pathname}` }, 404);
    } catch (err) {
      console.error(
        JSON.stringify({
          event: "unhandled_error",
          method: request.method,
          path: pathname,
          error: err instanceof Error ? err.message : String(err),
        })
      );
      return jsonResponse({ error: "internal_error", message: "Internal relay error." }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
