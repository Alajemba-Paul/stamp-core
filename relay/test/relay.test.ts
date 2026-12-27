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
  buildCanonicalListInboxSigningPayload,
  computeActionRef,
  type Env,
  type InboxDO,
  type PaymentLockDO,
  type StampEnvelope,
} from "../src/index";

const TEST_PAYER_KEY: Hex =
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const TEST_PAYER_ACCOUNT = privateKeyToAccount(TEST_PAYER_KEY);
const TEST_FACILITATOR_KEY: Hex =
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const TEST_RELAY_PAY_TO: Address = "0x1111111111111111111111111111111111111111";
const TEST_TX_HASH: Hex = `0x${"f0".repeat(32)}`;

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

async function makeSignedInboxHeaders(
  handle: string,
  kp: { publicKeyHex: string; privateKey: CryptoKey },
  timestamp = new Date().toISOString()
): Promise<Record<string, string>> {
  const canonical = buildCanonicalListInboxSigningPayload({
    recipient_handle: handle,
    timestamp,
    sig_alg: "ed25519",
  });
  return {
    "X-Stamp-Timestamp": timestamp,
    "X-Stamp-Sig-Alg": "ed25519",
    "X-Stamp-Pubkey": kp.publicKeyHex,
    "X-Stamp-Signature": await signUtf8(kp.privateKey, canonical),
  };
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
  validAfterOffsetSec?: number;
  validBeforeOffsetSec?: number;
}): Promise<string> {
  const network = params.network ?? "eip155:84532";
  const from = params.from ?? TEST_PAYER_ACCOUNT.address;
  const to = params.to ?? TEST_RELAY_PAY_TO;
  const value = params.value ?? "50000";
  const nowSec = Math.floor(Date.now() / 1000);
  const validAfter = BigInt(nowSec + (params.validAfterOffsetSec ?? -60));
  const validBefore = BigInt(nowSec + (params.validBeforeOffsetSec ?? 300));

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
      from,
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

function installMockChainFetch(opts?: {
  initiallyUsed?: boolean;
  txStatus?: "0x1" | "0x0";
  txDelayMs?: number;
  txHash?: Hex;
}) {
  let used = opts?.initiallyUsed ?? false;
  const txStatus = opts?.txStatus ?? "0x1";
  const txHash = opts?.txHash ?? TEST_TX_HASH;

  return vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
    const req = JSON.parse(String(init?.body ?? "{}")) as { id?: number; method?: string };
    const id = req.id ?? 1;
    switch (req.method) {
      case "eth_chainId":
        return Response.json({ jsonrpc: "2.0", id, result: "0x14a34" });
      case "eth_call": {
        const result = encodeAbiParameters([{ type: "bool" }], [used]);
        return Response.json({ jsonrpc: "2.0", id, result });
      }
      case "eth_getTransactionCount":
        return Response.json({ jsonrpc: "2.0", id, result: "0x1" });
      case "eth_estimateGas":
        return Response.json({ jsonrpc: "2.0", id, result: "0x186a0" });
      case "eth_gasPrice":
        return Response.json({ jsonrpc: "2.0", id, result: "0x3b9aca00" });
      case "eth_maxPriorityFeePerGas":
        return Response.json({ jsonrpc: "2.0", id, result: "0x59682f00" });
      case "eth_feeHistory":
        return Response.json({
          jsonrpc: "2.0",
          id,
          result: {
            oldestBlock: "0x1",
            baseFeePerGas: ["0x3b9aca00", "0x3b9aca00"],
            gasUsedRatio: [0.5],
            reward: [["0x59682f00"]],
          },
        });
      case "eth_getBlockByNumber":
        return Response.json({
          jsonrpc: "2.0",
          id,
          result: {
            number: "0x10",
            baseFeePerGas: "0x3b9aca00",
            gasLimit: "0x1c9c380",
            gasUsed: "0x10000",
            timestamp: "0x67000000",
          },
        });
      case "eth_sendRawTransaction":
        if (opts?.txDelayMs) {
          await new Promise((r) => setTimeout(r, opts.txDelayMs));
        }
        if (txStatus === "0x1") used = true;
        return Response.json({ jsonrpc: "2.0", id, result: txHash });
      case "eth_getTransactionReceipt":
        return Response.json({
          jsonrpc: "2.0",
          id,
          result: {
            transactionHash: txHash,
            blockHash: `0x${"12".repeat(32)}`,
            blockNumber: "0x10",
            transactionIndex: "0x0",
            from: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
            to: "0x036cbd53842c5426634e7929541ec2318f3dcf7e",
            cumulativeGasUsed: "0x10000",
            gasUsed: "0x10000",
            logs: [],
            logsBloom: `0x${"00".repeat(256)}`,
            status: txStatus,
            type: "0x2",
          },
        });
      default:
        return Response.json(
          { jsonrpc: "2.0", id, error: { message: `unexpected ${req.method}` } },
          { status: 500 }
        );
    }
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
    ALCHEMY_RPC_URL: "https://rpc.mock.local",
    RELAY_FACILITATOR_PRIVATE_KEY: TEST_FACILITATOR_KEY,
    CORS_ORIGINS: "https://app.stamp.test",
    ...extra,
  };
}

