import {
  createHash,
  createHmac,
  generateKeyPairSync,
  sign as cryptoSign,
} from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { encodeAbiParameters, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  buildCanonicalAckSigningPayload,
  buildCanonicalEnvelopeSigningPayload,
  buildCanonicalListInboxSigningPayload,
  createStampServerApp,
  type ServerConfig,
} from "../src/app.js";
import { webhookEmailIngressAdapter } from "../src/email-webhook.js";
import { NodeSqliteStorageAdapter } from "../src/sqlite-adapter.js";

const TEST_SECRET = "stamp_test_webhook_secret_123";
const TEST_OPERATOR_TOKEN = "stamp_test_operator_token_999";
const TEST_PAY_TO: Address = "0x353f670C7E17831eB73318c2ab9a54584eBbe918";
const TEST_PAYER = privateKeyToAccount(
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"
);
const TEST_FACILITATOR_KEY: Hex =
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const TEST_TX_HASH: Hex = `0x${"ab".repeat(32)}`;

function sha256Hex(input: string | Uint8Array): string {
  return createHash("sha256").update(input).digest("hex");
}

function makeEd25519Keypair() {
  const kp = generateKeyPairSync("ed25519");
  const spki = kp.publicKey.export({ format: "der", type: "spki" });
  return {
    publicKeyHex: spki.subarray(-32).toString("hex"),
    privateKey: kp.privateKey,
  };
}

function makeSignedEnvelope(params: {
  kp: ReturnType<typeof makeEd25519Keypair>;
  senderId: string;
  recipientHandle: string;
  threadId: string;
  rawText: string;
  isSameOwner: boolean;
}) {
  const ctBytes = Buffer.from(params.rawText, "utf8");
  const payloadHash = sha256Hex(ctBytes);
  const actionRef = sha256Hex(
    `${params.senderId}${params.recipientHandle}${payloadHash}${params.threadId}`
  );
  const env = {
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
    ciphertext: ctBytes.toString("base64"),
    nonce: Buffer.alloc(12, 7).toString("base64"),
    is_same_owner: params.isSameOwner,
    trust_level: params.isSameOwner ? "owner_verified" : "untrusted_external",
  };
  const canonical = buildCanonicalEnvelopeSigningPayload(env);
  env.signature = cryptoSign(null, Buffer.from(canonical, "utf8"), params.kp.privateKey).toString("hex");
  return env;
}

function makeConfig(ownerPubkey: string, overrides?: Partial<ServerConfig>): ServerConfig {
  return {
    role: "all",
    defaultNetwork: "eip155:84532",
    defaultPriceUsdc: "50000",
    baseSepoliaUsdcContract: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    relayPayToAddress: TEST_PAY_TO,
    relayFacilitatorPrivateKey: TEST_FACILITATOR_KEY,
    ownerSigPubkey: ownerPubkey,
    alchemyRpcUrl: "https://rpc.mock.local",
    relayUrl: "",
    payDomain: "stamp.example.com",
    quarantineTtlHours: 48,
    allowlistSenders: "",
    inboundWebhookSecret: TEST_SECRET,
    operatorApiToken: TEST_OPERATOR_TOKEN,
    authservId: "mx.example.net",
    corsOrigins: "https://app.stamp.example.com",
    privyAppId: "",
    ...overrides,
  };
}

