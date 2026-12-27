import { describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { encodeAbiParameters, parseSignature, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  DEFAULT_BASE_SEPOLIA_USDC,
  EIP3009_TYPES,
  buildEip3009Domain,
} from "../src/eip3009";
import {
  getCryptoRegistryCapabilities,
  getEncryptionAdapter,
  getSignatureAdapter,
} from "../src/crypto";
import worker, {
  buildCanonicalAckSigningPayload,
  buildCanonicalEnvelopeSigningPayload,
  computeActionRef,
  type Env,
  type InboxDO,
  type PaymentLockDO,
  type StampEnvelope,
} from "../src/index";

const TEST_PAYER_KEY: Hex =
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const TEST_PAYER_ACCOUNT = privateKeyToAccount(TEST_PAYER_KEY);
const TEST_RELAY_PAY_TO: Address = "0x1111111111111111111111111111111111111111";

const encoder = new TextEncoder();

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function encodeJsonB64(value: unknown): string {
  return bytesToBase64(encoder.encode(JSON.stringify(value)));
}

function decodeJsonB64<T>(b64: string): T {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return JSON.parse(new TextDecoder().decode(bytes)) as T;
}

async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const bytes = typeof input === "string" ? encoder.encode(input) : input;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy.buffer);
  return bytesToHex(new Uint8Array(digest));
}

async function generateEd25519Keypair(): Promise<{
  publicKeyHex: string;
  privateKey: CryptoKey;
}> {
  const kp = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const rawPub = new Uint8Array(
    (await crypto.subtle.exportKey("raw", kp.publicKey)) as ArrayBuffer
  );
  return {
    publicKeyHex: bytesToHex(rawPub),
    privateKey: kp.privateKey,
  };
}

async function signUtf8(privateKey: CryptoKey, message: string): Promise<string> {
  const msgBytes = encoder.encode(message);
  const copy = new Uint8Array(msgBytes.byteLength);
  copy.set(msgBytes);
  const sig = new Uint8Array(
    (await crypto.subtle.sign("Ed25519", privateKey, copy.buffer)) as ArrayBuffer
  );
  return bytesToHex(sig);
}

async function makeSignedEnvelope(params: {
  kp: { publicKeyHex: string; privateKey: CryptoKey };
  senderId: string;
  recipientHandle: string;
  threadId: string;
  ciphertextRaw: string;
  isSameOwner: boolean;
}): Promise<StampEnvelope> {
  const ctBytes = encoder.encode(params.ciphertextRaw);
  const payloadHash = await sha256Hex(ctBytes);
  const actionRef = await computeActionRef(
    params.senderId,
    params.recipientHandle,
    payloadHash,
    params.threadId
  );
  const envelope: StampEnvelope = {
    version: "1.0",
    type: params.isSameOwner ? "peer_handoff" : "external_dm",
    sender_id: params.senderId,
    recipient_handle: params.recipientHandle,
    thread_id: params.threadId,
    timestamp: new Date().toISOString(),
    action_ref: actionRef,
    payload_hash: payloadHash,
    sig_alg: "ed25519",
    enc_alg: "x25519-aes256gcm",
    sender_pubkey: params.kp.publicKeyHex,
    signature: "",
    ciphertext: bytesToBase64(ctBytes),
    nonce: bytesToBase64(crypto.getRandomValues(new Uint8Array(12))),
    is_same_owner: params.isSameOwner,
    trust_level: params.isSameOwner ? "owner_verified" : "untrusted_external",
    metadata: params.isSameOwner
      ? { payload_kind: "state_snapshot", compression: "gzip" }
      : { payload_kind: "message", compression: "none" },
  };
  envelope.signature = await signUtf8(
    params.kp.privateKey,
    buildCanonicalEnvelopeSigningPayload(envelope)
  );
  return envelope;
}

