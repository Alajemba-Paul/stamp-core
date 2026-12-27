import {
  createHash,
  createPublicKey,
  randomBytes,
  timingSafeEqual,
  verify as cryptoVerify,
} from "node:crypto";
import { Hono } from "hono";
import {
  createPublicClient,
  createWalletClient,
  decodeFunctionResult,
  encodeFunctionData,
  http,
  parseSignature,
  serializeSignature,
  verifyTypedData,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { base, baseSepolia } from "viem/chains";
import {
  createWebhookEmailIngressAdapter,
  verifyInboundWebhookAuth,
} from "./email-webhook.js";
import { NodeSqliteStorageAdapter } from "./sqlite-adapter.js";

export type ServiceRole = "relay" | "email-gateway" | "all";

export interface ServerConfig {
  role: ServiceRole;
  defaultNetwork: string;
  defaultPriceUsdc: string;
  baseSepoliaUsdcContract: Address;
  relayPayToAddress: string;
  relayFacilitatorPrivateKey?: string;
  ownerSigPubkey: string;
  alchemyRpcUrl: string;
  relayUrl: string;
  relayGatewayToken?: string;
  payDomain: string;
  allowLocalPayDomain?: boolean;
  quarantineTtlHours: number;
  allowlistSenders: string;
  inboundWebhookSecret: string;
  operatorApiToken?: string;
  authservId?: string;
  corsOrigins?: string;
  privyAppId: string;
}

const DEFAULT_BASE_SEPOLIA_USDC: Address =
  "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const DEFAULT_BASE_MAINNET_USDC: Address =
  "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

const MAX_CIPHERTEXT_BYTES = 256 * 1024;
const MAX_REQUEST_BODY_BYTES = 512 * 1024;
const MAX_ACK_BODY_BYTES = 16 * 1024;
const MAX_SETTLE_BODY_BYTES = 16 * 1024;
const AUTH_TIMESTAMP_SKEW_MS = 5 * 60 * 1000;

const HANDLE_PATTERN = /^[a-z0-9._@-]{1,128}$/;
const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/;
const BYTES32_HEX_PATTERN = /^0x[0-9a-fA-F]{64}$/;
const EVM_ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/;
const UINT_STRING_PATTERN = /^[0-9]+$/;

// RFC 8410 DER SubjectPublicKeyInfo prefix for raw 32-byte Ed25519 public keys.
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

const EIP3009_DOMAIN_NAME = "USDC";
const EIP3009_DOMAIN_VERSION = "2";
const EIP3009_TYPES = {
  TransferWithAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" },
  ],
} as const;