function installMockChainFetch(opts?: { txStatus?: "0x1" | "0x0" }) {
  let settled = false;
  const txStatus = opts?.txStatus ?? "0x1";
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
    const req = JSON.parse(String(init?.body ?? "{}")) as { id?: number; method?: string };
    const id = req.id ?? 1;
    switch (req.method) {
      case "eth_chainId":
        return Response.json({ jsonrpc: "2.0", id, result: "0x14a34" });
      case "eth_call": {
        const result = encodeAbiParameters([{ type: "bool" }], [settled]);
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
        if (txStatus === "0x1") settled = true;
        return Response.json({ jsonrpc: "2.0", id, result: TEST_TX_HASH });
      case "eth_getTransactionReceipt":
        return Response.json({
          jsonrpc: "2.0",
          id,
          result: {
            transactionHash: TEST_TX_HASH,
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
          { jsonrpc: "2.0", id, error: { message: `Unhandled RPC ${req.method}` } },
          { status: 500 }
        );
    }
  });
}

async function makeSignedPaymentHeader(nonce: Hex, to: Address = TEST_PAY_TO): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const validAfter = BigInt(nowSec - 60);
  const validBefore = BigInt(nowSec + 300);
  const signature = await TEST_PAYER.signTypedData({
    domain: {
      name: "USDC",
      version: "2",
      chainId: 84532,
      verifyingContract: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    },
    types: {
      TransferWithAuthorization: [
        { name: "from", type: "address" },
        { name: "to", type: "address" },
        { name: "value", type: "uint256" },
        { name: "validAfter", type: "uint256" },
        { name: "validBefore", type: "uint256" },
        { name: "nonce", type: "bytes32" },
      ],
    },
    primaryType: "TransferWithAuthorization",
    message: {
      from: TEST_PAYER.address,
      to,
      value: 50000n,
      validAfter,
      validBefore,
      nonce,
    },
  });

  return Buffer.from(
    JSON.stringify({
      x402Version: 2,
      accepted: {
        scheme: "exact",
        network: "eip155:84532",
        amount: "50000",
        payTo: to,
      },
      payload: {
        authorization: {
          from: TEST_PAYER.address,
          to,
          value: "50000",
          validAfter: validAfter.toString(),
          validBefore: validBefore.toString(),
          nonce,
        },
        signature,
      },
    })
  ).toString("base64");
}

function makeListInboxHeaders(handle: string, kp: ReturnType<typeof makeEd25519Keypair>) {
  const timestamp = new Date().toISOString();
  const canonical = buildCanonicalListInboxSigningPayload({
    recipient_handle: handle,
    timestamp,
    sig_alg: "ed25519",
  });
  const signature = cryptoSign(null, Buffer.from(canonical, "utf8"), kp.privateKey).toString("hex");
  return {
    "X-Stamp-Timestamp": timestamp,
    "X-Stamp-Sig-Alg": "ed25519",
    "X-Stamp-Pubkey": kp.publicKeyHex,
    "X-Stamp-Signature": signature,
  };
}

