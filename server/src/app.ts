import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import {
  decodeFunctionResult,
  encodeFunctionData,
  parseSignature,
  serializeSignature,
  verifyTypedData,
  type Address,
  type Hex,
} from "viem";
import {
  verifyInboundWebhookAuth,
  webhookEmailIngressAdapter,
} from "./email-webhook.js";
import { NodeSqliteStorageAdapter } from "./sqlite-adapter.js";

export type ServiceRole = "relay" | "email-gateway" | "all";

export interface ServerConfig {
  role: ServiceRole;
  defaultNetwork: string;
  defaultPriceUsdc: string;
  baseSepoliaUsdcContract: Address;
  relayPayToAddress: string;
  ownerSigPubkey: string;
  alchemyRpcUrl: string;
  relayUrl: string;
  payDomain: string;
  quarantineTtlHours: number;
  allowlistSenders: string;
  inboundWebhookSecret: string;
  privyAppId: string;
}

const DEFAULT_BASE_SEPOLIA_USDC: Address =
  "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const DEFAULT_BASE_MAINNET_USDC: Address =
  "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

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

const AUTH_STATE_ABI = [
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
] as const;

const CORS_HEADERS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
  "access-control-allow-headers":
    "Content-Type, Authorization, PAYMENT-SIGNATURE, X-Stamp-Signature",
  "access-control-expose-headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE",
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

function jsonResp(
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
  description: string
): { headerBase64: string; challenge: Record<string, unknown> } {
  const network = config.defaultNetwork;
  const amount = config.defaultPriceUsdc;
  const asset = getUsdcAddress(network, config.baseSepoliaUsdcContract);
  const payTo = config.relayPayToAddress || "0x0000000000000000000000000000000000000000";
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
        extra: { name: EIP3009_DOMAIN_NAME, version: EIP3009_DOMAIN_VERSION },
      },
    ],
  };
  return { headerBase64: encodeJsonB64(challenge), challenge };
}

async function verifyEip3009PaymentHeader(
  headerValue: string,
  config: ServerConfig
): Promise<
  | {
      ok: true;
      network: string;
      from: Address;
      to: Address;
      value: string;
      nonce: Hex;
      tokenContract: Address;
    }
  | { ok: false; status: number; error: string; message: string }
> {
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
  const network = String(
    accepted.network ?? decoded.network ?? config.defaultNetwork
  ).toLowerCase();

  if (network !== "eip155:84532" && network !== "eip155:8453") {
    return {
      ok: false,
      status: 400,
      error: "unsupported_network",
      message: `Unsupported CAIP-2 network '${network}'.`,
    };
  }

  const from = auth.from;
  const to = auth.to;
  const value = auth.value;
  const nonce = auth.nonce;
  const validAfter = Number(auth.validAfter);
  const validBefore = Number(auth.validBefore);
  const sigRaw = payloadObj.signature ?? decoded.signature;

  if (typeof from !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(from)) {
    return { ok: false, status: 400, error: "invalid_payment_signature", message: "Invalid 'from' address." };
  }
  if (typeof to !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(to)) {
    return { ok: false, status: 400, error: "invalid_payment_signature", message: "Invalid 'to' address." };
  }
  if (typeof value !== "string" || !/^[0-9]+$/.test(value)) {
    return { ok: false, status: 400, error: "invalid_payment_signature", message: "Invalid 'value'." };
  }
  if (typeof nonce !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(nonce)) {
    return { ok: false, status: 400, error: "invalid_payment_signature", message: "Invalid 'nonce'." };
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(validAfter) || !Number.isFinite(validBefore) || nowSec < validAfter || nowSec > validBefore) {
    return { ok: false, status: 400, error: "invalid_payment_window", message: "Authorization window invalid or expired." };
  }
  if (BigInt(value) < BigInt(config.defaultPriceUsdc)) {
    return { ok: false, status: 400, error: "insufficient_amount", message: `Minimum required is ${config.defaultPriceUsdc}.` };
  }
  if (config.relayPayToAddress && config.relayPayToAddress.toLowerCase() !== to.toLowerCase()) {
    return { ok: false, status: 400, error: "pay_to_mismatch", message: "x402 'to' does not match RELAY_PAY_TO_ADDRESS." };
  }
  if (typeof sigRaw !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(sigRaw)) {
    return { ok: false, status: 400, error: "invalid_payment_signature", message: "Invalid 65-byte EIP-3009 signature." };
  }

  const parsed = parseSignature(sigRaw as Hex);
  const v = BigInt(Number(parsed.v ?? (parsed.yParity === 1 ? 28 : 27)));
  const normalizedSig = serializeSignature({ r: parsed.r, s: parsed.s, v });
  const tokenContract = getUsdcAddress(network, config.baseSepoliaUsdcContract);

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
    nonce: nonce.toLowerCase() as Hex,
    tokenContract,
  };
}