const dummyCtx = {
  waitUntil: () => {},
  passThroughOnException: () => {},
} as unknown as ExecutionContext;

describe("STAMP Protocol v1.0 Relay (Hardened)", () => {
  it("valid peer_handoff bypasses HTTP 402, requires signed inbox read, and signed ACK deletes hot copy", async () => {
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
      receipt: { payment_status: string; trust_level: string };
    };
    expect(sendJson.bypassed_x402).toBe(true);
    expect(sendJson.receipt.payment_status).toBe("BYPASSED_SAME_OWNER");

    // T-10: Unauthenticated inbox GET -> 401
    const unauthInbox = await worker.fetch(
      new Request(`https://stamp.local/v1/inbox/${handle}`),
      relayEnv,
      dummyCtx
    );
    expect(unauthInbox.status).toBe(401);

    // Expired timestamp -> 403
    const staleHeaders = await makeSignedInboxHeaders(
      handle,
      owner,
      new Date(Date.now() - 10 * 60 * 1000).toISOString()
    );
    const staleInbox = await worker.fetch(
      new Request(`https://stamp.local/v1/inbox/${handle}`, { headers: staleHeaders }),
      relayEnv,
      dummyCtx
    );
    expect(staleInbox.status).toBe(403);

    // Signed owner inbox GET -> 200
    const inboxResp = await worker.fetch(
      new Request(`https://stamp.local/v1/inbox/${handle}`, {
        headers: await makeSignedInboxHeaders(handle, owner),
      }),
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

    // Stale ACK -> 403
    const staleAckTs = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const staleAckSig = await signUtf8(
      owner.privateKey,
      buildCanonicalAckSigningPayload({
        action_ref: envelope.action_ref,
        recipient_handle: handle,
        timestamp: staleAckTs,
        sig_alg: "ed25519",
      })
    );
    const staleAckResp = await worker.fetch(
      new Request("https://stamp.local/v1/ack", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action_ref: envelope.action_ref,
          recipient_handle: handle,
          timestamp: staleAckTs,
          sig_alg: "ed25519",
          recipient_pubkey: owner.publicKeyHex,
          signature: staleAckSig,
        }),
      }),
      relayEnv,
      dummyCtx
    );
    expect(staleAckResp.status).toBe(403);

    // Valid signed ACK deletes hot copy.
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
    expect(((await ackResp.json()) as { deleted_hot_copy: boolean }).deleted_hot_copy).toBe(true);

    // Inbox is now empty.
    const inboxAfterResp = await worker.fetch(
      new Request(`https://stamp.local/v1/inbox/${handle}`, {
        headers: await makeSignedInboxHeaders(handle, owner),
      }),
      relayEnv,
      dummyCtx
    );
    expect(((await inboxAfterResp.json()) as { count: number }).count).toBe(0);
  });

  it("T-01 / T-07: fails closed (503) without facilitator key or RELAY_PAY_TO_ADDRESS and never writes InboxDO", async () => {
    const owner = await generateEd25519Keypair();
    const sender = await generateEd25519Keypair();
    const handle = "unfunded-poc-handle";
    const envelope = await makeSignedEnvelope({
      kp: sender,
      senderId: "audit-poc",
      recipientHandle: handle,
      threadId: "thr-poc",
      ciphertextRaw: "audit-probe-ciphertext-not-stored",
      isSameOwner: false,
    });

    // Live PoC replay: valid Ed25519 + valid EIP-712 auth to payTo, NO facilitator key -> 503
    const noFacEnv = withOwnerEnv(owner.publicKeyHex, {
      RELAY_FACILITATOR_PRIVATE_KEY: undefined,
    });
    const paymentHeader = await makePaymentSignatureHeader({
      nonce: `0x${envelope.action_ref}` as Hex,
    });
    const noFacResp = await worker.fetch(
      new Request("https://stamp.local/v1/send", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "PAYMENT-SIGNATURE": paymentHeader,
        },
        body: JSON.stringify(envelope),
      }),
      noFacEnv,
      dummyCtx
    );
    expect(noFacResp.status).toBe(503);
    expect(((await noFacResp.json()) as { error: string }).error).toBe(
      "payment_facilitator_unconfigured"
    );

    // T-07: Missing RELAY_PAY_TO_ADDRESS -> 503
    const noPayeeEnv = withOwnerEnv(owner.publicKeyHex, {
      RELAY_PAY_TO_ADDRESS: "",
    });
    const noPayeeResp = await worker.fetch(
      new Request("https://stamp.local/v1/send", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(envelope),
      }),
      noPayeeEnv,
      dummyCtx
    );
    expect(noPayeeResp.status).toBe(503);

    // Confirm InboxDO stayed empty.
    const inboxStub = (env as unknown as Env).INBOX_DO.getByName(`inbox:${handle}`);
    const msgs = await runInDurableObject(
      inboxStub as unknown as DurableObjectStub<InboxDO>,
      (instance) => instance.listMessages(handle, 10)
    );
    expect(msgs.length).toBe(0);
  });

  it("duplicate action_ref returns HTTP 200 without duplicating rows after real on-chain settlement", async () => {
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

    const spy = installMockChainFetch();
    try {
      const paymentHeader = await makePaymentSignatureHeader({
        nonce: `0x${envelope.action_ref}` as Hex,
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
      expect(firstJson.receipt.payment_tx_hash).toBe(TEST_TX_HASH);

      const second = await worker.fetch(
        new Request("https://stamp.local/v1/send", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(envelope),
        }),
        relayEnv,
        dummyCtx
      );
      expect(second.status).toBe(200);
      const secondJson = (await second.json()) as { deduplicated: boolean };
      expect(secondJson.deduplicated).toBe(true);

      const inboxStub = (env as unknown as Env).INBOX_DO.getByName(`inbox:${handle}`);
      const counts = await runInDurableObject(
        inboxStub as unknown as DurableObjectStub<InboxDO>,
        (_instance, state) => ({
          receipts: state.storage.sql
            .exec<{ c: number }>("SELECT COUNT(*) as c FROM receipts")
            .one().c,
          messages: state.storage.sql
            .exec<{ c: number }>("SELECT COUNT(*) as c FROM messages")
            .one().c,
        })
      );
      expect(counts.receipts).toBe(1);
      expect(counts.messages).toBe(1);
    } finally {
      spy.mockRestore();
    }
  });

  it("concurrent replay of the same payment_from:nonce returns HTTP 409 from PaymentLockDO", async () => {
    const owner = await generateEd25519Keypair();
    const sender = await generateEd25519Keypair();
    const relayEnv = withOwnerEnv(owner.publicKeyHex);
    const envelope = await makeSignedEnvelope({
      kp: sender,
      senderId: "agent-replay",
      recipientHandle: "charlie-replay-same",
      threadId: "thr-replay-same",
      ciphertextRaw: "payload-same",
      isSameOwner: false,
    });

    const spy = installMockChainFetch({ txDelayMs: 30 });
    try {
      const paymentHeader = await makePaymentSignatureHeader({
        nonce: `0x${envelope.action_ref}` as Hex,
      });

      const [respA, respB] = await Promise.all([
        worker.fetch(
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
        ),
        worker.fetch(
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
        ),
      ]);

      const statuses = [respA.status, respB.status].sort((a, b) => a - b);
      expect(statuses).toEqual([200, 409]);
    } finally {
      spy.mockRestore();
    }
  });

  it("T-06 / T-08 / T-09: rejects nonce mismatch, self-payment, expired window, and oversized ciphertext", async () => {
    const owner = await generateEd25519Keypair();
    const sender = await generateEd25519Keypair();
    const relayEnv = withOwnerEnv(owner.publicKeyHex);

    const envelope = await makeSignedEnvelope({
      kp: sender,
      senderId: "agent-checks",
      recipientHandle: "owner-checks",
      threadId: "thr-checks",
      ciphertextRaw: "encrypted-checks",
      isSameOwner: false,
    });

    // T-06: nonce not equal to 0x + action_ref -> 400
    const wrongNonceHeader = await makePaymentSignatureHeader({
      nonce: `0x${"22".repeat(32)}` as Hex,
    });
    const wrongNonceResp = await worker.fetch(
      new Request("https://stamp.local/v1/send", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "PAYMENT-SIGNATURE": wrongNonceHeader,
        },
        body: JSON.stringify(envelope),
      }),
      relayEnv,
      dummyCtx
    );
    expect(wrongNonceResp.status).toBe(400);
    expect(((await wrongNonceResp.json()) as { error: string }).error).toBe(
      "payment_nonce_action_mismatch"
    );

    // T-08: Self-payment (from === to) -> 400
    const selfPayHeader = await makePaymentSignatureHeader({
      from: TEST_PAYER_ACCOUNT.address,
      to: TEST_PAYER_ACCOUNT.address,
      nonce: `0x${envelope.action_ref}` as Hex,
    });
    const selfPayResp = await worker.fetch(
      new Request("https://stamp.local/v1/send", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "PAYMENT-SIGNATURE": selfPayHeader,
        },
        body: JSON.stringify(envelope),
      }),
      relayEnv,
      dummyCtx
    );
    expect(selfPayResp.status).toBe(400);
    expect(((await selfPayResp.json()) as { error: string }).error).toBe(
      "self_payment_not_allowed"
    );

    // Expired authorization window -> 400
    const expiredHeader = await makePaymentSignatureHeader({
      nonce: `0x${envelope.action_ref}` as Hex,
      validAfterOffsetSec: -600,
      validBeforeOffsetSec: -10,
    });
    const expiredResp = await worker.fetch(
      new Request("https://stamp.local/v1/send", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "PAYMENT-SIGNATURE": expiredHeader,
        },
        body: JSON.stringify(envelope),
      }),
      relayEnv,
      dummyCtx
    );
    expect(expiredResp.status).toBe(400);

    // T-09: Oversized ciphertext (>256 KiB decoded) -> 413
    const huge = "A".repeat(400 * 1024);
    const hugeResp = await worker.fetch(
      new Request("https://stamp.local/v1/send", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...envelope, ciphertext: huge }),
      }),
      relayEnv,
      dummyCtx
    );
    expect(hugeResp.status).toBe(413);
  });

  it("returns HTTP 402 with x402 v2 PAYMENT-REQUIRED header (including required_nonce) for unpaid external_dm", async () => {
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
      accepts: Array<{ network: string; amount: string; scheme: string; payTo: string }>;
    }>(hdr!);
    expect(challenge.x402Version).toBe(2);
    expect(challenge.accepts[0].payTo).toBe(TEST_RELAY_PAY_TO);
    expect(challenge.accepts[0].amount).toBe("50000");
  });

  it("rejects forged EIP-712 signature (403) before PaymentLockDO and reverts when authorizationState is true", async () => {
    const owner = await generateEd25519Keypair();
    const sender = await generateEd25519Keypair();
    const relayEnv = withOwnerEnv(owner.publicKeyHex);
    const envelope = await makeSignedEnvelope({
      kp: sender,
      senderId: "agent-bad-eip712",
      recipientHandle: "owner-bad-eip712",
      threadId: "thr-bad-eip712",
      ciphertextRaw: "opaque-bad-sig",
      isSameOwner: false,
    });

    const badHeader = await makePaymentSignatureHeader({
      nonce: `0x${envelope.action_ref}` as Hex,
      tamperSignature: true,
    });
    const badResp = await worker.fetch(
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
    expect(badResp.status).toBe(403);

    const spy = installMockChainFetch({ initiallyUsed: true });
    try {
      const validHeader = await makePaymentSignatureHeader({
        nonce: `0x${envelope.action_ref}` as Hex,
      });
      const usedResp = await worker.fetch(
        new Request("https://stamp.local/v1/send", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "PAYMENT-SIGNATURE": validHeader,
          },
          body: JSON.stringify(envelope),
        }),
        relayEnv,
        dummyCtx
      );
      expect(usedResp.status).toBe(402);

      const lockKey = `lock:eip155:84532:${TEST_PAYER_ACCOUNT.address.toLowerCase()}:0x${envelope.action_ref}`;
      const lockStub = (env as unknown as Env).LOCK_DO.getByName(lockKey);
      const lockRow = await runInDurableObject(
        lockStub as unknown as DurableObjectStub<PaymentLockDO>,
        (instance) => instance.getLock(lockKey)
      );
      expect(lockRow?.status).toBe("REVERTED");
    } finally {
      spy.mockRestore();
    }
  });

  it("enforces CORS allowlist and exposes explicit active vs disabled PQ adapters in /health", async () => {
    const caps = getCryptoRegistryCapabilities();
    expect(caps.active_sig_algs).toEqual(["ed25519"]);
    expect(caps.active_enc_algs).toEqual(["x25519-aes256gcm"]);

    const mldsa = getSignatureAdapter("ml-dsa-65")!;
    expect((await mldsa.verify(new Uint8Array(4), new Uint8Array(3309), new Uint8Array(1952))).status).toBe(501);
    const mlkem = getEncryptionAdapter("ml-kem-768")!;
    expect(mlkem.validateEnvelopeParams({ encapsulatedKeyBytes: new Uint8Array(1088), ciphertextBytes: new Uint8Array(16) }).status).toBe(501);

    const relayEnv = withOwnerEnv("00".repeat(32));

    // Allowed origin receives echoed ACAO header.
    const allowedResp = await worker.fetch(
      new Request("https://stamp.local/health", {
        headers: { Origin: "https://app.stamp.test" },
      }),
      relayEnv,
      dummyCtx
    );
    expect(allowedResp.status).toBe(200);
    expect(allowedResp.headers.get("access-control-allow-origin")).toBe("https://app.stamp.test");
    const json = (await allowedResp.json()) as {
      active_sig_algs: string[];
      active_enc_algs: string[];
      settlement_required: boolean;
      disabled_pq_adapters: { sig: Record<string, { status: string }> };
    };
    expect(json.settlement_required).toBe(true);
    expect(json.active_sig_algs).toEqual(["ed25519"]);
    expect(json.active_enc_algs).toEqual(["x25519-aes256gcm"]);
    expect(json.disabled_pq_adapters.sig["ml-dsa-65"].status).toBe("pq_feature_disabled");

    // Disallowed origin omits ACAO and OPTIONS preflight returns 403.
    const deniedResp = await worker.fetch(
      new Request("https://stamp.local/health", {
        headers: { Origin: "https://evil.example" },
      }),
      relayEnv,
      dummyCtx
    );
    expect(deniedResp.headers.get("access-control-allow-origin")).toBeNull();

    const deniedOptions = await worker.fetch(
      new Request("https://stamp.local/v1/send", {
        method: "OPTIONS",
        headers: { Origin: "https://evil.example" },
      }),
      relayEnv,
      dummyCtx
    );
    expect(deniedOptions.status).toBe(403);
  });
});