const EIP3009_ABI = [
  {
    type: "function",
    name: "authorizationState",
    stateMutability: "view",
    inputs: [
      { name: "authorizer", type: "address" },
      { name: "nonce", type: "bytes32" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
  {
    type: "function",
    name: "transferWithAuthorization",
    stateMutability: "nonpayable",
    inputs: [
      { name: "from", type: "address" },
      { name: "to", type: "address" },
      { name: "value", type: "uint256" },
      { name: "validAfter", type: "uint256" },
      { name: "validBefore", type: "uint256" },
      { name: "nonce", type: "bytes32" },
      { name: "v", type: "uint8" },
      { name: "r", type: "bytes32" },
      { name: "s", type: "bytes32" },
    ],
    outputs: [],
  },
] as const;

const BASE_CORS_HEADERS: Record<string, string> = {
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
  "access-control-allow-headers":
    "Content-Type, Authorization, PAYMENT-SIGNATURE, X-Stamp-Timestamp, X-Stamp-Sig-Alg, X-Stamp-Pubkey, X-Stamp-Signature, X-Stamp-Gateway-Auth, X-Quarantine-Token",
  "access-control-expose-headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE, Retry-After",
};

const FORBIDDEN_PLAINTEXT_FIELDS = [
  "plaintext",
  "body",
  "text",
  "message",
  "content",
  "html",
] as const;

function sha256Hex(input: string | Uint8Array): string {
  return createHash("sha256").update(input).digest("hex");
}

function encodeJsonB64(value: unknown): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64");
}

function decodeJsonB64<T>(b64: string): T {
  return JSON.parse(Buffer.from(b64, "base64").toString("utf8")) as T;
}

function decodeFlexibleBytes(value: string): Uint8Array {
  const trimmed = value.trim();
  const hexCandidate = trimmed.startsWith("0x") ? trimmed.slice(2) : trimmed;
  if (/^[0-9a-fA-F]+$/.test(hexCandidate) && hexCandidate.length % 2 === 0) {
    return Buffer.from(hexCandidate, "hex");
  }
  const normalized = trimmed.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  return Buffer.from(padded, "base64");
}

function timingSafeEqualUtf8(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.byteLength !== bufB.byteLength) return false;
  return timingSafeEqual(bufA, bufB);
}

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  return timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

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

function isValidNonZeroPayee(address: string | undefined): address is Address {
  if (!address) return false;
  const trimmed = address.trim();
  return EVM_ADDRESS_PATTERN.test(trimmed) && trimmed.toLowerCase() !== ZERO_ADDRESS;
}

function isValidFacilitatorKey(key: string | undefined): key is Hex {
  if (!key) return false;
  return /^0x[0-9a-fA-F]{64}$/.test(key.trim());
}

function isValidPayDomain(config: ServerConfig): { ok: true; domain: string } | { ok: false; error: string } {
  const raw = (config.payDomain ?? "").trim().replace(/^https?:\/\//, "").replace(/\/$/, "");
  if (!raw) {
    return { ok: false, error: "PAY_DOMAIN is not configured." };
  }
  const lower = raw.toLowerCase();
  if (
    !config.allowLocalPayDomain &&
    (lower === "stamp.local" ||
      lower === "localhost" ||
      lower.endsWith(".local") ||
      lower.startsWith("localhost:") ||
      !lower.includes("."))
  ) {
    return { ok: false, error: `PAY_DOMAIN '${raw}' is not a valid public hostname.` };
  }
  return { ok: true, domain: raw };
}

function buildCorsHeaders(
  origin: string | null,
  config: ServerConfig
): { headers: Record<string, string>; originAllowed: boolean } {
  if (!origin) {
    return { headers: { vary: "Origin" }, originAllowed: true };
  }
  const allowlist = new Set(
    (config.corsOrigins ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && s !== "*")
  );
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

function jsonResp(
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

// Lightweight in-memory sliding-window rate limiter.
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
    if (firstKey !== undefined) rateLimitBuckets.delete(firstKey);
  }
  return { allowed: true, retryAfterSec: 0 };
}

function getClientIp(req: Request): string {
  return (
    req.headers.get("cf-connecting-ip")?.trim() ||
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

async function readJsonWithCap(
  req: Request,
  maxBytes: number
): Promise<{ ok: true; data: unknown } | { ok: false; status: number; error: string; message: string }> {
  const contentLengthHeader = req.headers.get("content-length");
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
    rawText = await req.text();
  } catch {
    return { ok: false, status: 400, error: "invalid_body", message: "Failed to read request body." };
  }
  if (Buffer.byteLength(rawText, "utf8") > maxBytes) {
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
    return { ok: false, status: 400, error: "invalid_json", message: "Request body must be valid JSON." };
  }
}

export function buildCanonicalEnvelopeSigningPayload(envelope: {
  version: string;
  type: string;
  sender_id: string;
  recipient_handle: string;
  thread_id: string;
  timestamp: string;
  action_ref: string;
  payload_hash: string;
  sig_alg: string;
  enc_alg: string;
  nonce: string;
  is_same_owner: boolean;
}): string {
  return [
    "STAMP-v1",
    envelope.version,
    envelope.type,
    envelope.sender_id,
    envelope.recipient_handle,
    envelope.thread_id,
    envelope.timestamp,
    envelope.action_ref,
    envelope.payload_hash,
    envelope.sig_alg,
    envelope.enc_alg,
    envelope.nonce,
    String(envelope.is_same_owner),
  ].join("\n");
}

export function buildCanonicalAckSigningPayload(ack: {
  action_ref: string;
  recipient_handle: string;
  timestamp: string;
  sig_alg: string;
}): string {
  return ["STAMP-ACK-v1", ack.action_ref, ack.recipient_handle, ack.timestamp, ack.sig_alg].join("\n");
}

export function buildCanonicalListInboxSigningPayload(params: {
  recipient_handle: string;
  timestamp: string;
  sig_alg: string;
}): string {
  return [
    "STAMP-LIST-v1",
    params.recipient_handle,
    params.timestamp,
    params.sig_alg,
  ].join("\n");
}

export function verifyEd25519Signature(
  sigAlg: string,
  canonicalMessage: string,
  signatureEncoded: string,
  pubkeyEncoded: string
): { ok: true } | { ok: false; status: number; error: string; message: string } {
  if (sigAlg === "ml-dsa-65") {
    return {
      ok: false,
      status: 501,
      error: "pq_feature_disabled",
      message: "ML-DSA-65 adapter is registered but disabled on this server build (use ed25519).",
    };
  }
  if (sigAlg !== "ed25519") {
    return {
      ok: false,
      status: 400,
      error: "unsupported_sig_alg",
      message: `Unsupported sig_alg '${sigAlg}'.`,
    };
  }
  let pubBytes: Uint8Array;
  let sigBytes: Uint8Array;
  try {
    pubBytes = decodeFlexibleBytes(pubkeyEncoded);
    sigBytes = decodeFlexibleBytes(signatureEncoded);
  } catch {
    return {
      ok: false,
      status: 400,
      error: "malformed_crypto_encoding",
      message: "Invalid signature or public key encoding.",
    };
  }
  if (pubBytes.byteLength !== 32 || sigBytes.byteLength !== 64) {
    return {
      ok: false,
      status: 403,
      error: "invalid_signature",
      message: `Ed25519 expects 32-byte public key and 64-byte signature (got ${pubBytes.byteLength}B / ${sigBytes.byteLength}B).`,
    };
  }
  try {
    const spki = Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(pubBytes)]);
    const keyObj = createPublicKey({ key: spki, format: "der", type: "spki" });
    const valid = cryptoVerify(
      null,
      Buffer.from(canonicalMessage, "utf8"),
      keyObj,
      Buffer.from(sigBytes)
    );
    if (!valid) {
      return {
        ok: false,
        status: 403,
        error: "invalid_signature",
        message: "Invalid Ed25519 signature.",
      };
    }
    return { ok: true };
  } catch {
    return {
      ok: false,
      status: 403,
      error: "invalid_signature",
      message: "Failed to verify Ed25519 signature.",
    };
  }
}

function getChainId(network: string): number {
  return network === "eip155:8453" ? 8453 : 84532;
}

function getUsdcAddress(network: string, override: Address): Address {
  if (network === "eip155:8453") return DEFAULT_BASE_MAINNET_USDC;
  return override || DEFAULT_BASE_SEPOLIA_USDC;
}

function isAllowlisted(sender: string, allowlistRaw: string): boolean {
  if (!allowlistRaw.trim()) return false;
  const senderLower = sender.trim().toLowerCase();
  const domain = senderLower.includes("@") ? `@${senderLower.split("@")[1]}` : "";
  return allowlistRaw.split(",").some((entry) => {
    const norm = entry.trim().toLowerCase();
    if (!norm || norm === "*") return false;
    return norm.startsWith("@") ? domain === norm : senderLower === norm;
  });
}

function buildPaymentRequired(
  config: ServerConfig,
  resourceUrl: string,
  description: string,
  requiredNonce: string
): { headerBase64: string; challenge: Record<string, unknown> } | null {
  if (!isValidNonZeroPayee(config.relayPayToAddress)) {
    return null;
  }
  const network = config.defaultNetwork;
  const amount = config.defaultPriceUsdc;
  const asset = getUsdcAddress(network, config.baseSepoliaUsdcContract);
  const payTo = config.relayPayToAddress.trim();
  const challenge = {
    x402Version: 2,
    error: "PAYMENT_REQUIRED",
    resource: { url: resourceUrl, description, mimeType: "application/json" },
    accepts: [
      {
        scheme: "exact",
        network,
        amount,
        asset,
        payTo,
        maxTimeoutSeconds: 300,
        extra: { name: EIP3009_DOMAIN_NAME, version: EIP3009_DOMAIN_VERSION, requiredNonce },
      },
    ],
  };
  return { headerBase64: encodeJsonB64(challenge), challenge };
}

interface VerifiedEip3009Payment {
  ok: true;
  network: string;
  from: Address;
  to: Address;
  value: string;
  validAfter: number;
  validBefore: number;
  nonce: Hex;
  v: number;
  r: Hex;
  s: Hex;
  tokenContract: Address;
}

async function verifyEip3009PaymentHeader(
  headerValue: string,
  config: ServerConfig,
  expectedNonceHex: string
): Promise<
  VerifiedEip3009Payment | { ok: false; status: number; error: string; message: string }
> {
  if (!isValidNonZeroPayee(config.relayPayToAddress)) {
    return {
      ok: false,
      status: 503,
      error: "payment_payee_unconfigured",
      message: "RELAY_PAY_TO_ADDRESS is not configured (or is zero address).",
    };
  }

  let decoded: Record<string, unknown>;
  try {
    decoded = decodeJsonB64<Record<string, unknown>>(headerValue);
  } catch {
    return {
      ok: false,
      status: 400,
      error: "invalid_payment_signature",
      message: "PAYMENT-SIGNATURE must be valid Base64 JSON.",
    };
  }

  const payloadObj = isRecord(decoded.payload) ? decoded.payload : decoded;
  const auth = isRecord(payloadObj.authorization) ? payloadObj.authorization : decoded;
  const accepted = isRecord(decoded.accepted) ? decoded.accepted : {};
  const expectedNetwork = config.defaultNetwork.toLowerCase();
  const network = String(
    accepted.network ?? decoded.network ?? expectedNetwork
  ).toLowerCase();

  if (network !== "eip155:84532" && network !== "eip155:8453") {
    return {
      ok: false,
      status: 400,
      error: "unsupported_network",
      message: `Unsupported CAIP-2 network '${network}'.`,
    };
  }
  if (network !== expectedNetwork) {
    return {
      ok: false,
      status: 400,
      error: "payment_network_mismatch",
      message: `Expected network '${expectedNetwork}', got '${network}'.`,
    };
  }

  const tokenContract = getUsdcAddress(network, config.baseSepoliaUsdcContract);
  if (
    typeof accepted.asset === "string" &&
    accepted.asset.trim().length > 0 &&
    accepted.asset.trim().toLowerCase() !== tokenContract.toLowerCase()
  ) {
    return {
      ok: false,
      status: 400,
      error: "payment_asset_mismatch",
      message: "Payment asset does not match configured USDC contract.",
    };
  }

  const from = auth.from;
  const to = auth.to;
  const value = auth.value;
  const nonce = auth.nonce;
  const validAfter = Number(auth.validAfter);
  const validBefore = Number(auth.validBefore);
  const sigRaw = payloadObj.signature ?? decoded.signature;

  if (typeof from !== "string" || !EVM_ADDRESS_PATTERN.test(from)) {
    return { ok: false, status: 400, error: "invalid_payment_signature", message: "Invalid 'from' address." };
  }
  if (typeof to !== "string" || !EVM_ADDRESS_PATTERN.test(to)) {
    return { ok: false, status: 400, error: "invalid_payment_signature", message: "Invalid 'to' address." };
  }
  if (from.toLowerCase() === to.toLowerCase()) {
    return { ok: false, status: 400, error: "self_payment_not_allowed", message: "x402 'from' and 'to' must differ." };
  }
  if (typeof value !== "string" || !UINT_STRING_PATTERN.test(value)) {
    return { ok: false, status: 400, error: "invalid_payment_signature", message: "Invalid 'value'." };
  }
  if (typeof nonce !== "string" || !BYTES32_HEX_PATTERN.test(nonce)) {
    return { ok: false, status: 400, error: "invalid_payment_signature", message: "Invalid 'nonce'." };
  }
  if (nonce.toLowerCase() !== expectedNonceHex.toLowerCase()) {
    return {
      ok: false,
      status: 400,
      error: "payment_nonce_action_mismatch",
      message: "x402 'nonce' must match the required message binding nonce.",
    };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(validAfter) || !Number.isFinite(validBefore) || nowSec < validAfter || nowSec > validBefore) {
    return { ok: false, status: 400, error: "invalid_payment_window", message: "Authorization window invalid or expired." };
  }
  if (BigInt(value) < BigInt(config.defaultPriceUsdc)) {
    return { ok: false, status: 400, error: "insufficient_amount", message: `Minimum required is ${config.defaultPriceUsdc}.` };
  }
  if (config.relayPayToAddress.trim().toLowerCase() !== to.toLowerCase()) {
    return { ok: false, status: 400, error: "pay_to_mismatch", message: "x402 'to' does not match RELAY_PAY_TO_ADDRESS." };
  }
  if (typeof sigRaw !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(sigRaw)) {
    return { ok: false, status: 400, error: "invalid_payment_signature", message: "Invalid 65-byte EIP-3009 signature." };
  }

  const parsed = parseSignature(sigRaw as Hex);
  const vNum = Number(parsed.v ?? (parsed.yParity === 1 ? 28 : 27));
  const normalizedSig = serializeSignature({ r: parsed.r, s: parsed.s, v: BigInt(vNum) });

  const valid = await verifyTypedData({
    address: from.toLowerCase() as Address,
    domain: {
      name: EIP3009_DOMAIN_NAME,
      version: EIP3009_DOMAIN_VERSION,
      chainId: getChainId(network),
      verifyingContract: tokenContract,
    },
    types: EIP3009_TYPES,
    primaryType: "TransferWithAuthorization",
    message: {
      from: from.toLowerCase() as Address,
      to: to.toLowerCase() as Address,
      value: BigInt(value),
      validAfter: BigInt(validAfter),
      validBefore: BigInt(validBefore),
      nonce: nonce.toLowerCase() as Hex,
    },
    signature: normalizedSig,
  }).catch(() => false);

  if (!valid) {
    return { ok: false, status: 403, error: "invalid_eip3009_signature", message: "EIP-712 signature invalid." };
  }

  return {
    ok: true,
    network,
    from: from.toLowerCase() as Address,
    to: to.toLowerCase() as Address,
    value,
    validAfter,
    validBefore,
    nonce: nonce.toLowerCase() as Hex,
    v: vNum,
    r: parsed.r,
    s: parsed.s,
    tokenContract,
  };
}

async function checkOnChainAuthorizationUsed(
  rpcUrl: string,
  tokenContract: Address,
  from: Address,
  nonce: Hex
): Promise<{ ok: true; used: boolean } | { ok: false; definitiveRevert: boolean; error: string }> {
  const data = encodeFunctionData({
    abi: EIP3009_ABI,
    functionName: "authorizationState",
    args: [from, nonce],
  });
  try {
    const resp = await fetch(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "eth_call",
        params: [{ to: tokenContract, data }, "latest"],
      }),
    });
    if (!resp.ok) return { ok: false, definitiveRevert: false, error: `RPC HTTP ${resp.status}` };
    const json = (await resp.json()) as { result?: string; error?: { message?: string } };
    if (json.error || !json.result) {
      return { ok: false, definitiveRevert: false, error: json.error?.message ?? "Empty eth_call result" };
    }
    const used = decodeFunctionResult({
      abi: EIP3009_ABI,
      functionName: "authorizationState",
      data: json.result as Hex,
    });
    return { ok: true, used: Boolean(used) };
  } catch (err) {
    return { ok: false, definitiveRevert: false, error: err instanceof Error ? err.message : String(err) };
  }
}