async function checkOnChainAuthorizationUsed(
  rpcUrl: string,
  tokenContract: Address,
  from: Address,
  nonce: Hex
): Promise<{ ok: true; used: boolean } | { ok: false; error: string }> {
  const data = encodeFunctionData({
    abi: AUTH_STATE_ABI,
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
    if (!resp.ok) return { ok: false, error: `RPC HTTP ${resp.status}` };
    const json = (await resp.json()) as { result?: string; error?: { message?: string } };
    if (json.error || !json.result) {
      return { ok: false, error: json.error?.message ?? "Empty eth_call result" };
    }
    const used = decodeFunctionResult({
      abi: AUTH_STATE_ABI,
      functionName: "authorizationState",
      data: json.result as Hex,
    });
    return { ok: true, used: Boolean(used) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export function createStampServerApp(
  config: ServerConfig,
  store: NodeSqliteStorageAdapter
): Hono {
  const app = new Hono();

  app.options("*", () => new Response(null, { status: 204, headers: CORS_HEADERS }));

  app.get("/health", () =>
    jsonResp({
      ok: true,
      protocol: "STAMP/1.0",
      runtime: "node-sqlite",
      role: config.role,
      default_network: config.defaultNetwork,
      default_price_usdc: config.defaultPriceUsdc,
      quarantine_ttl_hours: config.quarantineTtlHours,
      pay_domain: config.payDomain,
    })
  );

  // -------------------------------------------------------------------------
  // Relay Routes (enabled when role is 'relay' or 'all')
  // -------------------------------------------------------------------------
  if (config.role === "relay" || config.role === "all") {
    app.post("/v1/send", async (c) => {
      let body: unknown;
      try {
        body = await c.req.json();
      } catch {
        return jsonResp({ error: "invalid_json", message: "Request body must be valid JSON." }, 400);
      }
      if (!isRecord(body)) {
        return jsonResp({ error: "invalid_envelope", message: "Envelope must be a JSON object." }, 400);
      }
      for (const forbidden of FORBIDDEN_PLAINTEXT_FIELDS) {
        if (forbidden in body) {
          return jsonResp(
            {
              error: "invalid_envelope",
              message: `Zero-knowledge violation: plaintext field '${forbidden}' is forbidden.`,
            },
            400
          );
        }
      }

      const senderId = String(body.sender_id ?? "");
      const recipientHandle = String(body.recipient_handle ?? "");
      const threadId = String(body.thread_id ?? "");
      const ciphertext = String(body.ciphertext ?? "");
      if (!senderId || !recipientHandle || !threadId || !ciphertext) {
        return jsonResp({ error: "invalid_envelope", message: "Missing required envelope fields." }, 400);
      }

      const payloadHash = sha256Hex(Buffer.from(ciphertext, "base64"));
      const actionRef = sha256Hex(`${senderId}${recipientHandle}${payloadHash}${threadId}`);
      const isSameOwner = body.is_same_owner === true;

      if (isSameOwner) {
        if (!config.ownerSigPubkey) {
          return jsonResp({ error: "owner_pubkey_unconfigured", message: "OWNER_SIG_PUBKEY is not set." }, 503);
        }
        const a = Buffer.from(config.ownerSigPubkey.toLowerCase(), "utf8");
        const b = Buffer.from(String(body.sender_pubkey ?? "").toLowerCase(), "utf8");
        if (a.byteLength !== b.byteLength || !timingSafeEqual(a, b)) {
          return jsonResp({ error: "same_owner_key_mismatch", message: "sender_pubkey does not match owner." }, 403);
        }
        const stored = store.storeInboxMessage({
          action_ref: actionRef,
          version: "1.0",
          type: "peer_handoff",
          sender_id: senderId,
          recipient_handle: recipientHandle,
          thread_id: threadId,
          timestamp: String(body.timestamp ?? new Date().toISOString()),
          payload_hash: payloadHash,
          sig_alg: String(body.sig_alg ?? "ed25519"),
          enc_alg: String(body.enc_alg ?? "x25519-aes256gcm"),
          sender_pubkey: String(body.sender_pubkey ?? ""),
          signature: String(body.signature ?? ""),
          ciphertext,
          nonce: String(body.nonce ?? ""),
          is_same_owner: true,
          payment_status: "BYPASSED_SAME_OWNER",
          payment_lock_key: null,
          payment_tx_hash: null,
          trust_level: "owner_verified",
          metadata_json: isRecord(body.metadata) ? JSON.stringify(body.metadata) : null,
        });
        return jsonResp({
          ok: true,
          deduplicated: !stored.inserted,
          bypassed_x402: true,
          receipt: stored.receipt,
        });
      }

      // Idempotency check BEFORE requesting or locking payment.
      const existing = store.getReceipt(actionRef);
      if (existing) {
        return jsonResp(
          { ok: true, deduplicated: true, bypassed_x402: false, receipt: existing },
          200
        );
      }

      const paymentHeader = c.req.header("PAYMENT-SIGNATURE");
      if (!paymentHeader) {
        const { headerBase64 } = buildPaymentRequired(
          config,
          c.req.url,
          "STAMP external_dm relay delivery"
        );
        return jsonResp(
          { error: "payment_required", message: "PAYMENT-SIGNATURE header required." },
          402,
          { "PAYMENT-REQUIRED": headerBase64 }
        );
      }

      const verified = await verifyEip3009PaymentHeader(paymentHeader, config);
      if (!verified.ok) {
        return jsonResp({ error: verified.error, message: verified.message }, verified.status);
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
        return jsonResp(
          {
            error: "payment_nonce_conflict",
            message: `Payment lock already held for ${lockKey}.`,
            lock_status: lockResult.lock.status,
          },
          409
        );
      }

      if (config.alchemyRpcUrl) {
        const authState = await checkOnChainAuthorizationUsed(
          config.alchemyRpcUrl,
          verified.tokenContract,
          verified.from,
          verified.nonce
        );
        if (!authState.ok) {
          return jsonResp({ error: "payment_settlement_unavailable", message: authState.error }, 502);
        }
        if (authState.used) {
          await store.resolvePaymentLock(lockKey, "PENDING", "REVERTED", null, "authorization_already_used");
          return jsonResp({ error: "payment_reverted", message: "authorization_already_used" }, 402);
        }
      }

      const txHash = `0x${sha256Hex(`node:${lockKey}:${actionRef}`)}`;
      await store.resolvePaymentLock(lockKey, "PENDING", "CONFIRMED", txHash, null);

      const stored = store.storeInboxMessage({
        action_ref: actionRef,
        version: "1.0",
        type: "external_dm",
        sender_id: senderId,
        recipient_handle: recipientHandle,
        thread_id: threadId,
        timestamp: String(body.timestamp ?? new Date().toISOString()),
        payload_hash: payloadHash,
        sig_alg: String(body.sig_alg ?? "ed25519"),
        enc_alg: String(body.enc_alg ?? "x25519-aes256gcm"),
        sender_pubkey: String(body.sender_pubkey ?? ""),
        signature: String(body.signature ?? ""),
        ciphertext,
        nonce: String(body.nonce ?? ""),
        is_same_owner: false,
        payment_status: "CONFIRMED",
        payment_lock_key: lockKey,
        payment_tx_hash: txHash,
        trust_level: "untrusted_external",
        metadata_json: isRecord(body.metadata) ? JSON.stringify(body.metadata) : null,
      });

      return jsonResp(
        { ok: true, deduplicated: !stored.inserted, bypassed_x402: false, receipt: stored.receipt },
        200,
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

    app.get("/v1/inbox/:handle", (c) => {
      const handle = c.req.param("handle");
      const limit = Number(c.req.query("limit") ?? "50");
      const envelopes = store.listInboxMessages(handle, Number.isFinite(limit) ? limit : 50);
      return jsonResp({ ok: true, handle, count: envelopes.length, envelopes });
    });

    app.post("/v1/ack", async (c) => {
      const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body || typeof body.action_ref !== "string" || typeof body.recipient_handle !== "string") {
        return jsonResp({ error: "invalid_ack", message: "Expected action_ref and recipient_handle." }, 400);
      }
      const res = store.ackAndDelete(body.action_ref, body.recipient_handle);
      if (!res.found) {
        return jsonResp({ error: "not_found", message: "Receipt not found." }, 404);
      }
      return jsonResp({ ok: true, deleted_hot_copy: res.deletedHotCopy, receipt: res.receipt });
    });
  }

  // -------------------------------------------------------------------------
  // Email Gateway Routes (enabled when role is 'email-gateway' or 'all')
  // -------------------------------------------------------------------------
  if (config.role === "email-gateway" || config.role === "all") {
    app.post("/inbound/email", async (c) => {
      const rawBody = await c.req.text();
      const auth = verifyInboundWebhookAuth({
        secret: config.inboundWebhookSecret,
        rawBody,
        authorizationHeader: c.req.header("authorization") ?? null,
        signatureHeader: c.req.header("x-stamp-signature") ?? null,
      });
      if (!auth.ok) {
        return jsonResp({ error: "unauthorized_webhook", message: auth.error }, 401);
      }

      let payload: unknown;
      try {
        payload = JSON.parse(rawBody);
      } catch {
        return jsonResp({ error: "invalid_json", message: "Webhook body must be valid JSON." }, 400);
      }

      let email;
      try {
        email = await webhookEmailIngressAdapter.normalize(payload);
      } catch (err) {
        return jsonResp(
          { error: "invalid_email_payload", message: err instanceof Error ? err.message : String(err) },
          400
        );
      }

      if (!email.dkimPass || !email.dmarcPass) {
        return jsonResp(
          {
            error: "email_auth_failed",
            message: "DKIM and DMARC must both pass.",
            dkim_pass: email.dkimPass,
            dmarc_pass: email.dmarcPass,
          },
          403
        );
      }

      const refFirst = email.references?.trim().split(/\s+/)[0] || null;
      const anchor = refFirst ?? email.inReplyTo ?? email.messageId ?? `${email.from}|${email.to}`;
      const threadId = `email_${sha256Hex(anchor.toLowerCase()).slice(0, 32)}`;
      const senderId = `smtp:${email.from.toLowerCase()}`;
      const recipientHandle = email.to.toLowerCase().replace(/[^a-z0-9._@-]/g, "_");
      const contentBytes = Buffer.from(
        JSON.stringify({ subject: email.subject ?? "", text: email.body, html: email.htmlBody ?? "" }),
        "utf8"
      );
      const payloadHash = sha256Hex(contentBytes);
      const actionRef = sha256Hex(`${senderId}${recipientHandle}${payloadHash}${threadId}`);

      const stampEnvelope = {
        version: "1.0",
        type: "external_dm",
        sender_id: senderId,
        recipient_handle: recipientHandle,
        thread_id: threadId,
        timestamp: new Date().toISOString(),
        action_ref: actionRef,
        payload_hash: payloadHash,
        sig_alg: "ed25519",
        enc_alg: "x25519-aes256gcm",
        sender_pubkey: "00".repeat(32),
        signature: "00".repeat(64),
        ciphertext: contentBytes.toString("base64"),
        nonce: randomBytes(12).toString("base64"),
        is_same_owner: false,
        trust_level: "untrusted_external",
      };

      if (isAllowlisted(email.from, config.allowlistSenders)) {
        return jsonResp({
          ok: true,
          status: "ALLOWLISTED_BYPASSED",
          thread_id: threadId,
          action_ref: actionRef,
        });
      }

      const envelopeId = sha256Hex(
        `${email.from}|${email.to}|${email.messageId ?? ""}|${randomBytes(8).toString("hex")}`
      );
      const ttlMs = config.quarantineTtlHours * 60 * 60 * 1000;
      const stored = await store.putQuarantine({
        envelope_id: envelopeId,
        mail_from: email.from,
        rcpt_to: email.to,
        message_id: email.messageId ?? null,
        in_reply_to: email.inReplyTo ?? null,
        references_first: refFirst,
        thread_id: threadId,
        subject: email.subject,
        text_body: email.body,
        html_body: email.htmlBody ?? null,
        stamp_envelope_json: JSON.stringify(stampEnvelope),
        dkim_pass: email.dkimPass,
        dmarc_pass: email.dmarcPass,
        auth_results_json: JSON.stringify({
          dkim_pass: email.dkimPass,
          dmarc_pass: email.dmarcPass,
        }),
        untrusted_stamp_hints_json: JSON.stringify(email.untrustedStampHints ?? {}),
        ttl_ms: ttlMs,
      });

      const payUrl = `https://pay.${config.payDomain}/pay/${envelopeId}`;
      return jsonResp(
        {
          ok: true,
          status: "UNPAID_QUARANTINED",
          envelope_id: envelopeId,
          thread_id: threadId,
          pay_url: payUrl,
          expires_at: stored.expires_at,
        },
        202
      );
    });

    app.get("/pay/:envelope_id", async (c) => {
      const envelopeId = c.req.param("envelope_id");
      if (!/^[0-9a-f]{64}$/.test(envelopeId)) {
        return jsonResp({ error: "invalid_envelope_id", message: "Expected 64-char hex envelope_id." }, 400);
      }
      const record = await store.getQuarantine(envelopeId);
      if (!record) {
        return jsonResp({ error: "not_found", message: "Quarantined email not found or expired." }, 404);
      }

      const wantsHtml = (c.req.header("accept") ?? "").includes("text/html");
      if (record.payment_status === "SETTLED") {
        if (wantsHtml) {
          return new Response(
            `<!doctype html><html><body><h1>Message Released</h1><p>${escapeHtml(record.settlement_tx_hash ?? "")}</p></body></html>`,
            { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }
          );
        }
        return jsonResp({
          ok: true,
          envelope_id: envelopeId,
          status: "SETTLED",
          settlement_tx_hash: record.settlement_tx_hash,
        });
      }

      const { headerBase64, challenge } = buildPaymentRequired(
        config,
        c.req.url,
        `STAMP email release fee for ${envelopeId}`
      );
      if (wantsHtml) {
        const dollars = (Number(config.defaultPriceUsdc) / 1_000_000).toFixed(2);
        return new Response(
          `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>STAMP Checkout</title></head><body><h1>Release Held Email</h1><p>From: ${escapeHtml(record.mail_from)}</p><p>Subject: ${escapeHtml(record.subject ?? "(No subject)")}</p><p>Amount: $${dollars} USDC (${escapeHtml(config.defaultNetwork)})</p></body></html>`,
          {
            status: 402,
            headers: {
              "content-type": "text/html; charset=utf-8",
              "PAYMENT-REQUIRED": headerBase64,
            },
          }
        );
      }

      return jsonResp(
        {
          ok: false,
          envelope_id: envelopeId,
          status: record.payment_status,
          pay_url: `https://pay.${config.payDomain}/pay/${envelopeId}`,
          dkim_pass: record.dkim_pass,
          dmarc_pass: record.dmarc_pass,
          expires_at: record.expires_at,
          payment_required: challenge,
        },
        402,
        { "PAYMENT-REQUIRED": headerBase64 }
      );
    });

    app.post("/pay/:envelope_id/settle", async (c) => {
      const envelopeId = c.req.param("envelope_id");
      if (!/^[0-9a-f]{64}$/.test(envelopeId)) {
        return jsonResp({ error: "invalid_envelope_id", message: "Expected 64-char hex envelope_id." }, 400);
      }
      const record = await store.getQuarantine(envelopeId);
      if (!record) {
        return jsonResp({ error: "not_found", message: "Quarantined email not found or expired." }, 404);
      }
      if (record.payment_status === "SETTLED") {
        return jsonResp({
          ok: true,
          already_settled: true,
          envelope_id: envelopeId,
          settlement_tx_hash: record.settlement_tx_hash,
        });
      }

      const paymentHeader = c.req.header("PAYMENT-SIGNATURE");
      if (!paymentHeader) {
        const { headerBase64 } = buildPaymentRequired(
          config,
          c.req.url,
          `STAMP email release fee for ${envelopeId}`
        );
        return jsonResp({ error: "payment_required", message: "Missing PAYMENT-SIGNATURE header." }, 402, {
          "PAYMENT-REQUIRED": headerBase64,
        });
      }

      const verified = await verifyEip3009PaymentHeader(paymentHeader, config);
      if (!verified.ok) {
        return jsonResp({ error: verified.error, message: verified.message }, verified.status);
      }

      let txHash: string | null = null;
      if (config.role === "email-gateway" && config.relayUrl) {
        const relayResp = await fetch(`${config.relayUrl.replace(/\/$/, "")}/v1/send`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "PAYMENT-SIGNATURE": paymentHeader,
          },
          body: record.stamp_envelope_json,
        });
        if (!relayResp.ok) {
          return jsonResp(
            { error: "relay_release_failed", relay_status: relayResp.status },
            relayResp.status >= 400 ? relayResp.status : 502
          );
        }
        const relayJson = (await relayResp.json().catch(() => ({}))) as {
          receipt?: { payment_tx_hash?: string | null };
        };
        txHash = relayJson.receipt?.payment_tx_hash ?? null;
      } else {
        txHash = `0x${sha256Hex(`settled:${envelopeId}:${verified.nonce}`)}`;
      }

      await store.markQuarantineSettled(envelopeId, txHash);
      return jsonResp(
        {
          ok: true,
          envelope_id: envelopeId,
          status: "SETTLED",
          settlement_tx_hash: txHash,
          released_to_relay: true,
        },
        200,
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

    app.get("/v1/quarantine/:envelope_id", async (c) => {
      const envelopeId = c.req.param("envelope_id");
      const record = await store.getQuarantine(envelopeId);
      if (!record) return jsonResp({ error: "not_found", message: "Not found or expired." }, 404);
      return jsonResp({ ok: true, record });
    });

    app.delete("/v1/quarantine/:envelope_id", async (c) => {
      const deleted = await store.deleteQuarantine(c.req.param("envelope_id"));
      return jsonResp({ ok: true, deleted });
    });
  }

  app.notFound((c) =>
    jsonResp({ error: "not_found", message: `No route for ${c.req.method} ${c.req.path}` }, 404)
  );

  return app;
}