async function makePaymentSignatureHeader(params: {
  from?: Address;
  to?: Address;
  value?: string;
  nonce: Hex;
  network?: string;
  useVrs?: boolean;
  tamperSignature?: boolean;
}): Promise<string> {
  const network = params.network ?? "eip155:84532";
  const from = params.from ?? TEST_PAYER_ACCOUNT.address;
  const to = params.to ?? TEST_RELAY_PAY_TO;
  const value = params.value ?? "50000";
  const nowSec = Math.floor(Date.now() / 1000);
  const validAfter = BigInt(nowSec - 60);
  const validBefore = BigInt(nowSec + 300);

  const signingAccount = params.tamperSignature
    ? privateKeyToAccount(
        "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d"
      )
    : TEST_PAYER_ACCOUNT;

  const domain = buildEip3009Domain(network, DEFAULT_BASE_SEPOLIA_USDC);
  const signature = await signingAccount.signTypedData({
    domain,
    types: EIP3009_TYPES,
    primaryType: "TransferWithAuthorization",
    message: {
      from: TEST_PAYER_ACCOUNT.address,
      to,
      value: BigInt(value),
      validAfter,
      validBefore,
      nonce: params.nonce,
    },
  });

  const payload: Record<string, unknown> = {
    authorization: {
      from,
      to,
      value,
      validAfter: validAfter.toString(),
      validBefore: validBefore.toString(),
      nonce: params.nonce,
    },
  };

  if (params.useVrs) {
    const parsed = parseSignature(signature);
    payload.v = Number(parsed.v ?? (parsed.yParity === 1 ? 28 : 27));
    payload.r = parsed.r;
    payload.s = parsed.s;
  } else {
    payload.signature = signature;
  }

  return encodeJsonB64({
    x402Version: 2,
    accepted: {
      scheme: "exact",
      network,
      amount: value,
      payTo: to,
    },
    payload,
  });
}

function withOwnerEnv(ownerPubkeyHex: string, extra?: Partial<Env>): Env {
  const typedEnv = env as unknown as Env;
  return {
    ...typedEnv,
    OWNER_SIG_PUBKEY: ownerPubkeyHex,
    DEFAULT_NETWORK: "eip155:84532",
    DEFAULT_PRICE_USDC: "50000",
    RELAY_PAY_TO_ADDRESS: TEST_RELAY_PAY_TO,
    ...extra,
  };
}

const dummyCtx = {
  waitUntil: () => {},
  passThroughOnException: () => {},
} as unknown as ExecutionContext;