async function settleOnChainTransferWithAuthorization(
  config: ServerConfig,
  payment: VerifiedEip3009Payment
): Promise<{ ok: true; txHash: Hex } | { ok: false; status: number; definitiveRevert: boolean; error: string; errorCode: string }> {
  if (!config.alchemyRpcUrl || !config.alchemyRpcUrl.trim()) {
    return {
      ok: false,
      status: 503,
      definitiveRevert: false,
      errorCode: "payment_rpc_unconfigured",
      error: "ALCHEMY_RPC_URL is not configured; refusing to confirm unsettled payment.",
    };
  }
  if (!isValidFacilitatorKey(config.relayFacilitatorPrivateKey)) {
    return {
      ok: false,
      status: 503,
      definitiveRevert: false,
      errorCode: "payment_facilitator_unconfigured",
      error: "RELAY_FACILITATOR_PRIVATE_KEY is not configured; refusing to confirm unsettled payment.",
    };
  }

  const rpcUrl = config.alchemyRpcUrl.trim();
  const chain = payment.network === "eip155:8453" ? base : baseSepolia;

  // Verify pre-settlement authorizationState(from, nonce) is false.
  const preState = await checkOnChainAuthorizationUsed(
    rpcUrl,
    payment.tokenContract,
    payment.from,
    payment.nonce
  );
  if (!preState.ok) {
    return {
      ok: false,
      status: 502,
      definitiveRevert: preState.definitiveRevert,
      errorCode: "payment_settlement_unavailable",
      error: preState.error,
    };
  }
  if (preState.used) {
    return {
      ok: false,
      status: 402,
      definitiveRevert: true,
      errorCode: "authorization_already_used",
      error: "EIP-3009 authorizationState(from, nonce) is already true on-chain.",
    };
  }

  try {
    const account = privateKeyToAccount(config.relayFacilitatorPrivateKey.trim() as Hex);
    const transport = http(rpcUrl);
    const publicClient = createPublicClient({ chain, transport });
    const walletClient = createWalletClient({ account, chain, transport });

    const { request } = await publicClient.simulateContract({
      account,
      address: payment.tokenContract,
      abi: EIP3009_ABI,
      functionName: "transferWithAuthorization",
      args: [
        payment.from,
        payment.to,
        BigInt(payment.value),
        BigInt(payment.validAfter),
        BigInt(payment.validBefore),
        payment.nonce,
        payment.v,
        payment.r,
        payment.s,
      ],
    });

    const txHash = await walletClient.writeContract(request);
    const receipt = await publicClient.waitForTransactionReceipt({
      hash: txHash,
      confirmations: 1,
    });
    if (receipt.status !== "success") {
      return {
        ok: false,
        status: 402,
        definitiveRevert: true,
        errorCode: "payment_reverted",
        error: `transferWithAuthorization reverted on-chain (tx ${txHash}).`,
      };
    }

    const postState = await checkOnChainAuthorizationUsed(
      rpcUrl,
      payment.tokenContract,
      payment.from,
      payment.nonce
    );
    if (!postState.ok || !postState.used) {
      return {
        ok: false,
        status: 502,
        definitiveRevert: false,
        errorCode: "payment_post_state_unconfirmed",
        error: postState.ok
          ? "Post-settlement authorizationState(from, nonce) is still false."
          : `Failed to verify post-settlement authorizationState: ${postState.error}`,
      };
    }

    return { ok: true, txHash };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const definitiveRevert = /revert|insufficient balance|authorization is used|invalid signature|expired/i.test(msg);
    return {
      ok: false,
      status: definitiveRevert ? 402 : 502,
      definitiveRevert,
      errorCode: definitiveRevert ? "payment_reverted" : "payment_settlement_unavailable",
      error: `transferWithAuthorization failed: ${msg}`,
    };
  }
}