describe("STAMP Portable Server (Hardened Node/SQLite + Hono)", () => {
  it("enforces atomic payment lock uniqueness and CAS transitions in NodeSqliteStorageAdapter", async () => {
    const store = new NodeSqliteStorageAdapter(":memory:");
    try {
      const lockInput = {
        lock_key: "lock:eip155:84532:0xabc:0x111",
        network: "eip155:84532",
        payment_from: "0xabc",
        nonce: "0x111",
        action_ref: "ref_1",
        amount: "50000",
      };

      const first = await store.acquirePaymentLock(lockInput);
      expect(first.acquired).toBe(true);
      expect(first.lock.status).toBe("PENDING");

      const second = await store.acquirePaymentLock({ ...lockInput, action_ref: "ref_2" });
      expect(second.acquired).toBe(false);
      expect(second.lock.action_ref).toBe("ref_1");

      const wrongCas = await store.resolvePaymentLock(
        lockInput.lock_key,
        "CONFIRMED",
        "REVERTED",
        null,
        "should-not-apply"
      );
      expect(wrongCas).toBeNull();

      const confirmed = await store.resolvePaymentLock(
        lockInput.lock_key,
        "PENDING",
        "CONFIRMED",
        TEST_TX_HASH,
        null
      );
      expect(confirmed?.status).toBe("CONFIRMED");
    } finally {
      store.close();
    }
  });

  it("purges expired 48h quarantine records while keeping fresh and settled records", async () => {
    const store = new NodeSqliteStorageAdapter(":memory:");
    try {
      const base = {
        mail_from: "a@example.com",
        rcpt_to: "owner@stamp.example.com",
        message_id: "<m@example.com>",
        in_reply_to: null,
        references_first: null,
        thread_id: "email_thr",
        subject: "Test",
        text_body: "Body",
        html_body: null,
        stamp_envelope_json: "",
        dkim_pass: true,
        dmarc_pass: true,
        auth_results_json: "{}",
        untrusted_stamp_hints_json: "{}",
      };

      await store.putQuarantine({ ...base, envelope_id: "expired_id", ttl_ms: 1 });
      await store.putQuarantine({ ...base, envelope_id: "fresh_id", ttl_ms: 48 * 60 * 60 * 1000 });
      await store.putQuarantine({ ...base, envelope_id: "settled_id", ttl_ms: 1 });
      await store.markQuarantineSettled("settled_id", "0xtx");

      const purged = await store.purgeExpiredQuarantine(Date.now() + 5_000);
      expect(purged).toBe(1);
      expect(await store.getQuarantine("expired_id")).toBeNull();
      expect((await store.getQuarantine("fresh_id"))?.payment_status).toBe("UNPAID_QUARANTINED");
      expect((await store.getQuarantine("settled_id"))?.payment_status).toBe("SETTLED");
    } finally {
      store.close();
    }
  });

  it("F-12: derives DKIM/DMARC strictly from Authentication-Results and ignores JSON booleans & X-STAMP-*", async () => {
    // Missing header MUST fail closed even when JSON booleans say true.
    const noHeader = await webhookEmailIngressAdapter.normalize({
      from: "spoof@evil.example",
      to: "owner@stamp.example.com",
      subject: "Fake booleans",
      body: "Hello",
      dkimPass: true,
      dmarcPass: true,
    });
    expect(noHeader.dkimPass).toBe(false);
    expect(noHeader.dmarcPass).toBe(false);

    const postmark = await webhookEmailIngressAdapter.normalize({
      From: "alice@example.com",
      To: "owner@stamp.example.com",
      Subject: "Postmark test",
      TextBody: "Hello Postmark",
      Headers: [
        { Name: "Authentication-Results", Value: "mx.example.net; dkim=fail; dmarc=pass" },
        { Name: "X-STAMP-DKIM", Value: "pass" },
      ],
    });
    expect(postmark.dkimPass).toBe(false);
    expect(postmark.dmarcPass).toBe(true);

    const mailgun = await webhookEmailIngressAdapter.normalize({
      sender: "bob@example.com",
      recipient: "owner@stamp.example.com",
      subject: "Mailgun test",
      "body-plain": "Hello Mailgun",
      "message-headers": [["Authentication-Results", "mx.example.net; dkim=pass; dmarc=pass"]],
    });
    expect(mailgun.dkimPass).toBe(true);
    expect(mailgun.dmarcPass).toBe(true);

    const resend = await webhookEmailIngressAdapter.normalize({
      type: "email.received",
      data: {
        from: "carol@example.com",
        to: ["owner@stamp.example.com"],
        subject: "Resend test",
        text: "Hello Resend",
        headers: { "Authentication-Results": "mx.example.net; dkim=pass; dmarc=pass" },
      },
    });
    expect(resend.dkimPass).toBe(true);
    expect(resend.dmarcPass).toBe(true);
  });

  it("T-02 / T-03 / T-10: enforces Ed25519 signature on same-owner, signed inbox reads, and signed ACK", async () => {
    const owner = makeEd25519Keypair();
    const store = new NodeSqliteStorageAdapter(":memory:");
    const app = createStampServerApp(makeConfig(owner.publicKeyHex), store);

    try {
      // T-02: Forged same-owner copying public OWNER_SIG_PUBKEY with bad signature -> 403
      const forged = makeSignedEnvelope({
        kp: owner,
        senderId: "attacker",
        recipientHandle: "alice",
        threadId: "thr-1",
        rawText: "forged-handoff",
        isSameOwner: true,
      });
      const forgeResp = await app.request("/v1/send", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...forged, signature: "11".repeat(64) }),
      });
      expect(forgeResp.status).toBe(403);

      // Valid signed same-owner -> 200
      const okResp = await app.request("/v1/send", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(forged),
      });
      expect(okResp.status).toBe(200);

      // T-10: Unauthenticated inbox read -> 401
      const noAuthInbox = await app.request("/v1/inbox/alice");
      expect(noAuthInbox.status).toBe(401);

      // Signed owner inbox read -> 200
      const authInbox = await app.request("/v1/inbox/alice", {
        headers: makeListInboxHeaders("alice", owner),
      });
      expect(authInbox.status).toBe(200);
      const inboxJson = (await authInbox.json()) as { count: number };
      expect(inboxJson.count).toBe(1);

      // T-03: Unsigned ACK -> 401
      const unsignedAck = await app.request("/v1/ack", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action_ref: forged.action_ref,
          recipient_handle: "alice",
          timestamp: new Date().toISOString(),
        }),
      });
      expect(unsignedAck.status).toBe(401);

      // Valid signed ACK -> 200 and deletes hot copy
      const ackTs = new Date().toISOString();
      const ackCanonical = buildCanonicalAckSigningPayload({
        action_ref: forged.action_ref,
        recipient_handle: "alice",
        timestamp: ackTs,
        sig_alg: "ed25519",
      });
      const ackSig = cryptoSign(null, Buffer.from(ackCanonical, "utf8"), owner.privateKey).toString("hex");
      const okAck = await app.request("/v1/ack", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action_ref: forged.action_ref,
          recipient_handle: "alice",
          timestamp: ackTs,
          sig_alg: "ed25519",
          recipient_pubkey: owner.publicKeyHex,
          signature: ackSig,
        }),
      });
      expect(okAck.status).toBe(200);
      expect(((await okAck.json()) as { deleted_hot_copy: boolean }).deleted_hot_copy).toBe(true);
    } finally {
      store.close();
    }
  });

  it("T-01 / T-06 / T-07: fails closed without facilitator key/payee, enforces nonce binding, and settles on-chain when configured", async () => {
    const owner = makeEd25519Keypair();
    const sender = makeEd25519Keypair();
    const store = new NodeSqliteStorageAdapter(":memory:");
    const noFacApp = createStampServerApp(
      makeConfig(owner.publicKeyHex, { relayFacilitatorPrivateKey: "" }),
      store
    );
    const fullApp = createStampServerApp(makeConfig(owner.publicKeyHex), store);

    const envelope = makeSignedEnvelope({
      kp: sender,
      senderId: "agent-bob",
      recipientHandle: "owner",
      threadId: "thr-paid",
      rawText: "paid-ciphertext",
      isSameOwner: false,
    });

    const spy = installMockChainFetch();
    try {
      // T-01: Missing facilitator key -> 503 (never fabricates tx hash)
      const noFacResp = await noFacApp.request("/v1/send", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "PAYMENT-SIGNATURE": await makeSignedPaymentHeader(`0x${envelope.action_ref}` as Hex),
        },
        body: JSON.stringify(envelope),
      });
      expect(noFacResp.status).toBe(503);
      expect(store.listInboxMessages("owner", 10).length).toBe(0);

      // T-06: Mismatched nonce != 0x + action_ref -> 400
      const wrongNonceResp = await fullApp.request("/v1/send", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "PAYMENT-SIGNATURE": await makeSignedPaymentHeader(`0x${"99".repeat(32)}` as Hex),
        },
        body: JSON.stringify(envelope),
      });
      expect(wrongNonceResp.status).toBe(400);

      // True on-chain settlement -> 200 CONFIRMED with real tx hash
      const settledResp = await fullApp.request("/v1/send", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "PAYMENT-SIGNATURE": await makeSignedPaymentHeader(`0x${envelope.action_ref}` as Hex),
        },
        body: JSON.stringify(envelope),
      });
      expect(settledResp.status).toBe(200);
      const settledJson = (await settledResp.json()) as {
        receipt: { payment_status: string; payment_tx_hash: string };
      };
      expect(settledJson.receipt.payment_status).toBe("CONFIRMED");
      expect(settledJson.receipt.payment_tx_hash).toBe(TEST_TX_HASH);
    } finally {
      spy.mockRestore();
      store.close();
    }
  });

  it("enforces webhook auth, rejects missing Authentication-Results, protects /v1/quarantine/:id, and settles on-chain", async () => {
    const owner = makeEd25519Keypair();
    const store = new NodeSqliteStorageAdapter(":memory:");
    const app = createStampServerApp(makeConfig(owner.publicKeyHex), store);
    const spy = installMockChainFetch();

    try {
      const rawBody = JSON.stringify({
        from: "sender@outside.example",
        to: "owner@stamp.example.com",
        subject: "Portable test",
        body: "Hello container!",
        rawHeaders: {
          "Authentication-Results": "mx.example.net; dkim=pass; dmarc=pass",
        },
      });

      const noAuth = await app.request("/inbound/email", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: rawBody,
      });
      expect(noAuth.status).toBe(401);

      const hmacHex = createHmac("sha256", TEST_SECRET).update(rawBody).digest("hex");
      const okHmac = await app.request("/inbound/email", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-stamp-signature": `sha256=${hmacHex}`,
        },
        body: rawBody,
      });
      expect(okHmac.status).toBe(202);
      const okJson = (await okHmac.json()) as {
        envelope_id: string;
        quarantine_token: string;
        status: string;
        pay_url: string;
      };
      expect(okJson.status).toBe("UNPAID_QUARANTINED");
      expect(okJson.pay_url).toBe(`https://pay.stamp.example.com/pay/${okJson.envelope_id}`);

      // Unauthenticated quarantine GET/DELETE -> 401
      expect((await app.request(`/v1/quarantine/${okJson.envelope_id}`)).status).toBe(401);
      expect(
        (await app.request(`/v1/quarantine/${okJson.envelope_id}`, { method: "DELETE" })).status
      ).toBe(401);

      // Authenticated with per-quarantine token -> 200 (token hash stripped)
      const qRead = await app.request(`/v1/quarantine/${okJson.envelope_id}`, {
        headers: { "X-Quarantine-Token": okJson.quarantine_token },
      });
      expect(qRead.status).toBe(200);
      const qJson = (await qRead.json()) as { record: Record<string, unknown> };
      expect(qJson.record.quarantine_token_hash).toBeUndefined();

      // GET /pay/:id returns 402 + PAYMENT-REQUIRED
      const payResp = await app.request(`/pay/${okJson.envelope_id}`);
      expect(payResp.status).toBe(402);

      // POST /pay/:id/settle with nonce bound to envelope_id -> 200 SETTLED with real txHash
      const paymentHeader = await makeSignedPaymentHeader(`0x${okJson.envelope_id}` as Hex);
      const settleResp = await app.request(`/pay/${okJson.envelope_id}/settle`, {
        method: "POST",
        headers: { "PAYMENT-SIGNATURE": paymentHeader },
      });
      expect(settleResp.status).toBe(200);
      const settleJson = (await settleResp.json()) as {
        status: string;
        settlement_tx_hash: string;
      };
      expect(settleJson.status).toBe("SETTLED");
      expect(settleJson.settlement_tx_hash).toBe(TEST_TX_HASH);

      // CORS allowlist rejects disallowed origin preflight with 403
      const badOrigin = await app.request("/health", {
        method: "OPTIONS",
        headers: { Origin: "https://evil.example" },
      });
      expect(badOrigin.status).toBe(403);
    } finally {
      spy.mockRestore();
      store.close();
    }
  });
});