describe("STAMP Protocol v1.0 Relay (Sprint 1)", () => {
  it("valid peer_handoff bypasses HTTP 402, delivers ciphertext end-to-end, and signed ACK deletes hot copy", async () => {
    const owner = await generateEd25519Keypair();
    const relayEnv = withOwnerEnv(owner.publicKeyHex);
    const handle = "owner-handoff-test";

    const envelope = await makeSignedEnvelope({
      kp: owner,
      senderId: "harness-mobile",
      recipientHandle: handle,
      threadId: "thr-handoff-1",
      ciphertextRaw: "opaque-compressed-ciphertext-bytes",
      isSameOwner: true,
    });

    const sendResp = await worker.fetch(
      new Request("https://stamp.local/v1/send", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(envelope),
      }),
      relayEnv,
      dummyCtx
    );

    expect(sendResp.status).toBe(200);
    const sendJson = (await sendResp.json()) as {
      ok: boolean;
      bypassed_x402: boolean;
      deduplicated: boolean;
      receipt: { action_ref: string; payment_status: string; trust_level: string };
    };
    expect(sendJson.ok).toBe(true);
    expect(sendJson.bypassed_x402).toBe(true);
    expect(sendJson.deduplicated).toBe(false);
    expect(sendJson.receipt.payment_status).toBe("BYPASSED_SAME_OWNER");
    expect(sendJson.receipt.trust_level).toBe("owner_verified");

    // Fetch inbox returns ciphertext envelope (never plaintext).
    const inboxResp = await worker.fetch(
      new Request(`https://stamp.local/v1/inbox/${handle}`),
      relayEnv,
      dummyCtx
    );
    expect(inboxResp.status).toBe(200);
    const inboxJson = (await inboxResp.json()) as {
      count: number;
      envelopes: Array<{ action_ref: string; ciphertext: string }>;
    };
    expect(inboxJson.count).toBe(1);
    expect(inboxJson.envelopes[0].action_ref).toBe(envelope.action_ref);
    expect(inboxJson.envelopes[0].ciphertext).toBe(envelope.ciphertext);

    // Signed ACK deletes hot copy from InboxDO.
    const ackTs = new Date().toISOString();
    const ackSig = await signUtf8(
      owner.privateKey,
      buildCanonicalAckSigningPayload({
        action_ref: envelope.action_ref,
        recipient_handle: handle,
        timestamp: ackTs,
        sig_alg: "ed25519",
      })
    );
    const ackResp = await worker.fetch(
      new Request("https://stamp.local/v1/ack", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action_ref: envelope.action_ref,
          recipient_handle: handle,
          timestamp: ackTs,
          sig_alg: "ed25519",
          recipient_pubkey: owner.publicKeyHex,
          signature: ackSig,
        }),
      }),
      relayEnv,
      dummyCtx
    );
    expect(ackResp.status).toBe(200);
    const ackJson = (await ackResp.json()) as { deleted_hot_copy: boolean };
    expect(ackJson.deleted_hot_copy).toBe(true);

    // Inbox is now empty after ACK deletion.
    const inboxAfterResp = await worker.fetch(
      new Request(`https://stamp.local/v1/inbox/${handle}`),
      relayEnv,
      dummyCtx
    );
    const inboxAfter = (await inboxAfterResp.json()) as { count: number };
    expect(inboxAfter.count).toBe(0);

    // Retry after ACK still returns HTTP 200 deduplicated (receipt tombstone preserved).
    const retryResp = await worker.fetch(
      new Request("https://stamp.local/v1/send", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(envelope),
      }),
      relayEnv,
      dummyCtx
    );
    expect(retryResp.status).toBe(200);
    const retryJson = (await retryResp.json()) as { deduplicated: boolean };
    expect(retryJson.deduplicated).toBe(true);
  });

  it("duplicate action_ref returns HTTP 200 without duplicating rows in InboxDO SQLite", async () => {
    const owner = await generateEd25519Keypair();
    const sender = await generateEd25519Keypair();
    const relayEnv = withOwnerEnv(owner.publicKeyHex);
    const handle = "alice-dedup-test";

    const envelope = await makeSignedEnvelope({
      kp: sender,
      senderId: "agent-bob",
      recipientHandle: handle,
      threadId: "thr-dedup-1",
      ciphertextRaw: "encrypted-dm-payload-v1",
      isSameOwner: false,
    });

    const paymentHeader = await makePaymentSignatureHeader({
      from: TEST_PAYER_ACCOUNT.address,
      to: TEST_RELAY_PAY_TO,
      nonce: ("0x" + "11".repeat(32)) as Hex,
    });

    const first = await worker.fetch(
      new Request("https://stamp.local/v1/send", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "PAYMENT-SIGNATURE": paymentHeader,
        },
        body: JSON.stringify(envelope),
      }),
      relayEnv,
      dummyCtx
    );
    expect(first.status).toBe(200);
    const firstJson = (await first.json()) as {
      deduplicated: boolean;
      receipt: { action_ref: string; payment_tx_hash: string };
    };
    expect(firstJson.deduplicated).toBe(false);

    // Retry with same envelope (even with a different payment nonce) must return HTTP 200 deduplicated.
    const second = await worker.fetch(
      new Request("https://stamp.local/v1/send", {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify(envelope),
      }),
      relayEnv,
      dummyCtx
    );
    expect(second.status).toBe(200);
    const secondJson = (await second.json()) as {
      deduplicated: boolean;
      receipt: { action_ref: string; payment_tx_hash: string };
    };
    expect(secondJson.deduplicated).toBe(true);
    expect(secondJson.receipt.action_ref).toBe(firstJson.receipt.action_ref);
    expect(secondJson.receipt.payment_tx_hash).toBe(firstJson.receipt.payment_tx_hash);

    // Inspect InboxDO SQLite directly to verify exactly 1 receipt and 1 message row.
    const typedEnv = env as unknown as Env;
    const inboxStub = typedEnv.INBOX_DO.getByName(`inbox:${handle}`);
    const counts = await runInDurableObject(
      inboxStub as unknown as DurableObjectStub<InboxDO>,
      (_instance, state) => {
        const receipts = state.storage.sql
          .exec<{ c: number }>("SELECT COUNT(*) as c FROM receipts")
          .one().c;
        const messages = state.storage.sql
          .exec<{ c: number }>("SELECT COUNT(*) as c FROM messages")
          .one().c;
        return { receipts, messages };
      }
    );
    expect(counts.receipts).toBe(1);
    expect(counts.messages).toBe(1);
  });

  it("concurrent replay of the same payment_from:nonce returns HTTP 409 from PaymentLockDO", async () => {
    const owner = await generateEd25519Keypair();
    const sender = await generateEd25519Keypair();
    const relayEnv = withOwnerEnv(owner.publicKeyHex);
    const sharedNonce = ("0x" + "aa".repeat(32)) as Hex;
    const payer = TEST_PAYER_ACCOUNT.address;

    const envA = await makeSignedEnvelope({
      kp: sender,
      senderId: "agent-replay",
      recipientHandle: "charlie-replay-a",
      threadId: "thr-replay-a",
      ciphertextRaw: "payload-a",
      isSameOwner: false,
    });
    const envB = await makeSignedEnvelope({
      kp: sender,
      senderId: "agent-replay",
      recipientHandle: "charlie-replay-b",
      threadId: "thr-replay-b",
      ciphertextRaw: "payload-b",
      isSameOwner: false,
    });

    const paymentHeader = await makePaymentSignatureHeader({
      from: payer,
      to: TEST_RELAY_PAY_TO,
      nonce: sharedNonce,
    });

    const [respA, respB] = await Promise.all([
      worker.fetch(
        new Request("https://stamp.local/v1/send", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "PAYMENT-SIGNATURE": paymentHeader,
          },
          body: JSON.stringify(envA),
        }),
        relayEnv,
        dummyCtx
      ),
      worker.fetch(
        new Request("https://stamp.local/v1/send", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "PAYMENT-SIGNATURE": paymentHeader,
          },
          body: JSON.stringify(envB),
        }),
        relayEnv,
        dummyCtx
      ),
    ]);

    const statuses = [respA.status, respB.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);

    const conflictResp = respA.status === 409 ? respA : respB;
    const payRespHeader = conflictResp.headers.get("PAYMENT-RESPONSE");
    expect(payRespHeader).toBeTruthy();
    const decodedPayResp = decodeJsonB64<{ success: boolean; errorReason: string }>(
      payRespHeader!
    );
    expect(decodedPayResp.success).toBe(false);
    expect(decodedPayResp.errorReason).toBe("PAYMENT_LOCK_CONFLICT");
  });

  it("returns HTTP 402 with x402 v2 PAYMENT-REQUIRED header for unpaid external_dm", async () => {
    const owner = await generateEd25519Keypair();
    const sender = await generateEd25519Keypair();
    const relayEnv = withOwnerEnv(owner.publicKeyHex);

    const envelope = await makeSignedEnvelope({
      kp: sender,
      senderId: "agent-unpaid",
      recipientHandle: "owner-unpaid-test",
      threadId: "thr-unpaid",
      ciphertextRaw: "encrypted-unpaid",
      isSameOwner: false,
    });

    const resp = await worker.fetch(
      new Request("https://stamp.local/v1/send", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(envelope),
      }),
      relayEnv,
      dummyCtx
    );

    expect(resp.status).toBe(402);
    const hdr = resp.headers.get("PAYMENT-REQUIRED");
    expect(hdr).toBeTruthy();
    const challenge = decodeJsonB64<{
      x402Version: number;
      accepts: Array<{ network: string; amount: string; scheme: string }>;
    }>(hdr!);
    expect(challenge.x402Version).toBe(2);
    expect(challenge.accepts[0].scheme).toBe("exact");
    expect(challenge.accepts[0].network).toBe("eip155:84532");
    expect(challenge.accepts[0].amount).toBe("50000");
  });

  it("rejects plaintext fields and spoofed same-owner bypasses", async () => {
    const owner = await generateEd25519Keypair();
    const attacker = await generateEd25519Keypair();
    const relayEnv = withOwnerEnv(owner.publicKeyHex);

    const spoofed = await makeSignedEnvelope({
      kp: attacker,
      senderId: "attacker",
      recipientHandle: "owner-spoof-test",
      threadId: "thr-spoof",
      ciphertextRaw: "fake",
      isSameOwner: true,
    });

    const spoofResp = await worker.fetch(
      new Request("https://stamp.local/v1/send", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(spoofed),
      }),
      relayEnv,
      dummyCtx
    );
    expect(spoofResp.status).toBe(403);

    const leakResp = await worker.fetch(
      new Request("https://stamp.local/v1/send", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...spoofed, plaintext: "must-never-hit-relay" }),
      }),
      relayEnv,
      dummyCtx
    );
    expect(leakResp.status).toBe(400);
  });

  it("exposes /health with protocol version and crypto-agility algorithms", async () => {
    const resp = await worker.fetch(
      new Request("https://stamp.local/health"),
      env as unknown as Env,
      dummyCtx
    );
    expect(resp.status).toBe(200);
    const json = (await resp.json()) as {
      ok: boolean;
      protocol: string;
      supported_sig_algs: string[];
      supported_enc_algs: string[];
    };
    expect(json.ok).toBe(true);
    expect(json.protocol).toBe("STAMP/1.0");
    expect(json.supported_sig_algs).toContain("ed25519");
    expect(json.supported_sig_algs).toContain("ml-dsa-65");
    expect(json.supported_enc_algs).toContain("x25519-aes256gcm");
    expect(json.supported_enc_algs).toContain("ml-kem-768");
  });

  it("rejects forged EIP-712 TransferWithAuthorization signature with HTTP 403 before acquiring PaymentLockDO", async () => {
    const owner = await generateEd25519Keypair();
    const sender = await generateEd25519Keypair();
    const relayEnv = withOwnerEnv(owner.publicKeyHex);
    const nonce = ("0x" + "cc".repeat(32)) as Hex;

    const envelope = await makeSignedEnvelope({
      kp: sender,
      senderId: "agent-bad-eip712",
      recipientHandle: "owner-bad-eip712",
      threadId: "thr-bad-eip712",
      ciphertextRaw: "opaque-bad-sig",
      isSameOwner: false,
    });

    const badHeader = await makePaymentSignatureHeader({
      nonce,
      tamperSignature: true,
    });

    const resp = await worker.fetch(
      new Request("https://stamp.local/v1/send", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "PAYMENT-SIGNATURE": badHeader,
        },
        body: JSON.stringify(envelope),
      }),
      relayEnv,
      dummyCtx
    );
    expect(resp.status).toBe(403);
    const body = (await resp.json()) as { error: string };
    expect(body.error).toBe("invalid_eip3009_signature");

    // Verify PaymentLockDO was never polluted by the invalid signature.
    const lockKey = `lock:eip155:84532:${TEST_PAYER_ACCOUNT.address.toLowerCase()}:${nonce.toLowerCase()}`;
    const lockStub = (env as unknown as Env).LOCK_DO.getByName(lockKey);
    const existingLock = await runInDurableObject(
      lockStub as unknown as DurableObjectStub<PaymentLockDO>,
      (instance) => instance.getLock(lockKey)
    );
    expect(existingLock).toBeNull();
  });

  it("reverts PaymentLockDO and blocks InboxDO when on-chain authorizationState(from, nonce) is true", async () => {
    const owner = await generateEd25519Keypair();
    const sender = await generateEd25519Keypair();
    const relayEnv = withOwnerEnv(owner.publicKeyHex, {
      ALCHEMY_RPC_URL: "https://rpc.mock.local",
    });
    const nonce = ("0x" + "dd".repeat(32)) as Hex;
    const handle = "owner-used-auth";

    const envelope = await makeSignedEnvelope({
      kp: sender,
      senderId: "agent-used-auth",
      recipientHandle: handle,
      threadId: "thr-used-auth",
      ciphertextRaw: "opaque-used-auth",
      isSameOwner: false,
    });

    const header = await makePaymentSignatureHeader({ nonce });

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
      const rpcBody = JSON.parse(String(init?.body ?? "{}")) as { method?: string };
      if (rpcBody.method === "eth_chainId") {
        return Response.json({ jsonrpc: "2.0", id: 1, result: "0x14a34" });
      }
      if (rpcBody.method === "eth_call") {
        // authorizationState(from, nonce) -> true (already consumed on-chain)
        const encodedTrue = encodeAbiParameters([{ type: "bool" }], [true]);
        return Response.json({ jsonrpc: "2.0", id: 2, result: encodedTrue });
      }
      return Response.json({ jsonrpc: "2.0", id: 0, error: { message: "unexpected" } }, { status: 500 });
    });

    try {
      const resp = await worker.fetch(
        new Request("https://stamp.local/v1/send", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "PAYMENT-SIGNATURE": header,
          },
          body: JSON.stringify(envelope),
        }),
        relayEnv,
        dummyCtx
      );
      expect(resp.status).toBe(402);
      const body = (await resp.json()) as { error: string; message: string };
      expect(body.error).toBe("payment_reverted");
      expect(body.message).toContain("authorization_already_used");

      // Lock MUST be transitioned to REVERTED.
      const lockKey = `lock:eip155:84532:${TEST_PAYER_ACCOUNT.address.toLowerCase()}:${nonce.toLowerCase()}`;
      const lockStub = (env as unknown as Env).LOCK_DO.getByName(lockKey);
      const lockRow = await runInDurableObject(
        lockStub as unknown as DurableObjectStub<PaymentLockDO>,
        (instance) => instance.getLock(lockKey)
      );
      expect(lockRow?.status).toBe("REVERTED");

      // Ciphertext MUST NOT be written into InboxDO.
      const inboxStub = (env as unknown as Env).INBOX_DO.getByName(`inbox:${handle}`);
      const inboxMessages = await runInDurableObject(
        inboxStub as unknown as DurableObjectStub<InboxDO>,
        (instance) => instance.listMessages(handle, 10)
      );
      expect(inboxMessages.length).toBe(0);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("verifies explicit (v, r, s) EIP-3009 signature + authorizationState(false) and confirms delivery", async () => {
    const owner = await generateEd25519Keypair();
    const sender = await generateEd25519Keypair();
    const relayEnv = withOwnerEnv(owner.publicKeyHex, {
      ALCHEMY_RPC_URL: "https://rpc.mock.local",
    });
    const nonce = ("0x" + "ee".repeat(32)) as Hex;
    const handle = "owner-vrs-ok";

    const envelope = await makeSignedEnvelope({
      kp: sender,
      senderId: "agent-vrs-ok",
      recipientHandle: handle,
      threadId: "thr-vrs-ok",
      ciphertextRaw: "opaque-vrs-ok",
      isSameOwner: false,
    });

    const header = await makePaymentSignatureHeader({ nonce, useVrs: true });

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
      const rpcBody = JSON.parse(String(init?.body ?? "{}")) as { method?: string };
      if (rpcBody.method === "eth_chainId") {
        return Response.json({ jsonrpc: "2.0", id: 1, result: "0x14a34" });
      }
      if (rpcBody.method === "eth_call") {
        const encodedFalse = encodeAbiParameters([{ type: "bool" }], [false]);
        return Response.json({ jsonrpc: "2.0", id: 2, result: encodedFalse });
      }
      return Response.json({ jsonrpc: "2.0", id: 0, error: { message: "unexpected" } }, { status: 500 });
    });

    try {
      const resp = await worker.fetch(
        new Request("https://stamp.local/v1/send", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "PAYMENT-SIGNATURE": header,
          },
          body: JSON.stringify(envelope),
        }),
        relayEnv,
        dummyCtx
      );
      expect(resp.status).toBe(200);
      const payResp = decodeJsonB64<{ success: boolean; mode: string }>(
        resp.headers.get("PAYMENT-RESPONSE")!
      );
      expect(payResp.success).toBe(true);
      expect(payResp.mode).toBe("eip3009_verified_rpc");

      const lockKey = `lock:eip155:84532:${TEST_PAYER_ACCOUNT.address.toLowerCase()}:${nonce.toLowerCase()}`;
      const lockStub = (env as unknown as Env).LOCK_DO.getByName(lockKey);
      const lockRow = await runInDurableObject(
        lockStub as unknown as DurableObjectStub<PaymentLockDO>,
        (instance) => instance.getLock(lockKey)
      );
      expect(lockRow?.status).toBe("CONFIRMED");
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("exposes dynamic crypto-agile capabilities in /health and enforces strict PQ adapter stub checks", async () => {
    const caps = getCryptoRegistryCapabilities();
    expect(caps.active_sig_algs).toEqual(["ed25519"]);
    expect(caps.active_enc_algs).toEqual(["x25519-aes256gcm"]);
    expect(caps.pq_adapters.sig["ml-dsa-65"].status).toBe("pq_feature_disabled");
    expect(caps.pq_adapters.enc["ml-kem-768"].status).toBe("pq_feature_disabled");

    // ml-dsa-65 rejects invalid FIPS 204 lengths with 400.
    const mldsa = getSignatureAdapter("ml-dsa-65")!;
    const badMldsa = await mldsa.verify(new Uint8Array(4), new Uint8Array(10), new Uint8Array(10));
    expect(badMldsa.ok).toBe(false);
    expect(badMldsa.status).toBe(400);
    expect(badMldsa.errorCode).toBe("invalid_pq_parameters");

    // ml-dsa-65 returns explicit 501 pq_feature_disabled on valid FIPS 204 lengths.
    const validLenMldsa = await mldsa.verify(
      new Uint8Array(4),
      new Uint8Array(3309),
      new Uint8Array(1952)
    );
    expect(validLenMldsa.ok).toBe(false);
    expect(validLenMldsa.status).toBe(501);
    expect(validLenMldsa.errorCode).toBe("pq_feature_disabled");

    // ml-kem-768 rejects invalid length with 400 and valid 1088B with 501 pq_feature_disabled.
    const mlkem = getEncryptionAdapter("ml-kem-768")!;
    const badMlkem = mlkem.validateEnvelopeParams({
      encapsulatedKeyBytes: new Uint8Array(32),
      ciphertextBytes: new Uint8Array(16),
    });
    expect(badMlkem.ok).toBe(false);
    expect(badMlkem.status).toBe(400);
    const validLenMlkem = mlkem.validateEnvelopeParams({
      encapsulatedKeyBytes: new Uint8Array(1088),
      ciphertextBytes: new Uint8Array(16),
    });
    expect(validLenMlkem.ok).toBe(false);
    expect(validLenMlkem.status).toBe(501);
    expect(validLenMlkem.errorCode).toBe("pq_feature_disabled");

    // /health returns dynamic capabilities + CORS headers.
    const healthResp = await worker.fetch(
      new Request("https://stamp.local/health"),
      env as unknown as Env,
      dummyCtx
    );
    expect(healthResp.status).toBe(200);
    expect(healthResp.headers.get("access-control-allow-origin")).toBe("*");
    expect(healthResp.headers.get("access-control-expose-headers")).toContain("PAYMENT-RESPONSE");
    const healthJson = (await healthResp.json()) as {
      active_sig_algs: string[];
      active_enc_algs: string[];
      pq_adapters: { sig: Record<string, { status: string }> };
    };
    expect(healthJson.active_sig_algs).toEqual(["ed25519"]);
    expect(healthJson.active_enc_algs).toEqual(["x25519-aes256gcm"]);
    expect(healthJson.pq_adapters.sig["ml-dsa-65"].status).toBe("pq_feature_disabled");

    // OPTIONS preflight returns 204 with CORS headers.
    const optResp = await worker.fetch(
      new Request("https://stamp.local/v1/send", { method: "OPTIONS" }),
      env as unknown as Env,
      dummyCtx
    );
    expect(optResp.status).toBe(204);
    expect(optResp.headers.get("access-control-allow-origin")).toBe("*");
  });
});