function validateEmbeddedStampEnvelope(
  raw: unknown,
  mailFrom: string,
  rcptTo: string
): Record<string, unknown> | null {
  if (!isRecord(raw)) return null;
  const expectedSender = `smtp:${mailFrom.trim().toLowerCase()}`;
  const expectedFullRcpt = rcptTo.trim().toLowerCase().replace(/[^a-z0-9._@-]/g, "_");
  const expectedLocalPart = expectedFullRcpt.split("@")[0] ?? expectedFullRcpt;
  if (raw.version !== "1.0" || raw.type !== "external_dm" || raw.is_same_owner !== false) {
    return null;
  }
  if (typeof raw.sender_id !== "string" || raw.sender_id.trim().toLowerCase() !== expectedSender) {
    return null;
  }
  if (typeof raw.recipient_handle !== "string") return null;
  const handleLower = raw.recipient_handle.trim().toLowerCase();
  if (handleLower !== expectedFullRcpt && handleLower !== expectedLocalPart) return null;
  if (typeof raw.action_ref !== "string" || !SHA256_HEX_PATTERN.test(raw.action_ref)) return null;
  if (typeof raw.payload_hash !== "string" || !SHA256_HEX_PATTERN.test(raw.payload_hash)) return null;
  if (typeof raw.sender_pubkey !== "string" || raw.sender_pubkey.length < 32 || /^0+$/.test(raw.sender_pubkey)) {
    return null;
  }
  if (typeof raw.signature !== "string" || raw.signature.length < 64 || /^0+$/.test(raw.signature)) {
    return null;
  }
  if (typeof raw.ciphertext !== "string" || raw.ciphertext.length === 0) return null;
  if (typeof raw.nonce !== "string" || raw.nonce.length < 12) return null;
  return raw;
}

function extractBearerOrQuarantineToken(req: Request): string | null {
  const auth = req.headers.get("authorization")?.trim();
  if (auth && auth.toLowerCase().startsWith("bearer ")) {
    const token = auth.slice(7).trim();
    if (token.length > 0) return token;
  }
  const qHeader = req.headers.get("x-quarantine-token")?.trim();
  if (qHeader && qHeader.length > 0) return qHeader;
  return null;
}

function sanitizeQuarantineRecord(record: Record<string, unknown>): Record<string, unknown> {
  const copy = { ...record };
  delete copy.quarantine_token_hash;
  return copy;
}

export function createStampServerApp(
  config: ServerConfig,
  store: NodeSqliteStorageAdapter
): Hono {
  const app = new Hono();
  const webhookAdapter = createWebhookEmailIngressAdapter(config.authservId || undefined);

  app.options("*", (c) => {
    const { headers, originAllowed } = buildCorsHeaders(c.req.header("origin") ?? null, config);
    if (!originAllowed) {
      return jsonResp({ error: "cors_origin_denied", message: "Origin not allowed." }, 403, headers);
    }
    return new Response(null, { status: 204, headers });
  });

  app.get("/health", (c) => {
    const { headers } = buildCorsHeaders(c.req.header("origin") ?? null, config);
    const domainValid = isValidPayDomain(config);
    return jsonResp(
      {
        ok: true,
        protocol: "STAMP/1.0",
        runtime: "node-sqlite",
        role: config.role,
        default_network: config.defaultNetwork,
        default_price_usdc: config.defaultPriceUsdc,
        quarantine_ttl_hours: config.quarantineTtlHours,
        pay_domain_configured: domainValid.ok,
        pay_domain: domainValid.ok ? domainValid.domain : null,
        settlement_required: true,
      },
      200,
      headers
    );
  });

  // -------------------------------------------------------------------------
  // Relay Routes (enabled when role is 'relay' or 'all')
  // -------------------------------------------------------------------------
  if (config.role === "relay" || config.role === "all") {
    app.post("/v1/send", async (c) => {
      const { headers: corsHeaders } = buildCorsHeaders(c.req.header("origin") ?? null, config);
      const clientIp = getClientIp(c.req.raw);
      const ipLimit = checkRateLimit(`node:send:ip:${clientIp}`, 60, 60_000);
      if (!ipLimit.allowed) {
        return jsonResp({ error: "rate_limited", message: "Too many send requests." }, 429, corsHeaders, {
          "Retry-After": String(ipLimit.retryAfterSec),
        });
      }

      const bodyResult = await readJsonWithCap(c.req.raw, MAX_REQUEST_BODY_BYTES);
      if (!bodyResult.ok) {
        return jsonResp({ error: bodyResult.error, message: bodyResult.message }, bodyResult.status, corsHeaders);
      }
      const body = bodyResult.data;
      if (!isRecord(body)) {
        return jsonResp({ error: "invalid_envelope", message: "Envelope must be a JSON object." }, 400, corsHeaders);
      }
      for (const forbidden of FORBIDDEN_PLAINTEXT_FIELDS) {
        if (forbidden in body) {
          return jsonResp(
            {
              error: "invalid_envelope",
              message: `Zero-knowledge violation: plaintext field '${forbidden}' is forbidden.`,
            },
            400,
            corsHeaders
          );
        }
      }

      const version = String(body.version ?? "");
      const type = String(body.type ?? "");
      const senderId = String(body.sender_id ?? "");
      const recipientHandle = String(body.recipient_handle ?? "");
      const threadId = String(body.thread_id ?? "");
      const timestamp = String(body.timestamp ?? "");
      const sigAlg = String(body.sig_alg ?? "ed25519");
      const encAlg = String(body.enc_alg ?? "x25519-aes256gcm");
      const senderPubkey = String(body.sender_pubkey ?? "");
      const signature = String(body.signature ?? "");
      const ciphertext = String(body.ciphertext ?? "");
      const nonce = String(body.nonce ?? "");
      const isSameOwner = body.is_same_owner === true;

      if (version !== "1.0") {
        return jsonResp({ error: "invalid_envelope", message: "Envelope 'version' must be '1.0'." }, 400, corsHeaders);
      }
      if (type !== "peer_handoff" && type !== "external_dm") {
        return jsonResp({ error: "invalid_envelope", message: "Envelope 'type' must be 'peer_handoff' or 'external_dm'." }, 400, corsHeaders);
      }
      if (type === "peer_handoff" && !isSameOwner) {
        return jsonResp({ error: "invalid_envelope", message: "peer_handoff requires is_same_owner=true." }, 400, corsHeaders);
      }
      if (type === "external_dm" && isSameOwner) {
        return jsonResp({ error: "invalid_envelope", message: "external_dm cannot set is_same_owner=true." }, 400, corsHeaders);
      }
      if (!senderId || !HANDLE_PATTERN.test(recipientHandle) || !threadId || !ciphertext || !nonce || !senderPubkey || !signature) {
        return jsonResp({ error: "invalid_envelope", message: "Missing or invalid required envelope fields." }, 400, corsHeaders);
      }
      if (!isValidIsoTimestamp(timestamp)) {
        return jsonResp({ error: "invalid_envelope", message: "Invalid ISO-8601 'timestamp'." }, 400, corsHeaders);
      }
      if (encAlg !== "x25519-aes256gcm") {
        return jsonResp(
          { error: "pq_feature_disabled", message: `Encryption algorithm '${encAlg}' is not enabled on this server.` },
          501,
          corsHeaders
        );
      }

      if (ciphertext.length > Math.ceil((MAX_CIPHERTEXT_BYTES * 4) / 3) + 16) {
        return jsonResp(
          { error: "payload_too_large", message: `Ciphertext exceeds ${MAX_CIPHERTEXT_BYTES} bytes.` },
          413,
          corsHeaders
        );
      }
      const ciphertextBytes = Buffer.from(ciphertext, "base64");
      if (ciphertextBytes.byteLength === 0) {
        return jsonResp({ error: "invalid_envelope", message: "Decoded ciphertext cannot be empty." }, 400, corsHeaders);
      }
      if (ciphertextBytes.byteLength > MAX_CIPHERTEXT_BYTES) {
        return jsonResp(
          { error: "payload_too_large", message: `Decoded ciphertext exceeds ${MAX_CIPHERTEXT_BYTES} bytes.` },
          413,
          corsHeaders
        );
      }

      const payloadHash = sha256Hex(ciphertextBytes);
      if (body.payload_hash !== payloadHash) {
        return jsonResp(
          { error: "invalid_envelope", message: "Envelope 'payload_hash' does not match SHA-256 of decoded ciphertext." },
          400,
          corsHeaders
        );
      }
      const actionRef = sha256Hex(`${senderId}${recipientHandle}${payloadHash}${threadId}`);
      if (body.action_ref !== actionRef) {
        return jsonResp(
          { error: "invalid_envelope", message: "Envelope 'action_ref' does not match computed hash." },
          400,
          corsHeaders
        );
      }

      // Gateway mutual auth for smtp: senders when RELAY_GATEWAY_TOKEN is configured.
      if (senderId.startsWith("smtp:") && config.relayGatewayToken?.trim()) {
        const providedGw = c.req.header("x-stamp-gateway-auth")?.trim() ?? "";
        if (!providedGw || !timingSafeEqualUtf8(config.relayGatewayToken.trim(), providedGw)) {
          return jsonResp(
            { error: "gateway_auth_required", message: "smtp: senders require valid X-Stamp-Gateway-Auth." },
            403,
            corsHeaders
          );
        }
      }

      const canonicalPayload = buildCanonicalEnvelopeSigningPayload({
        version,
        type,
        sender_id: senderId,
        recipient_handle: recipientHandle,
        thread_id: threadId,
        timestamp,
        action_ref: actionRef,
        payload_hash: payloadHash,
        sig_alg: sigAlg,
        enc_alg: encAlg,
        nonce,
        is_same_owner: isSameOwner,
      });

      // F-03 / P0.3: Always verify Ed25519 signature — same-owner waives payment, NEVER authenticity.
      if (isSameOwner) {
        if (!config.ownerSigPubkey.trim()) {
          return jsonResp({ error: "owner_pubkey_unconfigured", message: "OWNER_SIG_PUBKEY is not set." }, 503, corsHeaders);
        }
        let ownerBytes: Uint8Array;
        let senderBytes: Uint8Array;
        try {
          ownerBytes = decodeFlexibleBytes(config.ownerSigPubkey);
          senderBytes = decodeFlexibleBytes(senderPubkey);
        } catch {
          return jsonResp({ error: "invalid_pubkey", message: "Malformed OWNER_SIG_PUBKEY or sender_pubkey." }, 400, corsHeaders);
        }
        if (!timingSafeEqualBytes(ownerBytes, senderBytes)) {
          return jsonResp({ error: "same_owner_key_mismatch", message: "sender_pubkey does not match owner." }, 403, corsHeaders);
        }
        const sigCheck = verifyEd25519Signature(sigAlg, canonicalPayload, signature, config.ownerSigPubkey);
        if (!sigCheck.ok) {
          return jsonResp({ error: sigCheck.error, message: sigCheck.message }, sigCheck.status, corsHeaders);
        }

        const stored = store.storeInboxMessage({
          action_ref: actionRef,
          version: "1.0",
          type: "peer_handoff",
          sender_id: senderId,
          recipient_handle: recipientHandle,
          thread_id: threadId,
          timestamp,
          payload_hash: payloadHash,
          sig_alg: sigAlg,
          enc_alg: encAlg,
          sender_pubkey: senderPubkey,
          signature,
          ciphertext,
          nonce,
          is_same_owner: true,
          payment_status: "BYPASSED_SAME_OWNER",
          payment_lock_key: null,
          payment_tx_hash: null,
          trust_level: "owner_verified",
          metadata_json: isRecord(body.metadata) ? JSON.stringify(body.metadata) : null,
        });
        return jsonResp(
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
      const senderSigCheck = verifyEd25519Signature(sigAlg, canonicalPayload, signature, senderPubkey);
      if (!senderSigCheck.ok) {
        return jsonResp({ error: senderSigCheck.error, message: senderSigCheck.message }, senderSigCheck.status, corsHeaders);
      }

      // Idempotency check BEFORE requesting or locking payment.
      const existing = store.getReceipt(actionRef);
      if (existing) {
        return jsonResp(
          { ok: true, deduplicated: true, bypassed_x402: false, receipt: existing },
          200,
          corsHeaders
        );
      }

      // F-02 / F-09 / P0.1: Fail closed BEFORE issuing 402 or locking if config incomplete.
      if (!isValidNonZeroPayee(config.relayPayToAddress)) {
        return jsonResp(
          { error: "payment_payee_unconfigured", message: "RELAY_PAY_TO_ADDRESS is not configured." },
          503,
          corsHeaders
        );
      }
      if (!config.alchemyRpcUrl.trim()) {
        return jsonResp(
          { error: "payment_rpc_unconfigured", message: "ALCHEMY_RPC_URL is not configured." },
          503,
          corsHeaders
        );
      }
      if (!isValidFacilitatorKey(config.relayFacilitatorPrivateKey)) {
        return jsonResp(
          {
            error: "payment_facilitator_unconfigured",
            message: "RELAY_FACILITATOR_PRIVATE_KEY is not configured; refusing to accept unsettled external_dm.",
          },
          503,
          corsHeaders
        );
      }

      const requiredNonce = `0x${actionRef}`;
      const paymentHeader = c.req.header("PAYMENT-SIGNATURE");
      if (!paymentHeader) {
        const challengePack = buildPaymentRequired(
          config,
          c.req.url,
          "STAMP external_dm relay delivery",
          requiredNonce
        );
        if (!challengePack) {
          return jsonResp({ error: "payment_payee_unconfigured", message: "RELAY_PAY_TO_ADDRESS not configured." }, 503, corsHeaders);
        }
        return jsonResp(
          { error: "payment_required", message: "PAYMENT-SIGNATURE header required.", required_nonce: requiredNonce },
          402,
          corsHeaders,
          { "PAYMENT-REQUIRED": challengePack.headerBase64 }
        );
      }

      const verified = await verifyEip3009PaymentHeader(paymentHeader, config, requiredNonce);
      if (!verified.ok) {
        return jsonResp({ error: verified.error, message: verified.message }, verified.status, corsHeaders);
      }

      const payerLimit = checkRateLimit(`node:send:payer:${verified.from}`, 30, 60_000);
      if (!payerLimit.allowed) {
        return jsonResp({ error: "rate_limited", message: "Too many attempts from this payer." }, 429, corsHeaders, {
          "Retry-After": String(payerLimit.retryAfterSec),
        });
      }

      const lockKey = `lock:${verified.network}:${verified.from}:${verified.nonce}`;
      const lockResult = await store.acquirePaymentLock({
        lock_key: lockKey,
        network: verified.network,
        payment_from: verified.from,
        nonce: verified.nonce,
        action_ref: actionRef,
        amount: verified.value,
      });
      if (!lockResult.acquired) {
        const isCrossActionReuse = lockResult.lock.action_ref !== actionRef;
        return jsonResp(
          {
            error: isCrossActionReuse ? "payment_nonce_reuse" : "payment_nonce_conflict",
            message: isCrossActionReuse
              ? "Payment nonce already locked for a different message."
              : "Payment lock already held.",
            lock_status: lockResult.lock.status,
          },
          409,
          corsHeaders
        );
      }

      // F-02: Real on-chain settlement with receipt + post-state check. Never fabricate hashes.
      const settlement = await settleOnChainTransferWithAuthorization(config, verified);
      if (!settlement.ok) {
        if (settlement.definitiveRevert) {
          await store.resolvePaymentLock(lockKey, "PENDING", "REVERTED", null, settlement.error);
        }
        return jsonResp(
          { error: settlement.errorCode, message: settlement.error },
          settlement.status,
          corsHeaders
        );
      }

      await store.resolvePaymentLock(lockKey, "PENDING", "CONFIRMED", settlement.txHash, null);

      const stored = store.storeInboxMessage({
        action_ref: actionRef,
        version: "1.0",
        type: "external_dm",
        sender_id: senderId,
        recipient_handle: recipientHandle,
        thread_id: threadId,
        timestamp,
        payload_hash: payloadHash,
        sig_alg: sigAlg,
        enc_alg: encAlg,
        sender_pubkey: senderPubkey,
        signature,
        ciphertext,
        nonce,
        is_same_owner: false,
        payment_status: "CONFIRMED",
        payment_lock_key: lockKey,
        payment_tx_hash: settlement.txHash,
        trust_level: "untrusted_external",
        metadata_json: isRecord(body.metadata) ? JSON.stringify(body.metadata) : null,
      });

      return jsonResp(
        { ok: true, deduplicated: !stored.inserted, bypassed_x402: false, receipt: stored.receipt },
        200,
        corsHeaders,
        {
          "PAYMENT-RESPONSE": encodeJsonB64({
            x402Version: 2,
            success: true,
            network: verified.network,
            payer: verified.from,
            transaction: settlement.txHash,
            mode: "eip3009_onchain_settled",
          }),
        }
      );
    });

    // F-08 / P1.1: Signed inbox reads matching Worker STAMP-LIST-v1 contract.
    app.get("/v1/inbox/:handle", (c) => {
      const { headers: corsHeaders } = buildCorsHeaders(c.req.header("origin") ?? null, config);
      const handle = c.req.param("handle");
      const clientIp = getClientIp(c.req.raw);
      const limitCheck = checkRateLimit(`node:inbox:${clientIp}:${handle}`, 120, 60_000);
      if (!limitCheck.allowed) {
        return jsonResp({ error: "rate_limited", message: "Too many inbox read requests." }, 429, corsHeaders, {
          "Retry-After": String(limitCheck.retryAfterSec),
        });
      }

      const timestamp = c.req.header("x-stamp-timestamp")?.trim();
      const sigAlg = c.req.header("x-stamp-sig-alg")?.trim();
      const pubkey = c.req.header("x-stamp-pubkey")?.trim();
      const signature = c.req.header("x-stamp-signature")?.trim();

      if (!timestamp || !sigAlg || !pubkey || !signature) {
        return jsonResp(
          {
            error: "auth_required",
            message: "Inbox reads require X-Stamp-Timestamp, X-Stamp-Sig-Alg, X-Stamp-Pubkey, X-Stamp-Signature.",
          },
          401,
          corsHeaders
        );
      }
      if (!config.ownerSigPubkey.trim()) {
        return jsonResp({ error: "owner_pubkey_unconfigured", message: "OWNER_SIG_PUBKEY is not set." }, 503, corsHeaders);
      }
      if (!HANDLE_PATTERN.test(handle)) {
        return jsonResp({ error: "invalid_handle", message: "Invalid recipient handle." }, 400, corsHeaders);
      }
      if (!isValidIsoTimestamp(timestamp) || !isTimestampWithinSkew(timestamp)) {
        return jsonResp({ error: "auth_expired", message: "X-Stamp-Timestamp must be within ±5 minutes." }, 403, corsHeaders);
      }

      let ownerBytes: Uint8Array;
      let reqBytes: Uint8Array;
      try {
        ownerBytes = decodeFlexibleBytes(config.ownerSigPubkey);
        reqBytes = decodeFlexibleBytes(pubkey);
      } catch {
        return jsonResp({ error: "invalid_pubkey", message: "Malformed inbox public key." }, 400, corsHeaders);
      }
      if (!timingSafeEqualBytes(ownerBytes, reqBytes)) {
        return jsonResp({ error: "inbox_key_mismatch", message: "Request pubkey does not match owner." }, 403, corsHeaders);
      }

      const canonical = buildCanonicalListInboxSigningPayload({
        recipient_handle: handle,
        timestamp,
        sig_alg: sigAlg,
      });
      const sigCheck = verifyEd25519Signature(sigAlg, canonical, signature, config.ownerSigPubkey);
      if (!sigCheck.ok) {
        return jsonResp({ error: sigCheck.error, message: sigCheck.message }, sigCheck.status, corsHeaders);
      }

      const limit = Number(c.req.query("limit") ?? "50");
      const envelopes = store.listInboxMessages(handle, Number.isFinite(limit) ? limit : 50);
      return jsonResp({ ok: true, handle, count: envelopes.length, envelopes }, 200, corsHeaders);
    });

    // F-04 / P0.4: Require signed STAMP-ACK-v1 matching Worker contract.
    app.post("/v1/ack", async (c) => {
      const { headers: corsHeaders } = buildCorsHeaders(c.req.header("origin") ?? null, config);
      const clientIp = getClientIp(c.req.raw);
      const limitCheck = checkRateLimit(`node:ack:${clientIp}`, 120, 60_000);
      if (!limitCheck.allowed) {
        return jsonResp({ error: "rate_limited", message: "Too many ACK requests." }, 429, corsHeaders, {
          "Retry-After": String(limitCheck.retryAfterSec),
        });
      }

      const bodyResult = await readJsonWithCap(c.req.raw, MAX_ACK_BODY_BYTES);
      if (!bodyResult.ok) {
        return jsonResp({ error: bodyResult.error, message: bodyResult.message }, bodyResult.status, corsHeaders);
      }
      const body = bodyResult.data;
      if (!isRecord(body)) {
        return jsonResp({ error: "invalid_ack", message: "ACK body must be a JSON object." }, 400, corsHeaders);
      }

      const { action_ref, recipient_handle, timestamp, sig_alg, recipient_pubkey, signature } = body;
      if (typeof action_ref !== "string" || !SHA256_HEX_PATTERN.test(action_ref)) {
        return jsonResp({ error: "invalid_ack", message: "Invalid 'action_ref'." }, 400, corsHeaders);
      }
      if (typeof recipient_handle !== "string" || !HANDLE_PATTERN.test(recipient_handle)) {
        return jsonResp({ error: "invalid_ack", message: "Invalid 'recipient_handle'." }, 400, corsHeaders);
      }
      if (typeof timestamp !== "string" || !isValidIsoTimestamp(timestamp)) {
        return jsonResp({ error: "invalid_ack", message: "Invalid ISO-8601 'timestamp'." }, 400, corsHeaders);
      }
      if (!isTimestampWithinSkew(timestamp)) {
        return jsonResp({ error: "ack_expired", message: "ACK timestamp must be within ±5 minutes." }, 403, corsHeaders);
      }
      if (typeof sig_alg !== "string" || typeof recipient_pubkey !== "string" || typeof signature !== "string") {
        return jsonResp(
          { error: "auth_required", message: "ACK requires sig_alg, recipient_pubkey, and signature." },
          401,
          corsHeaders
        );
      }
      if (!config.ownerSigPubkey.trim()) {
        return jsonResp({ error: "owner_pubkey_unconfigured", message: "OWNER_SIG_PUBKEY is not set." }, 503, corsHeaders);
      }

      let ownerBytes: Uint8Array;
      let ackBytes: Uint8Array;
      try {
        ownerBytes = decodeFlexibleBytes(config.ownerSigPubkey);
        ackBytes = decodeFlexibleBytes(recipient_pubkey);
      } catch {
        return jsonResp({ error: "invalid_pubkey", message: "Malformed ACK public key." }, 400, corsHeaders);
      }
      if (!timingSafeEqualBytes(ownerBytes, ackBytes)) {
        return jsonResp({ error: "ack_key_mismatch", message: "ACK pubkey does not match owner." }, 403, corsHeaders);
      }

      const sigCheck = verifyEd25519Signature(
        sig_alg,
        buildCanonicalAckSigningPayload({ action_ref, recipient_handle, timestamp, sig_alg }),
        signature,
        config.ownerSigPubkey
      );
      if (!sigCheck.ok) {
        return jsonResp({ error: sigCheck.error, message: sigCheck.message }, sigCheck.status, corsHeaders);
      }

      const res = store.ackAndDelete(action_ref, recipient_handle);
      if (!res.found) {
        return jsonResp({ error: "not_found", message: "Receipt not found." }, 404, corsHeaders);
      }
      return jsonResp({ ok: true, deleted_hot_copy: res.deletedHotCopy, receipt: res.receipt }, 200, corsHeaders);
    });
  }

  // -------------------------------------------------------------------------
  // Email Gateway Routes (enabled when role is 'email-gateway' or 'all')
  // -------------------------------------------------------------------------
  if (config.role === "email-gateway" || config.role === "all") {
    app.post("/inbound/email", async (c) => {
      const { headers: corsHeaders } = buildCorsHeaders(c.req.header("origin") ?? null, config);
      const rawBody = await c.req.text();
      if (Buffer.byteLength(rawBody, "utf8") > MAX_REQUEST_BODY_BYTES * 2) {
        return jsonResp({ error: "payload_too_large", message: "Webhook body exceeds size limit." }, 413, corsHeaders);
      }
      const auth = verifyInboundWebhookAuth({
        secret: config.inboundWebhookSecret,
        rawBody,
        authorizationHeader: c.req.header("authorization") ?? null,
        signatureHeader: c.req.header("x-stamp-signature") ?? null,
      });
      if (!auth.ok) {
        return jsonResp({ error: "unauthorized_webhook", message: auth.error }, 401, corsHeaders);
      }

      let payload: unknown;
      try {
        payload = JSON.parse(rawBody);
      } catch {
        return jsonResp({ error: "invalid_json", message: "Webhook body must be valid JSON." }, 400, corsHeaders);
      }

      let email;
      try {
        email = await webhookAdapter.normalize(payload);
      } catch (err) {
        return jsonResp(
          { error: "invalid_email_payload", message: err instanceof Error ? err.message : String(err) },
          400,
          corsHeaders
        );
      }

      if (!email.dkimPass || !email.dmarcPass) {
        return jsonResp(
          {
            error: "email_auth_failed",
            message: "Trusted Authentication-Results must include dkim=pass and dmarc=pass.",
            dkim_pass: email.dkimPass,
            dmarc_pass: email.dmarcPass,
          },
          403,
          corsHeaders
        );
      }

      const domainValid = isValidPayDomain(config);
      if (!domainValid.ok) {
        return jsonResp({ error: "pay_domain_unconfigured", message: domainValid.error }, 503, corsHeaders);
      }

      const refFirst = email.references?.trim().split(/\s+/)[0] || null;
      const anchor = refFirst ?? email.inReplyTo ?? email.messageId ?? `${email.from}|${email.to}`;
      const threadId = `email_${sha256Hex(anchor.toLowerCase()).slice(0, 32)}`;

      // F-10 / F-11: Do not fabricate plaintext ciphertext envelopes. Accept optional
      // embedded `stampEnvelope` only if strictly bound to SMTP from/to.
      const maybeEmbedded = isRecord(payload) && "stampEnvelope" in payload
        ? validateEmbeddedStampEnvelope(payload.stampEnvelope, email.from, email.to)
        : null;

      if (isAllowlisted(email.from, config.allowlistSenders)) {
        if (!maybeEmbedded) {
          return jsonResp(
            {
              error: "missing_encrypted_envelope",
              message: "Zero-knowledge relay requires a valid encrypted stampEnvelope bound to from/to.",
            },
            422,
            corsHeaders
          );
        }
        return jsonResp(
          {
            ok: true,
            status: "ALLOWLISTED_VALIDATED",
            thread_id: threadId,
          },
          200,
          corsHeaders
        );
      }

      const envelopeId = sha256Hex(
        `${email.from}|${email.to}|${email.messageId ?? ""}|${randomBytes(16).toString("hex")}`
      );
      const quarantineToken = randomBytes(32).toString("hex");
      const quarantineTokenHash = sha256Hex(quarantineToken);
      const ttlMs = config.quarantineTtlHours * 60 * 60 * 1000;

      const stored = await store.putQuarantine({
        envelope_id: envelopeId,
        quarantine_token_hash: quarantineTokenHash,
        mail_from: email.from,
        rcpt_to: email.to,
        message_id: email.messageId ?? null,
        in_reply_to: email.inReplyTo ?? null,
        references_first: refFirst,
        thread_id: threadId,
        subject: email.subject,
        text_body: email.body,
        html_body: email.htmlBody ?? null,
        stamp_envelope_json: maybeEmbedded ? JSON.stringify(maybeEmbedded) : "",
        dkim_pass: email.dkimPass,
        dmarc_pass: email.dmarcPass,
        auth_results_json: JSON.stringify({
          dkim_pass: email.dkimPass,
          dmarc_pass: email.dmarcPass,
        }),
        untrusted_stamp_hints_json: JSON.stringify(email.untrustedStampHints ?? {}),
        ttl_ms: ttlMs,
      });

      const payUrl = `https://pay.${domainValid.domain}/pay/${envelopeId}`;
      return jsonResp(
        {
          ok: true,
          status: "UNPAID_QUARANTINED",
          envelope_id: envelopeId,
          quarantine_token: quarantineToken,
          thread_id: threadId,
          pay_url: payUrl,
          expires_at: stored.expires_at,
        },
        202,
        corsHeaders
      );
    });

    app.get("/pay/:envelope_id", async (c) => {
      const { headers: corsHeaders } = buildCorsHeaders(c.req.header("origin") ?? null, config);
      const envelopeId = c.req.param("envelope_id");
      if (!SHA256_HEX_PATTERN.test(envelopeId)) {
        return jsonResp({ error: "invalid_envelope_id", message: "Expected 64-char hex envelope_id." }, 400, corsHeaders);
      }
      const domainValid = isValidPayDomain(config);
      if (!domainValid.ok) {
        return jsonResp({ error: "pay_domain_unconfigured", message: domainValid.error }, 503, corsHeaders);
      }
      if (!isValidNonZeroPayee(config.relayPayToAddress)) {
        return jsonResp({ error: "payment_payee_unconfigured", message: "RELAY_PAY_TO_ADDRESS is not configured." }, 503, corsHeaders);
      }

      const record = await store.getQuarantine(envelopeId);
      if (!record) {
        return jsonResp({ error: "not_found", message: "Quarantined email not found or expired." }, 404, corsHeaders);
      }

      const wantsHtml = (c.req.header("accept") ?? "").includes("text/html");
      if (record.payment_status === "SETTLED") {
        if (wantsHtml) {
          return new Response(
            `<!doctype html><html><body><h1>Message Released</h1><p>${escapeHtml(record.settlement_tx_hash ?? "")}</p></body></html>`,
            {
              status: 200,
              headers: {
                "content-type": "text/html; charset=utf-8",
                "x-content-type-options": "nosniff",
              },
            }
          );
        }
        return jsonResp(
          {
            ok: true,
            envelope_id: envelopeId,
            status: "SETTLED",
            settlement_tx_hash: record.settlement_tx_hash,
          },
          200,
          corsHeaders
        );
      }

      let requiredNonce = `0x${envelopeId}`;
      if (record.stamp_envelope_json) {
        try {
          const envObj = JSON.parse(record.stamp_envelope_json) as { action_ref?: string };
          if (envObj.action_ref && SHA256_HEX_PATTERN.test(envObj.action_ref)) {
            requiredNonce = `0x${envObj.action_ref}`;
          }
        } catch {
          // Use envelopeId binding.
        }
      }

      const challengePack = buildPaymentRequired(
        config,
        c.req.url,
        `STAMP email release fee for ${envelopeId.slice(0, 12)}`,
        requiredNonce
      );
      if (!challengePack) {
        return jsonResp({ error: "payment_payee_unconfigured", message: "RELAY_PAY_TO_ADDRESS is not configured." }, 503, corsHeaders);
      }

      if (wantsHtml) {
        const dollars = (Number(config.defaultPriceUsdc) / 1_000_000).toFixed(2);
        return new Response(
          `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>STAMP Checkout</title></head><body><h1>Release Held Email</h1><p>From: ${escapeHtml(record.mail_from)}</p><p>Subject: ${escapeHtml(record.subject ?? "(No subject)")}</p><p>Amount: $${dollars} USDC (${escapeHtml(config.defaultNetwork)})</p><p>Required nonce: <code>${escapeHtml(requiredNonce)}</code></p></body></html>`,
          {
            status: 402,
            headers: {
              "content-type": "text/html; charset=utf-8",
              "x-content-type-options": "nosniff",
              "PAYMENT-REQUIRED": challengePack.headerBase64,
            },
          }
        );
      }

      return jsonResp(
        {
          ok: false,
          envelope_id: envelopeId,
          status: record.payment_status,
          pay_url: `https://pay.${domainValid.domain}/pay/${envelopeId}`,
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
    });

    app.post("/pay/:envelope_id/settle", async (c) => {
      const { headers: corsHeaders } = buildCorsHeaders(c.req.header("origin") ?? null, config);
      const clientIp = getClientIp(c.req.raw);
      const ipLimit = checkRateLimit(`node:settle:ip:${clientIp}`, 20, 60_000);
      if (!ipLimit.allowed) {
        return jsonResp({ error: "rate_limited", message: "Too many settlement attempts." }, 429, corsHeaders, {
          "Retry-After": String(ipLimit.retryAfterSec),
        });
      }

      const envelopeId = c.req.param("envelope_id");
      if (!SHA256_HEX_PATTERN.test(envelopeId)) {
        return jsonResp({ error: "invalid_envelope_id", message: "Expected 64-char hex envelope_id." }, 400, corsHeaders);
      }

      const record = await store.getQuarantine(envelopeId);
      if (!record) {
        return jsonResp({ error: "not_found", message: "Quarantined email not found or expired." }, 404, corsHeaders);
      }
      if (record.payment_status === "SETTLED") {
        return jsonResp(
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

      let requiredNonce = `0x${envelopeId}`;
      if (record.stamp_envelope_json) {
        try {
          const envObj = JSON.parse(record.stamp_envelope_json) as { action_ref?: string };
          if (envObj.action_ref && SHA256_HEX_PATTERN.test(envObj.action_ref)) {
            requiredNonce = `0x${envObj.action_ref}`;
          }
        } catch {
          // Use envelopeId binding.
        }
      }

      const paymentHeader = c.req.header("PAYMENT-SIGNATURE");
      if (!paymentHeader) {
        const challengePack = buildPaymentRequired(
          config,
          c.req.url,
          `STAMP email release fee for ${envelopeId.slice(0, 12)}`,
          requiredNonce
        );
        if (!challengePack) {
          return jsonResp({ error: "payment_payee_unconfigured", message: "RELAY_PAY_TO_ADDRESS is not configured." }, 503, corsHeaders);
        }
        return jsonResp(
          { error: "payment_required", message: "Missing PAYMENT-SIGNATURE header." },
          402,
          corsHeaders,
          { "PAYMENT-REQUIRED": challengePack.headerBase64 }
        );
      }

      const verified = await verifyEip3009PaymentHeader(paymentHeader, config, requiredNonce);
      if (!verified.ok) {
        return jsonResp({ error: verified.error, message: verified.message }, verified.status, corsHeaders);
      }

      let txHash: string | null = null;
      let releasedToRelay = false;

      if (config.role === "email-gateway" && config.relayUrl && record.stamp_envelope_json) {
        const gwHeaders: Record<string, string> = {
          "content-type": "application/json",
          "PAYMENT-SIGNATURE": paymentHeader,
        };
        if (config.relayGatewayToken?.trim()) {
          gwHeaders["X-Stamp-Gateway-Auth"] = config.relayGatewayToken.trim();
        }
        const relayResp = await fetch(`${config.relayUrl.replace(/\/$/, "")}/v1/send`, {
          method: "POST",
          headers: gwHeaders,
          body: record.stamp_envelope_json,
        });
        if (!relayResp.ok) {
          return jsonResp(
            { error: "relay_release_failed", relay_status: relayResp.status },
            relayResp.status >= 400 ? relayResp.status : 502,
            corsHeaders
          );
        }
        const relayJson = (await relayResp.json().catch(() => ({}))) as {
          receipt?: { payment_tx_hash?: string | null };
        };
        const candidateHash = relayJson.receipt?.payment_tx_hash ?? null;
        if (!candidateHash || !BYTES32_HEX_PATTERN.test(candidateHash)) {
          return jsonResp(
            { error: "relay_missing_tx_hash", message: "Relay did not return a confirmed on-chain transaction hash." },
            502,
            corsHeaders
          );
        }
        txHash = candidateHash;
        releasedToRelay = true;
      } else {
        const settlement = await settleOnChainTransferWithAuthorization(config, verified);
        if (!settlement.ok) {
          return jsonResp({ error: settlement.errorCode, message: settlement.error }, settlement.status, corsHeaders);
        }
        txHash = settlement.txHash;
      }

      await store.markQuarantineSettled(envelopeId, txHash);
      return jsonResp(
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
          "PAYMENT-RESPONSE": encodeJsonB64({
            x402Version: 2,
            success: true,
            network: verified.network,
            payer: verified.from,
            transaction: txHash,
          }),
        }
      );
    });

    // F-06 / P1.2: Quarantine read/delete strictly authenticated.
    app.on(["GET", "DELETE"], "/v1/quarantine/:envelope_id", async (c) => {
      const { headers: corsHeaders } = buildCorsHeaders(c.req.header("origin") ?? null, config);
      const clientIp = getClientIp(c.req.raw);
      const limitCheck = checkRateLimit(`node:quarantine:${clientIp}`, 60, 60_000);
      if (!limitCheck.allowed) {
        return jsonResp({ error: "rate_limited", message: "Too many quarantine API requests." }, 429, corsHeaders, {
          "Retry-After": String(limitCheck.retryAfterSec),
        });
      }

      const provided = extractBearerOrQuarantineToken(c.req.raw);
      if (!provided) {
        return jsonResp(
          { error: "auth_required", message: "Quarantine API requires Bearer token or X-Quarantine-Token." },
          401,
          corsHeaders
        );
      }

      const envelopeId = c.req.param("envelope_id");
      if (!SHA256_HEX_PATTERN.test(envelopeId)) {
        return jsonResp({ error: "invalid_envelope_id", message: "Expected 64-char hex envelope_id." }, 400, corsHeaders);
      }

      const opToken = config.operatorApiToken?.trim() ?? "";
      const isOperator = opToken.length > 0 && timingSafeEqualUtf8(opToken, provided);
      const record = await store.getQuarantine(envelopeId);

      if (!isOperator) {
        const storedHash = record?.quarantine_token_hash ?? "";
        const providedHash = sha256Hex(provided);
        if (!record || !storedHash || !timingSafeEqualUtf8(storedHash, providedHash)) {
          return jsonResp({ error: "unauthorized", message: "Invalid quarantine credentials." }, 401, corsHeaders);
        }
      }

      if (c.req.method === "GET") {
        if (!record) return jsonResp({ error: "not_found", message: "Not found or expired." }, 404, corsHeaders);
        return jsonResp(
          { ok: true, record: sanitizeQuarantineRecord(record as unknown as Record<string, unknown>) },
          200,
          corsHeaders
        );
      }
      const deleted = await store.deleteQuarantine(envelopeId);
      return jsonResp({ ok: true, deleted }, 200, corsHeaders);
    });
  }

  app.notFound((c) => {
    const { headers: corsHeaders } = buildCorsHeaders(c.req.header("origin") ?? null, config);
    return jsonResp(
      { error: "not_found", message: `No route for ${c.req.method} ${c.req.path}` },
      404,
      corsHeaders
    );
  });

  return app;
}
